import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { withSetupServer } from "./support/setup.ts";

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
const EVIL_ORIGIN = "http://evil.example";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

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
}

type SchemaName =
	| "LabelSchema"
	| "LabelListSchema"
	| "TaskSchema"
	| "TaskDetailSchema"
	| "CompleteTaskReplySchema"
	| "ConflictSchema"
	| "TaskNotFoundSchema"
	| "TodayResponseSchema";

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

async function queryRows(databaseUrl: string, sql: string): Promise<unknown[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		return (await client.query(sql)).rows;
	} finally {
		await client.end();
	}
}

/** Fills the labels table with 500 rows, the most a server holds. */
async function insert500Labels(databaseUrl: string): Promise<void> {
	await queryRows(
		databaseUrl,
		"insert into labels (id,name,color) select gen_random_uuid(), 'l'||g, 'green' from generate_series(1,500) g",
	);
}

async function expectLabel(
	response: Response,
	status: 200 | 201,
): Promise<Label> {
	expect(response.status).toBe(status);
	const label = (await response.json()) as Label;
	await expectSchema("LabelSchema", label);
	return label;
}

async function expectLabelList(response: Response): Promise<LabelWithCount[]> {
	expect(response.status).toBe(200);
	const body = (await response.json()) as { labels: LabelWithCount[] };
	await expectSchema("LabelListSchema", body);
	return body.labels;
}

async function expectTask(response: Response, status: number): Promise<Task> {
	expect(response.status).toBe(status);
	const task = (await response.json()) as Task;
	await expectSchema("TaskSchema", task);
	return task;
}

async function expectDetail(
	response: Response,
	status = 200,
): Promise<TaskDetail> {
	expect(response.status).toBe(status);
	const detail = (await response.json()) as TaskDetail;
	await expectSchema("TaskDetailSchema", detail);
	return detail;
}

async function expectCompleted(response: Response): Promise<CompleteReply> {
	expect(response.status).toBe(200);
	const reply = (await response.json()) as CompleteReply;
	await expectSchema("CompleteTaskReplySchema", reply);
	return reply;
}

async function expectNotFound(response: Response): Promise<void> {
	expect(response.status).toBe(404);
	const body: unknown = await response.json();
	await expectSchema("TaskNotFoundSchema", body);
	expect(body).toStrictEqual({ error: "not_found" });
}

/** Creates a task through the API and returns it. */
function createTask(
	origin: string,
	auth: Record<string, string>,
	body: Record<string, unknown>,
): Promise<Task> {
	return post(origin, "/tasks", auth, body).then((response) =>
		expectTask(response, 201),
	);
}

function detailOf(
	origin: string,
	auth: Record<string, string>,
	id: string,
): Promise<TaskDetail> {
	return get(origin, `/tasks/${id}?date=2026-11-22`, auth).then((response) =>
		expectDetail(response),
	);
}

const MONTHLY_RENT = {
	title: "Pay rent",
	description: "Landlord, flat 4",
	dueDate: "2026-11-01",
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	priority: 1,
	labels: ["money"],
} as const;

