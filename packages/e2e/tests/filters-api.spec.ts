import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { withSetupServer } from "./support/setup.ts";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
test.use({ trace: "off", screenshot: "off", video: "off" });

// A Sunday. The server takes "today" from the body, not from its clock.
const D = "2026-11-22";

interface Task {
	id: string;
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	completedAt: string | null;
	parentId: string | null;
	labels: { id: string; name: string }[];
}

interface Completed extends Task {
	nextOccurrence: Task | null;
}

interface Search {
	open: { tasks: Task[]; count: number };
	completed: { tasks: Task[]; count: number } | null;
}

interface SearchClient {
	decodeSearch(value: unknown, preview: boolean): unknown;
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

async function createProject(
	origin: string,
	auth: Headers,
	body: { name: string; parentId?: string },
): Promise<{ id: string }> {
	return expectJson<{ id: string }>(
		await send("POST", origin, "/projects", auth, body),
		201,
	);
}

async function remove(
	origin: string,
	auth: Headers,
	path: string,
): Promise<void> {
	expect((await send("DELETE", origin, path, auth)).status).toBe(204);
}

async function search(
	origin: string,
	auth: Headers,
	conditions: Record<string, unknown>,
	date = D,
	preview?: boolean,
): Promise<Search> {
	const response = await send(
		"POST",
		origin,
		"/search",
		auth,
		preview === undefined
			? { conditions, date }
			: { conditions, date, preview },
	);
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("no-store");
	return (await response.json()) as Search;
}

const openTitles = (reply: Search): string[] =>
	reply.open.tasks.map((task) => task.title);

const completedTitles = (reply: Search): string[] =>
	(reply.completed?.tasks ?? []).map((task) => task.title);

async function loadClient(): Promise<SearchClient> {
	return (await import(
		new URL("../../api-contract/dist/today.js", import.meta.url).href
	)) as SearchClient;
}

async function seedRent(origin: string, auth: Headers): Promise<void> {
	await createTask(origin, auth, { title: "Pay rent" });
	await createTask(origin, auth, { title: "Renew the rental insurance" });
	await createTask(origin, auth, {
		title: "Call the bank",
		description: "about the rent",
	});
	const errands = await createTask(origin, auth, { title: "Errands" });
	await createTask(origin, auth, { title: "Rent a van", parentId: errands.id });
	const garage = await createTask(origin, auth, { title: "Garage" });
	const bike = await createTask(origin, auth, {
		title: "rent bike",
		parentId: garage.id,
	});
	await remove(origin, auth, `/tasks/${bike.id}`);
	await createTask(origin, auth, { title: "Café visit" });
	await createTask(origin, auth, { title: "Flat 50%" });
	await createTask(origin, auth, { title: "Copy C:\\data" });
}

interface Kinds {
	home: { id: string };
	work: { id: string };
	garden: { id: string };
	money: string;
}

async function seedKinds(origin: string, auth: Headers): Promise<Kinds> {
	const home = await createProject(origin, auth, { name: "Home" });
	const work = await createProject(origin, auth, { name: "Work" });
	const garden = await createProject(origin, auth, {
		name: "Garden",
		parentId: home.id,
	});
	await createTask(origin, auth, {
		title: "Home late",
		projectId: home.id,
		dueDate: "2026-11-20",
		priority: 2,
	});
	const homeToday = await createTask(origin, auth, {
		title: "Home today",
		projectId: home.id,
		dueDate: D,
		priority: 1,
		labels: ["money"],
	});
	await createTask(origin, auth, {
		title: "Garden job",
		projectId: garden.id,
		dueDate: D,
	});
	await createTask(origin, auth, {
		title: "Work week",
		projectId: work.id,
		dueDate: "2026-11-25",
		priority: 3,
		labels: ["money"],
	});
	await createTask(origin, auth, {
		title: "Work sunday",
		projectId: work.id,
		dueDate: "2026-11-29",
	});
	await createTask(origin, auth, {
		title: "Inbox next",
		dueDate: "2026-11-30",
	});
	await createTask(origin, auth, { title: "Inbox undated" });
	const old = await createTask(origin, auth, {
		title: "Inbox old done",
		dueDate: "2026-11-21",
	});
	await complete(origin, auth, old.id, D);
	await createTask(origin, auth, {
		title: "Inbox saturday",
		dueDate: "2026-11-21",
	});
	const money = homeToday.labels[0]?.id;
	expect(money).toBeDefined();
	return { home, work, garden, money: money as string };
}

test("REQ-004 AC-19 rent matches title, description and a live subtask but not a deleted subtask", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedRent(origin, auth);
		const rent = [
			"Pay rent",
			"Renew the rental insurance",
			"Call the bank",
			"Errands",
		];

		const reply = await search(origin, auth, { text: "rent" });

		expect(openTitles(reply)).toEqual(rent);
		expect(reply.open.count).toBe(4);
		expect(reply.completed).toEqual({ tasks: [], count: 0 });
		for (const task of reply.open.tasks) {
			expect(task.parentId).toBeNull();
		}
		expect(openTitles(await search(origin, auth, { text: "RENT" }))).toEqual(
			rent,
		);
		expect(openTitles(await search(origin, auth, { text: "  rent " }))).toEqual(
			rent,
		);
		const letter = await search(origin, auth, { text: "r" });
		expect(openTitles(letter)).toEqual([...rent, "Garage"]);
		expect(letter.open.count).toBe(5);
	});
});

