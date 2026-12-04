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
	labels: unknown[];
}

interface CompleteReply extends Task {
	nextOccurrence: Task | null;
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

async function expectCompleted(response: Response): Promise<CompleteReply> {
	expect(response.status).toBe(200);
	return (await response.json()) as CompleteReply;
}

/** Creates a task through the API and returns it. */
async function createTask(
	origin: string,
	auth: Record<string, string>,
	body: Record<string, unknown>,
): Promise<Task> {
	return expectTask(await post(origin, "/tasks", auth, body), 201);
}

/** Completes `id` for the day `date`, as the client does. */
function completeOn(
	origin: string,
	auth: Record<string, string>,
	id: string,
	date: string,
): Promise<Response> {
	return post(origin, `/tasks/${id}/complete`, auth, { date });
}

/** Completes a task and each returned next occurrence on its own due date; returns the next due dates. */
async function completeSeries(
	origin: string,
	auth: Record<string, string>,
	first: Task,
	steps: number,
): Promise<CompleteReply[]> {
	const replies: CompleteReply[] = [];
	let current: Task = first;
	for (let step = 0; step < steps; step += 1) {
		const reply = await expectCompleted(
			await completeOn(origin, auth, current.id, current.dueDate ?? ""),
		);
		replies.push(reply);
		if (reply.nextOccurrence === null) {
			break;
		}
		current = reply.nextOccurrence;
	}
	return replies;
}

async function queryParams(
	databaseUrl: string,
	sql: string,
	values: unknown[],
): Promise<unknown[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		return (await client.query(sql, values)).rows;
	} finally {
		await client.end();
	}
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

		const completed = await expectCompleted(
			await completeOn(origin, auth, created.id, "2026-12-01"),
		);
		expect(completed).toMatchObject({
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});
		expect(completed.completedAt).toEqual(expect.any(String));
		// Completing a recurring task creates the next occurrence: 2026-12-01 is a Tuesday.
		expect(
			await queryTasks(
				databaseUrl,
				"select (completed_at is not null) as done, due_date::text as due_date, due_time::text as due_time, recurrence from tasks order by done desc",
			),
		).toEqual([
			{
				done: true,
				due_date: "2026-12-01",
				due_time: "09:00:00",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
			},
			{
				done: false,
				due_date: "2026-12-07",
				due_time: "09:00:00",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
			},
		]);
	});
});

test("REQ-003 AC-13 monthly from 2027-01-31 completes into 2027-02-28, 2027-03-31, 2027-04-30", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = { authorization: `Bearer ${await claim(origin, setupCode)}` };
		const first = await createTask(origin, auth, {
			title: "Pay rent",
			dueDate: "2027-01-31",
			recurrence: "FREQ=MONTHLY",
		});

		const replies = await completeSeries(origin, auth, first, 3);

		expect(replies.map((reply) => reply.nextOccurrence?.dueDate)).toEqual([
			"2027-02-28",
			"2027-03-31",
			"2027-04-30",
		]);
		for (const reply of replies) {
			expect(reply.nextOccurrence?.recurrence).toBe("FREQ=MONTHLY");
			expect(reply.nextOccurrence?.labels).toEqual([]);
		}
	});
});

test("REQ-003 AC-13 yearly from 2028-02-29 completes into 2029-02-28, 2030-02-28, 2031-02-28, 2032-02-29", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = { authorization: `Bearer ${await claim(origin, setupCode)}` };
		const first = await createTask(origin, auth, {
			title: "Leap day",
			dueDate: "2028-02-29",
			recurrence: "FREQ=YEARLY",
		});

		const replies = await completeSeries(origin, auth, first, 4);

		expect(replies.map((reply) => reply.nextOccurrence?.dueDate)).toEqual([
			"2029-02-28",
			"2030-02-28",
			"2031-02-28",
			"2032-02-29",
		]);
		for (const reply of replies) {
			expect(reply.nextOccurrence?.recurrence).toBe("FREQ=YEARLY");
			expect(reply.nextOccurrence?.labels).toEqual([]);
		}
	});
});

