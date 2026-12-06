import { EventEmitter } from "node:events";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const homeId = "5b3e4c10-7d9f-4e3c-9041-ac8d6f2e9037";
const labelId = "6c4f5d21-8eaf-4f4d-a152-bd9e7a3fa148";
const filterId = "7d506e32-9fb0-405e-b263-ce0f8b40b259";
const otherId = "8e617f43-a0c1-416f-8374-df109c51c36a";
const unknownId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const T1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const sessionCookie = `waw_session=waw_ses_${"S".repeat(43)}`;
const host = "127.0.0.1:3000";
const serverOrigin = "http://127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };
const CREATED = "2026-11-29T10:00:00.000Z";
const date = "2026-12-01";
const FILTERS_LOCK_KEY = 72_026_209;

type Row = Record<string, unknown>;
type Statement = { text: string; params: unknown[] };

const badRequest = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

/** A filters row as the driver answers it. */
function filterRow(overrides: Row = {}): Row {
	return {
		id: filterId,
		name: "Work",
		conditions: { text: "water" },
		createdAt: CREATED,
		updatedAt: CREATED,
		...overrides,
	};
}

const homeRef = {
	state: "live",
	id: homeId,
	name: "Home",
	color: "red",
};
const labelRef = {
	state: "live",
	id: labelId,
	name: "urgent",
	color: "blue",
};

const camel = (column: string) =>
	column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** The value a `set` or `values` entry gives a column: a parameter, `null`, or SQL such as `now()`. */
function applied(text: string, params: unknown[]): unknown {
	const param = /^\$(\d+)$/.exec(text);
	if (param) {
		return params[Number(param[1]) - 1];
	}
	return text === "null" ? null : text === "default" ? undefined : CREATED;
}

/** A jsonb parameter reaches the driver as JSON text. */
const decoded = (value: unknown) =>
	typeof value === "string" ? JSON.parse(value) : value;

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