test("REQ-004 AC-19 cafe finds Café", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedRent(origin, auth);

		expect(openTitles(await search(origin, auth, { text: "cafe" }))).toEqual([
			"Café visit",
		]);
		expect(openTitles(await search(origin, auth, { text: "CAFÉ" }))).toEqual([
			"Café visit",
		]);
	});
});

test("REQ-004 AC-19 every word must appear", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedRent(origin, auth);

		expect(
			openTitles(await search(origin, auth, { text: "rent pay" })),
		).toEqual(["Pay rent"]);
		expect(
			openTitles(await search(origin, auth, { text: "pay rent" })),
		).toEqual(["Pay rent"]);
		expect(
			openTitles(await search(origin, auth, { text: "errands van" })),
		).toEqual(["Errands"]);
		expect(
			openTitles(await search(origin, auth, { text: "rent bike" })),
		).toEqual([]);
	});
});

test("REQ-004 AC-19 50% and _ are literal", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedRent(origin, auth);

		expect(openTitles(await search(origin, auth, { text: "50%" }))).toEqual([
			"Flat 50%",
		]);
		expect(openTitles(await search(origin, auth, { text: "5_" }))).toEqual([]);
		expect(openTitles(await search(origin, auth, { text: "%" }))).toEqual([
			"Flat 50%",
		]);
		expect(openTitles(await search(origin, auth, { text: "C:\\" }))).toEqual([
			"Copy C:\\data",
		]);
	});
});

test("REQ-004 AC-19 a subtask row, a deleted task and the tasks of a deleted or an archived project are never listed", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const trip = await createTask(origin, auth, { title: "Plan trip" });
		await createTask(origin, auth, {
			title: "Plan the plan",
			parentId: trip.id,
		});
		const deleted = await createTask(origin, auth, { title: "Plan deleted" });
		await remove(origin, auth, `/tasks/${deleted.id}`);
		const old = await createProject(origin, auth, { name: "Old" });
		await createTask(origin, auth, { title: "Plan old", projectId: old.id });
		// The API delete also deletes the project's tasks; only the project is marked here.
		await runSql(
			databaseUrl,
			"update projects set deleted_at = now(), updated_at = now() where id = $1",
			[old.id],
		);
		const shelf = await createProject(origin, auth, { name: "Shelf" });
		await createTask(origin, auth, {
			title: "Plan shelf",
			projectId: shelf.id,
		});
		expect(
			(
				await send("PATCH", origin, `/projects/${shelf.id}`, auth, {
					archived: true,
				})
			).status,
		).toBe(200);

		const text = await search(origin, auth, { text: "plan" });
		const all = await search(origin, auth, {});

		expect(openTitles(text)).toEqual(["Plan trip"]);
		expect(text.open.count).toBe(1);
		expect(text.completed?.count).toBe(0);
		expect(openTitles(all)).toEqual(["Plan trip"]);
		expect(all.open.count).toBe(1);
		const inOld = await search(origin, auth, { project: old.id });
		expect(inOld.open.count).toBe(0);
		expect(inOld.completed?.count).toBe(0);
	});
});

