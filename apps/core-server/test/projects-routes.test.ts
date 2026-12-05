import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const homeId = "5b3e4c10-7d9f-4e3c-9041-ac8d6f2e9037";
const billsId = "6c4f5d21-8eaf-4f4d-a152-bd9e7a3fa148";
const oldId = "7d506e32-9fb0-405e-b263-ce0f8b40b259";
const workId = "8e617f43-a0c1-416f-8374-df109c51c36a";
const sectionId = "9f728054-b1d2-4270-9485-e0210d62d47b";
const taskId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const doneId = "0b8a5c1e-3f2d-4e6a-8b7c-9d1e2f3a4b5c";
const unknownId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const sessionCookie = `waw_session=waw_ses_${"S".repeat(43)}`;
const host = "127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };
const NOW = "2026-11-29T11:00:00.000Z";
const CREATED = "2026-11-29T10:00:00.000Z";

type Row = Record<string, unknown>;
type Statement = { text: string; params: unknown[] };

const badRequest = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

/** A projects row in the schema column order, with driver values. */
function projectRow(overrides: Row = {}): Row {
	return {
		id: homeId,
		name: "Home",
		color: "red",
		parentId: null,
		position: 0,
		pinned: false,
		archivedAt: null,
		deletedAt: null,
		createdAt: CREATED,
		updatedAt: CREATED,
		...overrides,
	};
}

