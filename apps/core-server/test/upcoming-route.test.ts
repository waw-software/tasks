import { getTableName, is, Subquery, type Table } from "drizzle-orm";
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
const bearer = { authorization: `Bearer ${deviceToken}` };
const invalidQuery = { error: "invalid_query" };
const T1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";

const listRows = [
	{
		id: T1,
		title: "Water plants",
		priority: 4,
		dueDate: "2026-11-30",
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: new Date("2026-11-26T10:00:00.000Z"),
		updatedAt: new Date("2026-11-26T10:00:00.000Z"),
		description: "Notes",
		parentId: null,
		projectId: null,
		sectionId: null,
		dayRank: 1,
	},
];
const countRows = [{ date: "2026-11-30", count: 1 }];

/**
 * A database that counts device lookups and task selects. One Upcoming query runs two counted
 * task selects (the ranked list and the counts) in one transaction, then the labels and the
 * subtask counts of the listed rows; the subtask-count select is not counted.
 */
function fakeDb(options: { unknownTokens?: boolean; fail?: boolean } = {}) {
	const counts = { lookups: 0, taskSelects: 0 };
	const answer = (rows: unknown[]) =>
		options.fail
			? Promise.reject(
					Object.assign(
						new Error("Failed query: select … params: 2026-11-30,2026-12-01"),
						{ cause: { code: "22008" } },
					),
				)
			: Promise.resolve(rows);
	const deviceQuery = {
		where: () => deviceQuery,
		limit: () => {
			counts.lookups += 1;
			return Promise.resolve(options.unknownTokens ? [] : [{ id: deviceId }]);
		},
	};
	const db = {
		select: (fields?: Record<string, unknown>) => ({
			from: (source: Table) => {
				if (is(source, Subquery)) {
					counts.taskSelects += 1;
					return {
						where: () => ({ orderBy: () => answer(listRows) }),
					};
				}
				// By name: the autoloaded route has its own copy of the schema module.
				if (getTableName(source) === getTableName(taskLabels)) {
					return {
						innerJoin: () => ({
							where: () => ({ orderBy: () => answer([]) }),
						}),
					};
				}
				if (getTableName(source) === getTableName(projects)) {
					return { innerJoin: () => ({ where: () => answer([]) }) };
				}
				if (getTableName(source) === getTableName(tasks)) {
					const isCount = fields !== undefined && "date" in fields;
					if (isCount) counts.taskSelects += 1;
					return {
						where: () => ({
							groupBy: () => answer(isCount ? countRows : []),
						}),
					};
				}
				return deviceQuery;
			},
		}),
		transaction: (run: (inner: unknown) => Promise<unknown>) => run(db),
	};
	return { db: db as unknown as AppDb, counts };
}

