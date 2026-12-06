import { EventEmitter } from "node:events";
import { getTableColumns, getTableName, type Table } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { loggerOptions } from "../src/auth/device-auth.js";
import type { AppDb } from "../src/auth/device-store.js";
import { projects, taskLabels, tasks } from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const sessionToken = `waw_ses_${"A".repeat(43)}`;
const cookie = `waw_session=${sessionToken}`;
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const host = "127.0.0.1:3000";
const serverOrigin = "http://127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const invalidConditions = { error: "invalid_conditions" };
const invalidQuery = { error: "invalid_query" };
const T1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const date = "2026-11-22";
const body = { conditions: { text: "water" }, date };
const noActivity = { lookups: 0, taskSelects: 0, selects: 0, otherQueries: 0 };

const listRows = [
	{
		id: T1,
		title: "Water plants",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		// The driver hands timestamps over as strings.
		createdAt: "2026-11-26T10:00:00.000Z",
		updatedAt: "2026-11-26T10:00:00.000Z",
		description: "Notes",
		parentId: null,
		projectId: null,
		sectionId: null,
	},
];

/** A list row as the driver answers it in array mode: the `tasks` columns. */
function arrayRow(row: Record<string, unknown>): unknown[] {
	return Object.keys(getTableColumns(tasks)).map((key) => row[key] ?? null);
}

/** `n` arrays nested in each other. */
function nested(n: number): unknown {
	let value: unknown = [];
	for (let i = 1; i < n; i += 1) value = [value];
	return value;
}

/**
 * A pg client checked out of a pool, as `readSnapshot` uses it: an EventEmitter (its class name
 * has no "Pool" in it, or Drizzle would take it for a pool) that answers by the query text.
 */
class FakeConnection extends EventEmitter {
	answer: (text: string) => Promise<unknown>;

	constructor(answer: (text: string) => Promise<unknown>) {
		super();
		this.answer = answer;
	}

	query(config: string | { text: string }): Promise<unknown> {
		return this.answer(typeof config === "string" ? config : config.text);
	}

	release(): void {}
}

/**
 * A database that counts device lookups and task selects. One search runs up to three counted
 * task selects (the completed list, the counts, the open list) on a connection of its own, then
 * the labels and the subtask counts of the listed rows on the database.
 */
function fakeDb(options: { unknownTokens?: boolean; fail?: boolean } = {}) {
	const counts = { lookups: 0, taskSelects: 0, selects: 0, otherQueries: 0 };
	const failure = () =>
		Object.assign(new Error("Failed query: select … params: %water%"), {
			cause: { code: "22021" },
		});
	const connection = new FakeConnection(async (text) => {
		if (text.includes('order by "tasks"."completed_at" desc')) {
			counts.taskSelects += 1;
			return { rows: [] };
		}
		if (text.includes("count(*) filter")) {
			counts.taskSelects += 1;
			// The driver answers a count as a string.
			return { rows: [["1", "0"]] };
		}
		if (text.includes('"tasks"."completed_at" is null) order by')) {
			counts.taskSelects += 1;
			if (options.fail) throw failure();
			return { rows: listRows.map(arrayRow) };
		}
		if (!/^\s*(begin|commit|rollback)\b/i.test(text)) counts.otherQueries += 1;
		return { rows: [] };
	});
	const deviceQuery = {
		where: () => deviceQuery,
		limit: () => {
			counts.lookups += 1;
			return Promise.resolve(options.unknownTokens ? [] : [{ id: deviceId }]);
		},
	};
	// The builder fake of the labels, subtask counts, project refs and device lookups.
	const db = {
		$client: { connect: () => Promise.resolve(connection) },
		select: () => {
			counts.selects += 1;
			return {
				from: (source: Table) => {
					// By name: the autoloaded route has its own copy of the schema module.
					if (getTableName(source) === getTableName(taskLabels)) {
						return {
							innerJoin: () => ({
								where: () => ({ orderBy: () => Promise.resolve([]) }),
							}),
						};
					}
					if (getTableName(source) === getTableName(projects)) {
						return { innerJoin: () => ({ where: () => Promise.resolve([]) }) };
					}
					if (getTableName(source) === getTableName(tasks)) {
						return {
							where: () => ({ groupBy: () => Promise.resolve([]) }),
						};
					}
					return deviceQuery;
				},
			};
		},
	};
	return { db: db as unknown as AppDb, counts };
}