test("REQ-003 AC-13 complete a monthly task with subtasks and labels, see the next occurrence, uncheck removes it", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		const money = await expectLabel(
			await post(origin, "/labels", auth, { name: "money" }),
			201,
		);
		expect(money).toStrictEqual({
			id: expect.any(String),
			name: "money",
			color: "green",
		});

		const rent = await createTask(origin, auth, MONTHLY_RENT);
		const subtaskTitles = ["Check meter", "Transfer money", "Keep receipt"];
		for (const title of subtaskTitles) {
			await createTask(origin, auth, { title, parentId: rent.id });
		}

		const before = await detailOf(origin, auth, rent.id);
		expect(before.nextDueDate).toBe("2026-12-01");
		expect(before.subtasks).toStrictEqual({ done: 0, total: 3 });

		const completed = await expectCompleted(
			await post(origin, `/tasks/${rent.id}/complete`, auth, {
				date: "2026-11-22",
			}),
		);
		expect(completed.id).toBe(rent.id);
		expect(completed.completedAt).toMatch(ISO_TIMESTAMP);
		const next = completed.nextOccurrence;
		expect(next).toMatchObject({
			title: "Pay rent",
			description: "Landlord, flat 4",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			completedAt: null,
			parentId: null,
			labels: [money],
			subtasks: { done: 0, total: 3 },
		});
		if (next === null) throw new Error("no next occurrence");
		expect(next.id).not.toBe(rent.id);

		const nextDetail = await detailOf(origin, auth, next.id);
		expect(nextDetail.subtaskItems).toHaveLength(3);
		expect(nextDetail.subtaskItems.map((item) => item.completedAt)).toEqual([
			null,
			null,
			null,
		]);
		expect(nextDetail.subtaskItems.map((item) => item.title).sort()).toEqual(
			[...subtaskTitles].sort(),
		);

		expect(await expectLabelList(await get(origin, "/labels", auth))).toEqual([
			{ ...money, openTasks: 1, tasks: 1 },
		]);

		const reopened = await expectCompleted(
			await post(origin, `/tasks/${rent.id}/uncomplete`, auth),
		);
		expect(reopened.completedAt).toBeNull();
		expect(reopened.nextOccurrence).toBeNull();
		await expectNotFound(await get(origin, `/tasks/${next.id}`, auth));
		expect(await expectLabelList(await get(origin, "/labels", auth))).toEqual([
			{ ...money, openTasks: 1, tasks: 1 },
		]);
	});
});

test("REQ-002 labels and subtasks round trip", async () => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		const money = await expectLabel(
			await post(origin, "/labels", auth, { name: "money" }),
			201,
		);
		const plan = await createTask(origin, auth, { title: "Plan the move" });
		const first = await createTask(origin, auth, {
			title: "Pack books",
			parentId: plan.id,
		});
		const second = await createTask(origin, auth, {
			title: "Book a van",
			parentId: plan.id,
		});

		const labelled = await expectDetail(
			await patch(origin, `/tasks/${plan.id}?date=2026-11-22`, auth, {
				labels: ["Money", "home"],
			}),
		);
		expect(labelled.labels).toStrictEqual([
			{ id: expect.any(String), name: "home", color: "blue" },
			money,
		]);

		const cleared = await expectDetail(
			await patch(origin, `/tasks/${plan.id}?date=2026-11-22`, auth, {
				labels: [],
			}),
		);
		expect(cleared.labels).toStrictEqual([]);

		const renamed = await expectDetail(
			await patch(origin, `/tasks/${first.id}?date=2026-11-22`, auth, {
				title: "Pack all books",
			}),
		);
		expect(renamed.title).toBe("Pack all books");
		await expectCompleted(
			await post(origin, `/tasks/${second.id}/complete`, auth, {
				date: "2026-11-22",
			}),
		);
		const parent = await detailOf(origin, auth, plan.id);
		expect(parent.subtasks).toStrictEqual({ done: 1, total: 2 });
		expect(
			parent.subtaskItems
				.map((item) => [item.title, item.completedAt !== null])
				.sort(),
		).toEqual([
			["Book a van", true],
			["Pack all books", false],
		]);

		await expectDetail(
			await patch(origin, `/tasks/${plan.id}?date=2026-11-22`, auth, {
				labels: ["money"],
			}),
		);
		expect(await expectLabelList(await get(origin, "/labels", auth))).toEqual([
			{
				id: expect.any(String),
				name: "home",
				color: "blue",
				openTasks: 0,
				tasks: 0,
			},
			{ ...money, openTasks: 1, tasks: 1 },
		]);

		const deleted = await del(origin, `/tasks/${plan.id}`, auth);
		expect(deleted.status).toBe(204);
		expect(await deleted.text()).toBe("");
		await expectNotFound(await get(origin, `/tasks/${plan.id}`, auth));
		await expectNotFound(await get(origin, `/tasks/${first.id}`, auth));
		await expectNotFound(await get(origin, `/tasks/${second.id}`, auth));
		expect(await expectLabelList(await get(origin, "/labels", auth))).toEqual([
			{
				id: expect.any(String),
				name: "home",
				color: "blue",
				openTasks: 0,
				tasks: 0,
			},
			{ ...money, openTasks: 0, tasks: 0 },
		]);
	});
});

