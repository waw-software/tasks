import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import type { ServerProcess } from "./support/server.ts";
import { withSetupServer } from "./support/setup.ts";

// The races hold a lock until both requests wait on it, 20 rounds per test.
test.describe.configure({ timeout: 180_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
test.use({ trace: "off", screenshot: "off", video: "off" });

interface Label {
	id: string;
	name: string;
	color: string;
}

interface LabelWithCount extends Label {
	openTasks: number;
	tasks: number;
}

interface ProjectRef {
	id: string;
	name: string;
	color: string;
}

interface Task {
	id: string;
	title: string;
	description: string | null;
	parentId: string | null;
	priority: number;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	completedAt: string | null;
	labels: Label[];
	subtasks: { done: number; total: number };
	project: ProjectRef | null;
	sectionId: string | null;
}

interface CompleteReply extends Task {
	nextOccurrence: Task | null;
}

interface TaskDetail extends Task {
	subtaskItems: {
		id: string;
		title: string;
		completedAt: string | null;
		createdAt: string;
	}[];
	nextDueDate: string | null;
	section: { id: string; name: string } | null;
}

interface Project {
	id: string;
	name: string;
	color: string;
	parentId: string | null;
	pinned: boolean;
	archivedAt: string | null;
	createdAt: string;
	openTasks: number;
}

interface Section {
	id: string;
	projectId: string;
	name: string;
	createdAt: string;
}

interface ProjectList {
	projects: Project[];
	counts: { inbox: number; today: number };
}

interface SectionPage {
	sections: Section[];
	next: string | null;
}

interface ProjectTasks {
	project: Project;
	sections: (Section & { tasks: number })[];
	tasks: Task[];
	count: number;
	completed: { tasks: Task[]; count: number };
}

interface InboxList {
	tasks: Task[];
	count: number;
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

type SchemaName =
	| "LabelSchema"
	| "LabelListSchema"
	| "TaskSchema"
	| "TaskDetailSchema"
	| "CompleteTaskReplySchema"
	| "ConflictSchema"
	| "TaskNotFoundSchema"
	| "TodayResponseSchema"
	| "ProjectSchema"
	| "ProjectListSchema"
	| "SectionSchema"
	| "SectionPageSchema"
	| "ProjectTasksSchema"
	| "InboxListSchema"
	| "CascadeCountsSchema";

interface Contract {
	/** The validation problems of `value` against the named schema: paths and messages only. */
	problems(name: SchemaName, value: unknown): string[];
}

let contractPromise: Promise<Contract> | undefined;

/**
 * Loads the built contract and typebox's Value from the contract package at runtime, so the
 * replies are checked against the real schemas without a dependency of this package.
 */
function loadContract(): Promise<Contract> {
	contractPromise ??= (async () => {
		const contractPackage = fileURLToPath(
			new URL("../../api-contract/package.json", import.meta.url),
		);
		const requireFromContract = createRequire(contractPackage);
		const { Value } = (await import(
			pathToFileURL(requireFromContract.resolve("typebox/value")).href
		)) as {
			Value: {
				Check(schema: unknown, value: unknown): boolean;
				Errors(
					schema: unknown,
					value: unknown,
				): { instancePath: string; message: string }[];
			};
		};
		const schemas = (await import(
			new URL("../../api-contract/dist/index.js", import.meta.url).href
		)) as Record<SchemaName, unknown>;
		return {
			problems(name, value) {
				const schema = schemas[name];
				if (Value.Check(schema, value)) return [];
				return Value.Errors(schema, value).map(
					(error) => `${name}${error.instancePath} ${error.message}`,
				);
			},
		};
	})();
	return contractPromise;
}

async function expectSchema(name: SchemaName, value: unknown): Promise<void> {
	const contract = await loadContract();
	expect(contract.problems(name, value)).toEqual([]);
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

function get(
	origin: string,
	path: string,
	headers: Record<string, string>,
): Promise<Response> {
	return fetch(`${origin}${path}`, { method: "GET", headers });
}

function patch(
	origin: string,
	path: string,
	headers: Record<string, string>,
	body: unknown,
): Promise<Response> {
	return fetch(`${origin}${path}`, {
		method: "PATCH",
		headers: { ...headers, "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

function del(
	origin: string,
	path: string,
	headers: Record<string, string>,
): Promise<Response> {
	return fetch(`${origin}${path}`, { method: "DELETE", headers });
}

/** Runs one statement on its own connection; seeds and checks only, never the behaviour under test. */
async function sql(
	databaseUrl: string,
	text: string,
	params: unknown[] = [],
): Promise<Record<string, unknown>[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		return (await client.query(text, params)).rows;
	} finally {
		await client.end();
	}
}

interface Api {
	origin: string;
	auth: Record<string, string>;
	databaseUrl: string;
	server: ServerProcess;
}

/** A fresh claimed server: its origin, the owner's headers, its database and its process. */
function withApi<T>(run: (api: Api) => Promise<T>): Promise<T> {
	return withSetupServer(async ({ origin, setupCode, databaseUrl, server }) => {
		const token = await claim(origin, setupCode);
		return run({
			origin,
			auth: { authorization: `Bearer ${token}` },
			databaseUrl,
			server,
		});
	});
}

function badRequest(message: string): unknown {
	return {
		statusCode: 400,
		code: "FST_ERR_VALIDATION",
		error: "Bad Request",
		message,
	};
}

async function expectBody<T>(
	name: SchemaName,
	response: Response,
	status: number,
): Promise<T> {
	expect(response.status).toBe(status);
	const body: unknown = await response.json();
	await expectSchema(name, body);
	return body as T;
}

function expectProject(
	response: Response,
	status: 200 | 201,
): Promise<Project> {
	return expectBody<Project>("ProjectSchema", response, status);
}

function expectSection(
	response: Response,
	status: 200 | 201,
): Promise<Section> {
	return expectBody<Section>("SectionSchema", response, status);
}

function expectTask(response: Response, status: number): Promise<Task> {
	return expectBody<Task>("TaskSchema", response, status);
}

function expectDetail(response: Response): Promise<TaskDetail> {
	return expectBody<TaskDetail>("TaskDetailSchema", response, 200);
}

function expectCompleted(response: Response): Promise<CompleteReply> {
	return expectBody<CompleteReply>("CompleteTaskReplySchema", response, 200);
}

async function expectNotFound(response: Response): Promise<void> {
	expect(response.status).toBe(404);
	const body: unknown = await response.json();
	await expectSchema("TaskNotFoundSchema", body);
	expect(body).toStrictEqual({ error: "not_found" });
}

async function expectConflict(
	response: Response,
	error: string,
): Promise<void> {
	expect(response.status).toBe(409);
	const body: unknown = await response.json();
	await expectSchema("ConflictSchema", body);
	expect(body).toStrictEqual({ error });
}

async function expectLabelList(response: Response): Promise<LabelWithCount[]> {
	expect(response.status).toBe(200);
	const body = (await response.json()) as { labels: LabelWithCount[] };
	await expectSchema("LabelListSchema", body);
	return body.labels;
}

function createProject(
	{ origin, auth }: Api,
	body: Record<string, unknown>,
): Promise<Project> {
	return post(origin, "/projects", auth, body).then((response) =>
		expectProject(response, 201),
	);
}

function createSection(
	{ origin, auth }: Api,
	projectId: string,
	name: string,
): Promise<Section> {
	return post(origin, "/sections", auth, { projectId, name }).then((response) =>
		expectSection(response, 201),
	);
}

function createTask(
	{ origin, auth }: Api,
	body: Record<string, unknown>,
): Promise<Task> {
	return post(origin, "/tasks", auth, body).then((response) =>
		expectTask(response, 201),
	);
}

function completeOn(
	{ origin, auth }: Api,
	id: string,
	date: string,
): Promise<Response> {
	return post(origin, `/tasks/${id}/complete`, auth, { date });
}

function archive(
	{ origin, auth }: Api,
	id: string,
	archived: boolean,
): Promise<Response> {
	return patch(origin, `/projects/${id}`, auth, { archived });
}

async function projectList(
	{ origin, auth }: Api,
	date: string,
): Promise<ProjectList> {
	return expectBody<ProjectList>(
		"ProjectListSchema",
		await get(origin, `/projects?date=${date}`, auth),
		200,
	);
}

async function today(
	{ origin, auth }: Api,
	date: string,
	tz: string,
): Promise<Today> {
	return expectBody<Today>(
		"TodayResponseSchema",
		await get(origin, `/today?date=${date}&tz=${encodeURIComponent(tz)}`, auth),
		200,
	);
}

/** Inserts a top-level task by SQL, like one a migration left behind (null project), and returns its id. */
async function seedTask(
	databaseUrl: string,
	title: string,
	dueDate: string | null,
): Promise<string> {
	const rows = await sql(
		databaseUrl,
		"insert into tasks (id, title, due_date) values (gen_random_uuid(), $1, $2::date) returning id",
		[title, dueDate],
	);
	return (rows[0] as { id: string }).id;
}

function titles(group: TodayGroup): string[] {
	return group.tasks.map((task) => task.title).sort();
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

function expectNoServerFault(server: ServerProcess): void {
	const output = server.output();
	expect(output.includes("40P01")).toBe(false);
	expect(output.includes("deadlock detected")).toBe(false);
	expect(output.includes('"statusCode":500')).toBe(false);
}

test("REQ-002 AC-06 migrated and new tasks without project are listed by GET /inbox", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		// A task inserted by SQL with a null project_id stands for a migrated one.
		await seedTask(databaseUrl, "Migrated", "2026-11-20");
		await createTask(api, { title: "New without date" });
		await createTask(api, { title: "New dated", dueDate: "2026-11-25" });
		const done = await createTask(api, { title: "Already done" });
		await expectCompleted(await completeOn(api, done.id, "2026-11-22"));
		const home = await createProject(api, { name: "Home" });
		await createTask(api, { title: "In Home", projectId: home.id });

		const inbox = await expectBody<InboxList>(
			"InboxListSchema",
			await get(origin, "/inbox", auth),
			200,
		);

		expect(inbox.tasks.map((task) => task.title)).toEqual([
			"Migrated",
			"New dated",
			"New without date",
		]);
		expect(inbox.count).toBe(3);
		expect(inbox.tasks.map((task) => task.project)).toEqual([null, null, null]);
		expect((await projectList(api, "2026-11-22")).counts.inbox).toBe(3);
	});
});

test("REQ-002 AC-07 a project with sections lists tasks with sectionId in T7 order", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const home = await createProject(api, { name: "Home" });
		const bills = await createSection(api, home.id, "Bills");
		const repairs = await createSection(api, home.id, "Repairs");
		const inHome = { projectId: home.id };

		// Created in this order, so created_at breaks the last tie.
		const a = await createTask(api, {
			...inHome,
			title: "A timed later day",
			dueDate: "2026-11-24",
			dueTime: "09:00",
			priority: 2,
			sectionId: bills.id,
		});
		const b = await createTask(api, {
			...inHome,
			title: "B all-day p3",
			dueDate: "2026-11-23",
			priority: 3,
			sectionId: repairs.id,
		});
		const c = await createTask(api, { ...inHome, title: "C no date" });
		const d = await createTask(api, {
			...inHome,
			title: "D timed",
			dueDate: "2026-11-23",
			dueTime: "08:00",
			priority: 1,
			sectionId: bills.id,
		});
		const e = await createTask(api, {
			...inHome,
			title: "E all-day p1",
			dueDate: "2026-11-23",
			priority: 1,
			sectionId: bills.id,
		});
		const f = await createTask(api, {
			...inHome,
			title: "F all-day p3 later",
			dueDate: "2026-11-23",
			priority: 3,
			sectionId: repairs.id,
		});

		const view = await expectBody<ProjectTasks>(
			"ProjectTasksSchema",
			await get(origin, `/projects/${home.id}/tasks`, auth),
			200,
		);

		// due_date asc nulls last, due_time asc nulls first, priority asc, created_at asc.
		expect(view.tasks.map((task) => task.id)).toEqual([
			e.id,
			b.id,
			f.id,
			d.id,
			a.id,
			c.id,
		]);
		expect(view.tasks.map((task) => task.sectionId)).toEqual([
			bills.id,
			repairs.id,
			repairs.id,
			bills.id,
			bills.id,
			null,
		]);
		expect(view.count).toBe(6);
		expect(view.sections.map((section) => section.name)).toEqual([
			"Bills",
			"Repairs",
		]);
		expect(view.project.id).toBe(home.id);
		expect(view.completed).toStrictEqual({ tasks: [], count: 0 });
	});
});

test("REQ-002 AC-12 Move moves subtasks", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const home = await createProject(api, { name: "Home" });
		const bills = await createSection(api, home.id, "Bills");
		const other = await createProject(api, { name: "Other" });
		const elsewhere = await createSection(api, other.id, "Elsewhere");
		const parent = await createTask(api, { title: "Pay bills" });
		const first = await createTask(api, {
			title: "Check meter",
			parentId: parent.id,
		});
		const second = await createTask(api, {
			title: "Transfer money",
			parentId: parent.id,
		});
		const ids = [parent.id, first.id, second.id];
		await createTask(api, { title: "Inbox 2" });
		await createTask(api, { title: "Inbox 3" });
		for (let i = 1; i <= 5; i += 1) {
			await createTask(api, { title: `Home ${i}`, projectId: home.id });
		}
		const homeCounts = async (): Promise<[number, number | undefined]> => {
			const list = await projectList(api, "2026-11-22");
			return [
				list.counts.inbox,
				list.projects.find((project) => project.id === home.id)?.openTasks,
			];
		};
		// Subtasks are not counted: Inbox 3 and Home 5 before the Move.
		expect(await homeCounts()).toEqual([3, 5]);

		const moved = await expectDetail(
			await patch(origin, `/tasks/${parent.id}?date=2026-11-22`, auth, {
				projectId: home.id,
				sectionId: bills.id,
			}),
		);
		expect(moved.project?.id).toBe(home.id);
		expect(moved.section).toStrictEqual({ id: bills.id, name: "Bills" });
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from tasks where id = any($1::uuid[]) and project_id = $2 and section_id = $3",
				[ids, home.id, bills.id],
			),
		).toEqual([{ n: 3 }]);
		expect(await homeCounts()).toEqual([2, 6]);

		const refused = await patch(
			origin,
			`/tasks/${parent.id}?date=2026-11-22`,
			auth,
			{ projectId: home.id, sectionId: elsewhere.id },
		);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toEqual(
			badRequest("body/sectionId must name a section of the project"),
		);

		const back = await expectDetail(
			await patch(origin, `/tasks/${parent.id}?date=2026-11-22`, auth, {
				projectId: null,
			}),
		);
		expect(back.project).toBeNull();
		expect(back.section).toBeNull();
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from tasks where id = any($1::uuid[]) and project_id is null and section_id is null",
				[ids],
			),
		).toEqual([{ n: 3 }]);
		expect(await homeCounts()).toEqual([3, 5]);
	});
});