describe("POST /search", () => {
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
		headers: Record<string, string>,
		payload: string,
		contentType = "application/json",
	) {
		return target.inject({
			method: "POST",
			url: "/search",
			remoteAddress: "127.0.0.1",
			headers: { host, "content-type": contentType, ...headers },
			payload,
		});
	}

	it("REQ-004 POST /search answers 200 with no-store", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const res = await post(target, bearer, JSON.stringify(body));

		expect(res.statusCode).toBe(200);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toEqual({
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
		expect(res.json().open.tasks[0]).not.toHaveProperty("description");
		expect(counts.taskSelects).toBe(3);
	});

	it("REQ-004 AC-26 POST /search with preview answers completed null and runs no completed list", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const preview = await post(
			target,
			bearer,
			JSON.stringify({ ...body, preview: true }),
		);

		expect(preview.statusCode).toBe(200);
		expect(preview.json().completed).toBeNull();
		expect(counts.taskSelects).toBe(2);

		const empty = await post(
			target,
			bearer,
			JSON.stringify({ conditions: {}, date }),
		);

		expect(empty.statusCode).toBe(200);
	});

	it("REQ-007 POST /search without a token answers 401", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const anonymous = await post(target, {}, JSON.stringify(body));

		expect(anonymous.statusCode).toBe(401);
		expect(anonymous.json()).toEqual({ error: "unauthorized" });
		expect(anonymous.headers["www-authenticate"]).toMatch(/^Bearer/);
		expect(counts).toEqual(noActivity);

		await target.close();
		const unknown = fakeDb({ unknownTokens: true });
		const strict = await start(unknown.db);

		const forged = await post(strict, bearer, JSON.stringify(body));

		expect(forged.statusCode).toBe(401);
		expect(forged.json()).toEqual({ error: "unauthorized" });
		// Only the device lookup.
		expect(unknown.counts).toEqual({
			lookups: 1,
			taskSelects: 0,
			selects: 1,
			otherQueries: 0,
		});
	});

	it("REQ-004 a session-cookie POST /search with the server's own Origin answers 200", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const res = await post(
			target,
			{ cookie, origin: serverOrigin },
			JSON.stringify(body),
		);

		expect(res.statusCode).toBe(200);
		expect(res.headers["set-cookie"]).toBeUndefined();
		expect(counts.taskSelects).toBe(3);
	});

	it("REQ-004 a session-cookie POST /search with Origin https://evil.example, or without Origin, answers 403 csrf_forbidden and runs no query", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const foreign = await post(
			target,
			{ cookie, origin: "https://evil.example" },
			JSON.stringify(body),
		);
		const missing = await post(target, { cookie }, JSON.stringify(body));

		for (const res of [foreign, missing]) {
			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({ error: "csrf_forbidden" });
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		expect(counts).toEqual(noActivity);
	});

	it("REQ-004 400 invalid_conditions for an unknown body key and an unknown condition key", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const cases: Record<string, unknown>[] = [
			{ ...body, extra: 1 },
			{ conditions: { colour: "red" }, date },
			{ conditions: { text: "x".repeat(201) }, date },
			{ conditions: { text: "a\u0007b" }, date },
			{ conditions: { text: "\ud800" }, date },
			{ conditions: { text: "   " }, date },
			{ conditions: { project: "home" }, date },
			{ conditions: { priority: "p2" }, date },
			{ conditions: { label: "inbox" }, date },
			{ conditions: [], date },
			{ conditions: null, date },
			{ conditions: { text: nested(2000) }, date },
			{ conditions: { colour: "red" } },
			{ conditions: { colour: "red" }, date: "2026-02-30" },
		];

		for (const payload of cases) {
			const res = await post(target, bearer, JSON.stringify(payload));

			expect(res.statusCode, JSON.stringify(payload).slice(0, 80)).toBe(400);
			expect(res.json()).toEqual(invalidConditions);
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		expect(counts).toEqual(noActivity);

		// The body is checked before authentication.
		const anonymous = await post(
			target,
			{},
			JSON.stringify({ ...body, extra: 1 }),
		);

		expect(anonymous.statusCode).toBe(400);
		expect(anonymous.json()).toEqual(invalidConditions);
		expect(counts).toEqual(noActivity);
	});

	it("REQ-004 400 invalid_query for 2026-02-30 and 0000-01-01", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		for (const bad of ["2026-02-30", "0000-01-01"]) {
			const res = await post(
				target,
				bearer,
				JSON.stringify({ conditions: {}, date: bad }),
			);

			expect(res.statusCode, bad).toBe(400);
			expect(res.json()).toEqual(invalidQuery);
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		// Only the two device lookups: no task select, no other query.
		expect(counts).toEqual({
			lookups: 2,
			taskSelects: 0,
			selects: 2,
			otherQueries: 0,
		});

		for (const edge of ["9999-12-31", "0001-01-01"]) {
			const res = await post(
				target,
				bearer,
				JSON.stringify({ conditions: { due: "this-week" }, date: edge }),
			);

			expect(res.statusCode, edge).toBe(200);
		}

		// Authentication comes before the date rule.
		await target.close();
		const refused = fakeDb();
		const strict = await start(refused.db);
		const badDate = JSON.stringify({ conditions: {}, date: "2026-02-30" });

		const anonymous = await post(strict, {}, badDate);

		expect(anonymous.statusCode).toBe(401);
		expect(anonymous.json()).toEqual({ error: "unauthorized" });
		expect(refused.counts).toEqual(noActivity);

		const foreign = await post(
			strict,
			{ cookie, origin: "https://evil.example" },
			badDate,
		);

		expect(foreign.statusCode).toBe(403);
		expect(foreign.json()).toEqual({ error: "csrf_forbidden" });
		expect(refused.counts).toEqual(noActivity);
	});

	it("REQ-004 Fastify 400 for a missing date", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const cases: unknown[] = [
			{ conditions: {} },
			{ date },
			{ conditions: {}, date: 20261122 },
			{ conditions: {}, date: "2026-1-1" },
			{ conditions: {}, date: "10000-01-01" },
			{ conditions: {}, date, preview: "true" },
			[],
		];

		for (const payload of cases) {
			const res = await post(target, bearer, JSON.stringify(payload));

			expect(res.statusCode, JSON.stringify(payload)).toBe(400);
			expect(res.json().code).toBe("FST_ERR_VALIDATION");
			expect(res.json().error).toBe("Bad Request");
			expect(res.json()).not.toEqual(invalidQuery);
			expect(res.json()).not.toEqual(invalidConditions);
		}
		expect(counts).toEqual(noActivity);
	});

	it("REQ-004 413 over 8192 bytes", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const json = JSON.stringify(body);
		const exact = json + " ".repeat(8192 - Buffer.byteLength(json));

		const tooLarge = await post(target, bearer, `${exact} `);

		expect(tooLarge.statusCode).toBe(413);
		expect(tooLarge.json().code).toBe("FST_ERR_CTP_BODY_TOO_LARGE");
		expect(counts).toEqual(noActivity);

		const fits = await post(target, bearer, exact);

		expect(fits.statusCode).toBe(200);
	});

	it("REQ-004 415 text/plain", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const res = await post(target, bearer, "water", "text/plain");

		expect(res.statusCode).toBe(415);
		expect(counts).toEqual(noActivity);
	});

	it("REQ-007 a failing search answers 500 and the log has neither the search text nor the cookie", async () => {
		let log = "";
		server = Fastify({
			trustProxy: publicAddressTrustProxy,
			logger: {
				...loggerOptions,
				stream: {
					write: (line: string) => {
						log += line;
					},
				},
			},
		});
		await server.register(app, { db: fakeDb({ fail: true }).db });

		const res = await post(
			server,
			{ cookie, origin: serverOrigin },
			JSON.stringify(body),
		);

		expect(res.statusCode).toBe(500);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(log).toContain("/search");
		expect(log).not.toContain("water");
		expect(log).not.toContain(sessionToken);
		expect(log).not.toContain("waw_session=");
		expect(log).not.toContain("Failed query");
	});
});
