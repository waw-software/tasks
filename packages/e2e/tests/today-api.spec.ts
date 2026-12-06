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
	completedAt: string | null;
	subtasks?: { done: number; total: number };
	labels?: unknown[];
}

interface TodayGroup {
	tasks: Task[];
	count: number;
}

interface Today {
	date: string;
	overdue: TodayGroup;
	today: TodayGroup;
	completed: TodayGroup;
	tomorrow: TodayGroup;
	progress: { done: number; total: number; left: number };
}

type Headers = Record<string, string>;

/** Claims a fresh server and returns the headers that carry the owner's access token. */
async function claim(origin: string, code: string): Promise<Headers> {
	const response = await fetch(`${origin}/setup/claim`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ code }),
	});
	expect(response.status).toBe(201);
	const { accessToken } = (await response.json()) as { accessToken: string };
	return { authorization: `Bearer ${accessToken}` };
}

/** A POST that declares a JSON content type only when it has a body. */
function post(
	origin: string,
	path: string,
	headers: Headers,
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

async function runSql(
	databaseUrl: string,
	sql: string,
	values: unknown[],
): Promise<void> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		await client.query(sql, values);
	} finally {
		await client.end();
	}
}

async function create(
	origin: string,
	auth: Headers,
	title: string,
	dueDate?: string,
	priority?: number,
): Promise<Task> {
	return expectTask(
		await post(origin, "/tasks", auth, { title, dueDate, priority }),
		201,
	);
}

async function complete(
	origin: string,
	auth: Headers,
	id: string,
): Promise<Task> {
	return expectTask(await post(origin, `/tasks/${id}/complete`, auth), 200);
}

function fetchToday(
	origin: string,
	auth: Headers,
	date: string,
	tz: string,
): Promise<Response> {
	return fetch(
		`${origin}/today?date=${encodeURIComponent(date)}&tz=${encodeURIComponent(tz)}`,
		{ headers: auth },
	);
}

async function getToday(
	origin: string,
	auth: Headers,
	date: string,
	tz: string,
): Promise<Today> {
	const response = await fetchToday(origin, auth, date, tz);
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("no-store");
	return (await response.json()) as Today;
}

function titles(group: TodayGroup): string[] {
	return group.tasks.map((t) => t.title);
}

/** The calendar date (YYYY-MM-DD) of `instant` in `tz`. */
function localDate(instant: Date, tz: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);
}

function addDays(date: string, n: number): string {
	const shifted = new Date(`${date}T00:00:00Z`);
	shifted.setUTCDate(shifted.getUTCDate() + n);
	return shifted.toISOString().slice(0, 10);
}

/** A zone where it is now 12:00 to 12:59, so a test has at least 11 hours before local midnight. */
function noonZone(): string {
	const hours = 12 - new Date().getUTCHours();
	if (hours === 0) {
		return "Etc/GMT";
	}
	// Etc zone names have inverted signs: Etc/GMT-3 is UTC+3.
	return `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`;
}

test("REQ-004 AC-15 OVERDUE oldest first then priority; TODAY P1→P4 then creation order; TOMORROW", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const T = localDate(new Date(), zone);
		const yesterday = addDays(T, -1);
		const tomorrow = addDays(T, 1);

		await create(origin, auth, "o-late-p2", yesterday, 2);
		await create(origin, auth, "o-late-p1", yesterday, 1);
		await create(origin, auth, "o-early", addDays(T, -2), 4);
		await create(origin, auth, "t-p3a", T, 3);
		await create(origin, auth, "t-p1", T, 1);
		await create(origin, auth, "t-p3b", T, 3);
		await create(origin, auth, "t-p4", T, 4);
		await create(origin, auth, "m-p2", tomorrow, 2);
		await create(origin, auth, "m-p1", tomorrow, 1);
		await create(origin, auth, "later", addDays(T, 2), 1);
		await create(origin, auth, "inbox");

		const reply = await getToday(origin, auth, T, zone);

		expect(reply.date).toBe(T);
		expect(titles(reply.overdue)).toEqual([
			"o-early",
			"o-late-p1",
			"o-late-p2",
		]);
		expect(reply.overdue.count).toBe(3);
		expect(titles(reply.today)).toEqual(["t-p1", "t-p3a", "t-p3b", "t-p4"]);
		expect(reply.today.count).toBe(4);
		expect(titles(reply.completed)).toEqual([]);
		expect(reply.completed.count).toBe(0);
		expect(titles(reply.tomorrow)).toEqual(["m-p1", "m-p2"]);
		expect(reply.tomorrow.count).toBe(2);
	});
});

test("REQ-004 AC-15 progress 2 of 7 done, 5 left", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const T = localDate(new Date(), zone);

		for (const title of ["overdue-1", "overdue-2"]) {
			await create(origin, auth, title, addDays(T, -1));
		}
		for (const title of ["open-1", "open-2", "open-3"]) {
			await create(origin, auth, title, T);
		}
		for (const title of ["c-first", "c-second"]) {
			const task = await create(origin, auth, title, T);
			await complete(origin, auth, task.id);
		}

		const reply = await getToday(origin, auth, T, zone);

		expect(reply.progress).toEqual({ done: 2, total: 7, left: 5 });
		expect(titles(reply.completed)).toEqual(["c-second", "c-first"]);
	});
});

test("REQ-004 AC-16 completed before its due date still shows all done", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const due = addDays(localDate(new Date(), zone), 2);

		const task = await create(origin, auth, "early", due);
		await complete(origin, auth, task.id);

		const reply = await getToday(origin, auth, due, zone);

		expect(titles(reply.completed)).toEqual(["early"]);
		expect(reply.progress).toEqual({ done: 1, total: 1, left: 0 });
	});
});