test("REQ-002 AC-12 GET /sections pages 1,000 sections as 500 + 500 with next null on the second page", async () => {
	await withApi(async ({ origin, auth, databaseUrl }) => {
		await sql(
			databaseUrl,
			"insert into projects (id, name, color, position) select gen_random_uuid(), 'p'||g, 'red', g from generate_series(1,5) g",
		);
		await sql(
			databaseUrl,
			"insert into sections (id, project_id, name, position) select gen_random_uuid(), p.id, 's'||g, g from projects p, generate_series(1,200) g",
		);
		const ordered = (
			await sql(databaseUrl, "select id from sections order by id")
		).map((row) => (row as { id: string }).id);
		expect(ordered).toHaveLength(1000);

		const first = await expectBody<SectionPage>(
			"SectionPageSchema",
			await get(origin, "/sections", auth),
			200,
		);
		expect(first.sections.map((section) => section.id)).toEqual(
			ordered.slice(0, 500),
		);
		expect(first.next).toBe(ordered[499]);

		const second = await expectBody<SectionPage>(
			"SectionPageSchema",
			await get(origin, `/sections?after=${first.next}`, auth),
			200,
		);
		expect(second.sections.map((section) => section.id)).toEqual(
			ordered.slice(500),
		);
		expect(second.next).toBeNull();
	});
});