/** The row an `insert into "filters"` stores: the given columns over the defaults. */
function insertedRow({ text, params }: Statement): Row {
	const match =
		/^insert into "filters" \((.*?)\) values \((.*)\) returning/s.exec(text);
	const columns = (match?.[1] ?? "")
		.split(", ")
		.map((c) => c.replace(/"/g, ""));
	const values = (match?.[2] ?? "").split(", ");
	const row = filterRow({ id: "", name: "", conditions: {} });
	columns.forEach((column, index) => {
		const value = applied(values[index] ?? "", params);
		if (value !== undefined) {
			row[camel(column)] = column === "conditions" ? decoded(value) : value;
		}
	});
	return row;
}

/** Statements that change a filter: none may be sent when a call is refused. */
const filterWrites = (statements: Statement[]) =>
	statements.filter((s) =>
		/^(insert into|update|delete from) "filters"/.test(s.text),
	);

const updates = (statements: Statement[]) =>
	statements.filter((s) => /^update "filters"/.test(s.text));

/** The comma-separated items of a select list, outside parentheses. */
function selectItems(text: string): string[] {
	const list = /^select (.*?) from "filters"/s.exec(text)?.[1] ?? "";
	const items: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < list.length; i += 1) {
		const char = list[i];
		if (char === "(") depth += 1;
		else if (char === ")") depth -= 1;
		else if (char === "," && depth === 0) {
			items.push(list.slice(start, i).trim());
			start = i + 1;
		}
	}
	if (list.length > 0) items.push(list.slice(start).trim());
	return items;
}

/** A list row as the driver answers it in array mode: the `tasks` columns. */
function arrayRow(row: Row): unknown[] {
	return Object.keys(getTableColumns(schema.tasks)).map(
		(key) => row[key] ?? null,
	);
}

const taskRow = {
	id: T1,
	title: "Water plants",
	priority: 4,
	dueDate: null,
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: "2026-11-26T10:00:00.000Z",
	updatedAt: "2026-11-26T10:00:00.000Z",
	description: "Notes",
	parentId: null,
	projectId: null,
	sectionId: null,
};

type QueryConfig = { text: string; rowMode?: string; values?: unknown[] };

/**
 * A pg client checked out of a pool, as `readSnapshot` uses it: an EventEmitter (its class name
 * has no "Pool" in it, or Drizzle would take it for a pool) that answers by the query config.
 */
class FakeConnection extends EventEmitter {
	answer: (config: QueryConfig, params: unknown[]) => Promise<unknown>;

	constructor(
		answer: (config: QueryConfig, params: unknown[]) => Promise<unknown>,
	) {
		super();
		this.answer = answer;
	}

	query(
		config: string | QueryConfig,
		params: unknown[] = [],
	): Promise<unknown> {
		return this.answer(
			typeof config === "string" ? { text: config } : config,
			params,
		);
	}

	release(): void {}
}

type Options = {
	/** What `select count(*) from "filters"` answers; default the number of rows. */
	count?: number;
	/** The open count of each filter of the counts select, in its column order. */
	openCounts?: number[];
	insertError?: boolean;
	/** Open tasks that the snapshot connection would list, if it were asked. */
	openTasks?: Row[];
};

/**
 * A real drizzle database over a fake pg client that knows one device token, a world of filters
 * rows, one project and one label. It answers the statements of the filter store by their text,
 * applies the inserts and updates of "filters" (and refuses a name that exists, ignoring case,
 * with 23505), answers task lists on a connection of its own, and records every statement.
 */
function filtersDb(seed: Row[] = [], options: Options = {}) {
	const statements: Statement[] = [];
	const counts = { lookups: 0, snapshots: 0 };
	const rows: Record<string, Row> = {};
	for (const row of seed) {
		rows[String(row.id)] = row;
	}
	const refs: Record<string, Row> = {
		[homeId]: {
			id: homeId,
			name: "Home",
			color: "red",
			archivedAt: null,
			deletedAt: null,
		},
		[labelId]: { id: labelId, name: "urgent", color: "blue" },
	};
	const taken = (name: unknown, except: unknown) =>
		Object.values(rows).some(
			(row) =>
				row.id !== except &&
				String(row.name).toLowerCase() === String(name).toLowerCase(),
		);
	const duplicate = () =>
		Object.assign(new Error("duplicate key"), {
			code: "23505",
			constraint: "filters_name_key",
		});
	/** The values of one select item over a filters row and the refs of its conditions. */
	const itemValue = (item: string, row: Row): unknown => {
		// A single-table select prints its columns without the table: `"conditions"`.
		const match =
			/"(\w+)"\."(\w+)"(?: as "\w+")?$/.exec(item) ??
			/^()"(\w+)"(?: as "\w+")?$/.exec(item);
		if (!match) return null;
		const [, table = "", column = ""] = match;
		const conditions = (row.conditions ?? {}) as Record<string, unknown>;
		const key = camel(column);
		if (table.includes("label")) {
			return refs[String(conditions.label)]?.[key] ?? null;
		}
		if (table.includes("project")) {
			return refs[String(conditions.project)]?.[key] ?? null;
		}
		return row[key] ?? null;
	};
	const respond = ({ text, params }: Statement): Row[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (text.startsWith("select pg_advisory_xact_lock")) {
			return [];
		}
		if (/^insert into "filters"/.test(text)) {
			const row = insertedRow({ text, params });
			if (options.insertError || taken(row.name, row.id)) throw duplicate();
			rows[String(row.id)] = row;
			return [{ ...row }];
		}
		if (/^update "filters"/.test(text)) {
			const values = setOf({ text, params });
			const target = params
				.map((param) => rows[String(param).toLowerCase()])
				.find((row) => row !== undefined);
			if (!target) return [];
			if (values.name !== undefined && taken(values.name, target.id)) {
				throw duplicate();
			}
			if (values.name !== undefined) target.name = values.name;
			if (values.conditions !== undefined) {
				target.conditions = decoded(values.conditions);
			}
			return text.includes("returning") ? [{ ...target }] : [];
		}
		if (/^(update|delete)\b/.test(text)) {
			return [];
		}
		// The counts statement has one `count(*) filter (` column per filter. Its first `from`
		// may sit in a condition (a label subquery), so it is told apart before the table is.
		if (text.includes("count(*) filter (")) {
			const columns = text.match(/count\(\*\) filter \(/g) ?? [];
			return [
				Object.fromEntries(
					columns.map((_, i) => [`c${i}`, options.openCounts?.[i] ?? 0]),
				),
			];
		}
		const table = /^select .*?\sfrom "(\w+)"/s.exec(text)?.[1];
		if (table === "filters") {
			if (/^select count\(\*\)/.test(text) && !text.includes(" join ")) {
				return [{ count: options.count ?? Object.keys(rows).length }];
			}
			const wanted = params.map((param) => String(param).toLowerCase());
			const found = Object.values(rows).filter(
				(row) => !text.includes(" where ") || wanted.includes(String(row.id)),
			);
			const items = selectItems(text);
			if (items.length === 0) return found.map((row) => ({ ...row }));
			return found.map((row) =>
				Object.fromEntries(items.map((item, i) => [i, itemValue(item, row)])),
			);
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
		connect: async () => {
			counts.snapshots += 1;
			return new FakeConnection(async (config, params) => {
				const { text } = config;
				statements.push({ text, params });
				if (text.includes('order by "tasks"."completed_at" desc')) {
					return { rows: [] };
				}
				if (text.includes("count(*) filter")) {
					// The driver answers a count as a string.
					const open = String((options.openTasks ?? []).length);
					return { rows: [[open, "0"]] };
				}
				if (text.includes('"tasks"."completed_at" is null) order by')) {
					return { rows: (options.openTasks ?? []).map(arrayRow) };
				}
				// Writes and filter reads on a checked-out connection act as on the pool client.
				if (/"filters"|pg_advisory_xact_lock/.test(text)) {
					const result = respond({ text, params });
					return {
						rows:
							config.rowMode === "array"
								? result.map((r) => Object.values(r))
								: result,
						rowCount: result.length,
					};
				}
				return { rows: [] };
			});
		},
	};
	const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
	return { db, statements, counts, rows };
}

type Method = "GET" | "POST" | "PATCH";

describe("filters routes", () => {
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
			"/filters",
			{ ...bearer, ...json },
			typeof body === "string" ? body : JSON.stringify(body),
		);
	const patch = (target: FastifyInstance, id: string, body: object) =>
		send(
			target,
			"PATCH",
			`/filters/${id}`,
			{ ...bearer, ...json },
			JSON.stringify(body),
		);

	const notFound = { error: "not_found" };

	it("REQ-006 AC-27 GET /filters?date= lists with counts", async () => {
		const stored = [
			filterRow({
				id: filterId,
				name: "Home work",
				conditions: { project: homeId, label: labelId, due: "today" },
			}),
			filterRow({
				id: otherId,
				name: "Water",
				conditions: { text: "water" },
			}),
		];
		const { db } = filtersDb(stored, { openCounts: [2, 5] });
		const target = await start(db);

		const res = await send(target, "GET", `/filters?date=${date}`);

		expect(res.statusCode).toBe(200);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toStrictEqual({
			filters: [
				{
					id: filterId,
					name: "Home work",
					conditions: { project: homeId, label: labelId, due: "today" },
					createdAt: CREATED,
					project: homeRef,
					label: labelRef,
					count: 2,
				},
				{
					id: otherId,
					name: "Water",
					conditions: { text: "water" },
					createdAt: CREATED,
					project: null,
					label: null,
					count: 5,
				},
			],
		});

		for (const bad of ["2026-02-30", "0000-01-01"]) {
			const refused = await send(target, "GET", `/filters?date=${bad}`);

			expect(refused.statusCode, bad).toBe(400);
			expect(refused.json()).toStrictEqual({ error: "invalid_query" });
			expect(refused.headers["cache-control"]).toBe("no-store");
		}
	});

	it("POST answers 201", async () => {
		const { db, statements } = filtersDb();
		const target = await start(db);

		const res = await post(target, {
			name: "  Work  ",
			conditions: {
				text: "  water  ",
				project: homeId.toUpperCase(),
				label: labelId.toUpperCase(),
			},
		});

		expect(res.statusCode).toBe(201);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toStrictEqual({
			id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			name: "Work",
			conditions: { text: "water", project: homeId, label: labelId },
			createdAt: CREATED,
			project: homeRef,
			label: labelRef,
		});
		const texts = statements.map((s) => s.text);
		const lock = statements.findIndex(
			(s) =>
				s.text.startsWith("select pg_advisory_xact_lock") &&
				(s.params.includes(FILTERS_LOCK_KEY) ||
					s.text.includes(String(FILTERS_LOCK_KEY))),
		);
		const insert = texts.findIndex((t) =>
			t.startsWith('insert into "filters"'),
		);
		expect(lock).toBeGreaterThanOrEqual(0);
		expect(insert).toBeGreaterThan(lock);
		expect(statements[insert]?.params).toContain("Work");
	});

	describe("400 for an empty name, a control character, empty conditions, an unknown key", () => {
		const okConditions = { text: "water" };
		const refusals: [string, object, object][] = [
			[
				"an empty name",
				{ name: "", conditions: okConditions },
				badRequest("body/name must not be blank"),
			],
			[
				"a blank name",
				{ name: "   ", conditions: okConditions },
				badRequest("body/name must not be blank"),
			],
			[
				"a control character",
				{ name: "a\u0001b", conditions: okConditions },
				badRequest("body/name must not contain control characters"),
			],
			[
				"empty conditions",
				{ name: "Work", conditions: {} },
				{ error: "empty_conditions" },
			],
			[
				"an unknown top-level key",
				{ name: "Work", conditions: okConditions, extra: 1 },
				badRequest("body must NOT have additional properties"),
			],
			[
				"an unknown condition key",
				{ name: "Work", conditions: { due: "today", colour: "red" } },
				{ error: "invalid_conditions" },
			],
			[
				"a bad condition value",
				{ name: "Work", conditions: { priority: "p2" } },
				{ error: "invalid_conditions" },
			],
			[
				"a blank text condition",
				{ name: "Work", conditions: { text: "   " } },
				{ error: "invalid_conditions" },
			],
		];

		it.each(refusals)("%s", async (_title, payload, expected) => {
			const { db, statements } = filtersDb();
			const target = await start(db);

			const res = await post(target, payload);

			expect(res.statusCode).toBe(400);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual(expected);
			expect(filterWrites(statements)).toStrictEqual([]);
		});
	});

	it("409 name_taken ignoring case and too_many_filters", async () => {
		const taken = filtersDb([filterRow({ name: "Home" })]);
		const target = await start(taken.db);

		const same = await post(target, {
			name: " home ",
			conditions: { text: "water" },
		});

		expect(same.statusCode).toBe(409);
		expect(same.headers["cache-control"]).toBe("no-store");
		expect(same.json()).toStrictEqual({ error: "name_taken" });

		await target.close();
		const raced = filtersDb([], { insertError: true });
		const racing = await start(raced.db);

		const lost = await post(racing, {
			name: "Work",
			conditions: { text: "water" },
		});

		expect(lost.statusCode).toBe(409);
		expect(lost.json()).toStrictEqual({ error: "name_taken" });

		await racing.close();
		const full = filtersDb([], { count: 200 });
		const crowded = await start(full.db);

		const many = await post(crowded, {
			name: "Work",
			conditions: { text: "water" },
		});

		expect(many.statusCode).toBe(409);
		expect(many.headers["cache-control"]).toBe("no-store");
		expect(many.json()).toStrictEqual({ error: "too_many_filters" });
		expect(filterWrites(full.statements)).toStrictEqual([]);
	});

	it("PATCH renames, replaces conditions and refuses an empty body", async () => {
		const { db, statements, rows } = filtersDb([filterRow()]);
		const target = await start(db);

		const renamed = await patch(target, filterId, { name: " Home " });

		expect(renamed.statusCode).toBe(200);
		expect(renamed.headers["cache-control"]).toBe("no-store");
		expect(renamed.json()).toStrictEqual({
			id: filterId,
			name: "Home",
			conditions: { text: "water" },
			createdAt: CREATED,
			project: null,
			label: null,
		});
		expect(rows[filterId]?.name).toBe("Home");

		const replaced = await patch(target, filterId, {
			conditions: {
				text: " tea ",
				priority: "p1",
				label: labelId.toUpperCase(),
			},
		});

		expect(replaced.statusCode).toBe(200);
		expect(replaced.json()).toStrictEqual({
			id: filterId,
			name: "Home",
			conditions: { text: "tea", priority: "p1", label: labelId },
			createdAt: CREATED,
			project: null,
			label: labelRef,
		});
		expect(rows[filterId]?.conditions).toStrictEqual({
			text: "tea",
			priority: "p1",
			label: labelId,
		});
		const lock = statements.some(
			(s) =>
				s.text.startsWith("select pg_advisory_xact_lock") &&
				(s.params.includes(FILTERS_LOCK_KEY) ||
					s.text.includes(String(FILTERS_LOCK_KEY))),
		);
		expect(lock).toBe(true);

		const written = updates(statements).length;
		const empty = await patch(target, filterId, {});

		expect(empty.statusCode).toBe(400);
		expect(empty.json()).toMatchObject({
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
		});

		const noConditions = await patch(target, filterId, { conditions: {} });

		expect(noConditions.statusCode).toBe(400);
		expect(noConditions.json()).toStrictEqual({ error: "empty_conditions" });

		const unknownKey = await patch(target, filterId, {
			conditions: { due: "today", colour: "red" },
		});

		expect(unknownKey.statusCode).toBe(400);
		expect(unknownKey.json()).toStrictEqual({ error: "invalid_conditions" });

		const blank = await patch(target, filterId, { name: " " });

		expect(blank.statusCode).toBe(400);
		expect(blank.json()).toStrictEqual(
			badRequest("body/name must not be blank"),
		);
		const control = await patch(target, filterId, { name: "a\u0001b" });

		expect(control.statusCode).toBe(400);
		expect(control.json()).toStrictEqual(
			badRequest("body/name must not contain control characters"),
		);

		const extraKey = await patch(target, filterId, {
			name: "Work",
			extra: 1,
		});

		expect(extraKey.statusCode).toBe(400);
		expect(extraKey.json()).toStrictEqual(
			badRequest("body must NOT have additional properties"),
		);
		expect(updates(statements)).toHaveLength(written);

		const missing = await patch(target, unknownId, { name: "Other" });

		expect(missing.statusCode).toBe(404);
		expect(missing.json()).toStrictEqual(notFound);
		expect(rows[filterId]?.name).toBe("Home");
	});

	it("a change of case only is allowed", async () => {
		const { db } = filtersDb([
			filterRow({ id: filterId, name: "Work" }),
			filterRow({ id: otherId, name: "Home" }),
		]);
		const target = await start(db);

		const own = await patch(target, filterId, { name: "work" });

		expect(own.statusCode).toBe(200);
		expect(own.json()).toMatchObject({ id: filterId, name: "work" });

		const foreign = await patch(target, otherId, { name: "WORK" });

		expect(foreign.statusCode).toBe(409);
		expect(foreign.json()).toStrictEqual({ error: "name_taken" });
	});

	it("GET /filters/:id/tasks answers 200 with filter, open and completed, and 404 for a missing id", async () => {
		const { db } = filtersDb([filterRow()], { openTasks: [taskRow] });
		const target = await start(db);

		const res = await send(
			target,
			"GET",
			`/filters/${filterId}/tasks?date=${date}`,
		);

		expect(res.statusCode).toBe(200);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toStrictEqual({
			filter: {
				id: filterId,
				name: "Work",
				conditions: { text: "water" },
				createdAt: CREATED,
				project: null,
				label: null,
			},
			open: {
				tasks: [
					{
						id: T1,
						title: "Water plants",
						priority: 4,
						dueDate: null,
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: "2026-11-26T10:00:00.000Z",
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
						project: null,
						sectionId: null,
					},
				],
				count: 1,
			},
			completed: { tasks: [], count: 0 },
		});

		const missing = await send(
			target,
			"GET",
			`/filters/${unknownId}/tasks?date=${date}`,
		);

		expect(missing.statusCode).toBe(404);
		expect(missing.json()).toStrictEqual(notFound);

		const malformed = await send(
			target,
			"GET",
			`/filters/not-an-id/tasks?date=${date}`,
		);

		expect(malformed.statusCode).toBe(400);
		expect(malformed.json()).toMatchObject({ code: "FST_ERR_VALIDATION" });
	});

	it("401 without a token", async () => {
		const { db, statements, counts } = filtersDb([filterRow()]);
		const target = await start(db);
		const body = JSON.stringify({ name: "Work", conditions: { text: "x" } });
		const calls = [
			send(target, "GET", `/filters?date=${date}`, {}),
			send(target, "GET", "/filters?date=2026-02-30", {}),
			send(target, "POST", "/filters", json, body),
			send(target, "PATCH", `/filters/${filterId}`, json, body),
			send(target, "GET", `/filters/${filterId}/tasks?date=${date}`, {}),
		];

		for (const res of await Promise.all(calls)) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toStrictEqual({ error: "unauthorized" });
			expect(res.headers["www-authenticate"]).toMatch(/^Bearer/);
		}
		expect(counts).toStrictEqual({ lookups: 0, snapshots: 0 });
		expect(
			statements.filter((s) => s.text.includes('"filters"')),
		).toStrictEqual([]);
	});

	it("REQ-004 a session-cookie POST /filters and PATCH /filters/:id with the server's own Origin answer 201 and 200", async () => {
		const { db } = filtersDb([filterRow()]);
		const target = await start(db);
		const headers = { ...json, cookie: sessionCookie, origin: serverOrigin };

		const created = await send(
			target,
			"POST",
			"/filters",
			headers,
			JSON.stringify({ name: "Tea", conditions: { text: "tea" } }),
		);
		const renamed = await send(
			target,
			"PATCH",
			`/filters/${filterId}`,
			headers,
			JSON.stringify({ name: "Coffee" }),
		);

		expect(created.statusCode).toBe(201);
		expect(created.json()).toMatchObject({ name: "Tea" });
		expect(renamed.statusCode).toBe(200);
		expect(renamed.json()).toMatchObject({ id: filterId, name: "Coffee" });
	});

	it("REQ-004 a session-cookie POST /filters and PATCH /filters/:id with Origin https://evil.example, or without Origin, answer 403 csrf_forbidden and write nothing", async () => {
		const { db, statements, counts } = filtersDb([filterRow()]);
		const target = await start(db);
		const created = JSON.stringify({
			name: "Tea",
			conditions: { text: "tea" },
		});
		const renamed = JSON.stringify({ name: "Coffee" });
		const origins: Record<string, string>[] = [
			{ origin: "https://evil.example" },
			{},
		];

		for (const origin of origins) {
			const headers = { ...json, cookie: sessionCookie, ...origin };
			const results = [
				await send(target, "POST", "/filters", headers, created),
				await send(target, "PATCH", `/filters/${filterId}`, headers, renamed),
			];

			for (const res of results) {
				expect(res.statusCode).toBe(403);
				expect(res.json()).toStrictEqual({ error: "csrf_forbidden" });
				expect(res.headers["cache-control"]).toBe("no-store");
			}
		}
		expect(filterWrites(statements)).toStrictEqual([]);
		expect(counts.lookups).toBe(0);
	});

	it("Q11 a stored unknown condition key survives the replies of GET /filters and GET /filters/:id/tasks", async () => {
		const stored = { due: "today", colour: "red" };
		// The connection would list a task and count it, if it were asked.
		const { db } = filtersDb([filterRow({ conditions: stored })], {
			openCounts: [3],
			openTasks: [taskRow],
		});
		const target = await start(db);

		const list = await send(target, "GET", `/filters?date=${date}`);

		expect(list.statusCode).toBe(200);
		expect(list.json()).toStrictEqual({
			filters: [
				{
					id: filterId,
					name: "Work",
					conditions: stored,
					createdAt: CREATED,
					project: null,
					label: null,
					count: 0,
				},
			],
		});

		const tasks = await send(
			target,
			"GET",
			`/filters/${filterId}/tasks?date=${date}`,
		);

		expect(tasks.statusCode).toBe(200);
		expect(tasks.json()).toStrictEqual({
			filter: {
				id: filterId,
				name: "Work",
				conditions: stored,
				createdAt: CREATED,
				project: null,
				label: null,
			},
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		});
	});

	it("Q11 PATCH keeps a stored unknown key on rename and refuses a conditions edit", async () => {
		const stored = { due: "today", colour: "red" };
		const { db, statements, rows } = filtersDb([
			filterRow({ conditions: stored }),
		]);
		const target = await start(db);

		const conflict = await patch(target, filterId, {
			conditions: { due: "overdue" },
		});

		expect(conflict.statusCode).toBe(409);
		expect(conflict.headers["cache-control"]).toBe("no-store");
		expect(conflict.json()).toStrictEqual({ error: "conflict" });
		expect(updates(statements)).toStrictEqual([]);
		expect(rows[filterId]?.conditions).toStrictEqual(stored);

		const renamed = await patch(target, filterId, { name: "New" });

		expect(renamed.statusCode).toBe(200);
		expect(renamed.json()).toStrictEqual({
			id: filterId,
			name: "New",
			conditions: stored,
			createdAt: CREATED,
			project: null,
			label: null,
		});
		expect(rows[filterId]?.conditions).toStrictEqual(stored);
		const [update] = updates(statements);
		expect(update).toBeDefined();
		expect(setOf(update as Statement)).not.toHaveProperty("conditions");
	});

	it("D1 a stored filter with an unrecognised value of a known key is listed, matches nothing and keeps its conditions", async () => {
		const stored = { due: "tomorrow", colour: "red" };
		// The connection would list a task and count it, if it were asked.
		const { db, statements, rows } = filtersDb(
			[filterRow({ conditions: stored })],
			{ openCounts: [3], openTasks: [taskRow] },
		);
		const target = await start(db);
		const reply = {
			id: filterId,
			name: "Work",
			conditions: stored,
			createdAt: CREATED,
			project: null,
			label: null,
		};

		const list = await send(target, "GET", `/filters?date=${date}`);

		expect(list.statusCode).toBe(200);
		expect(list.json()).toStrictEqual({ filters: [{ ...reply, count: 0 }] });

		const tasks = await send(
			target,
			"GET",
			`/filters/${filterId}/tasks?date=${date}`,
		);

		expect(tasks.statusCode).toBe(200);
		expect(tasks.json()).toStrictEqual({
			filter: reply,
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		});

		const conflict = await patch(target, filterId, {
			conditions: { due: "today" },
		});

		expect(conflict.statusCode).toBe(409);
		expect(conflict.json()).toStrictEqual({ error: "conflict" });
		expect(updates(statements)).toStrictEqual([]);

		const renamed = await patch(target, filterId, { name: "Renamed" });

		expect(renamed.statusCode).toBe(200);
		expect(renamed.json()).toStrictEqual({ ...reply, name: "Renamed" });
		expect(rows[filterId]?.conditions).toStrictEqual(stored);
	});

	it("D1 a stored project or label value that is not a UUID gives null refs and keeps its conditions", async () => {
		const stored = { project: "inbox-v2", label: "work" };
		// The connection would list a task and count it, if it were asked.
		const { db, rows } = filtersDb([filterRow({ conditions: stored })], {
			openCounts: [3],
			openTasks: [taskRow],
		});
		const target = await start(db);
		const reply = {
			id: filterId,
			name: "Work",
			conditions: stored,
			createdAt: CREATED,
			project: null,
			label: null,
		};

		const list = await send(target, "GET", `/filters?date=${date}`);

		expect(list.statusCode).toBe(200);
		expect(list.json()).toStrictEqual({ filters: [{ ...reply, count: 0 }] });

		const tasks = await send(
			target,
			"GET",
			`/filters/${filterId}/tasks?date=${date}`,
		);

		expect(tasks.statusCode).toBe(200);
		expect(tasks.json()).toStrictEqual({
			filter: reply,
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		});

		const renamed = await patch(target, filterId, { name: "Renamed" });

		expect(renamed.statusCode).toBe(200);
		expect(renamed.json()).toStrictEqual({ ...reply, name: "Renamed" });
		expect(rows[filterId]?.conditions).toStrictEqual(stored);
	});

	it("Q11 POST /search refuses an unknown condition key", async () => {
		const { db } = filtersDb();
		const target = await start(db);

		const res = await send(
			target,
			"POST",
			"/search",
			{ ...bearer, ...json },
			JSON.stringify({
				conditions: { due: "today", colour: "red" },
				date: "2026-12-01",
			}),
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual({ error: "invalid_conditions" });
	});
});