test("REQ-003 REQ-004 AC-19 a recurring task is listed once", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const weekly = await createTask(origin, auth, {
			title: "Weekly review",
			dueDate: D,
			recurrence: "FREQ=WEEKLY",
		});

		const before = await search(origin, auth, { text: "weekly" });
		expect(before.open.count).toBe(1);

		const done = await complete(origin, auth, weekly.id, D);
		expect(done.nextOccurrence?.dueDate).toBe("2026-11-29");

		const after = await search(origin, auth, { text: "weekly" });
		expect(openTitles(after)).toEqual(["Weekly review"]);
		expect(after.open.tasks[0]?.id).toBe(done.nextOccurrence?.id);
		expect(after.open.count).toBe(1);
		expect(completedTitles(after)).toEqual(["Weekly review"]);
		expect(after.completed?.count).toBe(1);
	});
});

test("REQ-004 AC-19 open matches come in T7 order", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await createTask(origin, auth, { title: "Order undated p1", priority: 1 });
		await createTask(origin, auth, {
			title: "Order 24 Nov 10:00",
			dueDate: "2026-11-24",
			dueTime: "10:00",
		});
		await createTask(origin, auth, {
			title: "Order 24 Nov p4",
			dueDate: "2026-11-24",
		});
		await createTask(origin, auth, {
			title: "Order 24 Nov p1",
			dueDate: "2026-11-24",
			priority: 1,
		});
		await createTask(origin, auth, {
			title: "Order 23 Nov",
			dueDate: "2026-11-23",
		});

		const reply = await search(origin, auth, { text: "order" });

		expect(openTitles(reply)).toEqual([
			"Order 23 Nov",
			"Order 24 Nov p1",
			"Order 24 Nov p4",
			"Order 24 Nov 10:00",
			"Order undated p1",
		]);
	});
});

test("REQ-004 AC-19 completed matches come newest first", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const a = await createTask(origin, auth, { title: "Done A" });
		const b = await createTask(origin, auth, { title: "Done B" });
		const c = await createTask(origin, auth, { title: "Done C" });
		for (const task of [a, b, c]) {
			await complete(origin, auth, task.id, D);
		}
		const stamps: [Task, string][] = [
			[a, "2026-10-01T10:00:00Z"],
			[b, "2026-10-03T10:00:00Z"],
			[c, "2026-10-02T10:00:00Z"],
		];
		for (const [task, stamp] of stamps) {
			await runSql(
				databaseUrl,
				"update tasks set completed_at = $1::timestamptz where id = $2",
				[stamp, task.id],
			);
		}

		const reply = await search(origin, auth, { text: "done" });

		expect(completedTitles(reply)).toEqual(["Done B", "Done C", "Done A"]);
		expect(reply.completed?.tasks[2]?.completedAt).toBe(
			"2026-10-01T10:00:00.000Z",
		);
		expect(reply.open.count).toBe(0);
	});
});

test("REQ-004 AC-19 501 open matches list 500 and count 501, and the reply decodes", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const client = await loadClient();
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority) select gen_random_uuid(), 'Bulk ' || g, 4 from generate_series(1, 501) g",
			[],
		);

		const reply = await search(origin, auth, { text: "bulk" });

		expect(reply.open.tasks.length).toBe(500);
		expect(reply.open.count).toBe(501);
		expect(reply.completed?.count).toBe(0);
		expect(client.decodeSearch(reply, false)).not.toBeNull();
	});
});