test("REQ-002 cascade counts", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const home = await createProject(api, { name: "Home" });
		await createSection(api, home.id, "Bills");
		await createSection(api, home.id, "Repairs");
		const old = await createProject(api, { name: "Old", parentId: home.id });
		await createSection(api, old.id, "Attic");
		const inHome = { projectId: home.id };

		const open = [
			await createTask(api, { ...inHome, title: "Open 1" }),
			await createTask(api, { ...inHome, title: "Open 2" }),
			await createTask(api, { ...inHome, title: "Open 3" }),
			await createTask(api, { ...inHome, title: "Open 4" }),
		];
		const finished = await createTask(api, { ...inHome, title: "Finished" });
		await expectCompleted(await completeOn(api, finished.id, "2026-11-22"));
		const subtasks = [
			await createTask(api, { title: "Sub 1", parentId: open[0]?.id }),
			await createTask(api, { title: "Sub 2", parentId: open[0]?.id }),
		];
		const removed = await createTask(api, { ...inHome, title: "Removed" });
		expect((await del(origin, `/tasks/${removed.id}`, auth)).status).toBe(204);
		const oldOpen = await createTask(api, {
			projectId: old.id,
			title: "Old open",
		});
		const oldDone = await createTask(api, {
			projectId: old.id,
			title: "Old done",
		});
		await expectCompleted(await completeOn(api, oldDone.id, "2026-11-22"));
		await expectProject(await archive(api, old.id, true), 200);

		const counts: unknown = await (
			await get(origin, `/projects/${home.id}/cascade`, auth)
		).json();
		await expectSchema("CascadeCountsSchema", counts);
		expect(counts).toStrictEqual({ tasks: 7, sections: 3, subProjects: 1 });

		expect((await del(origin, `/projects/${home.id}`, auth)).status).toBe(204);

		await expectNotFound(await get(origin, `/projects/${home.id}/tasks`, auth));
		await expectNotFound(await get(origin, `/projects/${old.id}/tasks`, auth));
		await expectNotFound(
			await get(origin, `/projects/${home.id}/cascade`, auth),
		);
		for (const task of [
			...open,
			finished,
			...subtasks,
			removed,
			oldOpen,
			oldDone,
		]) {
			await expectNotFound(await get(origin, `/tasks/${task.id}`, auth));
		}
	});
});

