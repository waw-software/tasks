import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { withSetupServer } from "./support/setup.ts";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
test.use({ trace: "off", screenshot: "off", video: "off" });

// The server needs no clock for /upcoming: the client's today is D, tomorrow is F.
const D = "2030-06-03";
const F = "2030-06-04";

interface Task {
	id: string;
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	completedAt: string | null;
	subtasks?: { done: number; total: number };
	project?: { id: string; name: string } | null;
}

interface Completed extends Task {
	nextOccurrence: Task | null;
}

interface UpcomingDay {
	date: string;
	tasks: Task[];
	count: number;
}

interface Upcoming {
	from: string;
	days: UpcomingDay[];
}

interface UpcomingClient {
	decodeUpcoming(
		value: unknown,
		query: { from: string; days: number },
	): Upcoming | null;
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

/** A request that declares a JSON content type only when it has a body. */
function send(
	method: "POST" | "PATCH" | "DELETE",
	origin: string,
	path: string,
	headers: Headers,
	body?: unknown,
): Promise<Response> {
	return fetch(
		`${origin}${path}`,
		body === undefined
			? { method, headers }
			: {
					method,
					headers: { ...headers, "content-type": "application/json" },
					body: JSON.stringify(body),
				},
	);
}

async function expectJson<T>(response: Response, status: number): Promise<T> {
	expect(response.status).toBe(status);
	return (await response.json()) as T;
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

async function createTask(
	origin: string,
	auth: Headers,
	body: Record<string, unknown>,
): Promise<Task> {
	return expectJson<Task>(
		await send("POST", origin, "/tasks", auth, body),
		201,
	);
}

async function complete(
	origin: string,
	auth: Headers,
	id: string,
	date: string,
): Promise<Completed> {
	return expectJson<Completed>(
		await send("POST", origin, `/tasks/${id}/complete`, auth, { date }),
		200,
	);
}

function fetchUpcoming(
	origin: string,
	auth: Headers,
	from: string,
	days: number,
): Promise<Response> {
	return fetch(
		`${origin}/upcoming?from=${encodeURIComponent(from)}&days=${days}`,
		{ headers: auth },
	);
}

async function getUpcoming(
	origin: string,
	auth: Headers,
	from: string,
	days: number,
): Promise<Upcoming> {
	const response = await fetchUpcoming(origin, auth, from, days);
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("no-store");
	return (await response.json()) as Upcoming;
}

function titles(day: UpcomingDay | undefined): string[] {
	return (day?.tasks ?? []).map((task) => task.title);
}

test("REQ-004 AC-17 tasks tomorrow (2), +2 (1), +4 (1): days in order, the empty day count 0, timed first", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await createTask(origin, auth, {
			title: "Call bank",
			dueDate: F,
			priority: 1,
		});
		await createTask(origin, auth, {
			title: "Dentist",
			dueDate: F,
			dueTime: "10:00",
		});
		await createTask(origin, auth, {
			title: "Pay rent",
			dueDate: "2030-06-05",
		});
		await createTask(origin, auth, {
			title: "Book flights",
			dueDate: "2030-06-07",
		});

		const reply = await getUpcoming(origin, auth, F, 7);

		expect(reply.from).toBe(F);
		expect(reply.days.map((day) => day.date)).toEqual([
			"2030-06-04",
			"2030-06-05",
			"2030-06-06",
			"2030-06-07",
			"2030-06-08",
			"2030-06-09",
			"2030-06-10",
		]);
		expect(reply.days.map((day) => titles(day))).toEqual([
			["Dentist", "Call bank"],
			["Pay rent"],
			[],
			["Book flights"],
			[],
			[],
			[],
		]);
		expect(reply.days.map((day) => day.count)).toEqual([2, 1, 0, 1, 0, 0, 0]);
		expect(reply.days[0]?.tasks[0]?.dueTime).toBe("10:00");
	});
});

