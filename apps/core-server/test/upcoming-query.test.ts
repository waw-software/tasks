import { is, type SQL, sql, Subquery } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import { projects, taskLabels, tasks } from "../src/db/schema.js";
import { queryUpcoming } from "../src/tasks/upcoming-query.js";

const F = "2026-11-30";
const L = "2026-12-06";
const T1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const PA = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e21";
const LA = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e31";

const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';
const OPEN = `("tasks"."parent_id" is null and "tasks"."completed_at" is null and ${VISIBLE} and "tasks"."due_date" >= $1 and "tasks"."due_date" <= $2)`;
const RANKED_FROM = `(select "id", "title", "priority", "due_date", "due_time", "recurrence", "completed_at", "created_at", "updated_at", "description", "parent_id", "position", "deleted_at", "next_occurrence_id", "recurrence_anchor", "project_id", "section_id", row_number() over (partition by "due_date" order by "due_time" asc nulls last, "priority" asc, "created_at" asc, "id" asc) as "day_rank" from "tasks" where ${OPEN}) "ranked"`;
const RANKED_ORDER =
	'"ranked"."due_date" asc, "ranked"."due_time" asc nulls last, "ranked"."priority" asc, "ranked"."created_at" asc, "ranked"."id" asc';

type Call = {
	fields: Record<string, unknown> | undefined;
	from?: unknown;
	where?: unknown;
	orderBy?: unknown[];
	groupBy?: unknown[];
};

type Extras = {
	labels?: unknown[];
	subtaskCounts?: unknown[];
	projectRefs?: unknown[];
};

type Config = { isolationLevel?: string; accessMode?: string };

/**
 * A database that records its selects, and the selects of its one transaction, in call order.
 * In the transaction the ranked subquery answers `result(0)` (where, then orderBy) and the
 * count select from `tasks` answers `result(1)` (where, then groupBy). On the database itself
 * the labels, the subtask counts (from `tasks`) and the project refs answer `extras`.
 */