test("REQ-003 AC-13 two concurrent completes create one next row", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = { authorization: `Bearer ${await claim(origin, setupCode)}` };
		const created = await createTask(origin, auth, {
			title: "Stretch",
			dueDate: "2026-12-01",
			recurrence: "FREQ=DAILY",
		});

		// A row lock held here makes both completes wait on the database, so they contend for real.
		const barrier = new Client({ connectionString: databaseUrl });
		const watcher = new Client({ connectionString: databaseUrl });
		await barrier.connect();
		await watcher.connect();
		let one: Response;
		let two: Response;
		try {
			await barrier.query("begin");
			await barrier.query("select id from tasks where id = $1 for update", [
				created.id,
			]);
			const pending: [Promise<Response>, Promise<Response>] = [
				completeOn(origin, auth, created.id, "2026-12-01"),
				completeOn(origin, auth, created.id, "2026-12-01"),
			];
			const deadline = Date.now() + 10_000;
			for (;;) {
				const { rows } = await watcher.query(
					"select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
				);
				if ((rows[0] as { n: number }).n >= 2) {
					break;
				}
				if (Date.now() > deadline) {
					await barrier.query("rollback");
					throw new Error(
						"the two complete requests did not both wait on the row lock within 10 s",
					);
				}
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			await barrier.query("rollback");
			[one, two] = await Promise.all(pending);
		} finally {
			await barrier.end();
			await watcher.end();
		}

		const first = await expectCompleted(one);
		const second = await expectCompleted(two);
		expect(first.nextOccurrence?.id).toEqual(expect.any(String));
		expect(second.nextOccurrence?.id).toBe(first.nextOccurrence?.id);
		expect(
			await queryTasks(
				databaseUrl,
				"select count(*)::int as n from tasks where deleted_at is null",
			),
		).toEqual([{ n: 2 }]);
	});
});

test("REQ-003 AC-13 uncomplete removes an untouched next row; after a PATCH of the next row's title in SQL it is kept", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = { authorization: `Bearer ${await claim(origin, setupCode)}` };
		const created = await createTask(origin, auth, {
			title: "Water plants",
			dueDate: "2026-12-01",
			recurrence: "FREQ=DAILY",
		});
		const uncomplete = `/tasks/${created.id}/uncomplete`;

		const firstReply = await expectCompleted(
			await completeOn(origin, auth, created.id, "2026-12-01"),
		);
		const firstNext = firstReply.nextOccurrence;
		expect(firstNext?.id).toEqual(expect.any(String));

		const removed = await expectCompleted(await post(origin, uncomplete, auth));
		expect(removed.nextOccurrence).toBeNull();
		expect(
			await queryParams(
				databaseUrl,
				"select (deleted_at is not null) as deleted from tasks where id = $1",
				[firstNext?.id],
			),
		).toEqual([{ deleted: true }]);

		const secondReply = await expectCompleted(
			await completeOn(origin, auth, created.id, "2026-12-01"),
		);
		const secondNext = secondReply.nextOccurrence;
		expect(secondNext?.id).toEqual(expect.any(String));
		expect(secondNext?.id).not.toBe(firstNext?.id);

		await queryParams(
			databaseUrl,
			"update tasks set title = 'Edited', updated_at = now() where id = $1",
			[secondNext?.id],
		);

		const kept = await expectCompleted(await post(origin, uncomplete, auth));
		expect(kept.nextOccurrence?.id).toBe(secondNext?.id);
		expect(
			await queryParams(
				databaseUrl,
				"select (deleted_at is null) as live from tasks where id = $1",
				[secondNext?.id],
			),
		).toEqual([{ live: true }]);
	});
});