test("REQ-004 AC-17 no overdue, today, completed, undated, subtask, deleted or archived-project task is listed", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const visible = await createTask(origin, auth, {
			title: "Visible",
			dueDate: F,
		});
		await createTask(origin, auth, { title: "Overdue", dueDate: "2030-05-31" });
		await createTask(origin, auth, { title: "Today", dueDate: D });
		const done = await createTask(origin, auth, { title: "Done", dueDate: F });
		await complete(origin, auth, done.id, D);
		await createTask(origin, auth, { title: "Undated" });
		const deleted = await createTask(origin, auth, {
			title: "Deleted",
			dueDate: F,
		});
		expect(
			(await send("DELETE", origin, `/tasks/${deleted.id}`, auth)).status,
		).toBe(204);
		const home = await expectJson<{ id: string }>(
			await send("POST", origin, "/projects", auth, { name: "Home" }),
			201,
		);
		await createTask(origin, auth, {
			title: "Home task",
			dueDate: F,
			projectId: home.id,
		});
		const old = await expectJson<{ id: string }>(
			await send("POST", origin, "/projects", auth, { name: "Old" }),
			201,
		);
		await createTask(origin, auth, {
			title: "Archived task",
			dueDate: F,
			projectId: old.id,
		});
		expect(
			(
				await send("PATCH", origin, `/projects/${old.id}`, auth, {
					archived: true,
				})
			).status,
		).toBe(200);
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date, parent_id) values (gen_random_uuid(), 'Sub', 4, $1::date, $2)",
			[F, visible.id],
		);

		const reply = await getUpcoming(origin, auth, F, 7);

		expect(titles(reply.days[0])).toEqual(["Visible", "Home task"]);
		expect(reply.days[0]?.count).toBe(2);
		for (const day of reply.days.slice(1)) {
			expect(day.tasks).toEqual([]);
			expect(day.count).toBe(0);
		}
		expect(reply.days[0]?.tasks[0]?.subtasks).toEqual({ done: 0, total: 1 });
		expect(reply.days[0]?.tasks[1]?.project?.name).toBe("Home");
	});
});

test("REQ-003 AC-13 a weekly task shows once; completing it lists the next occurrence on its date", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const weekly = await createTask(origin, auth, {
			title: "Weekly review",
			dueDate: F,
			recurrence: "FREQ=WEEKLY",
		});

		const before = await getUpcoming(origin, auth, F, 7);

		expect(before.days.flatMap((day) => titles(day))).toEqual([
			"Weekly review",
		]);
		expect(titles(before.days[0])).toEqual(["Weekly review"]);
		expect(before.days.map((day) => day.count)).toEqual([1, 0, 0, 0, 0, 0, 0]);

		const completed = await complete(origin, auth, weekly.id, D);
		expect(completed.nextOccurrence?.dueDate).toBe("2030-06-11");

		const after = await getUpcoming(origin, auth, F, 7);
		expect(after.days.map((day) => day.count)).toEqual([0, 0, 0, 0, 0, 0, 0]);

		const later = await getUpcoming(origin, auth, "2030-06-05", 7);
		expect(later.days[6]?.date).toBe("2030-06-11");
		expect(titles(later.days[6])).toEqual(["Weekly review"]);
		expect(later.days[6]?.count).toBe(1);
		expect(later.days[6]?.tasks[0]?.id).toBe(completed.nextOccurrence?.id);
		expect(later.days.slice(0, 6).map((day) => day.count)).toEqual([
			0, 0, 0, 0, 0, 0,
		]);
	});
});

test("REQ-004 a day with 201 tasks lists 200 and counts 201, and the 7-day reply decodes with decodeUpcoming", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const client = (await import(
			new URL("../../api-contract/dist/today.js", import.meta.url).href
		)) as UpcomingClient;
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, due_date) select gen_random_uuid(), 'Bulk ' || g, 4, $1::date from generate_series(1, 201) g",
			["2030-06-06"],
		);

		const reply = await getUpcoming(origin, auth, F, 7);

		expect(reply.days[2]?.tasks.length).toBe(200);
		expect(reply.days[2]?.count).toBe(201);
		const decoded = client.decodeUpcoming(reply, { from: F, days: 7 });
		expect(decoded).not.toBeNull();
		expect(decoded?.days[2]?.count).toBe(201);
		expect(decoded?.days[2]?.tasks.length).toBe(200);
	});
});

test("REQ-004 from 9999-12-27 days 5 answers 200; days 6 answers 400", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);

		const edge = await getUpcoming(origin, auth, "9999-12-27", 5);

		expect(edge.days.map((day) => day.date)).toEqual([
			"9999-12-27",
			"9999-12-28",
			"9999-12-29",
			"9999-12-30",
			"9999-12-31",
		]);
		expect(edge.days.map((day) => day.count)).toEqual([0, 0, 0, 0, 0]);

		const past = await fetchUpcoming(origin, auth, "9999-12-27", 6);
		expect(past.status).toBe(400);
		expect(await past.json()).toEqual({ error: "invalid_query" });

		const first = await getUpcoming(origin, auth, "0001-01-01", 7);
		expect(first.days).toHaveLength(7);
	});
});
