import { getTableName, type Table } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { loggerOptions } from "../src/auth/device-auth.js";
import type { AppDb } from "../src/auth/device-store.js";
import { taskLabels, tasks } from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const sessionToken = `waw_ses_${"A".repeat(43)}`;
const cookie = `waw_session=${sessionToken}`;
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const host = "127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const invalidQuery = { error: "invalid_query" };

const countRow = { overdue: 3, today: 2, completed: 4, tomorrow: 5 };

function taskRow(
	id: string,
	title: string,
	dueDate: string,
	completedAt: Date | null,
) {
	return {
		id,
		title,
		priority: 2,
		dueDate,
		dueTime: null,
		recurrence: null,
		completedAt,
		createdAt: new Date("2026-11-26T10:00:00.000Z"),
		updatedAt: new Date("2026-11-26T10:00:00.000Z"),
		description: "Notes",
		parentId: null,
	};
}

const overdueId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const todayId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e12";
const completedId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e13";
const tomorrowId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e14";

/** The rows of the group selects, by the position of the select in one Today query. */
const groupRows: Record<number, unknown[]> = {
	1: [taskRow(overdueId, "Pay rent", "2026-11-28", null)],
	2: [taskRow(todayId, "Buy milk", "2026-11-29", null)],
	3: [
		taskRow(
			completedId,
			"Call mom",
			"2026-11-29",
			new Date("2026-11-29T09:30:00.000Z"),
		),
	],
	4: [taskRow(tomorrowId, "Water plants", "2026-11-30", null)],
};

/**
 * A database that counts device lookups and task selects. One Today query runs six
 * task selects (the count, the four groups, the subtask counts of the listed rows) and
 * one select of their labels, which comes from task_labels.
 */