test("REQ-002 AC-07 section 'Bills' with 2 open tasks (one with a subtask), 1 completed and 1 deleted task reports tasks 3, and DELETE /sections/:id then removes exactly those 3 (GET /tasks/:id 404)", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const home = await createProject(api, { name: "Home" });
		const bills = await createSection(api, home.id, "Bills");
		const repairs = await createSection(api, home.id, "Repairs");
		const inBills = { projectId: home.id, sectionId: bills.id };
		const billsCount = async () =>
			(
				await expectBody<ProjectTasks>(
					"ProjectTasksSchema",
					await get(origin, `/projects/${home.id}/tasks`, auth),
					200,
				)
			).sections.find((s) => s.id === bills.id)?.tasks;

		const open = [
			await createTask(api, { ...inBills, title: "Open 1" }),
			await createTask(api, { ...inBills, title: "Open 2" }),
		];
		expect(await billsCount()).toBe(2);
		const subtask = await createTask(api, {
			title: "Sub 1",
			parentId: open[0]?.id,
		});
		expect(await billsCount()).toBe(2);
		const finished = await createTask(api, { ...inBills, title: "Finished" });
		expect(await billsCount()).toBe(3);
		await expectCompleted(await completeOn(api, finished.id, "2026-11-22"));
		expect(await billsCount()).toBe(3);
		const removed = await createTask(api, { ...inBills, title: "Removed" });
		expect(await billsCount()).toBe(4);
		expect((await del(origin, `/tasks/${removed.id}`, auth)).status).toBe(204);
		expect(await billsCount()).toBe(3);
		const elsewhere = await createTask(api, {
			projectId: home.id,
			sectionId: repairs.id,
			title: "In Repairs",
		});
		const loose = await createTask(api, {
			projectId: home.id,
			title: "No section",
		});

		const view = await expectBody<ProjectTasks>(
			"ProjectTasksSchema",
			await get(origin, `/projects/${home.id}/tasks`, auth),
			200,
		);
		expect(view.sections.map((s) => [s.name, s.tasks])).toEqual([
			["Bills", 3],
			["Repairs", 1],
		]);

		expect((await del(origin, `/sections/${bills.id}`, auth)).status).toBe(204);

		for (const task of [...open, finished, subtask]) {
			await expectNotFound(await get(origin, `/tasks/${task.id}`, auth));
		}
		await expectNotFound(await get(origin, `/tasks/${removed.id}`, auth));
		for (const task of [elsewhere, loose]) {
			expect((await get(origin, `/tasks/${task.id}`, auth)).status).toBe(200);
		}
	});
});

test("REQ-002 label tasks count", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const money = ["money"];
		const openTasks = [
			await createTask(api, { title: "Open 1", labels: money }),
			await createTask(api, { title: "Open 2", labels: money }),
			await createTask(api, { title: "Open 3", labels: money }),
		];
		const finished = await createTask(api, {
			title: "Finished",
			labels: money,
		});
		await expectCompleted(await completeOn(api, finished.id, "2026-11-22"));
		const subtask = await createTask(api, {
			title: "Sub",
			parentId: openTasks[0]?.id,
		});
		const shelf = await createProject(api, { name: "Shelf" });
		const shelved = await createTask(api, {
			title: "Shelved",
			labels: money,
			projectId: shelf.id,
		});
		await expectProject(await archive(api, shelf.id, true), 200);
		await sql(
			databaseUrl,
			"insert into task_labels (task_id, label_id) select $1, id from labels where name = 'money'",
			[subtask.id],
		);

		const labels = await expectLabelList(await get(origin, "/labels", auth));
		expect(labels).toEqual([
			{
				id: expect.any(String),
				name: "money",
				color: "green",
				openTasks: 3,
				tasks: 6,
			},
		]);
		const moneyId = labels[0]?.id ?? "";

		const renamed = await expectBody<Label>(
			"LabelSchema",
			await patch(origin, `/labels/${moneyId}`, auth, { name: "Money" }),
			200,
		);
		expect(renamed).toStrictEqual({
			id: moneyId,
			name: "Money",
			color: "green",
		});
		const calls = await expectBody<Label>(
			"LabelSchema",
			await post(origin, "/labels", auth, { name: "calls" }),
			201,
		);
		await expectConflict(
			await patch(origin, `/labels/${calls.id}`, auth, { name: "money" }),
			"name_taken",
		);
		const recoloured = await expectBody<Label>(
			"LabelSchema",
			await patch(origin, `/labels/${moneyId}`, auth, { color: "blue" }),
			200,
		);
		expect(recoloured).toStrictEqual({
			id: moneyId,
			name: "Money",
			color: "blue",
		});

		const removed = await del(origin, `/labels/${moneyId}`, auth);
		expect(removed.status).toBe(204);
		expect(await removed.text()).toBe("");
		for (const task of [...openTasks, finished, subtask, shelved]) {
			const detail = await expectDetail(
				await get(origin, `/tasks/${task.id}`, auth),
			);
			expect(detail.labels).toStrictEqual([]);
		}
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from labels where lower(name) = 'money'",
			),
		).toEqual([{ n: 0 }]);
	});
});

test("12 concurrent creates of Work/work give one project", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl, server } = api;

		const responses = await Promise.all(
			Array.from({ length: 12 }, (_, i) =>
				post(origin, "/projects", auth, {
					name: i % 2 === 0 ? "Work" : "work",
				}),
			),
		);

		const statuses = responses.map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(1);
		expect(statuses.filter((status) => status === 409)).toHaveLength(11);
		for (const response of responses) {
			if (response.status === 201) {
				await expectProject(response, 201);
			} else {
				await expectConflict(response, "name_taken");
			}
		}
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from projects where lower(name) = 'work' and deleted_at is null",
			),
		).toEqual([{ n: 1 }]);
		expectNoServerFault(server);
	});
});