test("REQ-004 AC-19 201 completed matches list 200 and count 201", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		const client = await loadClient();
		await runSql(
			databaseUrl,
			"insert into tasks (id, title, priority, completed_at) select gen_random_uuid(), 'Bulk ' || g, 4, timestamptz '2026-10-01T00:00:00Z' + g * interval '1 minute' from generate_series(1, 201) g",
			[],
		);

		const reply = await search(origin, auth, { text: "bulk" });

		expect(reply.completed?.tasks.length).toBe(200);
		expect(reply.completed?.count).toBe(201);
		expect(completedTitles(reply)[0]).toBe("Bulk 201");
		expect(completedTitles(reply)[199]).toBe("Bulk 2");
		expect(reply.open.count).toBe(0);
		expect(client.decodeSearch(reply, false)).not.toBeNull();
	});
});

test("REQ-004 AC-19 project Home lists only its own tasks, not its sub-project's; Inbox lists tasks without a project", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const { home, garden, money } = await seedKinds(origin, auth);

		expect(
			openTitles(await search(origin, auth, { project: home.id })),
		).toEqual(["Home late", "Home today"]);
		expect(
			openTitles(await search(origin, auth, { project: garden.id })),
		).toEqual(["Garden job"]);
		const inbox = await search(origin, auth, { project: "inbox" });
		expect(openTitles(inbox)).toEqual([
			"Inbox saturday",
			"Inbox next",
			"Inbox undated",
		]);
		expect(completedTitles(inbox)).toEqual(["Inbox old done"]);
		const wrong = await search(origin, auth, { project: money });
		expect(wrong.open.count).toBe(0);
		expect(wrong.completed?.count).toBe(0);
	});
});

test("REQ-004 AC-19 priority p1, p1-p2, p1-p3 and p4", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedKinds(origin, auth);

		expect(openTitles(await search(origin, auth, { priority: "p1" }))).toEqual([
			"Home today",
		]);
		expect(
			openTitles(await search(origin, auth, { priority: "p1-p2" })),
		).toEqual(["Home late", "Home today"]);
		expect(
			openTitles(await search(origin, auth, { priority: "p1-p3" })),
		).toEqual(["Home late", "Home today", "Work week"]);
		expect(openTitles(await search(origin, auth, { priority: "p4" }))).toEqual([
			"Inbox saturday",
			"Garden job",
			"Work sunday",
			"Inbox next",
			"Inbox undated",
		]);
	});
});

test("REQ-004 AC-19 label money lists the labelled tasks", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const { money } = await seedKinds(origin, auth);

		expect(openTitles(await search(origin, auth, { label: money }))).toEqual([
			"Home today",
			"Work week",
		]);
	});
});

test("REQ-004 AC-19 due Today, Overdue open only, and No date", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedKinds(origin, auth);

		expect(openTitles(await search(origin, auth, { due: "today" }))).toEqual([
			"Home today",
			"Garden job",
		]);
		const overdue = await search(origin, auth, { due: "overdue" });
		expect(openTitles(overdue)).toEqual(["Home late", "Inbox saturday"]);
		expect(overdue.completed?.count).toBe(0);
		expect(openTitles(await search(origin, auth, { due: "no-date" }))).toEqual([
			"Inbox undated",
		]);
	});
});

test("REQ-004 AC-19 This week on a Sunday and a Wednesday", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await seedKinds(origin, auth);

		expect(
			openTitles(await search(origin, auth, { due: "this-week" }, D)),
		).toEqual(["Home today", "Garden job", "Work week", "Work sunday"]);
		expect(
			openTitles(
				await search(origin, auth, { due: "this-week" }, "2026-11-25"),
			),
		).toEqual(["Work week", "Work sunday"]);
		const edge = await search(origin, auth, { due: "this-week" }, "9999-12-31");
		expect(edge.open.count).toBe(0);
	});
});

test("REQ-004 AC-19 conditions combine with AND", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const { home, money } = await seedKinds(origin, auth);

		expect(
			openTitles(
				await search(origin, auth, { project: home.id, due: "today" }),
			),
		).toEqual(["Home today"]);
		expect(
			openTitles(
				await search(origin, auth, {
					label: money,
					due: "this-week",
					priority: "p1-p3",
				}),
			),
		).toEqual(["Home today", "Work week"]);
		expect(
			openTitles(
				await search(origin, auth, { text: "work", project: home.id }),
			),
		).toEqual([]);
	});
});