test("REQ-002 12 concurrent POST /labels of 'money' give one label; four new labels rotate green, blue, amber, violet", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		const responses = await Promise.all(
			Array.from({ length: 12 }, () =>
				post(origin, "/labels", auth, { name: "money" }),
			),
		);

		const statuses = responses.map((response) => response.status).sort();
		expect(statuses).toEqual([...Array(11).fill(200), 201]);
		const labels: Label[] = [];
		for (const response of responses) {
			labels.push(
				await expectLabel(response, response.status === 201 ? 201 : 200),
			);
		}
		expect(new Set(labels.map((label) => label.id)).size).toBe(1);
		expect(labels[0]).toStrictEqual({
			id: expect.any(String),
			name: "money",
			color: "green",
		});
		expect(
			await queryRows(
				databaseUrl,
				"select count(*)::int as n from labels where lower(name) = 'money'",
			),
		).toEqual([{ n: 1 }]);

		for (const [name, color] of [
			["Home", "blue"],
			["Work", "amber"],
			["Errands", "violet"],
		] as const) {
			expect(
				await expectLabel(await post(origin, "/labels", auth, { name }), 201),
			).toStrictEqual({ id: expect.any(String), name, color });
		}
	});
});

test("REQ-010 AC-36 every new reply validates against the contract schemas", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };

		// Each helper below checks the reply it reads against its schema (expectLabel,
		// expectLabelList, expectTask, expectDetail, expectCompleted, expectNotFound).
		const money = await expectLabel(
			await post(origin, "/labels", auth, { name: "money" }),
			201,
		);
		await expectLabel(
			await post(origin, "/labels", auth, { name: "Money" }),
			200,
		);
		const rent = await createTask(origin, auth, MONTHLY_RENT);
		await createTask(origin, auth, { title: "Check meter", parentId: rent.id });
		await detailOf(origin, auth, rent.id);
		await expectDetail(
			await patch(origin, `/tasks/${rent.id}?date=2026-11-22`, auth, {
				labels: ["money", "home"],
			}),
		);
		const completed = await expectCompleted(
			await post(origin, `/tasks/${rent.id}/complete`, auth, {
				date: "2026-11-22",
			}),
		);
		expect(completed.nextOccurrence).not.toBeNull();
		await expectCompleted(
			await post(origin, `/tasks/${rent.id}/uncomplete`, auth),
		);
		const labels = await expectLabelList(await get(origin, "/labels", auth));
		expect(labels.map((label) => label.name)).toEqual(["home", money.name]);

		const today = await get(origin, "/today?date=2026-11-22&tz=UTC", auth);
		expect(today.status).toBe(200);
		await expectSchema("TodayResponseSchema", await today.json());

		await expectNotFound(await get(origin, `/tasks/${MISSING_ID}`, auth));

		await insert500Labels(databaseUrl);
		const conflict = await post(origin, "/labels", auth, { name: "overflow" });
		expect(conflict.status).toBe(409);
		const conflictBody: unknown = await conflict.json();
		await expectSchema("ConflictSchema", conflictBody);
		expect(conflictBody).toStrictEqual({ error: "too_many_labels" });
	});
});

/** One refusal of the table: what is sent, and the status and body expected. */
interface Row {
	name: string;
	method: "GET" | "POST" | "PATCH" | "DELETE";
	path: string;
	headers?: Record<string, string>;
	json?: unknown;
	raw?: string;
	contentType?: string;
	status: number;
	body: unknown;
	prepare?: () => Promise<void>;
}

function badRequest(message: string): unknown {
	return {
		statusCode: 400,
		code: "FST_ERR_VALIDATION",
		error: "Bad Request",
		message,
	};
}