describe("GET /upcoming", () => {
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

	function get(
		target: FastifyInstance,
		url: string,
		headers: Record<string, string> = {},
	) {
		return target.inject({
			method: "GET",
			url,
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
		});
	}

	it("REQ-004 AC-17 GET /upcoming answers 200 with no-store", async () => {
		const target = await start(fakeDb().db);

		const res = await get(target, "/upcoming?from=2026-11-30&days=2", bearer);

		expect(res.statusCode).toBe(200);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toEqual({
			from: "2026-11-30",
			days: [
				{
					date: "2026-11-30",
					tasks: [
						{
							id: T1,
							title: "Water plants",
							priority: 4,
							dueDate: "2026-11-30",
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
				{ date: "2026-12-01", tasks: [], count: 0 },
			],
		});
		expect(res.json().days[0].tasks[0]).not.toHaveProperty("description");
	});

	it("REQ-007 GET /upcoming without a credential answers 401", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const url = "/upcoming?from=2026-11-30&days=2";

		const anonymous = await get(target, url);
		const sessionAsBearer = await get(target, url, {
			authorization: `Bearer ${sessionToken}`,
		});

		for (const res of [anonymous, sessionAsBearer]) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toEqual({ error: "unauthorized" });
			expect(res.headers["www-authenticate"]).toMatch(/^Bearer/);
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		expect(counts.taskSelects).toBe(0);

		await target.close();
		const unknown = fakeDb({ unknownTokens: true });
		const strict = await start(unknown.db);

		const forgedBearer = await get(strict, url, bearer);
		const forgedCookie = await get(strict, url, { cookie });

		for (const res of [forgedBearer, forgedCookie]) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toEqual({ error: "unauthorized" });
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		expect(forgedCookie.headers["set-cookie"]).toContain("Max-Age=0");
		expect(unknown.counts.taskSelects).toBe(0);
	});

	it("REQ-007 GET /upcoming: the session cookie works and the cross-origin write rule does not apply to GET", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const url = "/upcoming?from=2026-11-30&days=2";

		const byCookie = await get(target, url, { cookie });
		const crossOrigin = await get(target, url, {
			cookie,
			origin: "http://127.0.0.1:3001",
		});
		const overHttp = await get(target, url, {
			cookie,
			host: "tasks.example.com",
		});

		for (const res of [byCookie, crossOrigin]) {
			expect(res.statusCode).toBe(200);
		}
		expect(crossOrigin.headers["access-control-allow-origin"]).toBeUndefined();
		expect(overHttp.statusCode).toBe(403);
		expect(overHttp.json()).toEqual({ error: "https_required" });
		for (const res of [byCookie, crossOrigin, overHttp]) {
			expect(res.headers["set-cookie"]).toBeUndefined();
			expect(res.headers["cache-control"]).toBe("no-store");
		}
		// Two answered requests, two task selects each; the refused one runs none.
		expect(counts.taskSelects).toBe(4);
	});

	it.each([
		"from=2026-02-30&days=7",
		"from=9999-12-28&days=7",
		"from=9999-12-27&days=6",
		"from=9999-12-31&days=2",
	])(
		"REQ-004 GET /upcoming answers 400 invalid_query for 2026-02-30 and a range past 9999-12-31, and runs no query (%s)",
		async (query) => {
			const { db, counts } = fakeDb();
			const target = await start(db);

			const res = await get(target, `/upcoming?${query}`, bearer);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(invalidQuery);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(counts.taskSelects).toBe(0);
		},
	);

	it.each([
		{ query: "from=9999-12-27&days=5", days: 5 },
		{ query: "from=0001-01-01&days=7", days: 7 },
	])(
		"REQ-004 GET /upcoming answers 200 for the last range inside the years 0001 to 9999 ($query)",
		async ({ query, days }) => {
			const target = await start(fakeDb().db);

			const res = await get(target, `/upcoming?${query}`, bearer);

			expect(res.statusCode).toBe(200);
			expect(res.json().days).toHaveLength(days);
		},
	);

	it.each([
		"days=7",
		"from=2026-11-30",
		"from=2026-11-30&days=0",
		"from=2026-11-30&days=8",
		"from=2026-11-30&days=1.5",
		"from=2026-11-30&days=abc",
		"from=2026-11-30&days=1e9",
		"from=2026-1-1&days=7",
		"from=2026-11-30&from=2026-12-01&days=7",
	])(
		"REQ-004 GET /upcoming answers Fastify's 400 for a malformed query and runs no query (%s)",
		async (query) => {
			const { db, counts } = fakeDb();
			const target = await start(db);

			const res = await get(target, `/upcoming?${query}`, bearer);

			expect(res.statusCode).toBe(400);
			expect(res.json().error).toBe("Bad Request");
			expect(res.json().code).toBe("FST_ERR_VALIDATION");
			expect(res.json()).not.toEqual(invalidQuery);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(counts.taskSelects).toBe(0);
		},
	);

	it("REQ-004 GET /upcoming ignores an unknown query key", async () => {
		const target = await start(fakeDb().db);

		const res = await get(
			target,
			"/upcoming?from=2026-11-30&days=2&tz=UTC",
			bearer,
		);

		expect(res.statusCode).toBe(200);
		expect(res.json().days).toHaveLength(2);
	});

	it("REQ-007 a failing Upcoming query answers 500 and the log has neither the dates nor the cookie", async () => {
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

		const res = await get(server, "/upcoming?from=2026-11-30&days=2", {
			cookie,
		});

		expect(res.statusCode).toBe(500);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(log).toContain("/upcoming");
		expect(log).not.toContain("2026-11-30");
		expect(log).not.toContain("2026-12-01");
		expect(log).not.toContain(sessionToken);
		expect(log).not.toContain("waw_session=");
		expect(log).not.toContain("Failed query");
	});
});
