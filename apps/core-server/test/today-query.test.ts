import { type DriverValueDecoder, type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import { tasks } from "../src/db/schema.js";
import { queryToday } from "../src/tasks/today-query.js";

const D = "2026-11-28";
const T = "2026-11-29";
const S = "2026-11-27T22:00:00.000Z";
const E = "2026-11-28T22:00:00.000Z";
const tz = "Europe/Kyiv";

const overdueWhere = {
	sql: '("tasks"."completed_at" is null and "tasks"."due_date" < $1)',
	params: [D],
	typings: ["date"],
};
const todayWhere = {
	sql: '("tasks"."completed_at" is null and "tasks"."due_date" = $1)',
	params: [D],
	typings: ["date"],
};
const completedWhere = {
	sql: '("tasks"."completed_at" is not null and ("tasks"."due_date" = $1 or ("tasks"."due_date" < $2 and "tasks"."completed_at" >= $3 and "tasks"."completed_at" < $4)))',
	params: [D, D, S, E],
	typings: ["date", "date", "timestamp", "timestamp"],
};
const tomorrowWhere = {
	sql: '("tasks"."completed_at" is null and "tasks"."due_date" = $1)',
	params: [T],
	typings: ["date"],
};
const openOrder = {
	sql: '"tasks"."priority", "tasks"."created_at", "tasks"."id"',
	params: [],
};

type Call = {
	fields: Record<string, unknown> | undefined;
	where?: unknown;
	orderBy?: unknown[];
	limit?: number;
};

/**
 * A database that records every select in call order. The first call resolves
 * `results[0]` from `where`, every later call resolves its own entry from `limit`.
 */
function fakeDb(result: (index: number) => Promise<unknown[]>) {
	const calls: Call[] = [];
	const db = {
		select: (fields?: Record<string, unknown>) => {
			const index = calls.length;
			const call: Call = { fields };
			calls.push(call);
			return {
				from: (table: unknown) => {
					if (table !== tasks) {
						throw new Error("unexpected table");
					}
					return {
						where: (condition: unknown) => {
							call.where = condition;
							return Object.assign(
								index === 0 ? result(index) : Promise.resolve([]),
								{
									orderBy: (...columns: unknown[]) => {
										call.orderBy = columns;
										return {
											limit: (limit: number) => {
												call.limit = limit;
												return result(index);
											},
										};
									},
								},
							);
						},
					};
				},
			};
		},
	} as unknown as AppDb;
	return { db, calls };
}

function render(fragment: unknown) {
	return new PgDialect().sqlToQuery(fragment as SQL);
}

function renderOrder(columns: unknown[] | undefined) {
	return columns && render(sql.join(columns as SQL[], sql`, `));
}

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
	};
}

const overdueId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const todayId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e12";
const completedId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e13";
const tomorrowId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e14";

const results: unknown[][] = [
	[countRow],
	[taskRow(overdueId, "Pay rent", "2026-11-27", null)],
	[taskRow(todayId, "Buy milk", D, null)],
	[taskRow(completedId, "Call mom", D, new Date("2026-11-28T09:30:00.000Z"))],
	[taskRow(tomorrowId, "Water plants", T, null)],
];

function answeringDb() {
	return fakeDb(async (index) => results[index] ?? []);
}