const ADDITIONAL = badRequest("body must NOT have additional properties");
const CSRF = { error: "csrf_forbidden" };
const UNAUTHORIZED = { error: "unauthorized" };
const NOT_FOUND = { error: "not_found" };
const INVALID_JSON = {
	statusCode: 400,
	code: "FST_ERR_CTP_INVALID_JSON_BODY",
	error: "Bad Request",
	message:
		"Body is not valid JSON but content-type is set to 'application/json'",
};
const TOO_LARGE = expect.objectContaining({
	statusCode: 413,
	code: "FST_ERR_CTP_BODY_TOO_LARGE",
});
const WRONG_MEDIA_TYPE = expect.objectContaining({
	statusCode: 415,
	code: "FST_ERR_CTP_INVALID_MEDIA_TYPE",
});

async function send(origin: string, row: Row): Promise<Response> {
	const headers: Record<string, string> = { ...row.headers };
	let body: string | undefined;
	if (row.raw !== undefined) {
		body = row.raw;
		headers["content-type"] = row.contentType ?? "application/json";
	} else if (row.json !== undefined) {
		body = JSON.stringify(row.json);
		headers["content-type"] = "application/json";
	}
	return fetch(
		`${origin}${row.path}`,
		body === undefined
			? { method: row.method, headers }
			: { method: row.method, headers, body },
	);
}