test("REQ-003 AC-13 the next occurrence copies fields, labels and unchecked subtasks; uncomplete removes them", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = { authorization: `Bearer ${await claim(origin, setupCode)}` };
		const created = await createTask(origin, auth, {
			title: "Water plants",
			dueDate: "2027-01-31",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY",
			priority: 2,
		});
		await queryParams(
			databaseUrl,
			"update tasks set description = 'Two cans' where id = $1",
			[created.id],
		);
		await queryParams(
			databaseUrl,
			"insert into labels (id, name, color) values (gen_random_uuid(), 'garden', 'green'), (gen_random_uuid(), 'Home', 'blue')",
			[],
		);
		await queryParams(
			databaseUrl,
			"insert into task_labels (task_id, label_id) select $1, id from labels",
			[created.id],
		);
		await queryParams(
			databaseUrl,
			"insert into tasks (id, title, priority, parent_id, position, completed_at, deleted_at) values (gen_random_uuid(), 'Fill cans', 4, $1, 1, now(), null), (gen_random_uuid(), 'Water', 4, $1, 2, null, null), (gen_random_uuid(), 'Deleted one', 4, $1, 3, null, now())",
			[created.id],
		);

		const reply = await expectCompleted(
			await completeOn(origin, auth, created.id, "2027-01-31"),
		);

		const next = reply.nextOccurrence as
			| (Omit<Task, "labels"> & {
					description: string | null;
					labels: { name: string }[];
					subtasks: { done: number; total: number };
			  })
			| null;
		expect(next).toMatchObject({
			dueDate: "2027-02-28",
			dueTime: "09:00",
			priority: 2,
			description: "Two cans",
			recurrence: "FREQ=MONTHLY",
			subtasks: { done: 0, total: 2 },
		});
		expect(
			next?.labels
				.map((label) => label.name)
				.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())),
		).toEqual(["garden", "Home"]);
		const nextId = next?.id;
		expect(nextId).toEqual(expect.any(String));

		expect(
			await queryParams(
				databaseUrl,
				"select recurrence_anchor::text as anchor, (completed_at is null) as open from tasks where id = $1",
				[nextId],
			),
		).toEqual([{ anchor: "2027-01-31", open: true }]);
		expect(
			await queryParams(
				databaseUrl,
				"select title, position, (completed_at is null) as open from tasks where parent_id = $1 and deleted_at is null order by position",
				[nextId],
			),
		).toEqual([
			{ title: "Fill cans", position: 1, open: true },
			{ title: "Water", position: 2, open: true },
		]);
		expect(
			await queryParams(
				databaseUrl,
				"select count(*)::int as n from task_labels where task_id = $1",
				[nextId],
			),
		).toEqual([{ n: 2 }]);
		expect(
			await queryParams(
				databaseUrl,
				"select next_occurrence_id as next from tasks where id = $1",
				[created.id],
			),
		).toEqual([{ next: nextId }]);

		const again = await expectCompleted(
			await completeOn(origin, auth, created.id, "2027-01-31"),
		);
		expect(again.nextOccurrence?.id).toBe(nextId);
		expect(
			await queryTasks(
				databaseUrl,
				"select count(*)::int as n from tasks where parent_id is null and deleted_at is null",
			),
		).toEqual([{ n: 2 }]);

		const reopened = await expectCompleted(
			await post(origin, `/tasks/${created.id}/uncomplete`, auth),
		);
		expect(reopened.nextOccurrence).toBeNull();
		expect(
			await queryParams(
				databaseUrl,
				"select (deleted_at is not null) as deleted from tasks where id = $1 or parent_id = $1 order by title",
				[nextId],
			),
		).toEqual([{ deleted: true }, { deleted: true }, { deleted: true }]);
		expect(
			await queryParams(
				databaseUrl,
				"select next_occurrence_id as next from tasks where id = $1",
				[created.id],
			),
		).toEqual([{ next: null }]);
		expect(
			await queryParams(
				databaseUrl,
				"select title, (completed_at is not null) as done from tasks where parent_id = $1 and deleted_at is null order by position",
				[created.id],
			),
		).toEqual([
			{ title: "Fill cans", done: true },
			{ title: "Water", done: false },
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