function fakeDb(
	result: (index: number) => Promise<unknown[]>,
	extras: Extras = {},
	options: { begin?: Error } = {},
) {
	const dbCalls: Call[] = [];
	const txCalls: Call[] = [];
	const configs: Config[] = [];

	function selector(sink: Call[], inTransaction: boolean) {
		return (fields?: Record<string, unknown>) => {
			const index = sink.length;
			const call: Call = { fields };
			sink.push(call);
			return {
				from: (source: unknown) => {
					call.from = source;
					if (source === taskLabels) {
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
					if (source === projects) {
						return {
							innerJoin: () => ({
								where: (condition: unknown) => {
									call.where = condition;
									return Promise.resolve(extras.projectRefs ?? []);
								},
							}),
						};
					}
					if (source === tasks) {
						return {
							where: (condition: unknown) => {
								call.where = condition;
								return {
									groupBy: (...columns: unknown[]) => {
										call.groupBy = columns;
										return inTransaction
											? result(index)
											: Promise.resolve(extras.subtaskCounts ?? []);
									},
								};
							},
						};
					}
					if (!is(source, Subquery)) {
						throw new Error("unexpected source");
					}
					return {
						where: (condition: unknown) => {
							call.where = condition;
							return {
								orderBy: (...columns: unknown[]) => {
									call.orderBy = columns;
									return result(index);
								},
							};
						},
					};
				},
			};
		};
	}

	const tx = { select: selector(txCalls, true) };
	const db = {
		select: selector(dbCalls, false),
		transaction: (
			run: (inner: unknown) => Promise<unknown>,
			config: Config,
		) => {
			configs.push(config);
			return options.begin ? Promise.reject(options.begin) : run(tx);
		},
	} as unknown as AppDb;
	return { db, dbCalls, txCalls, configs };
}

function render(fragment: unknown) {
	return new PgDialect().sqlToQuery(fragment as SQL);
}

function renderOrder(columns: unknown[] | undefined) {
	return columns && render(sql.join(columns as SQL[], sql`, `));
}

function taskRow(
	id: string,
	title: string,
	dueDate: string,
	extra: Record<string, unknown> = {},
) {
	return {
		id,
		title,
		priority: 4,
		dueDate,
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
		...extra,
	};
}

function emptyDb() {
	return fakeDb(async () => []);
}

describe("upcoming query", () => {
	it("REQ-004 AC-17 selects open top-level visible tasks between from and the last day, timed first, then priority and creation", async () => {
		const { db, txCalls, dbCalls, configs } = emptyDb();

		await queryUpcoming(db, F, 7);

		// Both selects ran in one read-only repeatable-read transaction, none on the database.
		expect(configs).toStrictEqual([
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		]);
		expect(dbCalls).toHaveLength(0);
		expect(txCalls).toHaveLength(2);
		const [list, count] = txCalls;
		expect(list?.fields).toBeUndefined();
		expect(render(sql`${list?.from}`)).toStrictEqual({
			sql: RANKED_FROM,
			params: [F, L],
			typings: ["date", "date"],
		});
		expect(render(list?.where)).toStrictEqual({
			sql: '"day_rank" <= $1',
			params: [200],
			typings: ["none"],
		});
		expect(renderOrder(list?.orderBy)).toStrictEqual({
			sql: RANKED_ORDER,
			params: [],
		});
		expect(render(count?.where)).toStrictEqual({
			sql: OPEN,
			params: [F, L],
			typings: ["date", "date"],
		});
		expect(renderOrder(count?.groupBy)).toStrictEqual({
			sql: '"tasks"."due_date"',
			params: [],
		});
		const fields = count?.fields as Record<string, never>;
		expect(render(sql`${fields.date}`).sql).toBe('"tasks"."due_date"');
		expect(render(fields.count).sql).toBe("count(*)");
		const decoder = (
			fields.count as unknown as {
				decoder: { mapFromDriverValue: (value: unknown) => unknown };
			}
		).decoder;
		expect(decoder.mapFromDriverValue("7")).toBe(7);
	});

	it("REQ-004 AC-17 returns every requested day, empty ones with count 0", async () => {
		const { db } = fakeDb(async (index) =>
			index === 0
				? [
						taskRow(T1, "Water plants", "2026-12-01", {
							dueTime: "10:00:00",
							priority: 1,
						}),
					]
				: [{ date: "2026-12-01", count: 1 }],
		);

		const upcoming = await queryUpcoming(db, F, 3);

		expect(upcoming).toStrictEqual({
			from: "2026-11-30",
			days: [
				{ date: "2026-11-30", tasks: [], count: 0 },
				{
					date: "2026-12-01",
					tasks: [
						{
							id: T1,
							title: "Water plants",
							priority: 1,
							dueDate: "2026-12-01",
							dueTime: "10:00",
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
				{ date: "2026-12-02", tasks: [], count: 0 },
			],
		});
	});

	it("REQ-004 AC-17 rows carry labels, subtasks and the project ref", async () => {
		const { db, dbCalls } = fakeDb(
			async (index) =>
				index === 0
					? [taskRow(T1, "Water plants", F, { projectId: PA })]
					: [{ date: F, count: 1 }],
			{
				labels: [{ taskId: T1, id: LA, name: "home", color: "blue" }],
				subtaskCounts: [{ parentId: T1, done: 1, total: 3 }],
				projectRefs: [{ taskId: T1, id: PA, name: "Home", color: "red" }],
			},
		);

		const upcoming = await queryUpcoming(db, F, 1);

		expect(upcoming.days[0]?.tasks[0]).toMatchObject({
			labels: [{ id: LA, name: "home", color: "blue" }],
			subtasks: { done: 1, total: 3 },
			project: { id: PA, name: "Home", color: "red" },
		});
		const projectCall = dbCalls.find((call) => call.from === projects);
		expect(render(projectCall?.where).params).toStrictEqual([T1]);
	});

	it("REQ-004 caps each day at 200 with the full count", async () => {
		const rows = Array.from({ length: 200 }, (_, n) =>
			taskRow(
				`00000000-0000-4000-8000-${(n + 1).toString().padStart(12, "0")}`,
				`Task ${n + 1}`,
				F,
				{ dayRank: n + 1 },
			),
		);
		const { db, txCalls } = fakeDb(async (index) =>
			index === 0 ? rows : [{ date: F, count: 230 }],
		);

		const upcoming = await queryUpcoming(db, F, 1);

		expect(upcoming.days[0]?.tasks).toHaveLength(200);
		expect(upcoming.days[0]?.count).toBe(230);
		expect(render(txCalls[0]?.where).params).toStrictEqual([200]);
	});

	it("REQ-004 refuses an impossible from or a range past 9999-12-31 before any query", async () => {
		const { db, txCalls, dbCalls, configs } = emptyDb();

		await expect(queryUpcoming(db, "2026-02-30", 7)).rejects.toThrow(
			/^invalid calendar date$/,
		);
		for (const [from, days] of [
			["9999-12-28", 7],
			["9999-12-27", 6],
			[F, 0],
			[F, 8],
			[F, 1.5],
		] as const) {
			await expect(
				queryUpcoming(db, from, days),
				`${from} ${days}`,
			).rejects.toThrow(/^invalid range$/);
		}
		expect(configs).toHaveLength(0);
		expect(txCalls).toHaveLength(0);
		expect(dbCalls).toHaveLength(0);

		const edge = await queryUpcoming(db, "9999-12-27", 5);

		expect(edge.days.map((day) => day.date)).toStrictEqual([
			"9999-12-27",
			"9999-12-28",
			"9999-12-29",
			"9999-12-30",
			"9999-12-31",
		]);
	});

	it("REQ-004 hides the query in its error", async () => {
		const failingWith = (extra: object) =>
			fakeDb(async () => {
				throw Object.assign(
					new Error('Failed query: select from "tasks"\nparams: 2026-11-30'),
					extra,
				);
			}).db;

		await expect(
			queryUpcoming(failingWith({ cause: { code: "57014" } }), F, 7),
		).rejects.toThrow(/^upcoming query failed \(57014\)$/);
		await expect(queryUpcoming(failingWith({}), F, 7)).rejects.toThrow(
			/^upcoming query failed$/,
		);
		await expect(
			queryUpcoming(failingWith({ cause: { code: 123 } }), F, 7),
		).rejects.toThrow(/^upcoming query failed$/);

		// The transaction itself fails, as BEGIN does.
		const { db } = fakeDb(
			async () => [],
			{},
			{
				begin: Object.assign(
					new Error("Failed query: begin params: 2026-11-30"),
					{
						cause: { code: "40001" },
					},
				),
			},
		);
		await expect(queryUpcoming(db, F, 7)).rejects.toThrow(
			/^upcoming query failed \(40001\)$/,
		);
	});
});