function fakeDb(options: { unknownTokens?: boolean; fail?: boolean } = {}) {
	const counts = { lookups: 0, taskSelects: 0 };
	const answer = (rows: unknown[]) =>
		options.fail
			? Promise.reject(
					Object.assign(
						new Error("Failed query: select … params: Europe/Kyiv"),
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
	const taskQuery = (position: number) => ({
		where: () =>
			Object.assign(position === 0 ? answer([countRow]) : Promise.resolve([]), {
				groupBy: () => answer([]),
				orderBy: () => ({
					limit: () => answer(groupRows[position] ?? []),
				}),
			}),
	});
	const labelQuery = {
		innerJoin: () => ({
			where: () => ({ orderBy: () => answer([]) }),
		}),
	};
	const db = {
		select: () => ({
			from: (table: Table) => {
				// By name: the autoloaded route has its own copy of the schema module.
				if (getTableName(table) === getTableName(taskLabels)) return labelQuery;
				if (getTableName(table) !== getTableName(tasks)) return deviceQuery;
				counts.taskSelects += 1;
				return taskQuery((counts.taskSelects - 1) % 6);
			},
		}),
	};
	return { db: db as unknown as AppDb, counts };
}

describe("GET /today", () => {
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

	function todayUrl(date: string, tz: string): string {
		return `/today?${new URLSearchParams({ date, tz })}`;
	}

	it.each([
		{ query: "date=2026-02-30&tz=Europe/Kyiv", body: invalidQuery },
		{ query: "date=2026-11-29&tz=Mars/Base", body: invalidQuery },
		{ query: "date=2026-11-29", body: undefined },
		{ query: "tz=Europe/Kyiv", body: undefined },
		{ query: "date=2026-1-1&tz=UTC", body: undefined },
		{ query: `date=2026-11-29&tz=${"A".repeat(65)}`, body: undefined },
		{ query: "date=2026-11-29&date=2026-11-30&tz=UTC", body: undefined },
	])(
		"REQ-004 GET /today rejects 2026-02-30, a missing tz, an unknown zone with 400 and runs no query",
		async ({ query, body }) => {
			const { db, counts } = fakeDb();
			const target = await start(db);

			const res = await get(target, `/today?${query}`, bearer);

			expect(res.statusCode).toBe(400);
			if (body) expect(res.json()).toEqual(body);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(counts.taskSelects).toBe(0);
		},
	);

	it("REQ-004 GET /today refuses a date whose local day leaves the years 0001 to 9999 with 400 and runs no query", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		for (const [date, tz] of [
			["0001-01-01", "Asia/Tokyo"],
			["0001-01-01", "Etc/GMT-14"],
			["9999-12-31", "UTC"],
			["9999-12-31", "America/Los_Angeles"],
			["9999-12-31", "Etc/GMT+12"],
			// Its bounds stay in 9999: only the next day leaves the range.
			["9999-12-31", "Pacific/Kiritimati"],
		] as const) {
			const res = await get(target, todayUrl(date, tz), bearer);

			expect(res.statusCode, `${date} ${tz}`).toBe(400);
			expect(res.json()).toEqual(invalidQuery);
		}
		expect(counts.taskSelects).toBe(0);

		for (const [date, tz] of [
			["0001-01-01", "UTC"],
			["0001-01-01", "America/Los_Angeles"],
			["9999-12-30", "Etc/GMT+12"],
			["9999-12-30", "Pacific/Kiritimati"],
		] as const) {
			const res = await get(target, todayUrl(date, tz), bearer);

			expect(res.statusCode, `${date} ${tz}`).toBe(200);
			expect(res.json().date).toBe(date);
		}
	});

	it("REQ-007 GET /today: no credential 401; cookie GET 200 without Origin", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const url = todayUrl("2026-11-29", "Europe/Kyiv");

		const anonymous = await get(target, url);
		const sessionAsBearer = await get(target, url, {
			authorization: `Bearer ${sessionToken}`,
		});
		const overHttp = await get(target, url, {
			cookie,
			host: "tasks.example.com",
		});

		for (const res of [anonymous, sessionAsBearer]) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toEqual({ error: "unauthorized" });
			expect(res.headers["www-authenticate"]).toMatch(/^Bearer/);
		}
		expect(overHttp.statusCode).toBe(403);
		expect(overHttp.json()).toEqual({ error: "https_required" });
		expect(counts.taskSelects).toBe(0);

		const byDeviceToken = await get(target, url, bearer);
		const byCookie = await get(target, url, { cookie });
		const crossOrigin = await get(target, url, {
			cookie,
			origin: "http://127.0.0.1:3001",
		});

		for (const res of [byDeviceToken, byCookie, crossOrigin]) {
			expect(res.statusCode).toBe(200);
			expect(res.headers["set-cookie"]).toBeUndefined();
		}
		expect(crossOrigin.headers["access-control-allow-origin"]).toBeUndefined();

		await target.close();
		const unknown = fakeDb({ unknownTokens: true });
		const strict = await start(unknown.db);

		const forgedBearer = await get(strict, url, bearer);
		const forgedCookie = await get(strict, url, { cookie });

		for (const res of [forgedBearer, forgedCookie]) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toEqual({ error: "unauthorized" });
		}
		expect(forgedCookie.headers["set-cookie"]).toContain("Max-Age=0");
		expect(unknown.counts.taskSelects).toBe(0);

		for (const res of [
			anonymous,
			sessionAsBearer,
			overHttp,
			byDeviceToken,
			byCookie,
			crossOrigin,
			forgedBearer,
			forgedCookie,
		]) {
			expect(res.headers["cache-control"]).toBe("no-store");
		}
	});

	it("REQ-004 AC-15 GET /today answers the groups, counts and progress of the query", async () => {
		const target = await start(fakeDb().db);
		const expected = {
			date: "2026-11-29",
			overdue: {
				tasks: [
					{
						id: overdueId,
						title: "Pay rent",
						priority: 2,
						dueDate: "2026-11-28",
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
				count: 3,
			},
			today: {
				tasks: [
					{
						id: todayId,
						title: "Buy milk",
						priority: 2,
						dueDate: "2026-11-29",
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
				count: 2,
			},
			completed: {
				tasks: [
					{
						id: completedId,
						title: "Call mom",
						priority: 2,
						dueDate: "2026-11-29",
						dueTime: null,
						recurrence: null,
						completedAt: "2026-11-29T09:30:00.000Z",
						createdAt: "2026-11-26T10:00:00.000Z",
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
						project: null,
						sectionId: null,
					},
				],
				count: 4,
			},
			tomorrow: {
				tasks: [
					{
						id: tomorrowId,
						title: "Water plants",
						priority: 2,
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
				count: 5,
			},
			progress: { done: 4, total: 9, left: 5 },
		};

		for (let request = 0; request < 2; request += 1) {
			const res = await get(
				target,
				todayUrl("2026-11-29", "Europe/Kyiv"),
				bearer,
			);

			expect(res.statusCode).toBe(200);
			expect(res.json()).toEqual(expected);
			expect(res.json().today.tasks[0]).not.toHaveProperty("description");
		}
	});

	it("REQ-010 AC-36 /health lists connect and today", async () => {
		const target = await start(fakeDb().db);

		const health = await get(target, "/health");

		expect(health.json()).toEqual({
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
		const today = await get(target, todayUrl("2026-11-29", "UTC"));
		expect(today.statusCode).toBe(401);
	});

	it("REQ-007 a failing Today query answers 500 and the log has neither the zone nor the cookie", async () => {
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

		const res = await get(server, todayUrl("2026-11-29", "Europe/Kyiv"), {
			cookie,
		});

		expect(res.statusCode).toBe(500);
		expect(log).toContain("/today");
		expect(log).not.toContain("Europe/Kyiv");
		expect(log).not.toContain("Europe%2FKyiv");
		expect(log).not.toContain(sessionToken);
		expect(log).not.toContain("waw_session=");
		expect(log).not.toContain("Failed query");
	});
});