test("REQ-006 AC-26 preview lists 3 and counts all", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const client = await loadClient();
		for (const n of [1, 2, 3, 4, 5]) {
			await createTask(origin, auth, { title: `Preview ${n}` });
		}
		const done = await createTask(origin, auth, { title: "Preview done" });
		await complete(origin, auth, done.id, D);

		const reply = await search(origin, auth, { text: "preview" }, D, true);

		expect(openTitles(reply)).toEqual(["Preview 1", "Preview 2", "Preview 3"]);
		expect(reply.open.count).toBe(5);
		expect(reply.completed).toBeNull();
		expect(client.decodeSearch(reply, true)).not.toBeNull();
	});
});

test("REQ-004 AC-19 an uppercase accented title is found on a C-collation column", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		await runSql(
			databaseUrl,
			'alter table tasks alter column title type text collate "C"',
			[],
		);
		await runSql(
			databaseUrl,
			'alter table tasks alter column description type text collate "C"',
			[],
		);
		await createTask(origin, auth, { title: "CAFÉ CORNER" });
		await createTask(origin, auth, {
			title: "Plain task",
			description: "ÉTÉ plans",
		});

		expect(openTitles(await search(origin, auth, { text: "cafe" }))).toEqual([
			"CAFÉ CORNER",
		]);
		expect(openTitles(await search(origin, auth, { text: "ete" }))).toEqual([
			"Plain task",
		]);
	});
});

interface FilterRef {
	state: string;
	id: string;
	name?: string;
	color?: string;
}

interface Filter {
	id: string;
	name: string;
	conditions: Record<string, unknown>;
	createdAt: string;
	project: FilterRef | null;
	label: FilterRef | null;
	count: number;
}

interface FilterTasks {
	filter: Filter;
	open: { tasks: Task[]; count: number };
	completed: { tasks: Task[]; count: number };
}

async function createFilter(
	origin: string,
	auth: Headers,
	name: string,
	conditions: Record<string, unknown>,
): Promise<Filter> {
	return expectJson<Filter>(
		await send("POST", origin, "/filters", auth, { name, conditions }),
		201,
	);
}

async function listFilters(
	origin: string,
	auth: Headers,
	date = D,
): Promise<Filter[]> {
	const response = await fetch(`${origin}/filters?date=${date}`, {
		headers: auth,
	});
	const body = await expectJson<{ filters: Filter[] }>(response, 200);
	return body.filters;
}

function patchFilter(
	origin: string,
	auth: Headers,
	id: string,
	body: Record<string, unknown>,
): Promise<Response> {
	return send("PATCH", origin, `/filters/${id}`, auth, body);
}

async function filterTasks(
	origin: string,
	auth: Headers,
	id: string,
	date = D,
): Promise<FilterTasks> {
	const response = await fetch(`${origin}/filters/${id}/tasks?date=${date}`, {
		headers: auth,
	});
	return expectJson<FilterTasks>(response, 200);
}

test("REQ-006 AC-26 the 201st filter is 409", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const auth = await claim(origin, setupCode);
		await runSql(
			databaseUrl,
			"insert into filters (id, name, conditions) select gen_random_uuid(), 'Seed ' || g, jsonb_build_object('priority', 'p1') from generate_series(1, 199) g",
			[],
		);

		const last = await send("POST", origin, "/filters", auth, {
			name: "Filter 200",
			conditions: { priority: "p1" },
		});
		expect(last.status).toBe(201);
		const over = await send("POST", origin, "/filters", auth, {
			name: "Filter 201",
			conditions: { priority: "p1" },
		});

		expect(over.status).toBe(409);
		expect(await over.json()).toEqual({ error: "too_many_filters" });
		expect((await listFilters(origin, auth)).length).toBe(200);
	});
});

test("two racing renames to the same name give one 200 and one 409", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const a = await createFilter(origin, auth, "Alpha", { priority: "p1" });
		const b = await createFilter(origin, auth, "Beta", { priority: "p1" });

		const replies = await Promise.all([
			patchFilter(origin, auth, a.id, { name: "Work" }),
			patchFilter(origin, auth, b.id, { name: "work" }),
		]);

		expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
		const loser = replies.find((reply) => reply.status === 409);
		expect(await loser?.json()).toEqual({ error: "name_taken" });
		const named = (await listFilters(origin, auth)).filter(
			(filter) => filter.name.toLowerCase() === "work",
		);
		expect(named.length).toBe(1);
	});
});