describe("today query", () => {
	it("REQ-004 AC-16 the completed condition binds D and the local-day bounds", async () => {
		const { db, calls } = answeringDb();

		await queryToday(db, D, tz);

		expect(render(calls[3]?.where)).toStrictEqual(completedWhere);
	});

	it("each group query carries its limit", async () => {
		const { db, calls } = answeringDb();

		await queryToday(db, D, tz);

		expect(
			calls.slice(1).map((call, index) => ({
				fields: call.fields,
				// The third group query is the completed one: the AC-16 case checks its where.
				...(index === 2 ? {} : { where: render(call.where) }),
				orderBy: renderOrder(call.orderBy),
				limit: call.limit,
			})),
		).toStrictEqual([
			{
				fields: undefined,
				where: overdueWhere,
				orderBy: {
					sql: '"tasks"."due_date", "tasks"."priority", "tasks"."created_at", "tasks"."id"',
					params: [],
				},
				limit: 500,
			},
			{
				fields: undefined,
				where: todayWhere,
				orderBy: openOrder,
				limit: 500,
			},
			{
				fields: undefined,
				orderBy: {
					sql: '"tasks"."completed_at" desc, "tasks"."id"',
					params: [],
				},
				limit: 200,
			},
			{
				fields: undefined,
				where: tomorrowWhere,
				orderBy: openOrder,
				limit: 20,
			},
		]);
	});

	it("REQ-004 one count query gives the group counts and the progress", async () => {
		const { db, calls } = answeringDb();

		const response = await queryToday(db, D, tz);

		expect(calls).toHaveLength(5);
		expect(calls[0]?.orderBy).toBeUndefined();
		expect(calls[0]?.limit).toBeUndefined();
		expect(render(calls[0]?.where)).toStrictEqual({
			sql: '"tasks"."due_date" <= $1',
			params: [T],
			typings: ["date"],
		});
		const fields = Object.entries(calls[0]?.fields ?? {});
		expect(
			Object.fromEntries(fields.map(([name, field]) => [name, render(field)])),
		).toStrictEqual({
			overdue: {
				sql: 'count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" < $1))',
				params: [D],
				typings: ["date"],
			},
			today: {
				sql: 'count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" = $1))',
				params: [D],
				typings: ["date"],
			},
			completed: {
				sql: 'count(*) filter (where ("tasks"."completed_at" is not null and ("tasks"."due_date" = $1 or ("tasks"."due_date" < $2 and "tasks"."completed_at" >= $3 and "tasks"."completed_at" < $4))))',
				params: [D, D, S, E],
				typings: ["date", "date", "timestamp", "timestamp"],
			},
			tomorrow: {
				sql: 'count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" = $1))',
				params: [T],
				typings: ["date"],
			},
		});
		// Postgres returns count(*) as a string: each field must decode it to a number.
		expect(
			fields.map(([, field]) =>
				(
					field as { decoder: DriverValueDecoder<unknown, unknown> }
				).decoder.mapFromDriverValue("7"),
			),
		).toStrictEqual([7, 7, 7, 7]);
		expect(response).toStrictEqual({
			date: "2026-11-28",
			overdue: {
				tasks: [
					{
						id: overdueId,
						title: "Pay rent",
						priority: 2,
						dueDate: "2026-11-27",
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: "2026-11-26T10:00:00.000Z",
						description: null,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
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
						dueDate: "2026-11-28",
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: "2026-11-26T10:00:00.000Z",
						description: null,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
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
						dueDate: "2026-11-28",
						dueTime: null,
						recurrence: null,
						completedAt: "2026-11-28T09:30:00.000Z",
						createdAt: "2026-11-26T10:00:00.000Z",
						description: null,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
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
						dueDate: "2026-11-29",
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: "2026-11-26T10:00:00.000Z",
						description: null,
						parentId: null,
						labels: [],
						subtasks: { done: 0, total: 0 },
					},
				],
				count: 5,
			},
			progress: { done: 4, total: 9, left: 5 },
		});
	});

	it("the zone never reaches SQL", async () => {
		const { db, calls } = answeringDb();

		await queryToday(db, D, tz);

		expect(calls).toHaveLength(5);
		const rendered = calls.flatMap((call) => [
			...Object.values(call.fields ?? {}).map(render),
			render(call.where),
			...(call.orderBy ? [renderOrder(call.orderBy)] : []),
		]);
		expect(JSON.stringify(rendered)).not.toContain("Europe/Kyiv");
	});

	it("an invalid date or zone is refused before any query", async () => {
		const { db, calls } = answeringDb();

		await expect(queryToday(db, "2026-02-29", tz)).rejects.toThrow(
			/^invalid calendar date$/,
		);
		await expect(queryToday(db, D, "Mars/Olympus")).rejects.toThrow(
			/^invalid time zone$/,
		);
		expect(calls).toHaveLength(0);
	});

	it("a database error is rethrown without the query parameters", async () => {
		const failingWith = (extra: object) =>
			fakeDb(async () => {
				throw Object.assign(
					new Error('Failed query: select from "tasks"\nparams: 2026-11-28'),
					extra,
				);
			}).db;

		await expect(
			queryToday(failingWith({ cause: { code: "57014" } }), D, tz),
		).rejects.toThrow(/^today query failed \(57014\)$/);
		await expect(queryToday(failingWith({}), D, tz)).rejects.toThrow(
			/^today query failed$/,
		);
		await expect(
			queryToday(failingWith({ cause: { code: 123 } }), D, tz),
		).rejects.toThrow(/^today query failed$/);
	});
});
