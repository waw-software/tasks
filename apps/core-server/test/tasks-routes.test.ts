import { CreateLabelBodySchema, CreateTaskBodySchema } from "@waw/api-contract";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { loggerOptions } from "../src/auth/device-auth.js";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const taskId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const unknownId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const sessionToken = `waw_ses_${"A".repeat(43)}`;
const cookie = `waw_session=${sessionToken}`;
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const host = "127.0.0.1:3000";
const serverOrigin = "http://127.0.0.1:3000";
const CREATED = new Date("2026-11-29T10:00:00.000Z");
const COMPLETED = new Date("2026-11-29T11:00:00.000Z");
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const bearer = { authorization: `Bearer ${deviceToken}` };
const labelOne = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectHome = "1a2b3c4d-1111-4111-8111-aaaaaaaaaaaa";
const projectWork = "2a2b3c4d-2222-4222-8222-bbbbbbbbbbbb";
const projectArchived = "3a2b3c4d-3333-4333-8333-cccccccccccc";
const sectionBacklog = "4a2b3c4d-4444-4444-8444-dddddddddddd";
const sectionHome = "5a2b3c4d-5555-4555-8555-eeeeeeeeeeee";

/** Fastify's own validation error, which every route 400 of the task routes follows. */
const invalid = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

type Row = Record<string, unknown> & { completedAt: Date | null };

/** A database that knows one device token, records task writes and keeps one seeded task. */
function fakeDb() {
	const counts = { lookups: 0 };
	const inserted: Record<string, unknown>[] = [];
	const updates: Record<string, unknown>[] = [];
	let row: Row | undefined;
	const query = {
		from: () => query,
		where: () => query,
		limit: () => {
			counts.lookups += 1;
			// findDeviceToken calls .catch() on what limit() returns.
			return Promise.resolve([{ id: deviceId }]);
		},
	};
	// A write goes through db.transaction: the same recording writer is its transaction.
	const transaction = (fn: (tx: unknown) => unknown) => fn(writer);
	const writer = {
		transaction,
		select: () => query,
		insert: () => ({
			values: (values: Record<string, unknown>) => {
				inserted.push(values);
				return {
					returning: () =>
						Promise.resolve([
							{
								...values,
								completedAt: null,
								createdAt: CREATED,
								updatedAt: CREATED,
							},
						]),
				};
			},
		}),
		update: () => ({
			set: (values: Record<string, unknown>) => {
				updates.push(values);
				return {
					// The condition is not read: an unknown id is tested with nothing seeded.
					where: () => ({
						returning: () => {
							if (!row) return Promise.resolve([]);
							row.completedAt =
								values.completedAt === null
									? null
									: (row.completedAt ?? COMPLETED);
							return Promise.resolve([{ ...row }]);
						},
					}),
				};
			},
		}),
	};
	const seed = (id: string) => {
		row = {
			id,
			title: "Buy milk",
			priority: 4,
			dueDate: null,
			completedAt: null,
			createdAt: CREATED,
			updatedAt: CREATED,
		};
	};
	return {
		db: writer as unknown as AppDb,
		counts,
		inserted,
		updates,
		seed,
	};
}

type Statement = { text: string; params: unknown[] };
type TaskRows = Record<string, Record<string, unknown>>;

/** A task row in the schema column order, with driver values. */
function taskRow(overrides: Record<string, unknown> = {}) {
	return {
		id: taskId,
		title: "Buy milk",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-29T10:00:00.000Z",
		updatedAt: "2026-11-29T10:00:00.000Z",
		description: null,
		parentId: null,
		position: 0,
		deletedAt: null,
		nextOccurrenceId: null,
		recurrenceAnchor: null,
		projectId: null,
		sectionId: null,
		...overrides,
	};
}

/** A project row in the schema column order, with driver values. */
function projectRow(overrides: Record<string, unknown> = {}) {
	return {
		id: projectWork,
		name: "Work",
		color: "blue",
		parentId: null,
		position: 0,
		pinned: false,
		archivedAt: null,
		deletedAt: null,
		createdAt: "2026-11-29T09:00:00.000Z",
		updatedAt: "2026-11-29T09:00:00.000Z",
		...overrides,
	};
}

type SectionSeed = { id: string; projectId: string; name: string };

const camel = (column: string) =>
	column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** The value an update's `set` clause gives a column: a parameter, or SQL text such as `now()`. */
function applied(text: string, params: unknown[], current: unknown): unknown {
	const param = /^\$(\d+)$/.exec(text);
	if (param) {
		return params[Number(param[1]) - 1];
	}
	if (text === "null") {
		return null;
	}
	return text.startsWith("coalesce") ? (current ?? NOW) : NOW;
}

/** The first row of an insert as { column: value }; a `default` value is left out. */
function insertOf(statement: Statement) {
	const match = /^insert into "\w+" \((.*?)\) values \((.*?)\)/s.exec(
		statement.text,
	);
	const columns = (match?.[1] ?? "")
		.split(", ")
		.map((c) => c.replaceAll('"', ""));
	const values = (match?.[2] ?? "").split(", ");
	const result: Record<string, unknown> = {};
	columns.forEach((column, index) => {
		const text = (values[index] ?? "").trim();
		const param = /^\$(\d+)$/.exec(text);
		if (param) {
			result[camel(column)] = statement.params[Number(param[1]) - 1];
		}
	});
	return result;
}

/** Statements that write: none may be sent when a call is refused. */
function writes(statements: Statement[]) {
	return statements
		.map((s) => s.text)
		.filter((text) => /^(insert|update|delete)\b/.test(text));
}

const NOW = "2026-11-29T11:00:00.000Z";

/**
 * A real drizzle database over a fake pg client that knows one device token and a small world
 * of task rows: it answers selects by their text, applies updates to the rows and stores inserts.
 */