test("12 concurrent creates at 499 projects give 500", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl, server } = api;
		await sql(
			databaseUrl,
			"insert into projects (id, name, color, position) select gen_random_uuid(), 'p'||g, 'red', g from generate_series(1,499) g",
		);

		const responses = await Promise.all(
			Array.from({ length: 12 }, (_, i) =>
				post(origin, "/projects", auth, { name: `new${i}` }),
			),
		);

		const statuses = responses.map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(1);
		expect(statuses.filter((status) => status === 409)).toHaveLength(11);
		for (const response of responses) {
			if (response.status === 201) {
				await expectProject(response, 201);
			} else {
				await expectConflict(response, "too_many_projects");
			}
		}
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from projects where deleted_at is null",
			),
		).toEqual([{ n: 500 }]);
		expectNoServerFault(server);
	});
});

test("12 concurrent section creates at 199 give 200", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl, server } = api;
		const home = await createProject(api, { name: "Home" });
		await sql(
			databaseUrl,
			"insert into sections (id, project_id, name, position) select gen_random_uuid(), $1, 's'||g, g from generate_series(1,199) g",
			[home.id],
		);

		const responses = await Promise.all(
			Array.from({ length: 12 }, (_, i) =>
				post(origin, "/sections", auth, {
					projectId: home.id,
					name: `new${i}`,
				}),
			),
		);

		const statuses = responses.map((response) => response.status);
		expect(statuses.filter((status) => status === 201)).toHaveLength(1);
		expect(statuses.filter((status) => status === 409)).toHaveLength(11);
		for (const response of responses) {
			if (response.status === 201) {
				await expectSection(response, 201);
			} else {
				await expectConflict(response, "too_many_sections");
			}
		}
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from sections where project_id = $1 and deleted_at is null",
				[home.id],
			),
		).toEqual([{ n: 200 }]);
		expectNoServerFault(server);
	});
});

test("archive hides tasks from every Today group, the progress, counts and label openTasks", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const zone = noonZone();
		const T = localDate(new Date(), zone);
		const yesterday = addDays(T, -1);
		const tomorrow = addDays(T, 1);
		const home = await createProject(api, { name: "Home" });
		const sub = await createProject(api, { name: "Sub", parentId: home.id });
		const urgent = ["urgent"];

		await createTask(api, {
			title: "Overdue",
			dueDate: yesterday,
			projectId: home.id,
			labels: urgent,
		});
		await createTask(api, { title: "Today", dueDate: T, projectId: home.id });
		const finished = await createTask(api, {
			title: "Done",
			dueDate: T,
			projectId: home.id,
		});
		await expectCompleted(await completeOn(api, finished.id, T));
		await createTask(api, {
			title: "Tomorrow",
			dueDate: tomorrow,
			projectId: home.id,
		});
		await createTask(api, {
			title: "Sub today",
			dueDate: T,
			projectId: sub.id,
			labels: urgent,
		});
		await createTask(api, { title: "Plain", dueDate: T, labels: urgent });

		const before = await today(api, T, zone);
		expect(titles(before.overdue)).toEqual(["Overdue"]);
		expect(titles(before.today)).toEqual(["Plain", "Sub today", "Today"]);
		expect(titles(before.completed)).toEqual(["Done"]);
		expect(titles(before.tomorrow)).toEqual(["Tomorrow"]);
		expect(before.progress).toEqual({ done: 1, total: 5, left: 4 });
		expect((await projectList(api, T)).counts).toEqual({ inbox: 1, today: 4 });
		const openBefore = await expectLabelList(
			await get(origin, "/labels", auth),
		);
		expect(openBefore.map((label) => [label.name, label.openTasks])).toEqual([
			["urgent", 3],
		]);

		const archived = await expectProject(
			await archive(api, home.id, true),
			200,
		);
		expect(archived.archivedAt).toEqual(expect.any(String));

		const hidden = await today(api, T, zone);
		expect(titles(hidden.overdue)).toEqual([]);
		expect(titles(hidden.today)).toEqual(["Plain"]);
		expect(titles(hidden.completed)).toEqual([]);
		expect(titles(hidden.tomorrow)).toEqual([]);
		expect(hidden.progress).toEqual({ done: 0, total: 1, left: 1 });
		expect((await projectList(api, T)).counts).toEqual({ inbox: 1, today: 1 });
		const openAfter = await expectLabelList(await get(origin, "/labels", auth));
		expect(openAfter.map((label) => [label.name, label.openTasks])).toEqual([
			["urgent", 1],
		]);

		await expectConflict(await archive(api, sub.id, false), "parent_archived");

		await expectProject(await archive(api, home.id, false), 200);
		const restored = await today(api, T, zone);
		expect(titles(restored.overdue)).toEqual(["Overdue"]);
		expect(titles(restored.today)).toEqual(["Plain", "Sub today", "Today"]);
		expect(titles(restored.completed)).toEqual(["Done"]);
		expect(titles(restored.tomorrow)).toEqual(["Tomorrow"]);
		expect(restored.progress).toEqual({ done: 1, total: 5, left: 4 });
		expect((await projectList(api, T)).counts).toEqual({ inbox: 1, today: 4 });
		const openRestored = await expectLabelList(
			await get(origin, "/labels", auth),
		);
		expect(openRestored.map((label) => [label.name, label.openTasks])).toEqual([
			["urgent", 3],
		]);
	});
});

