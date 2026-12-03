import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { withSetupServer } from "./support/setup.ts";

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

/** The fields of the parse reply that a task stores. */
interface Parsed {
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: { rule: string; text: string } | null;
	priority: number | null;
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

function post(
	origin: string,
	path: string,
	headers: Record<string, string>,
	body: unknown,
): Promise<Response> {
	return fetch(`${origin}${path}`, {
		method: "POST",
		headers: { ...headers, "content-type": "application/json" },
		body: JSON.stringify(body),
	});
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

test("REQ-005 #84 /parse refuses invalid UTF-8", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);

		const response = await fetch(`${origin}/parse`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
			},
			body: Buffer.concat([
				Buffer.from('{"text":"Buy '),
				Buffer.from([0xff]),
				Buffer.from(' milk","date":"2026-11-22"}'),
			]),
		});

		expect(response.status).toBe(400);
		expect(((await response.json()) as { code: string }).code).toBe(
			"FST_ERR_CTP_INVALID_JSON_BODY",
		);
	});
});

test("REQ-005 AC-21 parse then create stores every storable field", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const bearer = { authorization: `Bearer ${token}` };

		const parseResponse = await post(origin, "/parse", bearer, {
			text: "Pay rent every 1st at 9:00 p1 #Home @money",
			date: "2026-11-22",
		});
		expect(parseResponse.status).toBe(200);
		expect(parseResponse.headers.get("cache-control")).toBe("no-store");
		const parsed = (await parseResponse.json()) as Parsed;
		expect(parsed).toEqual({
			text: "Pay rent every 1st at 9:00 p1 #Home @money",
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: {
				rule: "FREQ=MONTHLY;BYMONTHDAY=1",
				text: "Every month on the 1st",
			},
			priority: 1,
			project: "Home",
			labels: ["money"],
			tokens: [
				{ kind: "recurrence", start: 9, end: 18 },
				{ kind: "time", start: 19, end: 26 },
				{ kind: "priority", start: 27, end: 29 },
				{ kind: "project", start: 30, end: 35 },
				{ kind: "label", start: 36, end: 42 },
			],
		});

		// Built from the reply, not from literals: what the parser returns must be storable.
		const createResponse = await post(origin, "/tasks", bearer, {
			title: parsed.title,
			dueDate: parsed.dueDate,
			dueTime: parsed.dueTime,
			recurrence: parsed.recurrence?.rule,
			priority: parsed.priority,
		});
		expect(createResponse.status).toBe(201);
		const created = (await createResponse.json()) as Task;
		const stored = {
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
		};
		expect(created).toMatchObject({ ...stored, completedAt: null });

		const todayResponse = await fetch(
			`${origin}/today?date=2026-12-01&tz=UTC`,
			{ headers: bearer },
		);
		expect(todayResponse.status).toBe(200);
		const { today } = (await todayResponse.json()) as {
			today: { tasks: Task[] };
		};
		expect(today.tasks.find((task) => task.id === created.id)).toMatchObject(
			stored,
		);

		expect(
			await queryTasks(
				databaseUrl,
				"select title, priority, due_date::text as due_date, due_time::text as due_time, recurrence from tasks",
			),
		).toEqual([
			{
				title: "Pay rent #Home @money",
				priority: 1,
				due_date: "2026-12-01",
				due_time: "09:00:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			},
		]);
	});
});