/** A tasks row in the schema column order, with driver values. */
function taskRow(overrides: Row = {}): Row {
	return {
		id: taskId,
		title: "Pay rent",
		priority: 2,
		dueDate: "2026-12-01",
		dueTime: "09:30:00",
		recurrence: null,
		completedAt: null,
		createdAt: CREATED,
		updatedAt: CREATED,
		description: "by bank",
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

/** The Project a row with `openTasks` open tasks is answered as. */
const projectBody = (overrides: Row = {}, openTasks = 0) => ({
	id: homeId,
	name: "Home",
	color: "red",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: CREATED,
	openTasks,
	...overrides,
});

const camel = (column: string) =>
	column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** The value a `set` or `values` entry gives a column: a parameter, `null`, or SQL such as `now()`. */
function applied(text: string, params: unknown[]): unknown {
	const param = /^\$(\d+)$/.exec(text);
	if (param) {
		return params[Number(param[1]) - 1];
	}
	return text === "null" ? null : text === "default" ? undefined : NOW;
}

/** The columns an update sets, by property name. */
function setOf({ text, params }: Statement): Row {
	const clause = /^update "\w+" set (.*?)(?: where .*)?$/s.exec(text)?.[1];
	const values: Row = {};
	for (const [, column, value] of (clause ?? "").matchAll(
		/"(\w+)" = ([^,]+?)(?:,|$)/g,
	)) {
		values[camel(column ?? "")] = applied((value ?? "").trim(), params);
	}
	return values;
}

/** The row an `insert into "projects"` stores: the given columns over the defaults. */
function insertedRow({ text, params }: Statement): Row {
	const match =
		/^insert into "projects" \((.*?)\) values \((.*)\) returning/s.exec(text);
	const columns = (match?.[1] ?? "")
		.split(", ")
		.map((c) => c.replace(/"/g, ""));
	const values = (match?.[2] ?? "").split(", ");
	const row = projectRow({ id: "", name: "", color: "", position: 0 });
	columns.forEach((column, index) => {
		const value = applied(values[index] ?? "", params);
		if (value !== undefined) {
			row[camel(column)] = value;
		}
	});
	return row;
}

/** Statements that write: none may be sent when a call is refused. */
const writes = (statements: Statement[]) =>
	statements.filter((s) => /^(insert|update|delete)\b/.test(s.text));

/** Every statement that touches project data. */
const projectStatements = (statements: Statement[]) =>
	statements.filter((s) =>
		/"projects"|"sections"|"tasks"|pg_advisory_xact_lock|select \(select count/.test(
			s.text,
		),
	);

type Options = {
	count?: number;
	counts?: { inbox: number; today: number };
	open?: Record<string, number>;
	insertError?: boolean;
	updateError?: boolean;
	cascade?: Row | null;
	openTasks?: Row[];
	completedTasks?: Row[];
	inboxCount?: number;
	counted?: { open: number; completed: number };
	sections?: Row[];
};

/**
 * A real drizzle database over a fake pg client that knows one device token and a world of
 * project rows: it answers the selects of project-store.ts and task-lists.ts by their text,
 * applies the inserts and updates of "projects", and records every statement.
 */
function projectsDb(seed: Row[] = [], options: Options = {}) {
	const statements: Statement[] = [];
	const counts = { lookups: 0 };
	const rows: Record<string, Row> = {};
	for (const row of seed) {
		rows[String(row.id)] = row;
	}
	const live = (row: Row | undefined): row is Row => !!row && !row.deletedAt;
	const listShape = (row: Row) => ({
		id: row.id,
		name: row.name,
		color: row.color,
		parentId: row.parentId,
		pinned: row.pinned,
		archivedAt: row.archivedAt,
		createdAt: row.createdAt,
		openTasks: options.open?.[String(row.id)] ?? 0,
	});
	const respond = ({ text, params }: Statement): Row[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (text.startsWith("select pg_advisory_xact_lock")) {
			return [];
		}
		if (text.startsWith("select (select count(*)")) {
			return options.cascade ? [options.cascade] : [];
		}
		if (/^insert into "projects"/.test(text)) {
			if (options.insertError) {
				throw Object.assign(new Error("duplicate key"), {
					code: "23505",
					constraint: "projects_name_key",
				});
			}
			const row = insertedRow({ text, params });
			rows[String(row.id)] = row;
			return [{ ...row }];
		}
		if (/^update "projects"/.test(text)) {
			if (options.updateError) {
				throw Object.assign(new Error("duplicate key"), {
					code: "23505",
					constraint: "projects_name_key",
				});
			}
			const values = setOf({ text, params });
			for (const param of params) {
				const row = rows[String(param)];
				if (row) Object.assign(row, values);
			}
			return [];
		}
		if (/^(update|delete)\b/.test(text)) {
			return [];
		}
		// The first `from` names the table: a select list may hold a subquery on another one.
		const table = /\sfrom "sections" where/.test(text)
			? "sections"
			: /^select .*?\sfrom "(\w+)"/s.exec(text)?.[1];
		if (table === "projects") {
			if (text.includes('left join "tasks"')) {
				if (text.includes("order by")) {
					return Object.values(rows)
						.filter(live)
						.sort((a, b) => Number(a.position) - Number(b.position))
						.map(listShape);
				}
				const found = rows[String(params[0])];
				return live(found) ? [listShape(found)] : [];
			}
			if (text.includes("count(*) filter")) {
				const total = Object.values(rows).filter(live).length;
				return [{ count: options.count ?? total, nextPosition: total }];
			}
			if (text.includes('for "update"') || text.includes("for update")) {
				if (text.includes(" or ")) {
					return Object.values(rows)
						.filter(live)
						.filter((row) => row.id === params[0] || row.parentId === params[1])
						.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
				}
				const found = rows[String(params[0])];
				return live(found) ? [{ ...found }] : [];
			}
			if (text.startsWith('select "id" from "projects"')) {
				return Object.values(rows)
					.filter((row) => live(row) && row.parentId === params[0])
					.map((row) => ({ id: row.id }));
			}
			const found = rows[String(params[0])];
			if (!live(found)) return [];
			if (text.includes('"position"')) return [{ ...found }];
			return [
				{
					id: found.id,
					name: found.name,
					color: found.color,
					parentId: found.parentId,
					pinned: found.pinned,
					archivedAt: found.archivedAt,
					createdAt: found.createdAt,
				},
			];
		}
		if (table === "sections") {
			return options.sections ?? [];
		}
		if (table === "task_labels") {
			return [];
		}
		if (table === "tasks") {
			if (text.includes('count(*) filter (where "project_id" is null)')) {
				return [options.counts ?? { inbox: 0, today: 0 }];
			}
			if (text.includes('for "update"') || text.includes("for update")) {
				return [];
			}
			if (text.includes("group by")) {
				return [];
			}
			if (text.includes("count(*) filter")) {
				return [options.counted ?? { open: 0, completed: 0 }];
			}
			if (text.startsWith('select count(*) from "tasks"')) {
				return [{ count: options.inboxCount ?? 0 }];
			}
			return text.includes('"completed_at" is not null')
				? (options.completedTasks ?? [])
				: (options.openTasks ?? []);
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
	return { db, statements, counts, rows };
}

/** A JSON body of exactly `bytes` bytes: `body`, then trailing spaces. */
function paddedBody(body: object, bytes: number): string {
	const base = JSON.stringify(body);
	return base + " ".repeat(bytes - Buffer.byteLength(base));
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type RouteCase = {
	name: string;
	method: Method;
	url: string;
	body?: object;
	limit?: number;
	ok: number;
};

const routes: RouteCase[] = [
	{ name: "GET /projects", method: "GET", url: "/projects", ok: 200 },
	{
		name: "POST /projects",
		method: "POST",
		url: "/projects",
		body: { name: "Work" },
		limit: 4096,
		ok: 201,
	},
	{
		name: "PATCH /projects/:id",
		method: "PATCH",
		url: `/projects/${homeId}`,
		body: { pinned: true },
		limit: 4096,
		ok: 200,
	},
	{
		name: "DELETE /projects/:id",
		method: "DELETE",
		url: `/projects/${homeId}`,
		limit: 1024,
		ok: 204,
	},
	{
		name: "GET /projects/:id/tasks",
		method: "GET",
		url: `/projects/${homeId}/tasks`,
		ok: 200,
	},
	{
		name: "GET /projects/:id/cascade",
		method: "GET",
		url: `/projects/${homeId}/cascade`,
		ok: 200,
	},
	{ name: "GET /inbox", method: "GET", url: "/inbox", ok: 200 },
];
const writeRoutes = routes.filter((route) => route.method !== "GET");
const bodyRoutes = routes.filter((route) => route.body !== undefined);
const limitRoutes = routes.filter((route) => route.limit !== undefined);
const idRoutes = routes.filter((route) => route.url.includes(homeId));

describe("projects routes", () => {
	let server: FastifyInstance | undefined;

	beforeAll(warmApp, WARM_APP_TIMEOUT);

	afterEach(async () => {
		vi.useRealTimers();
		await server?.close();
		server = undefined;
	});

	async function start(db: AppDb): Promise<FastifyInstance> {
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		await server.register(app, { db });
		return server;
	}

	function send(
		target: FastifyInstance,
		method: Method,
		url: string,
		headers: Record<string, string> = bearer,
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

	const post = (target: FastifyInstance, body: object | string) =>
		send(
			target,
			"POST",
			"/projects",
			{ ...bearer, ...json },
			typeof body === "string" ? body : JSON.stringify(body),
		);
	const patch = (target: FastifyInstance, id: string, body: object) =>
		send(
			target,
			"PATCH",
			`/projects/${id}`,
			{ ...bearer, ...json },
			JSON.stringify(body),
		);

	const notFound = { error: "not_found" };

	describe("POST /projects", () => {
		it.each([
			[0, "red"],
			[1, "blue"],
		])(
			"REQ-002 POST /projects 201 with the rotated colour: %i projects give %s, ' Home ' is stored trimmed",
			async (count, color) => {
				const { db, statements } = projectsDb([], { count });
				const target = await start(db);

				const res = await post(target, { name: " Home " });

				expect(res.statusCode).toBe(201);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({
					id: expect.stringMatching(/^[0-9a-f-]{36}$/),
					name: "Home",
					color,
					parentId: null,
					pinned: false,
					archivedAt: null,
					createdAt: CREATED,
					openTasks: 0,
				});
				const texts = statements.map((s) => s.text);
				const lock = texts.indexOf("select pg_advisory_xact_lock($1)");
				const insert = texts.findIndex((t) =>
					t.startsWith('insert into "projects"'),
				);
				expect(lock).toBeGreaterThanOrEqual(0);
				expect(insert).toBeGreaterThan(lock);
				expect(statements[insert]?.params).toContain("Home");
			},
		);

		it("REQ-002 POST /projects keeps a given colour, parent and pin", async () => {
			const { db } = projectsDb([projectRow()]);

			const res = await post(await start(db), {
				name: "Bills",
				color: "violet",
				parentId: homeId,
				pinned: true,
			});

			expect(res.statusCode).toBe(201);
			expect(res.json()).toStrictEqual({
				id: expect.stringMatching(/^[0-9a-f-]{36}$/),
				name: "Bills",
				color: "violet",
				parentId: homeId,
				pinned: true,
				archivedAt: null,
				createdAt: CREATED,
				openTasks: 0,
			});
		});

		it("REQ-002 POST /projects accepts 120 code points of 4-byte letters", async () => {
			const name = "𝒜".repeat(120);
			const { db } = projectsDb();

			const res = await post(await start(db), { name });

			expect(res.statusCode).toBe(201);
			expect(res.json()).toMatchObject({ name });
		});

		describe("REQ-002 a bad name is 400 with the name rule", () => {
			const refusals: [string, string, string][] = [
				[
					"a control character",
					JSON.stringify({ name: "a\u0001b" }),
					"body/name must not contain control characters",
				],
				[
					"a lone surrogate",
					JSON.stringify({ name: "a\ud800b" }),
					"body/name must be well-formed text",
				],
				[
					"blanks",
					JSON.stringify({ name: "  " }),
					"body/name must not be blank",
				],
				[
					"121 code points",
					JSON.stringify({ name: "a".repeat(121) }),
					"body/name must NOT have more than 120 characters",
				],
				[
					"121 four-byte code points",
					JSON.stringify({ name: "𝒜".repeat(121) }),
					"body/name must NOT have more than 120 characters",
				],
			];

			it.each(refusals)("%s", async (_title, payload, message) => {
				const { db, statements } = projectsDb();
				const target = await start(db);

				const withCredential = await post(target, payload);
				const withoutCredential = await send(
					target,
					"POST",
					"/projects",
					json,
					payload,
				);

				expect(withCredential.statusCode).toBe(400);
				expect(withCredential.headers["cache-control"]).toBe("no-store");
				expect(withCredential.json()).toStrictEqual(badRequest(message));
				expect(withoutCredential.statusCode).toBe(400);
				expect(withoutCredential.json()).toStrictEqual(badRequest(message));
				expect(projectStatements(statements)).toStrictEqual([]);
			});
		});

		it("REQ-002 POST /projects with a name that exists is 409 name_taken", async () => {
			const { db } = projectsDb([projectRow()], { insertError: true });

			const res = await post(await start(db), { name: "home" });

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "name_taken" });
		});

		it("REQ-002 the 501st project is 409 too_many_projects and inserts nothing", async () => {
			const { db, statements } = projectsDb([], { count: 500 });

			const res = await post(await start(db), { name: "Work" });

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "too_many_projects" });
			expect(writes(statements)).toStrictEqual([]);
		});

		it.each([
			["an unknown parent", unknownId],
			["a sub-project as parent", billsId],
		])(
			"REQ-002 POST /projects with %s is 400 and inserts nothing",
			async (_title, parentId) => {
				const { db, statements } = projectsDb([
					projectRow(),
					projectRow({ id: billsId, name: "Bills", parentId: homeId }),
				]);

				const res = await post(await start(db), { name: "Work", parentId });

				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual(
					badRequest("body/parentId must name a live top-level project"),
				);
				expect(writes(statements)).toStrictEqual([]);
			},
		);
	});

	describe("PATCH /projects/:id", () => {
		it("REQ-002 PATCH renames Home to HOME and pins it", async () => {
			const { db, statements } = projectsDb([projectRow()], {
				open: { [homeId]: 3 },
			});

			const res = await patch(await start(db), homeId, {
				name: "HOME",
				pinned: true,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual(
				projectBody({ name: "HOME", pinned: true }, 3),
			);
			const update = statements.find((s) => /^update "projects"/.test(s.text));
			expect(update?.params).toContain("HOME");
			expect(update?.params).toContain(true);
		});

		it("REQ-002 PATCH {parentId: null} moves a sub-project to the top level", async () => {
			const { db } = projectsDb([
				projectRow(),
				projectRow({ id: billsId, name: "Bills", parentId: homeId }),
			]);

			const res = await patch(await start(db), billsId, { parentId: null });

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual(
				projectBody({ id: billsId, name: "Bills", parentId: null }),
			);
		});

		it("REQ-002 PATCH {parentId} gives a top-level project a parent", async () => {
			const { db } = projectsDb([
				projectRow(),
				projectRow({ id: workId, name: "Work" }),
			]);

			const res = await patch(await start(db), workId, { parentId: homeId });

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual(
				projectBody({ id: workId, name: "Work", parentId: homeId }),
			);
		});

		describe("REQ-002 the parent rules are 400 and write nothing", () => {
			const world = () => [
				projectRow(),
				projectRow({ id: billsId, name: "Bills", parentId: homeId }),
				projectRow({ id: workId, name: "Work" }),
				projectRow({
					id: oldId,
					name: "Old",
					archivedAt: CREATED,
				}),
			];
			const refusals: [string, string, string, string][] = [
				[
					"a parent that is a sub-project",
					workId,
					billsId,
					"body/parentId must name a live top-level project",
				],
				[
					"itself as the parent",
					workId,
					workId,
					"body/parentId must name a live top-level project",
				],
				[
					"an archived parent",
					workId,
					oldId,
					"body/parentId must name a live top-level project",
				],
				[
					"an unknown parent",
					workId,
					unknownId,
					"body/parentId must name a live top-level project",
				],
				[
					"a parent for a project with sub-projects",
					homeId,
					workId,
					"body/parentId is not allowed on a project with sub-projects",
				],
			];

			it.each(refusals)("%s", async (_title, id, parentId, message) => {
				const { db, statements } = projectsDb(world());

				const res = await patch(await start(db), id, { parentId });

				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual(badRequest(message));
				expect(writes(statements)).toStrictEqual([]);
			});
		});

		it.each([
			["name", { name: "Renamed" }],
			["pinned", { pinned: true }],
			["color", { color: "blue" }],
		])(
			"REQ-002 PATCH %s of an archived project is 400 'is not allowed on an archived project'",
			async (key, body) => {
				const { db, statements } = projectsDb([
					projectRow({ archivedAt: CREATED }),
				]);

				const res = await patch(await start(db), homeId, body);

				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual(
					badRequest(`body/${key} is not allowed on an archived project`),
				);
				expect(writes(statements)).toStrictEqual([]);
			},
		);

		it("REQ-002 PATCH {archived: true} archives the project", async () => {
			const { db } = projectsDb([projectRow()]);

			const res = await patch(await start(db), homeId, { archived: true });

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual(projectBody({ archivedAt: NOW }));
		});

		it("REQ-002 PATCH {archived: false} unarchives an archived project", async () => {
			const { db } = projectsDb([projectRow({ archivedAt: CREATED })]);

			const res = await patch(await start(db), homeId, { archived: false });

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual(projectBody({ archivedAt: null }));
		});

		it("REQ-002 unarchiving a sub-project under an archived parent is 409 parent_archived", async () => {
			const { db, statements } = projectsDb([
				projectRow({ archivedAt: CREATED }),
				projectRow({
					id: billsId,
					name: "Bills",
					parentId: homeId,
					archivedAt: CREATED,
				}),
			]);

			const res = await patch(await start(db), billsId, { archived: false });

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "parent_archived" });
			expect(writes(statements)).toStrictEqual([]);
		});

		it("REQ-002 PATCH to a name that exists is 409 name_taken", async () => {
			const { db } = projectsDb([projectRow()], { updateError: true });

			const res = await patch(await start(db), homeId, { name: "work" });

			expect(res.statusCode).toBe(409);
			expect(res.json()).toStrictEqual({ error: "name_taken" });
		});

		it("REQ-002 PATCH of an unknown or deleted project is 404", async () => {
			const { db, statements } = projectsDb([
				projectRow({ deletedAt: CREATED }),
			]);
			const target = await start(db);

			const unknown = await patch(target, unknownId, { pinned: true });
			const deleted = await patch(target, homeId, { pinned: true });

			for (const res of [unknown, deleted]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(notFound);
			}
			expect(writes(statements)).toStrictEqual([]);
		});
	});

	describe("DELETE /projects/:id", () => {
		it("REQ-002 DELETE is 204 and marks the project and its sub-project deleted", async () => {
			const { db, statements, rows } = projectsDb([
				projectRow(),
				projectRow({ id: billsId, name: "Bills", parentId: homeId }),
				projectRow({ id: workId, name: "Work" }),
			]);

			const res = await send(await start(db), "DELETE", `/projects/${homeId}`);

			expect(res.statusCode).toBe(204);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.body).toBe("");
			expect(rows[homeId]?.deletedAt).toBe(NOW);
			expect(rows[billsId]?.deletedAt).toBe(NOW);
			expect(rows[workId]?.deletedAt).toBeNull();
			const updated = writes(statements).map((s) => s.text.split(" set ")[0]);
			expect(updated).toStrictEqual([
				'update "projects"',
				'update "sections"',
				'update "tasks"',
			]);
		});

		it("DELETE of an unknown or deleted project is 404 and writes nothing", async () => {
			const { db, statements } = projectsDb([
				projectRow({ deletedAt: CREATED }),
			]);
			const target = await start(db);

			const unknown = await send(target, "DELETE", `/projects/${unknownId}`);
			const deleted = await send(target, "DELETE", `/projects/${homeId}`);

			for (const res of [unknown, deleted]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(notFound);
			}
			expect(writes(statements)).toStrictEqual([]);
		});
	});

	describe("GET /projects", () => {
		const world = () => [
			projectRow(),
			projectRow({
				id: billsId,
				name: "Bills",
				color: "blue",
				parentId: homeId,
				position: 1,
				pinned: true,
				archivedAt: CREATED,
			}),
		];

		it("GET /projects?date= answers ProjectList without sections", async () => {
			const { db, statements } = projectsDb(world(), {
				counts: { inbox: 2, today: 5 },
				open: { [homeId]: 3 },
			});

			const res = await send(
				await start(db),
				"GET",
				"/projects?date=2026-12-01",
			);

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				projects: [
					projectBody({}, 3),
					projectBody({
						id: billsId,
						name: "Bills",
						color: "blue",
						parentId: homeId,
						pinned: true,
						archivedAt: CREATED,
					}),
				],
				counts: { inbox: 2, today: 5 },
			});
			const counted = statements.find((s) => s.text.includes('"due_date" <='));
			expect(counted?.params).toContain("2026-12-01");
		});

		it("GET /projects without ?date uses the server's UTC date", async () => {
			const { db, statements } = projectsDb(world());
			const target = await start(db);
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2026-11-22T23:30:00.000Z"));

			const res = await send(target, "GET", "/projects");

			expect(res.statusCode).toBe(200);
			const counted = statements.find((s) => s.text.includes('"due_date" <='));
			expect(counted?.params).toContain("2026-11-22");
		});

		it("GET /projects?date=2026-02-30 is 400 and reads nothing", async () => {
			const { db, statements } = projectsDb(world());

			const res = await send(
				await start(db),
				"GET",
				"/projects?date=2026-02-30",
			);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual(
				badRequest("querystring/date must be a real calendar date"),
			);
			expect(projectStatements(statements)).toStrictEqual([]);
		});

		it("GET /projects?date=x is 400 and reads nothing", async () => {
			const { db, statements } = projectsDb(world());

			const res = await send(await start(db), "GET", "/projects?date=x");

			expect(res.statusCode).toBe(400);
			expect(res.json()).toMatchObject({
				statusCode: 400,
				code: "FST_ERR_VALIDATION",
				message: expect.stringContaining("querystring/date"),
			});
			expect(projectStatements(statements)).toStrictEqual([]);
		});
	});

	describe("GET /projects/:id/tasks", () => {
		it("GET /projects/:id/tasks answers the project, sections and both task lists", async () => {
			const { db } = projectsDb([projectRow()], {
				counted: { open: 1, completed: 1 },
				sections: [
					{
						id: sectionId,
						projectId: homeId,
						name: "Bills",
						createdAt: CREATED,
						tasks: 2,
					},
				],
				openTasks: [taskRow({ projectId: homeId, sectionId })],
				completedTasks: [
					taskRow({
						id: doneId,
						title: "Pay tax",
						dueDate: null,
						dueTime: null,
						description: null,
						completedAt: NOW,
						projectId: homeId,
					}),
				],
			});
			const ref = { id: homeId, name: "Home", color: "red" };

			const res = await send(
				await start(db),
				"GET",
				`/projects/${homeId}/tasks`,
			);

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				project: projectBody({}, 1),
				sections: [
					{
						id: sectionId,
						projectId: homeId,
						name: "Bills",
						createdAt: CREATED,
						tasks: 2,
					},
				],
				tasks: [
					{
						id: taskId,
						title: "Pay rent",
						priority: 2,
						dueDate: "2026-12-01",
						dueTime: "09:30",
						recurrence: null,
						completedAt: null,
						createdAt: CREATED,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
						project: ref,
						sectionId,
					},
				],
				count: 1,
				completed: {
					tasks: [
						{
							id: doneId,
							title: "Pay tax",
							priority: 2,
							dueDate: null,
							dueTime: null,
							recurrence: null,
							completedAt: NOW,
							createdAt: CREATED,
							parentId: null,
							labels: [],
							subtasks: { done: 0, total: 0 },
							project: ref,
							sectionId: null,
						},
					],
					count: 1,
				},
			});
		});

		it("GET /projects/:id/tasks of an archived project still answers", async () => {
			const { db } = projectsDb([projectRow({ archivedAt: CREATED })]);

			const res = await send(
				await start(db),
				"GET",
				`/projects/${homeId}/tasks`,
			);

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual({
				project: projectBody({ archivedAt: CREATED }),
				sections: [],
				tasks: [],
				count: 0,
				completed: { tasks: [], count: 0 },
			});
		});

		it("GET /projects/:id/tasks is 404 for a deleted or unknown project", async () => {
			const { db } = projectsDb([projectRow({ deletedAt: CREATED })]);
			const target = await start(db);

			const deleted = await send(target, "GET", `/projects/${homeId}/tasks`);
			const unknown = await send(target, "GET", `/projects/${unknownId}/tasks`);

			for (const res of [deleted, unknown]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(notFound);
			}
		});
	});

	describe("GET /projects/:id/cascade", () => {
		it("REQ-002 GET /projects/:id/cascade answers the store counts", async () => {
			const { db } = projectsDb([projectRow()], {
				cascade: { found: "1", tasks: "7", sections: "3", sub_projects: "1" },
			});

			const res = await send(
				await start(db),
				"GET",
				`/projects/${homeId}/cascade`,
			);

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				tasks: 7,
				sections: 3,
				subProjects: 1,
			});
		});

		it("REQ-002 GET /projects/:id/cascade is 404 for a deleted or unknown project", async () => {
			const { db } = projectsDb([], {
				cascade: { found: "0", tasks: "0", sections: "0", sub_projects: "0" },
			});
			const target = await start(db);

			const deleted = await send(target, "GET", `/projects/${homeId}/cascade`);
			const unknown = await send(
				target,
				"GET",
				`/projects/${unknownId}/cascade`,
			);

			for (const res of [deleted, unknown]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(notFound);
			}
		});
	});

	describe("GET /inbox", () => {
		it("REQ-002 AC-06 GET /inbox lists the tasks without a project with their count", async () => {
			const { db } = projectsDb([], {
				inboxCount: 2,
				openTasks: [
					taskRow(),
					taskRow({
						id: doneId,
						title: "Buy milk",
						priority: 4,
						dueDate: null,
						dueTime: null,
						description: null,
					}),
				],
			});

			const res = await send(await start(db), "GET", "/inbox");

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				tasks: [
					{
						id: taskId,
						title: "Pay rent",
						priority: 2,
						dueDate: "2026-12-01",
						dueTime: "09:30",
						recurrence: null,
						completedAt: null,
						createdAt: CREATED,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
						project: null,
						sectionId: null,
					},
					{
						id: doneId,
						title: "Buy milk",
						priority: 4,
						dueDate: null,
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: CREATED,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
						project: null,
						sectionId: null,
					},
				],
				count: 2,
			});
		});

		it("GET /inbox answers an empty list", async () => {
			const { db } = projectsDb();

			const res = await send(await start(db), "GET", "/inbox");

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual({ tasks: [], count: 0 });
		});
	});

	describe("REQ-010 every route", () => {
		const world = () => [projectRow()];
		const payloadOf = (route: RouteCase) =>
			route.body === undefined ? undefined : JSON.stringify(route.body);
		const headersOf = (route: RouteCase, extra: Record<string, string>) =>
			route.body === undefined ? extra : { ...extra, ...json };

		it.each(routes)(
			"$name: 401 without a credential or with a wrong one",
			async (route) => {
				const { db, statements } = projectsDb(world());
				const target = await start(db);
				const wrong = { authorization: "Bearer waw_dev_wrong" };

				const replies = [
					await send(
						target,
						route.method,
						route.url,
						headersOf(route, {}),
						payloadOf(route),
					),
					await send(
						target,
						route.method,
						route.url,
						headersOf(route, wrong),
						payloadOf(route),
					),
				];

				for (const res of replies) {
					expect(res.statusCode).toBe(401);
					expect(res.headers["cache-control"]).toBe("no-store");
					expect(res.json()).toStrictEqual({ error: "unauthorized" });
				}
				expect(projectStatements(statements)).toStrictEqual([]);
			},
		);

		it.each(writeRoutes)(
			"$name: a cookie write without the server Origin is 403",
			async (route) => {
				const { db, counts, statements } = projectsDb(world());
				const target = await start(db);
				const cookieSend = (extra: Record<string, string>) =>
					send(
						target,
						route.method,
						route.url,
						headersOf(route, { cookie: sessionCookie, ...extra }),
						payloadOf(route),
					);

				const foreign = await cookieSend({ origin: "http://evil.example" });
				const none = await cookieSend({});

				expect(foreign.statusCode).toBe(403);
				expect(none.statusCode).toBe(403);
				expect(counts.lookups).toBe(0);
				expect(projectStatements(statements)).toStrictEqual([]);
			},
		);

		it.each(bodyRoutes)("$name: text/plain is 415", async (route) => {
			const { db, statements } = projectsDb(world());

			const res = await send(
				await start(db),
				route.method,
				route.url,
				{ ...bearer, "content-type": "text/plain" },
				"Work",
			);

			expect(res.statusCode).toBe(415);
			expect(projectStatements(statements)).toStrictEqual([]);
		});

		it("DELETE /projects/:id with text/plain is 415", async () => {
			const { db, statements } = projectsDb(world());

			const res = await send(
				await start(db),
				"DELETE",
				`/projects/${homeId}`,
				{ ...bearer, "content-type": "text/plain" },
				"Work",
			);

			expect(res.statusCode).toBe(415);
			expect(projectStatements(statements)).toStrictEqual([]);
		});

		it.each(limitRoutes)(
			"$name: bodyLimit + 1 bytes are 413 before authentication",
			async (route) => {
				const { db, counts, statements } = projectsDb(world());
				const target = await start(db);
				const limit = route.limit ?? 0;
				const payload =
					route.body === undefined
						? " ".repeat(limit + 1)
						: paddedBody(route.body, limit + 1);

				const res = await send(target, route.method, route.url, json, payload);

				expect(res.statusCode).toBe(413);
				expect(res.json().code).toBe("FST_ERR_CTP_BODY_TOO_LARGE");
				expect(counts.lookups).toBe(0);
				expect(projectStatements(statements)).toStrictEqual([]);
			},
		);

		it.each(bodyRoutes)(
			"$name: exactly bodyLimit bytes pass the limit",
			async (route) => {
				const { db } = projectsDb(world());

				const res = await send(
					await start(db),
					route.method,
					route.url,
					{ ...bearer, ...json },
					paddedBody(route.body ?? {}, route.limit ?? 0),
				);

				expect(res.statusCode).toBe(route.ok);
			},
		);

		it.each(idRoutes)("$name: a bad :id is 400", async (route) => {
			const { db, statements } = projectsDb(world());
			const url = route.url.replace(homeId, "not-an-id");

			const res = await send(
				await start(db),
				route.method,
				url,
				{ ...bearer, ...(route.body === undefined ? {} : json) },
				payloadOf(route),
			);

			expect(res.statusCode).toBe(400);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toMatchObject({
				statusCode: 400,
				code: "FST_ERR_VALIDATION",
				error: "Bad Request",
				message: expect.stringContaining("params/id"),
			});
			expect(projectStatements(statements)).toStrictEqual([]);
		});

		describe("a malformed body is 400 before authentication and writes nothing", () => {
			const refusals: [string, Method, string, string, string][] = [
				[
					"POST extra key",
					"POST",
					"/projects",
					JSON.stringify({ name: "Work", extra: 1 }),
					"body must NOT have additional properties",
				],
				[
					"POST without a name",
					"POST",
					"/projects",
					JSON.stringify({}),
					"body must have required property 'name'",
				],
				[
					"POST name as a number",
					"POST",
					"/projects",
					JSON.stringify({ name: 1 }),
					"body/name must be string",
				],
				[
					"POST pinned as a string",
					"POST",
					"/projects",
					JSON.stringify({ name: "Work", pinned: "true" }),
					"body/pinned must be boolean",
				],
				[
					"POST parentId as a number",
					"POST",
					"/projects",
					JSON.stringify({ name: "Work", parentId: 1 }),
					"body/parentId must be string",
				],
				[
					"POST colour outside the six",
					"POST",
					"/projects",
					JSON.stringify({ name: "Work", color: "pink" }),
					"body/color must be one of red, blue, green, amber, violet, black",
				],
				[
					"PATCH {}",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({}),
					"body must NOT have fewer than 1 properties",
				],
				[
					"PATCH extra key",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ pinned: true, extra: 1 }),
					"body must NOT have additional properties",
				],
				[
					"PATCH pinned as a string",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ pinned: "yes" }),
					"body/pinned must be boolean",
				],
				[
					"PATCH archived as a string",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ archived: "true" }),
					"body/archived must be boolean",
				],
				[
					"PATCH name as a number",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ name: 5 }),
					"body/name must be string",
				],
				[
					"PATCH parentId as a number",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ parentId: 5 }),
					"body/parentId must be string or null",
				],
				[
					"PATCH colour outside the six",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ color: "pink" }),
					"body/color must be one of red, blue, green, amber, violet, black",
				],
				[
					"PATCH name with a control character",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ name: "a\u0007b" }),
					"body/name must not contain control characters",
				],
				[
					"PATCH name of 121 code points",
					"PATCH",
					`/projects/${homeId}`,
					JSON.stringify({ name: "a".repeat(121) }),
					"body/name must NOT have more than 120 characters",
				],
			];

			it.each(refusals)("%s", async (_title, method, url, payload, message) => {
				const { db, statements } = projectsDb(world());
				const target = await start(db);

				const withCredential = await send(
					target,
					method,
					url,
					{ ...bearer, ...json },
					payload,
				);
				const withoutCredential = await send(
					target,
					method,
					url,
					json,
					payload,
				);

				expect(withCredential.statusCode).toBe(400);
				expect(withCredential.json()).toStrictEqual(badRequest(message));
				expect(withoutCredential.statusCode).toBe(400);
				expect(withoutCredential.json()).toStrictEqual(badRequest(message));
				expect(projectStatements(statements)).toStrictEqual([]);
			});

			it("a body that is not JSON is 400 with no-store, with or without a credential", async () => {
				const { db, statements } = projectsDb(world());
				const target = await start(db);

				const withCredential = await post(target, "{");
				const withoutCredential = await send(
					target,
					"POST",
					"/projects",
					json,
					"{",
				);

				for (const res of [withCredential, withoutCredential]) {
					expect(res.statusCode).toBe(400);
					expect(res.headers["cache-control"]).toBe("no-store");
				}
				expect(projectStatements(statements)).toStrictEqual([]);
			});
		});
	});
});