test("REQ-004 a filter of an archived project counts 0 and counts again after unarchive", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const project = await createProject(origin, auth, { name: "Home" });
		await createTask(origin, auth, {
			title: "Home task",
			projectId: project.id,
		});
		const filter = await createFilter(origin, auth, "Home filter", {
			project: project.id,
		});

		const live = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(live?.count).toBe(1);
		expect(live?.project?.state).toBe("live");

		expect(
			(
				await send("PATCH", origin, `/projects/${project.id}`, auth, {
					archived: true,
				})
			).status,
		).toBe(200);
		const archived = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(archived?.count).toBe(0);
		expect(archived?.project).toMatchObject({
			state: "archived",
			id: project.id,
			name: "Home",
		});
		expect(typeof archived?.project?.color).toBe("string");

		expect(
			(
				await send("PATCH", origin, `/projects/${project.id}`, auth, {
					archived: false,
				})
			).status,
		).toBe(200);
		const back = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(back?.count).toBe(1);
		expect(back?.project?.state).toBe("live");
	});
});

test("REQ-004 deleting the project a filter names (DELETE /projects/:id) leaves the filter with 0 open and 0 completed tasks in GET /filters/:id/tasks, count 0 in GET /filters, and project { state: deleted, id } in both replies", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const project = await createProject(origin, auth, { name: "Doomed" });
		await createTask(origin, auth, {
			title: "Open one",
			projectId: project.id,
		});
		const done = await createTask(origin, auth, {
			title: "Done one",
			projectId: project.id,
		});
		await complete(origin, auth, done.id, D);
		const filter = await createFilter(origin, auth, "Doomed filter", {
			project: project.id,
		});
		const before = await filterTasks(origin, auth, filter.id);
		expect(before.open.count).toBe(1);
		expect(before.completed.count).toBe(1);

		await remove(origin, auth, `/projects/${project.id}`);

		const listed = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(listed?.count).toBe(0);
		expect(listed?.project).toEqual({ state: "deleted", id: project.id });
		const reply = await filterTasks(origin, auth, filter.id);
		expect(reply.open).toEqual({ tasks: [], count: 0 });
		expect(reply.completed).toEqual({ tasks: [], count: 0 });
		expect(reply.filter.project).toEqual({ state: "deleted", id: project.id });
	});
});

test("a deleted label's filter counts 0 and reads Deleted", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		const task = await createTask(origin, auth, {
			title: "Pay",
			labels: ["money"],
		});
		const label = task.labels[0];
		expect(label).toBeDefined();
		const labelId = (label as { id: string }).id;
		const filter = await createFilter(origin, auth, "Money", {
			label: labelId,
		});
		const before = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(before?.count).toBe(1);

		await remove(origin, auth, `/labels/${labelId}`);

		const after = (await listFilters(origin, auth)).find(
			(item) => item.id === filter.id,
		);
		expect(after?.count).toBe(0);
		expect(after?.label).toEqual({ state: "deleted", id: labelId });
	});
});

test("REQ-006 AC-27 GET /filters/:id/tasks lists open and completed", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const auth = await claim(origin, setupCode);
		await createTask(origin, auth, { title: "Garden one" });
		await createTask(origin, auth, { title: "Garden two" });
		const done = await createTask(origin, auth, { title: "Garden done" });
		await complete(origin, auth, done.id, D);
		await createTask(origin, auth, { title: "Kitchen" });
		const filter = await createFilter(origin, auth, "Garden", {
			text: "garden",
		});

		const reply = await filterTasks(origin, auth, filter.id);

		expect(reply.open.tasks.map((task) => task.title)).toEqual([
			"Garden one",
			"Garden two",
		]);
		expect(reply.open.count).toBe(2);
		expect(reply.completed.tasks.map((task) => task.title)).toEqual([
			"Garden done",
		]);
		expect(reply.completed.count).toBe(1);
		expect(reply.filter).toEqual(filter);
	});
});