test("REQ-004 AC-16 an overdue task completed on an earlier day is not done today", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const T = localDate(new Date(), zone);

		const task = await create(origin, auth, "done-before", addDays(T, -1));
		await complete(origin, auth, task.id);

		const reply = await getToday(origin, auth, addDays(T, 1), zone);

		expect(titles(reply.completed)).toEqual([]);
		expect(titles(reply.overdue)).toEqual([]);
		expect(reply.progress.done).toBe(0);
	});
});

test("REQ-004 an overdue task completed now counts as done today", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const T = localDate(new Date(), zone);

		const task = await create(origin, auth, "caught-up", addDays(T, -1));
		await complete(origin, auth, task.id);

		const reply = await getToday(origin, auth, T, zone);

		expect(titles(reply.completed)).toEqual(["caught-up"]);
		expect(reply.progress).toEqual({ done: 1, total: 1, left: 0 });
	});
});

test("REQ-004 the completion window follows the zone", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);

		const task = await create(origin, auth, "zoned", "2000-01-01");
		const completed = await complete(origin, auth, task.id);
		// The server's own timestamp, so the test's clock cannot cross a midnight in between.
		const D = localDate(
			new Date(completed.completedAt ?? ""),
			"Pacific/Kiritimati",
		);

		// Kiritimati is UTC+14, so D runs D-1 10:00Z..D 10:00Z and contains completedAt;
		// Etc/GMT+12 is UTC−12, so the same D runs D 12:00Z..D+1 12:00Z, which starts after completedAt.
		const inside = await getToday(origin, auth, D, "Pacific/Kiritimati");
		expect(inside.progress.done).toBe(1);
		expect(titles(inside.completed)).toEqual(["zoned"]);

		const outside = await getToday(origin, auth, D, "Etc/GMT+12");
		expect(outside.progress.done).toBe(0);
		expect(titles(outside.completed)).toEqual([]);
		expect(titles(outside.overdue)).toEqual([]);
	});
});

test("REQ-004 bounded reply: 21 tomorrow tasks → 20 listed, count 21; 502 overdue rows inserted with pg → 500 listed, count 502, left counts 502", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const T = localDate(new Date(), zone);

		for (let n = 1; n <= 21; n += 1) {
			await create(origin, auth, `Tomorrow ${n}`, addDays(T, 1));
		}
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date) select gen_random_uuid(), 'Overdue ' || g, 4, $1::date from generate_series(1, 502) g",
			[addDays(T, -1)],
		);

		const reply = await getToday(origin, auth, T, zone);

		expect(reply.tomorrow.tasks.length).toBe(20);
		expect(reply.tomorrow.count).toBe(21);
		expect(reply.overdue.tasks.length).toBe(500);
		expect(reply.overdue.count).toBe(502);
		expect(reply.progress).toEqual({ done: 0, total: 502, left: 502 });
	});
});

test("REQ-004 Today hides subtasks and deleted tasks", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const zone = noonZone();
		const D = localDate(new Date(), zone);

		const parent = await create(origin, auth, "Parent", D);
		await runSql(
			databaseUrl,
			"update tasks set description = 'Notes of the parent' where id = $1",
			[parent.id],
		);
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date, parent_id, completed_at) values (gen_random_uuid(), 'Sub done', 4, $1::date, $2, now()), (gen_random_uuid(), 'Sub open', 4, $1::date, $2, null)",
			[D, parent.id],
		);
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date, parent_id, completed_at, deleted_at) values (gen_random_uuid(), 'Sub deleted', 4, $1::date, $2, now(), now())",
			[D, parent.id],
		);
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date, deleted_at, completed_at) values (gen_random_uuid(), 'Deleted today', 4, $1::date, now(), null), (gen_random_uuid(), 'Deleted overdue', 4, $2::date, now(), null), (gen_random_uuid(), 'Deleted completed', 4, $1::date, now(), now())",
			[D, addDays(D, -3)],
		);

		const reply = await getToday(origin, auth, D, zone);

		expect(titles(reply.today)).toEqual(["Parent"]);
		expect(reply.today.count).toBe(1);
		expect(reply.overdue.count).toBe(0);
		expect(reply.completed.count).toBe(0);
		expect(reply.progress).toEqual({ done: 0, total: 1, left: 1 });
		const listed = reply.today.tasks[0];
		expect(listed?.subtasks).toEqual({ done: 1, total: 2 });
		expect(listed?.labels).toEqual([]);
		expect(listed).not.toHaveProperty("description");
	});
});

test("REQ-004 GET /today at the year edges answers 200 or 400, never 500", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);

		const first = await getToday(origin, auth, "0001-01-01", "UTC");
		expect(first.date).toBe("0001-01-01");
		await getToday(origin, auth, "9999-12-30", "Etc/GMT+12");

		for (const [date, tz] of [
			["0001-01-01", "Asia/Tokyo"],
			["9999-12-31", "UTC"],
		] as const) {
			const response = await fetchToday(origin, auth, date, tz);
			expect(response.status, `${date} in ${tz}`).toBe(400);
			expect(await response.json()).toEqual({ error: "invalid_query" });
		}
	});
});

test("REQ-010 AC-36 a server without the fixture lists today", async () => {
	await withSetupServer(async ({ origin }) => {
		const response = await fetch(`${origin}/health`);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			apiVersion: 1,
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			],
		});
	});
});
