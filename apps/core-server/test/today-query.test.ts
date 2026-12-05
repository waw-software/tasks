import { type DriverValueDecoder, type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import { projects, taskLabels, tasks } from "../src/db/schema.js";
import { queryToday } from "../src/tasks/today-query.js";

const D = "2026-11-28";
const T = "2026-11-29";
const S = "2026-11-27T22:00:00.000Z";
const E = "2026-11-28T22:00:00.000Z";
const tz = "Europe/Kyiv";

const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';

const overdueWhere = {
	sql: `("tasks"."completed_at" is null and "tasks"."due_date" < $1 and "tasks"."parent_id" is null and ${VISIBLE})`,
	params: [D],
	typings: ["date"],
};
const todayWhere = {
	sql: `("tasks"."completed_at" is null and "tasks"."due_date" = $1 and "tasks"."parent_id" is null and ${VISIBLE})`,
	params: [D],
	typings: ["date"],
};
const completedWhere = {
	sql: `("tasks"."completed_at" is not null and ("tasks"."due_date" = $1 or ("tasks"."due_date" < $2 and "tasks"."completed_at" >= $3 and "tasks"."completed_at" < $4)) and "tasks"."parent_id" is null and ${VISIBLE})`,
	params: [D, D, S, E],
	typings: ["date", "date", "timestamp", "timestamp"],
};
const tomorrowWhere = {
	sql: `("tasks"."completed_at" is null and "tasks"."due_date" = $1 and "tasks"."parent_id" is null and ${VISIBLE})`,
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

type Extras = {
	labels?: unknown[];
	subtaskCounts?: unknown[];
	projectRefs?: unknown[];
};

/**
 * A database that records every select in call order. The first call resolves
 * `results[0]` from `where`, every later call of the five resolves its own entry from `limit`.
 * The labels of the listed rows (`from(taskLabels).innerJoin().where().orderBy()`) and their
 * subtask counts (`from(tasks).where().groupBy()`) answer `extras`.
 */
function fakeDb(
	result: (index: number) => Promise<unknown[]>,
	extras: Extras = {},
) {
	const calls: Call[] = [];
	const db = {
		select: (fields?: Record<string, unknown>) => {
			const index = calls.length;
			const call: Call = { fields };
			calls.push(call);
			return {
				from: (table: unknown) => {
					if (table === taskLabels) {
						return {
							innerJoin: () => ({
								where: (condition: unknown) => {
									call.where = condition;
									return {
										orderBy: (...columns: unknown[]) => {
											call.orderBy = columns;
											return Promise.resolve(extras.labels ?? []);
										},
									};
								},
							}),
						};
					}
					if (table === projects) {
						return {
							innerJoin: () => ({
								where: (condition: unknown) => {
									call.where = condition;
									return Promise.resolve(extras.projectRefs ?? []);
								},
							}),
						};
					}
					if (table !== tasks) {
						throw new Error("unexpected table");
					}
					return {
						where: (condition: unknown) => {
							call.where = condition;
							return Object.assign(
								index === 0 ? result(index) : Promise.resolve([]),
								{
									groupBy: () => Promise.resolve(extras.subtaskCounts ?? []),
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
		description: "Notes",
		parentId: null,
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
			// Calls 1 to 4 are the group queries; the labels and subtask-count selects follow.
			calls.slice(1, 5).map((call, index) => ({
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

		// The count, the four groups, then the labels and the subtask counts of the listed rows.
		expect(calls).toHaveLength(7);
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
				sql: `count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" < $1 and "tasks"."parent_id" is null and ${VISIBLE}))`,
				params: [D],
				typings: ["date"],
			},
			today: {
				sql: `count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" = $1 and "tasks"."parent_id" is null and ${VISIBLE}))`,
				params: [D],
				typings: ["date"],
			},
			completed: {
				sql: `count(*) filter (where ("tasks"."completed_at" is not null and ("tasks"."due_date" = $1 or ("tasks"."due_date" < $2 and "tasks"."completed_at" >= $3 and "tasks"."completed_at" < $4)) and "tasks"."parent_id" is null and ${VISIBLE}))`,
				params: [D, D, S, E],
				typings: ["date", "date", "timestamp", "timestamp"],
			},
			tomorrow: {
				sql: `count(*) filter (where ("tasks"."completed_at" is null and "tasks"."due_date" = $1 and "tasks"."parent_id" is null and ${VISIBLE}))`,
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
				count: 5,
			},
			progress: { done: 4, total: 9, left: 5 },
		});
	});

	it("REQ-004 AC-15 Today uses the visible-task fragment in every group (overdue, today, completed, tomorrow) and in the counts", async () => {
		const { db, calls } = answeringDb();

		await queryToday(db, D, tz);

		const rendered = [
			...Object.values(calls[0]?.fields ?? {}).map(
				(field) => render(field).sql,
			),
			...calls.slice(1, 5).map((call) => render(call.where).sql),
		];
		expect(rendered).toHaveLength(8);
		for (const text of rendered) {
			expect(text).toContain('"tasks"."parent_id" is null');
			expect(text).toContain(VISIBLE);
		}
	});

	it("REQ-004 Today rows carry project {name,color} and null for Inbox", async () => {
		const PA = "9a1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e01";
		const SA = "9a1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e02";
		const withProject = [
			...results.slice(0, 2),
			[
				{
					...taskRow(todayId, "Buy milk", D, null),
					projectId: PA,
					sectionId: SA,
				},
			],
			...results.slice(3),
		];
		const { db, calls } = fakeDb(async (index) => withProject[index] ?? [], {
			projectRefs: [{ taskId: todayId, id: PA, name: "Home", color: "red" }],
		});

		const response = await queryToday(db, D, tz);

		expect(response.today.tasks[0]?.project).toStrictEqual({
			id: PA,
			name: "Home",
			color: "red",
		});
		expect(response.today.tasks[0]?.sectionId).toBe(SA);
		expect(response.overdue.tasks[0]?.project).toBeNull();
		// Calls 0-4 are the count and the groups; the refs call is a later one bound to the project row only.
		const refsCall = calls
			.slice(5)
			.find(
				(call) =>
					JSON.stringify(render(call.where).params) ===
					JSON.stringify([todayId]),
			);
		expect(refsCall).toBeDefined();

		const plain = answeringDb();
		await queryToday(plain.db, D, tz);
		expect(plain.calls).toHaveLength(7);
	});

	it("REQ-002 AC-08 rows carry subtasks {1,3} and labels sorted", async () => {
		const aLabel = {
			taskId: todayId,
			id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			name: "A-label",
			color: "blue",
		};
		const bLabel = {
			taskId: todayId,
			id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
			name: "b-label",
			color: "green",
		};
		// The labels query orders by lower(name), so SQL answers A-label before b-label.
		const { db, calls } = fakeDb(async (index) => results[index] ?? [], {
			labels: [aLabel, bLabel],
			subtaskCounts: [{ parentId: todayId, done: 1, total: 3 }],
		});

		const response = await queryToday(db, D, tz);

		expect(response.today.tasks[0]).toMatchObject({
			id: todayId,
			labels: [
				{ id: aLabel.id, name: "A-label", color: "blue" },
				{ id: bLabel.id, name: "b-label", color: "green" },
			],
			subtasks: { done: 1, total: 3 },
		});
		expect(response.overdue.tasks[0]).toMatchObject({
			labels: [],
			subtasks: { done: 0, total: 0 },
		});
		const labelCall = calls.find((call) =>
			render(call.where).sql.includes('"task_labels"."task_id" in'),
		);
		expect(labelCall).toBeDefined();
		expect([...(render(labelCall?.where).params as string[])].sort()).toEqual(
			[overdueId, todayId, completedId, tomorrowId].sort(),
		);
		expect(renderOrder(labelCall?.orderBy)?.sql).toBe(
			'lower("labels"."name"), "labels"."id"',
		);
	});

	it("a Today row carries no description", async () => {
		const { db } = answeringDb();

		const response = await queryToday(db, D, tz);

		const listed = [
			...response.overdue.tasks,
			...response.today.tasks,
			...response.completed.tasks,
			...response.tomorrow.tasks,
		];
		expect(listed).toHaveLength(4);
		for (const task of listed) {
			expect(task, task.id).not.toHaveProperty("description");
		}
	});

	it("the zone never reaches SQL", async () => {
		const { db, calls } = answeringDb();

		await queryToday(db, D, tz);

		expect(calls).toHaveLength(7);
		const rendered = calls.flatMap((call) => [
			// A column and a SQL fragment both render inside a sql template.
			...Object.values(call.fields ?? {}).map((field) => render(sql`${field}`)),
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