test("REQ-002 security table", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const auth = { authorization: `Bearer ${token}` };
		const session = await post(origin, "/session", { ...auth, origin });
		expect(session.status).toBe(201);
		const cookie = session.headers.getSetCookie()[0]?.split(";")[0] ?? "";
		expect(cookie.startsWith("waw_session=waw_ses_")).toBe(true);
		const crossOrigin = { cookie, origin: EVIL_ORIGIN };

		const parent = await createTask(origin, auth, { title: "Parent" });
		const subtask = await createTask(origin, auth, {
			title: "Child",
			parentId: parent.id,
		});
		const padded = `{"name":"money"}${" ".repeat(1_100 - 16)}`;

		const rows: Row[] = [
			{
				name: "GET /labels 401",
				method: "GET",
				path: "/labels",
				status: 401,
				body: UNAUTHORIZED,
			},
			{
				name: "POST /labels 401",
				method: "POST",
				path: "/labels",
				json: { name: "money" },
				status: 401,
				body: UNAUTHORIZED,
			},
			{
				name: "POST /labels 403 cookie with another Origin",
				method: "POST",
				path: "/labels",
				headers: crossOrigin,
				json: { name: "money" },
				status: 403,
				body: CSRF,
			},
			{
				name: "POST /labels 400 bad name",
				method: "POST",
				path: "/labels",
				json: { name: "a b" },
				status: 400,
				body: badRequest("body/name must be 1 to 64 letters, digits, _ or -"),
			},
			{
				name: "POST /labels 400 extra key",
				method: "POST",
				path: "/labels",
				json: { name: "money", extra: 1 },
				status: 400,
				body: ADDITIONAL,
			},
			{
				name: "POST /labels 400 malformed JSON",
				method: "POST",
				path: "/labels",
				raw: '{"name":',
				status: 400,
				body: INVALID_JSON,
			},
			{
				name: "POST /labels 413 above 1024 bytes without a credential",
				method: "POST",
				path: "/labels",
				raw: padded,
				status: 413,
				body: TOO_LARGE,
			},
			{
				name: "POST /labels 415 text/plain",
				method: "POST",
				path: "/labels",
				headers: auth,
				raw: "name=money",
				contentType: "text/plain",
				status: 415,
				body: WRONG_MEDIA_TYPE,
			},
			{
				name: "GET /tasks/:id 401",
				method: "GET",
				path: `/tasks/${MISSING_ID}`,
				status: 401,
				body: UNAUTHORIZED,
			},
			{
				name: "GET /tasks/:id 400 not an id",
				method: "GET",
				path: "/tasks/x",
				headers: auth,
				status: 400,
				body: expect.objectContaining({
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					message: expect.stringMatching(/^params\/id must /),
				}),
			},
			{
				name: "GET /tasks/:id 404",
				method: "GET",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				status: 404,
				body: NOT_FOUND,
			},
			{
				name: "PATCH /tasks/:id 401",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				json: { title: "x" },
				status: 401,
				body: UNAUTHORIZED,
			},
			{
				name: "PATCH /tasks/:id 403 cookie with another Origin",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				headers: crossOrigin,
				json: { title: "x" },
				status: 403,
				body: CSRF,
			},
			{
				name: "PATCH /tasks/:id 400 21 labels",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				json: { labels: Array.from({ length: 21 }, (_, i) => `label${i}`) },
				status: 400,
				body: badRequest("body/labels must NOT have more than 20 items"),
			},
			{
				name: "PATCH /tasks/:id 400 unknown key",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				json: { x: 1 },
				status: 400,
				body: ADDITIONAL,
			},
			{
				name: "PATCH /tasks/:id 404",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				json: { title: "x" },
				status: 404,
				body: NOT_FOUND,
			},
			{
				name: "PATCH /tasks/:id 413 above 65536 bytes without a credential",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				json: { description: "a".repeat(65_600) },
				status: 413,
				body: TOO_LARGE,
			},
			{
				name: "PATCH /tasks/:id 415 text/plain",
				method: "PATCH",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				raw: "title=x",
				contentType: "text/plain",
				status: 415,
				body: WRONG_MEDIA_TYPE,
			},
			{
				name: "DELETE /tasks/:id 401",
				method: "DELETE",
				path: `/tasks/${MISSING_ID}`,
				status: 401,
				body: UNAUTHORIZED,
			},
			{
				name: "DELETE /tasks/:id 403 cookie with another Origin",
				method: "DELETE",
				path: `/tasks/${MISSING_ID}`,
				headers: crossOrigin,
				status: 403,
				body: CSRF,
			},
			{
				name: "DELETE /tasks/:id 404",
				method: "DELETE",
				path: `/tasks/${MISSING_ID}`,
				headers: auth,
				status: 404,
				body: NOT_FOUND,
			},
			{
				name: "POST /tasks 400 parentId names a subtask",
				method: "POST",
				path: "/tasks",
				headers: auth,
				json: { title: "Grandchild", parentId: subtask.id },
				status: 400,
				body: badRequest("body/parentId must not name a subtask"),
			},
			{
				name: "POST /tasks/:id/complete 400 impossible date",
				method: "POST",
				path: `/tasks/${MISSING_ID}/complete`,
				headers: auth,
				json: { date: "2026-02-30" },
				status: 400,
				body: badRequest("body/date must be a real calendar date"),
			},
			{
				name: "POST /tasks/:id/complete 400 unknown key",
				method: "POST",
				path: `/tasks/${MISSING_ID}/complete`,
				headers: auth,
				json: { x: 1 },
				status: 400,
				body: ADDITIONAL,
			},
			{
				name: "POST /tasks/:id/complete 403 cookie without Origin",
				method: "POST",
				path: `/tasks/${MISSING_ID}/complete`,
				headers: { cookie },
				status: 403,
				body: CSRF,
			},
			{
				name: "POST /tasks/:id/complete 404",
				method: "POST",
				path: `/tasks/${MISSING_ID}/complete`,
				headers: auth,
				json: { date: "2026-11-22" },
				status: 404,
				body: NOT_FOUND,
			},
			{
				name: "POST /labels 409 at 500 labels",
				method: "POST",
				path: "/labels",
				headers: auth,
				json: { name: "overflow" },
				status: 409,
				body: { error: "too_many_labels" },
				prepare: () => insert500Labels(databaseUrl),
			},
			{
				name: "POST /labels 200 for an existing name at 500 labels",
				method: "POST",
				path: "/labels",
				headers: auth,
				json: { name: "L1" },
				status: 200,
				body: { id: expect.any(String), name: "l1", color: "green" },
			},
		];

		for (const row of rows) {
			await test.step(row.name, async () => {
				await row.prepare?.();
				const response = await send(origin, row);
				const text = await response.text();
				expect(response.status).toBe(row.status);
				expect(text === "" ? null : JSON.parse(text)).toEqual(row.body);
			});
		}
	});
});