test("REQ-003 AC-13 next occurrence copies project and section", async () => {
	await withApi(async (api) => {
		const { databaseUrl } = api;
		const home = await createProject(api, { name: "Home" });
		const bills = await createSection(api, home.id, "Bills");
		const rent = await createTask(api, {
			title: "Pay rent",
			dueDate: "2026-11-01",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			projectId: home.id,
			sectionId: bills.id,
		});
		await createTask(api, { title: "Check meter", parentId: rent.id });

		const completed = await expectCompleted(
			await completeOn(api, rent.id, "2026-11-22"),
		);

		const next = completed.nextOccurrence;
		if (next === null) throw new Error("no next occurrence");
		expect(next.project?.id).toBe(home.id);
		expect(next.sectionId).toBe(bills.id);
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from tasks where (id = $1 or parent_id = $1) and deleted_at is null and project_id = $2 and section_id = $3",
				[next.id, home.id, bills.id],
			),
		).toEqual([{ n: 2 }]);
	});
});

test("label rename keeps an untouched next occurrence untouched", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const rent = await createTask(api, {
			title: "Pay rent",
			dueDate: "2026-11-01",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			labels: ["money"],
		});
		const completed = await expectCompleted(
			await completeOn(api, rent.id, "2026-11-22"),
		);
		const next = completed.nextOccurrence;
		if (next === null) throw new Error("no next occurrence");
		const labels = await expectLabelList(await get(origin, "/labels", auth));
		const moneyId = labels[0]?.id ?? "";

		await expectBody<Label>(
			"LabelSchema",
			await patch(origin, `/labels/${moneyId}`, auth, { name: "Money" }),
			200,
		);
		const reopened = await expectCompleted(
			await post(origin, `/tasks/${rent.id}/uncomplete`, auth),
		);

		expect(reopened.completedAt).toBeNull();
		expect(reopened.nextOccurrence).toBeNull();
		await expectNotFound(await get(origin, `/tasks/${next.id}`, auth));
	});
});

test("a refused mixed PATCH with a new label name creates no label", async () => {
	await withApi(async ({ origin, auth, databaseUrl }) => {
		const archivedRows = await sql(
			databaseUrl,
			"insert into projects (id, name, color, archived_at) values (gen_random_uuid(), 'Shelf', 'red', now()) returning id",
		);
		const shelfId = (archivedRows[0] as { id: string }).id;
		const taskId = await seedTask(databaseUrl, "Original", null);

		const refused = await patch(origin, `/tasks/${taskId}`, auth, {
			title: "Changed",
			labels: ["brandnew"],
			projectId: shelfId,
		});

		expect(refused.status).toBe(400);
		expect(await refused.json()).toEqual(
			badRequest("body/projectId must name a live project"),
		);
		expect(
			await sql(
				databaseUrl,
				"select title, project_id from tasks where id = $1",
				[taskId],
			),
		).toEqual([{ title: "Original", project_id: null }]);
		expect(
			await sql(
				databaseUrl,
				"select count(*)::int as n from labels where lower(name) = 'brandnew'",
			),
		).toEqual([{ n: 0 }]);
	});
});

// LABELS_LOCK_KEY of apps/core-server/src/tasks/labels-store.ts.
const LABELS_LOCK_KEY = 72_026_207;
const ROUNDS = 20;

interface Barrier {
	client: Client;
	watcher: Client;
	pid: number;
}

/** A barrier client that holds the contended lock, and a watcher that sees who waits on it. */
async function withBarrier<T>(
	databaseUrl: string,
	run: (barrier: Barrier) => Promise<T>,
): Promise<T> {
	const client = new Client({ connectionString: databaseUrl });
	const watcher = new Client({ connectionString: databaseUrl });
	await client.connect();
	await watcher.connect();
	try {
		const { rows } = await client.query("select pg_backend_pid() as pid");
		return await run({
			client,
			watcher,
			pid: (rows[0] as { pid: number }).pid,
		});
	} finally {
		await client.end();
		await watcher.end();
	}
}

interface Lock {
	acquire(client: Client): Promise<unknown>;
	release(client: Client): Promise<unknown>;
}

/** The row of a project, `for update` inside a transaction that the release rolls back. */
function projectRowLock(id: string): Lock {
	return {
		async acquire(client) {
			await client.query("begin");
			await client.query("select id from projects where id = $1 for update", [
				id,
			]);
		},
		release: (client) => client.query("rollback"),
	};
}

/** The labels advisory lock, held until the release unlocks it. */
const labelsAdvisoryLock: Lock = {
	acquire: (client) =>
		client.query("select pg_advisory_lock($1)", [LABELS_LOCK_KEY]),
	release: (client) =>
		client.query("select pg_advisory_unlock($1)", [LABELS_LOCK_KEY]),
};

/**
 * Holds `lock`, sends both requests, polls until the two request backends are blocked by the
 * barrier, releases the lock and awaits both replies. A round in which the two requests did not
 * both reach the lock within 3 s fails, after the lock is released.
 *
 * The blocking chain is followed: with a row lock, the first waiter holds the tuple lock and
 * waits on the barrier's transaction, and the second waits on that tuple lock, so
 * `pg_blocking_pids` of the second names the first waiter, not the barrier.
 */