function completionDb(labelRows: Record<string, unknown>[] = []) {
	const counts = { lookups: 0 };
	const statements: Statement[] = [];
	const completions: ("set" | "clear")[] = [];
	const rows: TaskRows = {};
	const projectRows: Record<string, Record<string, unknown>> = {};
	const sectionRows: Record<string, SectionSeed> = {};
	// When set, the locked read of a task (`for update`) answers this project instead of the stored one.
	let lockedProject: string | null | undefined;
	let labelSelects = 0;
	const respond = ({ text, params }: Statement): Record<string, unknown>[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (/^select .*from "projects" inner join "tasks"/s.test(text)) {
			return Object.values(rows)
				.filter((row) => params.includes(row.id))
				.flatMap((row) => {
					const project = projectRows[String(row.projectId)];
					return project && !project.deletedAt
						? [
								{
									taskId: row.id,
									id: project.id,
									name: project.name,
									color: project.color,
								},
							]
						: [];
				});
		}
		// A task select holds a `from "projects"` subquery of its own: it is not a project read.
		if (/^select .*from "projects"/s.test(text) && !/from "tasks"/.test(text)) {
			return Object.values(projectRows)
				.filter((project) => params.includes(project.id) && !project.deletedAt)
				.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
		}
		if (/^select .*from "sections"/s.test(text) && !/from "tasks"/.test(text)) {
			const section = sectionRows[String(params[0])];
			if (/"project_id"/.test(text)) {
				return section && section.projectId === params[1]
					? [{ id: section.id }]
					: [];
			}
			return section ? [{ id: section.id, name: section.name }] : [];
		}
		if (/^select .*from "labels"/s.test(text)) {
			if (/count\(/.test(text)) {
				return [{ count: 0 }];
			}
			// The first look finds no label; the look after the insert finds `labelRows`.
			labelSelects += 1;
			return labelSelects === 1 ? [] : labelRows;
		}
		if (/^select .*from "tasks"/s.test(text)) {
			if (/group by|order by .*position|"parent_id" = \$1/s.test(text)) {
				return [];
			}
			const found = rows[String(params[0])];
			const live = !text.includes('"deleted_at" is null') || !found?.deletedAt;
			if (!found || !live) {
				return [];
			}
			return lockedProject !== undefined && /for update$/.test(text)
				? [{ ...found, projectId: lockedProject }]
				: [found];
		}
		if (/^insert into "tasks"/.test(text)) {
			const created = taskRow(insertOf({ text, params }));
			rows[String(created.id)] = created;
			return [created];
		}
		if (/^update "tasks"/.test(text)) {
			const found = rows[String(params.at(-1))];
			if (!found) {
				return [];
			}
			const clause = /^update "tasks" set (.*?)(?: where .*)?$/s.exec(
				text,
			)?.[1];
			for (const [, column, value] of (clause ?? "").matchAll(
				/"(\w+)" = ([^,]+?)(?:,|$)/g,
			)) {
				const key = camel(column ?? "");
				const resolved = applied((value ?? "").trim(), params, found[key]);
				if (key === "completedAt") {
					completions.push(resolved === null ? "clear" : "set");
				}
				found[key] = resolved;
			}
			return [{ ...found }];
		}
		return [];
	};
	const client = {
		query: async (
			config: { text: string; rowMode?: string },
			params: unknown[] = [],
		) => {
			const statement = { text: config.text, params };
			statements.push(statement);
			const result = respond(statement);
			return {
				rows:
					config.rowMode === "array"
						? result.map((r) => Object.values(r))
						: result,
				rowCount: result.length,
			};
		},
	};
	const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
	const seed = (id: string, overrides: Record<string, unknown> = {}) => {
		rows[id] = taskRow({ id, ...overrides });
	};
	const seedProject = (id: string, overrides: Record<string, unknown> = {}) => {
		projectRows[id] = projectRow({ id, ...overrides });
	};
	const seedSection = (id: string, projectId: string, name: string) => {
		sectionRows[id] = { id, projectId, name };
	};
	return {
		db,
		counts,
		statements,
		completions,
		seed,
		seedProject,
		seedSection,
		lockProject: (id: string | null) => {
			lockedProject = id;
		},
	};
}

describe("task write routes", () => {
	let server: FastifyInstance | undefined;

	beforeAll(warmApp, WARM_APP_TIMEOUT);

	afterEach(async () => {
		await server?.close();
		server = undefined;
	});

	async function start(db: AppDb): Promise<FastifyInstance> {
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		await server.register(app, { db });
		return server;
	}

	function post(
		target: FastifyInstance,
		url: string,
		headers: Record<string, string>,
		payload?: string | object | Buffer,
	) {
		return target.inject({
			method: "POST",
			url,
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
			...(payload === undefined ? {} : { payload }),
		});
	}

	function send(
		target: FastifyInstance,
		method: "GET" | "PATCH" | "DELETE",
		url: string,
		headers: Record<string, string>,
		payload?: string | object,
	) {
		return target.inject({
			method,
			url,
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
			...(payload === undefined ? {} : { payload }),
		});
	}

	/** The last row a create inserted into tasks, as { column: value } with camel-case keys. */
	function createdRow(statements: Statement[]) {
		const insert = statements
			.filter((s) => /^insert into "tasks"/.test(s.text))
			.at(-1);
		return insert ? insertOf(insert) : undefined;
	}

	it("REQ-004 POST /tasks 201 with priority 4 and dueDate null by default, title trimmed", async () => {
		const { db, inserted } = fakeDb();
		const target = await start(db);

		const res = await post(target, "/tasks", bearer, {
			title: "  Buy milk  ",
		});

		expect(res.statusCode).toBe(201);
		expect(res.json()).toEqual({
			id: expect.stringMatching(uuid),
			title: "Buy milk",
			priority: 4,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(inserted[0]).toEqual({
			id: expect.stringMatching(uuid),
			title: "Buy milk",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: 4,
			description: null,
			parentId: null,
			recurrenceAnchor: null,
		});

		const planned = await post(target, "/tasks", bearer, {
			title: "Plan",
			dueDate: "2026-12-01",
			priority: 1,
		});

		expect(planned.statusCode).toBe(201);
		expect(planned.json()).toMatchObject({
			dueDate: "2026-12-01",
			priority: 1,
		});

		const longest = await post(target, "/tasks", bearer, {
			title: "a".repeat(500),
		});

		expect(longest.statusCode).toBe(201);

		const emoji = await post(target, "/tasks", bearer, {
			title: "😀".repeat(500),
		});

		expect(emoji.statusCode).toBe(201);
		expect(emoji.json().title).toBe("😀".repeat(500));

		const padded = await post(target, "/tasks", bearer, {
			title: `  ${"a".repeat(500)}  `,
		});

		expect(padded.statusCode).toBe(201);
		expect(padded.json().title).toBe("a".repeat(500));
	});

	it.each([
		["empty title", { title: "" }],
		["blank title", { title: "   " }],
		["501 characters", { title: "a".repeat(501) }],
		["a title with \\u0007", { title: "a\u0007b" }],
		["a title with \\n", { title: "a\nb" }],
		["priority 0", { title: "x", priority: 0 }],
		["priority 5", { title: "x", priority: 5 }],
		["priority 1.5", { title: "x", priority: 1.5 }],
		["dueDate 2026-02-30", { title: "x", dueDate: "2026-02-30" }],
		["dueDate 2026-1-1", { title: "x", dueDate: "2026-1-1" }],
		["dueDate 0000-01-01", { title: "x", dueDate: "0000-01-01" }],
		["title 123", { title: 123 }],
		["priority true", { title: "x", priority: true }],
		['priority "2"', { title: "x", priority: "2" }],
		["dueDate 20261201", { title: "x", dueDate: 20261201 }],
		["a title with a lone surrogate", { title: "a\uD800b" }],
		["502 characters trimmed to 501", { title: ` ${"a".repeat(501)} ` }],
	])(
		"REQ-004 POST /tasks rejects an invalid body with 400: %s",
		async (_name, body) => {
			const { db, inserted } = fakeDb();

			const res = await post(await start(db), "/tasks", bearer, body);

			expect(res.statusCode).toBe(400);
			expect(res.json().statusCode).toBe(400);
			expect(res.json().error).toBe("Bad Request");
			expect(inserted).toHaveLength(0);
		},
	);

	/** A JSON body whose title holds these raw bytes: a JS string cannot carry them. */
	function titleWithBytes(bytes: number[]): Buffer {
		return Buffer.concat([
			Buffer.from('{"title":"Buy '),
			Buffer.from(bytes),
			Buffer.from(' milk"}'),
		]);
	}

	it.each<[string, number[], string]>([
		["a lone 0xFF", [0xff], "application/json"],
		["an overlong C0 80", [0xc0, 0x80], "application/json"],
		["a CESU-8 surrogate ED A0 80", [0xed, 0xa0, 0x80], "application/json"],
		["0xE9 declared latin1", [0xe9], "application/json; charset=latin1"],
	])(
		"REQ-004 #84 POST /tasks 400 FST_ERR_CTP_INVALID_JSON_BODY for invalid UTF-8: %s",
		async (_name, bytes, contentType) => {
			const { db, counts, inserted } = fakeDb();

			const res = await post(
				await start(db),
				"/tasks",
				{ ...bearer, "content-type": contentType },
				titleWithBytes(bytes),
			);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual({
				statusCode: 400,
				code: "FST_ERR_CTP_INVALID_JSON_BODY",
				error: "Bad Request",
				message:
					"Body is not valid JSON but content-type is set to 'application/json'",
			});
			expect(inserted).toEqual([]);
			// The parser answers before the preHandler that authenticates.
			expect(counts.lookups).toBe(0);
		},
	);

	it("REQ-004 #84 POST /tasks refuses only invalid UTF-8: a replaced byte is refused, valid text is stored unchanged", async () => {
		const { db, inserted } = fakeDb();
		const target = await start(db);
		const json = { ...bearer, "content-type": "application/json" };

		const refused = await post(target, "/tasks", json, titleWithBytes([0xff]));

		expect(refused.statusCode).toBe(400);
		expect(refused.json()).toStrictEqual({
			statusCode: 400,
			code: "FST_ERR_CTP_INVALID_JSON_BODY",
			error: "Bad Request",
			message:
				"Body is not valid JSON but content-type is set to 'application/json'",
		});
		expect(inserted).toEqual([]);

		for (const [title, headers] of [
			["Купити молоко 😀", json],
			["a\u{FFFD}b", json],
			// The charset is ignored: the body is read as UTF-8.
			[
				"Купити",
				{ ...bearer, "content-type": "application/json; charset=latin1" },
			],
		] as const) {
			const before = inserted.length;

			const res = await post(
				target,
				"/tasks",
				headers,
				Buffer.from(JSON.stringify({ title })),
			);

			expect(res.statusCode, title).toBe(201);
			expect(inserted).toHaveLength(before + 1);
			expect(inserted.at(-1)?.title, title).toBe(title);
		}
	});

	it("REQ-004 POST /tasks does not store completedAt or id sent in the body", async () => {
		const { db, inserted } = fakeDb();
		const sentId = "11111111-1111-4111-8111-111111111111";

		const res = await post(await start(db), "/tasks", bearer, {
			title: "x",
			id: sentId,
			completedAt: "2020-01-01T00:00:00.000Z",
		});

		expect(res.statusCode).toBe(201);
		expect(Object.keys(inserted[0] ?? {}).sort()).toEqual([
			"description",
			"dueDate",
			"dueTime",
			"id",
			"parentId",
			"priority",
			"recurrence",
			"recurrenceAnchor",
			"title",
		]);
		expect(inserted[0]?.id).not.toBe(sentId);
		expect(res.json().id).not.toBe(sentId);
		expect(res.json().completedAt).toBeNull();
	});

	it("REQ-004 a 60 KB body is 201, 65 KB+ is 413", async () => {
		const { db, counts, inserted, updates } = fakeDb();
		const target = await start(db);
		const headers = { ...bearer, "content-type": "application/json" };
		// 10,000 é written as é escapes: 60 KB on the wire, 10,000 characters decoded.
		const escaped = `{"title":"Long","description":"${"\\u00e9".repeat(10_000)}"}`;
		const oversized = `{"title":"Long","description":"${"a".repeat(65_536)}"}`;

		expect(Buffer.byteLength(escaped)).toBeGreaterThan(60_000);
		expect(Buffer.byteLength(escaped)).toBeLessThan(65_536);
		expect(Buffer.byteLength(oversized)).toBeGreaterThan(65_536);

		const accepted = await post(target, "/tasks", headers, escaped);

		expect(accepted.statusCode).toBe(201);
		expect(accepted.json().description).toBe("é".repeat(10_000));
		expect(inserted[0]?.description).toBe("é".repeat(10_000));
		const lookups = counts.lookups;

		const create = await post(target, "/tasks", headers, oversized);

		expect(create.statusCode).toBe(413);
		for (const action of ["complete", "uncomplete"]) {
			const res = await post(
				target,
				`/tasks/${taskId}/${action}`,
				headers,
				JSON.stringify({ pad: "a".repeat(1490) }),
			);

			expect(res.statusCode, action).toBe(413);
		}
		// The refused bodies reach neither the token lookup nor the store.
		expect(counts.lookups).toBe(lookups);
		expect(inserted).toHaveLength(1);
		expect(updates).toEqual([]);
	});

	it("REQ-004 complete then complete again keeps the first completedAt; uncomplete twice is 200", async () => {
		const { db, completions, seed } = completionDb();
		seed(taskId);
		const target = await start(db);

		for (const [action, completedAt] of [
			["complete", "2026-11-29T11:00:00.000Z"],
			["complete", "2026-11-29T11:00:00.000Z"],
			["uncomplete", null],
			["uncomplete", null],
		] as const) {
			const res = await post(target, `/tasks/${taskId}/${action}`, bearer);

			expect(res.statusCode, action).toBe(200);
			expect(res.json().completedAt, action).toBe(completedAt);
			expect(res.json().nextOccurrence, action).toBeNull();
		}
		// Only the first complete sets and only the first uncomplete clears the time.
		expect(completions).toEqual(["set", "clear"]);
	});

	it("REQ-004 unknown id 404, 'abc' 400", async () => {
		const { db, counts, statements } = completionDb();
		const target = await start(db);

		for (const action of ["complete", "uncomplete"]) {
			const res = await post(target, `/tasks/${unknownId}/${action}`, bearer);

			expect(res.statusCode, action).toBe(404);
			expect(res.json(), action).toEqual({ error: "not_found" });
		}
		const before = counts.lookups;
		for (const action of ["complete", "uncomplete"]) {
			const res = await post(target, `/tasks/abc/${action}`, bearer);

			expect(res.statusCode, action).toBe(400);
			expect(res.json().statusCode, action).toBe(400);
			expect(res.json().error, action).toBe("Bad Request");
		}
		expect(counts.lookups).toBe(before);
		expect(writes(statements)).toEqual([]);
	});

	it.each([
		["POST /tasks", "/tasks", { title: "x" }, 201],
		["POST /tasks/:id/complete", `/tasks/${taskId}/complete`, undefined, 200],
		[
			"POST /tasks/:id/uncomplete",
			`/tasks/${taskId}/uncomplete`,
			undefined,
			200,
		],
	])(
		"REQ-007 %s accepts a device token or the session cookie with the server Origin only",
		async (_name, url, body, status) => {
			const created = fakeDb();
			const completing = completionDb();
			completing.seed(taskId);
			const { db, counts } = url === "/tasks" ? created : completing;
			const target = await start(db);
			const send = async (headers: Record<string, string>) => {
				const res = await post(target, url, headers, body);
				expect(res.headers["cache-control"]).toBe("no-store");
				return res;
			};

			const anonymous = await send({});

			expect(anonymous.statusCode).toBe(401);
			expect(anonymous.json()).toEqual({ error: "unauthorized" });
			expect(anonymous.headers["www-authenticate"]).toBe("Bearer");

			const sessionAsBearer = await send({
				authorization: `Bearer ${sessionToken}`,
			});

			expect(sessionAsBearer.statusCode).toBe(401);

			for (const [headers, error] of [
				[{ cookie }, "csrf_forbidden"],
				[{ cookie, origin: "http://127.0.0.1:3001" }, "csrf_forbidden"],
				[
					{
						cookie,
						host: "tasks.example.com",
						origin: "http://tasks.example.com",
					},
					"https_required",
				],
			] as [Record<string, string>, string][]) {
				const res = await send(headers);

				expect(res.statusCode, error).toBe(403);
				expect(res.json()).toEqual({ error });
			}
			expect(counts.lookups).toBe(0);

			const byCookie = await send({ cookie, origin: serverOrigin });

			expect(byCookie.statusCode).toBe(status);
			expect(byCookie.headers["set-cookie"]).toBeUndefined();

			const byDeviceToken = await send(bearer);

			expect(byDeviceToken.statusCode).toBe(status);
		},
	);

	it("REQ-007 a task title and the session cookie never reach the log", async () => {
		let log = "";
		server = Fastify({
			logger: {
				...loggerOptions,
				stream: {
					write: (line: string) => {
						log += line;
					},
				},
			},
		});
		await server.register(app, { db: fakeDb().db });

		const res = await post(
			server,
			"/tasks",
			{ cookie, origin: serverOrigin },
			{ title: "Secret plan" },
		);

		expect(res.statusCode).toBe(201);
		expect(log).toContain("/tasks");
		expect(log).not.toContain("Secret plan");
		expect(log).not.toContain(sessionToken);
		expect(log).not.toContain("waw_session=");
	});

	// The same titles and verdicts are in packages/api-contract/test/task-title.test.ts,
	// with each error written as the route's message.
	it.each([
		[
			"500 code points with spaces around",
			`  ${"a".repeat(500)}  `,
			{ ok: true, title: "a".repeat(500) },
		],
		[
			"499 ASCII and one emoji",
			`${"a".repeat(499)}😀`,
			{ ok: true, title: `${"a".repeat(499)}😀` },
		],
		[
			"500 emoji with 50 spaces on each side",
			`${" ".repeat(50)}${"😀".repeat(500)}${" ".repeat(50)}`,
			{ ok: true, title: "😀".repeat(500) },
		],
		[
			"501 code points",
			"a".repeat(501),
			{
				ok: false,
				message: "body/title must NOT have more than 500 characters",
			},
		],
		[
			"a tab inside",
			"a\tb",
			{ ok: false, message: "body/title must not contain control characters" },
		],
		[
			"a trailing tab",
			"title\t",
			{ ok: false, message: "body/title must not contain control characters" },
		],
		[
			"only spaces",
			"   ",
			{ ok: false, message: "body/title must not be blank" },
		],
		["empty", "", { ok: false, message: "body/title must not be blank" }],
		[
			"a lone high surrogate",
			"\uD800",
			{ ok: false, message: "body/title must be well-formed text" },
		],
		[
			"a tab and a lone surrogate",
			"\t\uD800",
			{ ok: false, message: "body/title must not contain control characters" },
		],
		[
			"only a tab",
			"\t",
			{ ok: false, message: "body/title must not contain control characters" },
		],
		[
			"a lone surrogate between spaces",
			" \uD800 ",
			{ ok: false, message: "body/title must be well-formed text" },
		],
	] as const)(
		"REQ-005 POST /tasks follows checkTaskTitle: %s",
		async (_name, raw, verdict) => {
			const { db, inserted } = fakeDb();

			const res = await post(await start(db), "/tasks", bearer, { title: raw });

			if (verdict.ok) {
				expect(res.statusCode).toBe(201);
				expect(res.json().title).toBe(verdict.title);
				expect(inserted[0]?.title).toBe(verdict.title);
			} else {
				expect(res.statusCode).toBe(400);
				expect(res.json()).toEqual({
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					error: "Bad Request",
					message: verdict.message,
				});
				expect(inserted).toHaveLength(0);
			}
		},
	);

	it("REQ-005 POST /tasks validates its body with CreateTaskBodySchema itself", async () => {
		let bodySchema: unknown;
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		server.addHook("onRoute", (route) => {
			if (route.url === "/tasks" && route.method === "POST") {
				bodySchema = route.schema?.body;
			}
		});
		await server.register(app, { db: fakeDb().db });
		await server.ready();

		// Deep equality: under vitest the route and this test hold two instances of the module.
		expect(bodySchema).toStrictEqual(CreateTaskBodySchema);
	});

	it("REQ-005 an empty title is checked after the other fields and after authentication", async () => {
		const { db, inserted } = fakeDb();
		const target = await start(db);

		const anonymous = await post(target, "/tasks", {}, { title: "" });

		expect(anonymous.statusCode).toBe(401);
		expect(anonymous.json()).toEqual({ error: "unauthorized" });
		expect(inserted).toHaveLength(0);

		const otherField = await post(target, "/tasks", bearer, {
			title: "",
			priority: 5,
		});

		expect(otherField.statusCode).toBe(400);
		expect(otherField.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: "body/priority must be <= 4",
		});
		expect(inserted).toHaveLength(0);

		const otherFieldAnonymous = await post(
			target,
			"/tasks",
			{},
			{ title: "", priority: 5 },
		);

		expect(otherFieldAnonymous.statusCode).toBe(400);
		expect(otherFieldAnonymous.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: "body/priority must be <= 4",
		});
		expect(inserted).toHaveLength(0);

		const badRecurrenceAnonymous = await post(
			target,
			"/tasks",
			{},
			{ title: "", dueDate: "2026-12-01", recurrence: "FREQ=HOURLY" },
		);

		expect(badRecurrenceAnonymous.statusCode).toBe(400);
		expect(badRecurrenceAnonymous.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: expect.stringMatching(/^body\/recurrence must match pattern/),
		});
		expect(inserted).toHaveLength(0);

		const badTimeAnonymous = await post(
			target,
			"/tasks",
			{},
			{ title: "", dueDate: "2026-12-01", dueTime: "24:00" },
		);

		expect(badTimeAnonymous.statusCode).toBe(400);
		expect(badTimeAnonymous.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: expect.stringMatching(/^body\/dueTime must match pattern/),
		});
		expect(inserted).toHaveLength(0);
	});

	it("REQ-002 AC-11 POST /tasks stores dueTime and recurrence and keeps dueDate", async () => {
		const { db, inserted } = fakeDb();
		const target = await start(db);

		const res = await post(target, "/tasks", bearer, {
			title: "Standup",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});

		expect(res.statusCode).toBe(201);
		expect(res.json()).toMatchObject({
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});
		expect(inserted[0]).toMatchObject({
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		});

		for (const field of [
			{ dueTime: "00:00" },
			{ dueTime: "23:59" },
			{ recurrence: "FREQ=MONTHLY;BYMONTHDAY=31" },
			{ recurrence: "FREQ=DAILY;INTERVAL=999" },
			{ recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
		]) {
			const boundary = await post(target, "/tasks", bearer, {
				title: "x",
				dueDate: "2026-12-01",
				...field,
			});

			expect(boundary.statusCode, JSON.stringify(field)).toBe(201);
			expect(boundary.json(), JSON.stringify(field)).toMatchObject(field);
			expect(inserted.at(-1), JSON.stringify(field)).toMatchObject(field);
		}
	});

	it("REQ-005 a body of only title is 201 with dueTime/recurrence null", async () => {
		const { db, inserted } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Buy milk",
		});

		expect(res.statusCode).toBe(201);
		expect(res.json()).toEqual({
			id: expect.stringMatching(uuid),
			title: "Buy milk",
			priority: 4,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});
		expect(inserted[0]).toEqual({
			id: expect.any(String),
			title: "Buy milk",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: 4,
			description: null,
			parentId: null,
			recurrenceAnchor: null,
		});
	});

	it("REQ-005 POST /tasks answers description null, parentId null, labels [] and subtasks {0,0}", async () => {
		const { db } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Plan",
			dueDate: "2026-12-01",
			dueTime: "09:30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			priority: 2,
		});

		expect(res.statusCode).toBe(201);
		expect(res.json()).toStrictEqual({
			id: expect.stringMatching(uuid),
			title: "Plan",
			priority: 2,
			dueDate: "2026-12-01",
			dueTime: "09:30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});
	});

	it("REQ-005 POST /tasks answers project null and sectionId null", async () => {
		const { db } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Buy milk",
		});

		expect(res.statusCode).toBe(201);
		const body = res.json();
		expect("project" in body).toBe(true);
		expect("sectionId" in body).toBe(true);
		expect(body.project).toBeNull();
		expect(body.sectionId).toBeNull();
	});

	it("REQ-005 complete and uncomplete answer the default keys", async () => {
		const { db, seed } = completionDb();
		seed(taskId);
		const target = await start(db);

		for (const action of ["complete", "uncomplete"]) {
			const res = await post(target, `/tasks/${taskId}/${action}`, bearer);

			expect(res.statusCode, action).toBe(200);
			expect(res.json(), action).toMatchObject({
				description: null,
				parentId: null,
				labels: [],
				subtasks: { done: 0, total: 0 },
				project: null,
				sectionId: null,
			});
			expect("project" in res.json(), action).toBe(true);
			expect("sectionId" in res.json(), action).toBe(true);
		}
	});

	it("REQ-003 AC-13 complete with {date} answers nextOccurrence", async () => {
		const { db, seed } = completionDb();
		seed(taskId, {
			dueDate: "2027-01-31",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2027-01-31",
			description: "Notes",
		});

		const res = await post(
			await start(db),
			`/tasks/${taskId}/complete`,
			bearer,
			{ date: "2027-01-31" },
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({
			id: taskId,
			dueDate: "2027-01-31",
			description: "Notes",
			completedAt: "2026-11-29T11:00:00.000Z",
			nextOccurrence: {
				id: expect.stringMatching(uuid),
				dueDate: "2027-02-28",
				recurrence: "FREQ=MONTHLY",
				description: "Notes",
				completedAt: null,
			},
		});
		expect(res.json().nextOccurrence.id).not.toBe(taskId);
	});

	it("REQ-003 AC-13 complete uses the request date and the anchor", async () => {
		const { db, seed } = completionDb();
		seed(taskId, {
			dueDate: "2027-02-28",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2027-01-31",
		});

		const res = await post(
			await start(db),
			`/tasks/${taskId}/complete`,
			bearer,
			{ date: "2027-04-01" },
		);

		expect(res.statusCode).toBe(200);
		// Ignoring the date gives 2027-03-31; anchoring on the due date gives 2027-04-28.
		expect(res.json().nextOccurrence.dueDate).toBe("2027-04-30");
	});

	it("complete and uncomplete with no body still work (M6 client)", async () => {
		const { db, seed } = completionDb();
		seed(taskId);
		const target = await start(db);

		for (const action of ["complete", "uncomplete"]) {
			const res = await post(target, `/tasks/${taskId}/${action}`, bearer);

			expect(res.statusCode, action).toBe(200);
			expect(res.json().id, action).toBe(taskId);
			expect(res.json().nextOccurrence, action).toBeNull();
		}
	});

	it("REQ-003 AC-13 complete with {date:'2026-02-30'} is 400 and writes nothing", async () => {
		const { db, statements, seed } = completionDb();
		seed(taskId);

		const res = await post(
			await start(db),
			`/tasks/${taskId}/complete`,
			bearer,
			{ date: "2026-02-30" },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: "body/date must be a real calendar date",
		});
		expect(writes(statements)).toEqual([]);
	});

	it.each([
		[
			"an extra key",
			{ date: "2026-12-01", x: 1 },
			"body must NOT have additional properties",
		],
		["a number date", { date: 20261201 }, "body/date must be string"],
	])(
		"complete body with %s is 400 and writes nothing",
		async (_name, payload, message) => {
			const { db, statements, seed } = completionDb();
			seed(taskId);
			const target = await start(db);

			for (const action of ["complete", "uncomplete"]) {
				const res = await post(
					target,
					`/tasks/${taskId}/${action}`,
					bearer,
					payload,
				);

				expect(res.statusCode, action).toBe(400);
				expect(res.json(), action).toStrictEqual({
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					error: "Bad Request",
					message,
				});
			}
			expect(writes(statements)).toEqual([]);
		},
	);

	it("a deleted task is 404 for complete and uncomplete", async () => {
		const { db, statements, seed } = completionDb();
		seed(taskId, { deletedAt: "2026-11-30T08:00:00.000Z" });
		const target = await start(db);

		for (const action of ["complete", "uncomplete"]) {
			const res = await post(target, `/tasks/${taskId}/${action}`, bearer);

			expect(res.statusCode, action).toBe(404);
			expect(res.json(), action).toEqual({ error: "not_found" });
		}
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-002 the server's validator applies the label name pattern", async () => {
		const probe = Fastify();
		probe.post("/probe", { schema: { body: CreateLabelBodySchema } }, () => ({
			ok: true,
		}));

		const valid = await probe.inject({
			method: "POST",
			url: "/probe",
			payload: { name: "Ünïcode_1-x" },
		});
		const spaced = await probe.inject({
			method: "POST",
			url: "/probe",
			payload: { name: "has space" },
		});
		await probe.close();

		expect(valid.statusCode).toBe(200);
		expect(spaced.statusCode).toBe(400);
	});

	it("REQ-002 AC-11 dueTime without dueDate is 400", async () => {
		const { db, inserted } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "x",
			dueTime: "09:00",
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message: "body/dueTime must not be set without body/dueDate",
		});
		expect(inserted).toHaveLength(0);
	});

	it.each([
		["dueTime null", { dueTime: null }, "body/dueTime must be string"],
		["dueTime 900", { dueTime: 900 }, "body/dueTime must be string"],
		[
			'dueTime ["09:00"]',
			{ dueTime: ["09:00"] },
			"body/dueTime must be string",
		],
		["recurrence null", { recurrence: null }, "body/recurrence must be string"],
		["recurrence 1", { recurrence: 1 }, "body/recurrence must be string"],
		[
			'recurrence ["FREQ=DAILY"]',
			{ recurrence: ["FREQ=DAILY"] },
			"body/recurrence must be string",
		],
	])("REQ-005 null dueTime is 400: %s", async (_name, field, message) => {
		const { db, inserted } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "x",
			dueDate: "2026-12-01",
			...field,
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message,
		});
		expect(inserted).toHaveLength(0);
	});

	const recurrencePattern = /^body\/recurrence must match pattern/;
	const timePattern = /^body\/dueTime must match pattern/;

	it.each([
		["FREQ=HOURLY", { recurrence: "FREQ=HOURLY" }, recurrencePattern],
		[
			"FREQ=DAILY;INTERVAL=1",
			{ recurrence: "FREQ=DAILY;INTERVAL=1" },
			recurrencePattern,
		],
		["freq=daily", { recurrence: "freq=daily" }, recurrencePattern],
		// Any schema error of the field will do for the empty string.
		["an empty rule", { recurrence: "" }, /^body\/recurrence /],
		["a trailing newline", { recurrence: "FREQ=DAILY\n" }, recurrencePattern],
		[
			"201 characters",
			{ recurrence: "x".repeat(201) },
			/^body\/recurrence must NOT have more than 200 characters$/,
		],
		["dueTime 9:00", { dueTime: "9:00" }, timePattern],
		["dueTime 24:00", { dueTime: "24:00" }, timePattern],
		["dueTime 09:00:00", { dueTime: "09:00:00" }, timePattern],
	])(
		"REQ-005 unknown recurrence rule is 400: %s",
		async (_name, field, message) => {
			const { db, inserted } = fakeDb();

			const res = await post(await start(db), "/tasks", bearer, {
				title: "x",
				dueDate: "2026-12-01",
				...field,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual({
				statusCode: 400,
				code: "FST_ERR_VALIDATION",
				error: "Bad Request",
				message: expect.stringMatching(message),
			});
			expect(inserted).toHaveLength(0);
		},
	);

	it("REQ-002 POST /tasks with description, labels, parentId", async () => {
		const { db, statements, seed } = completionDb([
			{ id: labelOne, name: "Money", color: "green" },
		]);
		const target = await start(db);

		const top = await post(target, "/tasks", bearer, {
			title: "Buy milk",
			description: "Notes",
			labels: ["money"],
		});

		expect(top.statusCode).toBe(201);
		expect(top.json()).toMatchObject({
			description: "Notes",
			parentId: null,
			labels: [{ id: labelOne, name: "Money", color: "green" }],
		});
		expect(createdRow(statements)).toMatchObject({
			description: "Notes",
			parentId: null,
		});
		const link = statements.find((s) =>
			/^insert into "task_labels"/.test(s.text),
		);
		expect(link?.params).toEqual([top.json().id, labelOne]);

		seed(taskId);
		const sub = await post(target, "/tasks", bearer, {
			title: "Pack",
			parentId: taskId,
		});

		expect(sub.statusCode).toBe(201);
		expect(sub.json()).toMatchObject({
			title: "Pack",
			parentId: taskId,
			description: null,
			labels: [],
		});
		expect(createdRow(statements)).toMatchObject({
			title: "Pack",
			parentId: taskId,
			position: 1,
		});
	});

	describe("REQ-002 POST /tasks with projectId and sectionId", () => {
		const world = () => {
			const fake = completionDb();
			fake.seedProject(projectHome, { name: "Home", color: "green" });
			fake.seedProject(projectWork);
			fake.seedProject(projectArchived, {
				name: "Old",
				archivedAt: "2026-11-01T00:00:00.000Z",
			});
			fake.seedSection(sectionBacklog, projectWork, "Backlog");
			fake.seedSection(sectionHome, projectHome, "Chores");
			return fake;
		};
		const workRef = { id: projectWork, name: "Work", color: "blue" };
		const created = {
			id: expect.stringMatching(uuid),
			priority: 4,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
		};

		it("is 201 with the project and the section", async () => {
			const { db, statements } = world();
			const target = await start(db);

			const withSection = await post(target, "/tasks", bearer, {
				title: "Plan",
				projectId: projectWork,
				sectionId: sectionBacklog,
			});
			const withoutSection = await post(target, "/tasks", bearer, {
				title: "Ship",
				projectId: projectWork,
			});

			expect(withSection.statusCode).toBe(201);
			expect(withSection.headers["cache-control"]).toBe("no-store");
			expect(withSection.json()).toStrictEqual({
				...created,
				title: "Plan",
				project: workRef,
				sectionId: sectionBacklog,
			});
			expect(withoutSection.statusCode).toBe(201);
			expect(withoutSection.json()).toStrictEqual({
				...created,
				title: "Ship",
				project: workRef,
				sectionId: null,
			});
			const inserts = statements.filter((s) =>
				/^insert into "tasks"/.test(s.text),
			);
			expect(inserts.map(insertOf)).toMatchObject([
				{ title: "Plan", projectId: projectWork, sectionId: sectionBacklog },
				{ title: "Ship", projectId: projectWork },
			]);
			expect(insertOf(inserts[1] as Statement).sectionId).toBeUndefined();
			// The project is locked for share before the task is inserted.
			const texts = statements.map((s) => s.text);
			const share = texts.findIndex((t) => /"projects".* for share$/s.test(t));
			const insert = texts.findIndex((t) =>
				t.startsWith('insert into "tasks"'),
			);
			expect(share).toBeGreaterThanOrEqual(0);
			expect(statements[share]?.params).toStrictEqual([projectWork]);
			expect(insert).toBeGreaterThan(share);
		});

		describe("is 400 for", () => {
			const refusals: [string, object, string][] = [
				[
					"a sectionId without a projectId",
					{ sectionId: sectionBacklog },
					"body/sectionId must not be set without body/projectId",
				],
				[
					"an archived project",
					{ projectId: projectArchived },
					"body/projectId must name a live project",
				],
				[
					"an unknown project",
					{ projectId: unknownId },
					"body/projectId must name a live project",
				],
				[
					"a section of another project",
					{ projectId: projectWork, sectionId: sectionHome },
					"body/sectionId must name a section of the project",
				],
				[
					"an unknown section",
					{ projectId: projectWork, sectionId: unknownId },
					"body/sectionId must name a section of the project",
				],
				[
					"a projectId on a subtask",
					{ parentId: taskId, projectId: projectWork },
					"body/projectId is not allowed on a subtask",
				],
				[
					"a sectionId on a subtask",
					{ parentId: taskId, sectionId: sectionBacklog },
					"body/sectionId is not allowed on a subtask",
				],
				[
					"a projectId of the wrong type",
					{ projectId: 7 },
					"body/projectId must be string",
				],
			];

			it.each(refusals)("%s", async (_title, extra, message) => {
				const { db, statements, seed } = world();
				seed(taskId);

				const res = await post(await start(db), "/tasks", bearer, {
					title: "Plan",
					...extra,
				});

				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(invalid(message));
				expect(writes(statements)).toEqual([]);
			});

			it("a deleted project", async () => {
				const { db, statements, seedProject } = world();
				seedProject(projectHome, { deletedAt: "2026-11-30T08:00:00.000Z" });

				const res = await post(await start(db), "/tasks", bearer, {
					title: "Plan",
					projectId: projectHome,
				});

				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual(
					invalid("body/projectId must name a live project"),
				);
				expect(writes(statements)).toEqual([]);
			});
		});
	});

	describe("REQ-002 complete and uncomplete after a double project change", () => {
		it.each(["complete", "uncomplete"])(
			"%s is 409 conflict and writes nothing",
			async (action) => {
				const { db, statements, seed, seedProject, lockProject } =
					completionDb();
				seedProject(projectHome, { name: "Home", color: "green" });
				seedProject(projectWork);
				// The unlocked read sees Home; the locked row is in Work on both attempts.
				seed(taskId, {
					projectId: projectHome,
					completedAt: action === "uncomplete" ? CREATED.toISOString() : null,
				});
				lockProject(projectWork);

				const res = await post(
					await start(db),
					`/tasks/${taskId}/${action}`,
					bearer,
				);

				expect(res.statusCode).toBe(409);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({ error: "conflict" });
				expect(writes(statements)).toEqual([]);
				expect(
					statements.filter((s) => /"projects".* for share$/s.test(s.text)),
				).toHaveLength(2);
			},
		);
	});

	it("REQ-002 AC-09 parentId of a subtask is 400", async () => {
		const { db, statements, seed } = completionDb();
		seed(taskId);
		seed(unknownId, { parentId: taskId });

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Pack",
			parentId: unknownId,
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			invalid("body/parentId must not name a subtask"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it.each([
		["priority 1", { priority: 1 }, "priority"],
		["priority 4", { priority: 4 }, "priority"],
		["description", { description: "Notes" }, "description"],
		["description ''", { description: "" }, "description"],
		["labels", { labels: ["money"] }, "labels"],
		["dueDate", { dueDate: "2026-12-01" }, "dueDate"],
		["dueTime", { dueTime: "09:00" }, "dueTime"],
		["recurrence", { recurrence: "FREQ=DAILY" }, "recurrence"],
	])("REQ-002 a subtask with %s is 400", async (_name, extra, key) => {
		const { db, statements, seed } = completionDb();
		seed(taskId);

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Pack",
			parentId: taskId,
			...extra,
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			invalid(`body/${key} is not allowed on a subtask`),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-002 parentId of a deleted task is 400", async () => {
		const { db, statements, seed } = completionDb();
		seed(taskId, { deletedAt: "2026-11-30T08:00:00.000Z" });
		const target = await start(db);

		for (const parentId of [taskId, unknownId]) {
			const res = await post(target, "/tasks", bearer, {
				title: "Pack",
				parentId,
			});

			expect(res.statusCode, parentId).toBe(400);
			expect(res.json(), parentId).toEqual(
				invalid("body/parentId must name an existing task"),
			);
		}
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-002 21 labels is 400", async () => {
		const { db, statements } = completionDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Plan",
			labels: Array.from({ length: 21 }, (_, i) => `label${i}`),
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			invalid("body/labels must NOT have more than 20 items"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it.each([
		[
			"a name with a space",
			{ labels: ["has space"] },
			"body/labels/0 must be 1 to 64 letters, digits, _ or -",
		],
		[
			"a 65-character name",
			{ labels: ["a".repeat(65)] },
			"body/labels/0 must be 1 to 64 letters, digits, _ or -",
		],
		[
			"the second name bad",
			{ labels: ["money", "no!"] },
			"body/labels/1 must be 1 to 64 letters, digits, _ or -",
		],
		[
			"a string instead of an array",
			{ labels: "money" },
			"body/labels must be array",
		],
	])(
		"REQ-002 a bad label name is 400 with body/labels/0: %s",
		async (_name, extra, message) => {
			const { db, statements } = completionDb();

			const res = await post(await start(db), "/tasks", bearer, {
				title: "Plan",
				...extra,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(invalid(message));
			expect(writes(statements)).toEqual([]);
		},
	);

	it("REQ-003 recurrence without dueDate is 400", async () => {
		const { db, inserted } = fakeDb();

		const res = await post(await start(db), "/tasks", bearer, {
			title: "Standup",
			recurrence: "FREQ=DAILY",
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			invalid("body/recurrence must not be set without body/dueDate"),
		);
		expect(inserted).toHaveLength(0);
	});

	it.each([
		["PATCH /tasks/:id", "PATCH", { title: "x" }, 200],
		["DELETE /tasks/:id", "DELETE", undefined, 204],
	] as const)(
		"REQ-007 %s accepts a device token or the session cookie with the server Origin only",
		async (_name, method, body, status) => {
			const { db, counts, seed } = completionDb();
			seed(taskId);
			const target = await start(db);
			const call = (headers: Record<string, string>) =>
				send(target, method, `/tasks/${taskId}`, headers, body);

			const anonymous = await call({});

			expect(anonymous.statusCode).toBe(401);
			expect(anonymous.json()).toEqual({ error: "unauthorized" });
			expect(anonymous.headers["www-authenticate"]).toBe("Bearer");

			const sessionAsBearer = await call({
				authorization: `Bearer ${sessionToken}`,
			});

			expect(sessionAsBearer.statusCode).toBe(401);

			for (const [headers, error] of [
				[{ cookie }, "csrf_forbidden"],
				[{ cookie, origin: "http://127.0.0.1:3001" }, "csrf_forbidden"],
				[
					{
						cookie,
						host: "tasks.example.com",
						origin: "http://tasks.example.com",
					},
					"https_required",
				],
			] as [Record<string, string>, string][]) {
				const res = await call(headers);

				expect(res.statusCode, error).toBe(403);
				expect(res.json()).toEqual({ error });
			}
			expect(counts.lookups).toBe(0);

			const byCookie = await call({ cookie, origin: serverOrigin });

			expect(byCookie.statusCode).toBe(status);
			expect(byCookie.headers["set-cookie"]).toBeUndefined();

			// A DELETE removed the task: the next call finds it again.
			seed(taskId);
			const byDeviceToken = await call(bearer);

			expect(byDeviceToken.statusCode).toBe(status);
		},
	);

	it("REQ-007 GET /tasks/:id accepts a device token or the session cookie; a cookie needs no Origin", async () => {
		const { db, counts, seed } = completionDb();
		seed(taskId);
		const target = await start(db);
		const url = `/tasks/${taskId}?date=2026-12-01`;

		const anonymous = await send(target, "GET", url, {});

		expect(anonymous.statusCode).toBe(401);
		expect(anonymous.json()).toEqual({ error: "unauthorized" });
		expect(anonymous.headers["www-authenticate"]).toBe("Bearer");

		const sessionAsBearer = await send(target, "GET", url, {
			authorization: `Bearer ${sessionToken}`,
		});

		expect(sessionAsBearer.statusCode).toBe(401);

		const offLoopback = await send(target, "GET", url, {
			cookie,
			host: "tasks.example.com",
		});

		expect(offLoopback.statusCode).toBe(403);
		expect(offLoopback.json()).toEqual({ error: "https_required" });
		expect(counts.lookups).toBe(0);

		const byCookie = await send(target, "GET", url, { cookie });

		expect(byCookie.statusCode).toBe(200);
		expect(byCookie.json().id).toBe(taskId);
		expect(byCookie.headers["set-cookie"]).toBeUndefined();

		const byDeviceToken = await send(target, "GET", url, bearer);

		expect(byDeviceToken.statusCode).toBe(200);
	});

	it.each([
		["POST /tasks", "POST", "/tasks"],
		["PATCH /tasks/:id", "PATCH", `/tasks/${taskId}`],
		["DELETE /tasks/:id", "DELETE", `/tasks/${taskId}`],
		["POST /tasks/:id/complete", "POST", `/tasks/${taskId}/complete`],
		["POST /tasks/:id/uncomplete", "POST", `/tasks/${taskId}/uncomplete`],
	] as const)(
		"REQ-007 text/plain is 415 and malformed JSON is 400: %s",
		async (_name, method, url) => {
			const { db, counts, statements, seed } = completionDb();
			seed(taskId);
			const target = await start(db);
			const call = (contentType: string, payload: string) =>
				target.inject({
					method,
					url,
					remoteAddress: "127.0.0.1",
					headers: { host, ...bearer, "content-type": contentType },
					payload,
				});

			const plain = await call("text/plain", "title=x");

			expect(plain.statusCode).toBe(415);
			expect(plain.json()).toMatchObject({
				statusCode: 415,
				code: "FST_ERR_CTP_INVALID_MEDIA_TYPE",
			});

			const malformed = await call("application/json", '{"title":');

			expect(malformed.statusCode).toBe(400);
			expect(malformed.json()).toMatchObject({
				statusCode: 400,
				code: "FST_ERR_CTP_INVALID_JSON_BODY",
			});
			// The parser answers before the preHandler that authenticates.
			expect(counts.lookups).toBe(0);
			expect(writes(statements)).toEqual([]);
		},
	);
});
