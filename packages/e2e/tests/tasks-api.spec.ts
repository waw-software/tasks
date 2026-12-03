import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { spawnServer } from "./support/server.ts";
import { withSetupServer } from "./support/setup.ts";

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
test.use({ trace: "off", screenshot: "off", video: "off" });

interface Task {
	id: string;
	title: string;
	priority: number;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	completedAt: string | null;
}

/** Claims a fresh server and returns the owner's access token. */
async function claim(origin: string, code: string): Promise<string> {
	const response = await fetch(`${origin}/setup/claim`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ code }),
	});
	expect(response.status).toBe(201);
	const { accessToken } = (await response.json()) as { accessToken: string };
	return accessToken;
}

/** A POST that declares a JSON content type only when it has a body. */
function post(
	origin: string,
	path: string,
	headers: Record<string, string>,
	body?: unknown,
): Promise<Response> {
	return fetch(
		`${origin}${path}`,
		body === undefined
			? { method: "POST", headers }
			: {
					method: "POST",
					headers: { ...headers, "content-type": "application/json" },
					body: JSON.stringify(body),
				},
	);
}

async function expectTask(response: Response, status: number): Promise<Task> {
	expect(response.status).toBe(status);
	return (await response.json()) as Task;
}

async function expectCsrfForbidden(response: Response): Promise<void> {
	expect(response.status).toBe(403);
	expect(await response.json()).toEqual({ error: "csrf_forbidden" });
}

async function queryTasks(
	databaseUrl: string,
	sql: string,
): Promise<unknown[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		return (await client.query(sql)).rows;
	} finally {
		await client.end();
	}
}

/** Runs `run` with the origin of one more server on the same database, then stops it. */
async function withNextServer<T>(
	databaseUrl: string,
	run: (origin: string) => Promise<T>,
): Promise<T> {
	const server = spawnServer(databaseUrl, undefined, { PUBLIC_URL: undefined });
	try {
		return await run(await server.listening());
	} finally {
		await server.stop();
	}
}

test("REQ-004 a created task is completed and reopened, and both survive a server restart", async () => {
	await withSetupServer(async ({ origin, setupCode, server, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		const created = await expectTask(
			await post(origin, "/tasks", auth, {
				title: "  Water plants  ",
				dueDate: "2026-12-01",
				priority: 2,
			}),
			201,
		);
		expect(created).toMatchObject({
			title: "Water plants",
			priority: 2,
			dueDate: "2026-12-01",
			completedAt: null,
		});
		const complete = `/tasks/${created.id}/complete`;
		const uncomplete = `/tasks/${created.id}/uncomplete`;

		const completed = await expectTask(await post(origin, complete, auth), 200);
		const completedAt = completed.completedAt;
		expect(completedAt).toMatch(ISO_TIMESTAMP);
		const repeated = await expectTask(await post(origin, complete, auth), 200);
		expect(repeated.completedAt).toBe(completedAt);
		// Safe with the second stop by withSetupServer.
		await server.stop();

		await withNextServer(databaseUrl, async (secondOrigin) => {
			const kept = await expectTask(
				await post(secondOrigin, complete, auth),
				200,
			);
			expect(kept.completedAt).toBe(completedAt);

			for (let attempt = 0; attempt < 2; attempt += 1) {
				const reopened = await expectTask(
					await post(secondOrigin, uncomplete, auth),
					200,
				);
				expect(reopened.completedAt).toBeNull();
			}
		});

		await withNextServer(databaseUrl, async (thirdOrigin) => {
			// Read before any write on this server: the reopen itself was stored.
			expect(
				await queryTasks(
					databaseUrl,
					"select title, priority, due_date::text as due_date, completed_at from tasks",
				),
			).toEqual([
				{
					title: "Water plants",
					priority: 2,
					due_date: "2026-12-01",
					completed_at: null,
				},
			]);
			const reopened = await expectTask(
				await post(thirdOrigin, uncomplete, auth),
				200,
			);
			expect(reopened.completedAt).toBeNull();
		});
	});
});

test("REQ-004 #84 a task title with invalid UTF-8 is refused and not stored", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);

		const response = await fetch(`${origin}/tasks`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
			},
			body: Buffer.concat([
				Buffer.from('{"title":"Buy '),
				Buffer.from([0xff]),
				Buffer.from(' milk"}'),
			]),
		});

		expect(response.status).toBe(400);
		expect(((await response.json()) as { code: string }).code).toBe(
			"FST_ERR_CTP_INVALID_JSON_BODY",
		);
		expect(await queryTasks(databaseUrl, "select title from tasks")).toEqual(
			[],
		);
	});
});

test("REQ-005 a task with time and recurrence reads back on /today", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		const created = await expectTask(
			await post(origin, "/tasks", auth, {
				title: "Standup",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
			}),
			201,
		);
		expect(created).toMatchObject({
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});

		const response = await fetch(`${origin}/today?date=2026-12-01&tz=UTC`, {
			headers: auth,
		});
		expect(response.status).toBe(200);
		const { today } = (await response.json()) as { today: { tasks: Task[] } };
		expect(today.tasks.find((task) => task.id === created.id)).toMatchObject({
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			dueDate: "2026-12-01",
		});

		expect(
			await queryTasks(
				databaseUrl,
				"select due_time::text as due_time, recurrence from tasks",
			),
		).toEqual([{ due_time: "09:00:00", recurrence: "FREQ=WEEKLY;BYDAY=MO" }]);

		const completed = await expectTask(
			await post(origin, `/tasks/${created.id}/complete`, auth),
			200,
		);
		expect(completed).toMatchObject({
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});
		expect(completed.completedAt).toEqual(expect.any(String));
		// Completing creates no next occurrence.
		expect(
			await queryTasks(
				databaseUrl,
				"select (completed_at is not null) as done, due_time::text as due_time, recurrence from tasks",
			),
		).toEqual([
			{
				done: true,
				due_time: "09:00:00",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
			},
		]);
	});
});

test("REQ-007 a browser session cookie creates a task with the server Origin and is refused with another Origin", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const session = await post(origin, "/session", {
			authorization: `Bearer ${token}`,
			origin,
		});
		expect(session.status).toBe(201);
		const cookie = session.headers.getSetCookie()[0]?.split(";")[0] ?? "";
		expect(cookie.startsWith("waw_session=waw_ses_")).toBe(true);
		// The same host on the next port: cookies reach it, but its Origin is another one.
		const otherUrl = new URL(origin);
		otherUrl.port = String(Number(otherUrl.port) + 1);
		const otherOrigin = otherUrl.origin;

		const created = await expectTask(
			await post(
				origin,
				"/tasks",
				{ cookie, origin },
				{ title: "From the browser" },
			),
			201,
		);
		expect(created.title).toBe("From the browser");

		await expectCsrfForbidden(
			await post(
				origin,
				"/tasks",
				{ cookie, origin: otherOrigin },
				{ title: "From the browser" },
			),
		);

		const complete = `/tasks/${created.id}/complete`;
		await expectCsrfForbidden(await post(origin, complete, { cookie }));
		const completed = await expectTask(
			await post(origin, complete, { cookie, origin }),
			200,
		);
		expect(completed.completedAt).toMatch(ISO_TIMESTAMP);

		// The refused create stored nothing.
		expect(
			await queryTasks(databaseUrl, "select count(*)::int as n from tasks"),
		).toEqual([{ n: 1 }]);
	});
});