async function raceRound(
	barrier: Barrier,
	lock: Lock,
	startFirst: () => Promise<Response>,
	startSecond: () => Promise<Response>,
): Promise<{ first: Response; second: Response }> {
	await lock.acquire(barrier.client);
	const pending = [startFirst(), startSecond()] as const;
	let synced = false;
	try {
		const deadline = Date.now() + 3_000;
		for (;;) {
			const { rows } = await barrier.watcher.query(
				"with recursive chain(pid) as (select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid)) union select a.pid from pg_stat_activity a join chain c on c.pid = any(pg_blocking_pids(a.pid))) select count(*)::int as n from chain",
				[barrier.pid],
			);
			if ((rows[0] as { n: number }).n >= 2) {
				synced = true;
				break;
			}
			if (Date.now() > deadline) {
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
	} finally {
		await lock.release(barrier.client);
	}
	const [first, second] = await Promise.all(pending);
	expect(synced, "both requests reached the lock").toBe(true);
	return { first, second };
}

function recordRounds(counts: Record<string, number>): void {
	test.info().annotations.push({
		type: "rounds",
		description: Object.entries(counts)
			.map(([name, n]) => `${name}: ${n}`)
			.join("; "),
	});
}

/** No deadlock, no 500, and no live task in a deleted project or a deleted section. */
async function expectConsistent({
	databaseUrl,
	server,
}: Pick<Api, "databaseUrl" | "server">): Promise<void> {
	expect(
		await sql(
			databaseUrl,
			"select t.id from tasks t join projects p on p.id = t.project_id where t.deleted_at is null and p.deleted_at is not null union all select t.id from tasks t join sections s on s.id = t.section_id where t.deleted_at is null and s.deleted_at is not null",
		),
	).toEqual([]);
	expectNoServerFault(server);
}

function taskState(
	databaseUrl: string,
	id: string,
): Promise<Record<string, unknown>[]> {
	return sql(
		databaseUrl,
		"select title, project_id, section_id, deleted_at is not null as gone from tasks where id = $1",
		[id],
	);
}

test("delete project vs complete of its recurring task over 20 rounds leaves no live task in a deleted project and no deadlock", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const counts = {
			"complete first (200)": 0,
			"delete first (404)": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const project = await createProject(api, { name: `P${round}` });
				const task = await createTask(api, {
					title: `Stretch ${round}`,
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					projectId: project.id,
				});
				await createTask(api, { title: "Warm up", parentId: task.id });

				const raced = await raceRound(
					barrier,
					projectRowLock(project.id),
					() => completeOn(api, task.id, "2026-12-01"),
					() => del(origin, `/projects/${project.id}`, auth),
				);

				expect(raced.second.status).toBe(204);
				if (raced.first.status === 200) {
					counts["complete first (200)"] += 1;
					const reply = await expectCompleted(raced.first);
					expect(reply.nextOccurrence).not.toBeNull();
				} else {
					counts["delete first (404)"] += 1;
					await expectNotFound(raced.first);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

test("REQ-002 mixed PATCH {title, projectId:Q} vs delete of Q, 20 rounds: the outcomes of §3.22 (a), never 500, never a title change without the move", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const counts = {
			"PATCH first (200)": 0,
			"delete first (400)": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const source = await createProject(api, { name: `P${round}` });
				const target = await createProject(api, { name: `Q${round}` });
				const task = await createTask(api, {
					title: `Task ${round}`,
					projectId: source.id,
				});

				const raced = await raceRound(
					barrier,
					projectRowLock(target.id),
					() =>
						patch(origin, `/tasks/${task.id}`, auth, {
							title: "Renamed",
							projectId: target.id,
						}),
					() => del(origin, `/projects/${target.id}`, auth),
				);

				expect(raced.second.status).toBe(204);
				const state = await taskState(databaseUrl, task.id);
				if (raced.first.status === 200) {
					counts["PATCH first (200)"] += 1;
					await expectDetail(raced.first);
					expect(state).toEqual([
						{
							title: "Renamed",
							project_id: target.id,
							section_id: null,
							gone: true,
						},
					]);
					await expectNotFound(await get(origin, `/tasks/${task.id}`, auth));
				} else {
					counts["delete first (400)"] += 1;
					expect(raced.first.status).toBe(400);
					expect(await raced.first.json()).toEqual(
						badRequest("body/projectId must name a live project"),
					);
					expect(state).toEqual([
						{
							title: `Task ${round}`,
							project_id: source.id,
							section_id: null,
							gone: false,
						},
					]);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

test("REQ-002 mixed PATCH {title, projectId:Q} vs delete of the source P, 20 rounds: the outcomes of §3.22 (b)", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const counts = {
			"PATCH first (200)": 0,
			"delete first (404)": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const source = await createProject(api, { name: `P${round}` });
				const target = await createProject(api, { name: `Q${round}` });
				const task = await createTask(api, {
					title: `Task ${round}`,
					projectId: source.id,
				});

				const raced = await raceRound(
					barrier,
					projectRowLock(source.id),
					() =>
						patch(origin, `/tasks/${task.id}`, auth, {
							title: "Renamed",
							projectId: target.id,
						}),
					() => del(origin, `/projects/${source.id}`, auth),
				);

				expect(raced.second.status).toBe(204);
				const state = await taskState(databaseUrl, task.id);
				if (raced.first.status === 200) {
					counts["PATCH first (200)"] += 1;
					await expectDetail(raced.first);
					expect(state).toEqual([
						{
							title: "Renamed",
							project_id: target.id,
							section_id: null,
							gone: false,
						},
					]);
				} else {
					counts["delete first (404)"] += 1;
					await expectNotFound(raced.first);
					expect(state).toEqual([
						{
							title: `Task ${round}`,
							project_id: source.id,
							section_id: null,
							gone: true,
						},
					]);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

test("REQ-002 section delete vs POST /tasks and vs a Move into it, 20 rounds: the task is deleted with the section or the write is 400 'body/sectionId must name a section of the project'", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const refusal = badRequest(
			"body/sectionId must name a section of the project",
		);
		const counts = {
			"create first (201, deleted with section)": 0,
			"delete first on create (400)": 0,
			"Move first (200, deleted with section)": 0,
			"delete first on Move (400)": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const project = await createProject(api, { name: `C${round}` });
				const section = await createSection(api, project.id, "Bills");

				const created = await raceRound(
					barrier,
					projectRowLock(project.id),
					() => del(origin, `/sections/${section.id}`, auth),
					() =>
						post(origin, "/tasks", auth, {
							title: `New ${round}`,
							projectId: project.id,
							sectionId: section.id,
						}),
				);

				expect(created.first.status).toBe(204);
				if (created.second.status === 201) {
					counts["create first (201, deleted with section)"] += 1;
					const task = await expectTask(created.second, 201);
					expect(await taskState(databaseUrl, task.id)).toEqual([
						{
							title: `New ${round}`,
							project_id: project.id,
							section_id: section.id,
							gone: true,
						},
					]);
				} else {
					counts["delete first on create (400)"] += 1;
					expect(created.second.status).toBe(400);
					expect(await created.second.json()).toEqual(refusal);
					expect(
						await sql(
							databaseUrl,
							"select count(*)::int as n from tasks where title = $1",
							[`New ${round}`],
						),
					).toEqual([{ n: 0 }]);
				}
				const home = await createProject(api, { name: `M${round}` });
				const target = await createSection(api, home.id, "Bills");
				const task = await createTask(api, {
					title: `Move ${round}`,
					projectId: home.id,
				});

				const moved = await raceRound(
					barrier,
					projectRowLock(home.id),
					() => del(origin, `/sections/${target.id}`, auth),
					() =>
						patch(origin, `/tasks/${task.id}`, auth, {
							projectId: home.id,
							sectionId: target.id,
						}),
				);

				expect(moved.first.status).toBe(204);
				const state = await taskState(databaseUrl, task.id);
				if (moved.second.status === 200) {
					counts["Move first (200, deleted with section)"] += 1;
					await expectDetail(moved.second);
					expect(state).toEqual([
						{
							title: `Move ${round}`,
							project_id: home.id,
							section_id: target.id,
							gone: true,
						},
					]);
				} else {
					counts["delete first on Move (400)"] += 1;
					expect(moved.second.status).toBe(400);
					expect(await moved.second.json()).toEqual(refusal);
					expect(state).toEqual([
						{
							title: `Move ${round}`,
							project_id: home.id,
							section_id: null,
							gone: false,
						},
					]);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

test("REQ-002 label delete vs complete of a recurring task with the label, 20 rounds: 200 with or without the label on the next occurrence, never 500", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const counts = {
			"label kept on next": 0,
			"label gone from next": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const name = `lbl${round}`;
				const task = await createTask(api, {
					title: `Stretch ${round}`,
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					labels: [name],
				});
				const label = (
					await expectLabelList(await get(origin, "/labels", auth))
				).find((candidate) => candidate.name === name);
				if (label === undefined) throw new Error(`no label ${name}`);

				const raced = await raceRound(
					barrier,
					labelsAdvisoryLock,
					() => del(origin, `/labels/${label.id}`, auth),
					() => completeOn(api, task.id, "2026-12-01"),
				);

				expect(raced.first.status).toBe(204);
				const reply = await expectCompleted(raced.second);
				expect(reply.nextOccurrence).not.toBeNull();
				if (reply.nextOccurrence?.labels.length === 0) {
					counts["label gone from next"] += 1;
				} else {
					counts["label kept on next"] += 1;
					expect(reply.nextOccurrence?.labels).toEqual([
						{ id: label.id, name, color: expect.any(String) },
					]);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

test("REQ-003 AC-13 uncomplete of a completed recurring task vs delete of its project, 20 rounds: no deadlock and no 500", async () => {
	await withApi(async (api) => {
		const { origin, auth, databaseUrl } = api;
		const counts = {
			"uncomplete first (200)": 0,
			"delete first (404)": 0,
		};
		await withBarrier(databaseUrl, async (barrier) => {
			for (let round = 1; round <= ROUNDS; round += 1) {
				const project = await createProject(api, { name: `P${round}` });
				const task = await createTask(api, {
					title: `Stretch ${round}`,
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					projectId: project.id,
				});
				await createTask(api, { title: "Warm up", parentId: task.id });
				const completed = await expectCompleted(
					await completeOn(api, task.id, "2026-12-01"),
				);
				expect(completed.nextOccurrence).not.toBeNull();

				const raced = await raceRound(
					barrier,
					projectRowLock(project.id),
					() => post(origin, `/tasks/${task.id}/uncomplete`, auth),
					() => del(origin, `/projects/${project.id}`, auth),
				);

				expect(raced.second.status).toBe(204);
				if (raced.first.status === 200) {
					counts["uncomplete first (200)"] += 1;
					const reopened = await expectCompleted(raced.first);
					expect(reopened.completedAt).toBeNull();
				} else {
					counts["delete first (404)"] += 1;
					await expectNotFound(raced.first);
				}
			}
		});
		recordRounds(counts);
		await expectConsistent(api);
	});
});

interface ListClient {
	LIST_MAX_REPLY_BYTES: number;
	decodeProjectList(value: unknown): { projects: unknown[] } | null;
	decodeSectionPage(
		value: unknown,
	): { sections: unknown[]; next: string | null } | null;
}

/** `${n}` followed by "𝒜" (4 bytes in UTF-8, 2 UTF-16 units) up to exactly 120 code points. */
function paddedName(n: number): string {
	const digits = String(n);
	const name = digits + "𝒜".repeat(120 - digits.length);
	expect([...name]).toHaveLength(120);
	return name;
}

test("REQ-010 T23 bounds: 500 projects with distinct 120-character '𝒜'-padded names and 500 distinct '𝒜'-padded section names over three projects (200/200/100): GET /projects and one GET /sections page are under LIST_MAX_REPLY_BYTES and decode with the P7 decoders", async () => {
	await withApi(async (api) => {
		const { origin, auth } = api;
		const client = (await import(
			new URL("../../api-contract/dist/today.js", import.meta.url).href
		)) as ListClient;

		const projects: Project[] = [];
		for (let i = 1; i <= 500; i += 1) {
			projects.push(await createProject(api, { name: paddedName(i) }));
		}
		for (let i = 1; i <= 500; i += 1) {
			const owner = projects[i <= 200 ? 0 : i <= 400 ? 1 : 2];
			if (owner === undefined) throw new Error("no project");
			await createSection(api, owner.id, paddedName(i));
		}

		const listResponse = await get(origin, "/projects?date=2026-11-22", auth);
		expect(listResponse.status).toBe(200);
		const listText = await listResponse.text();
		expect(Buffer.byteLength(listText)).toBeLessThan(
			client.LIST_MAX_REPLY_BYTES,
		);
		const list = client.decodeProjectList(JSON.parse(listText));
		expect(list).not.toBeNull();
		expect(list?.projects).toHaveLength(500);

		const pageResponse = await get(origin, "/sections", auth);
		expect(pageResponse.status).toBe(200);
		const pageText = await pageResponse.text();
		expect(Buffer.byteLength(pageText)).toBeLessThan(
			client.LIST_MAX_REPLY_BYTES,
		);
		const page = client.decodeSectionPage(JSON.parse(pageText));
		expect(page).not.toBeNull();
		expect(page?.sections).toHaveLength(500);
		expect(page?.next).toBeNull();
	});
});
