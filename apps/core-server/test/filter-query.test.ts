import { type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { projects, taskLabels, tasks } from "../src/db/schema.js";
import {
	conditionSql,
	filterCounts,
	searchTasks,
} from "../src/tasks/filter-query.js";
import type { readSnapshot } from "../src/tasks/upcoming-query.js";

const TODAY = "2026-11-22";
const T1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e11";
const T2 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e12";
const P1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e21";
const L1 = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e31";

const FOLD = (x: string) =>
	`lower(regexp_replace(normalize(${x}, NFD), '[\\u0300-\\u036f]', '', 'g'))`;
const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';
const BASE = `("tasks"."parent_id" is null and ${VISIBLE})`;
const HAY = `(${FOLD('"tasks"."title"')} || chr(10) || ${FOLD(`coalesce("tasks"."description", '')`)} || chr(10) || coalesce((select string_agg(${FOLD('"search_subtask"."title"')}, chr(10)) from "tasks" as "search_subtask" where "search_subtask"."parent_id" = "tasks"."id" and "search_subtask"."deleted_at" is null), ''))`;
const WORD = (n: number) => `${HAY} like ${FOLD(`$${n}::text`)} escape '\\'`;
const LABEL = (n: number) =>
	`exists (select 1 from "task_labels" where "task_labels"."task_id" = "tasks"."id" and "task_labels"."label_id" = $${n})`;
const T7_ORDER =
	'"tasks"."due_date" asc nulls last, "tasks"."due_time" asc nulls first, "tasks"."priority" asc, "tasks"."created_at" asc, "tasks"."id" asc';

type Call = {
	fields: Record<string, unknown> | undefined;
	from?: unknown;
	where?: unknown;
	orderBy?: unknown[];
	groupBy?: unknown[];
	limit?: number;
};

type Extras = {
	labels?: unknown[];
	subtaskCounts?: unknown[];
	projectRefs?: unknown[];
};

/**
 * A database that records its selects, and the selects of the snapshot runner it is handed,
 * in call order. In the snapshot each select from `tasks` answers `result(index)`: the list
 * selects after `where`, `orderBy` and `limit`, the count select right after `where`. On the
 * database itself the labels, the subtask counts and the project refs answer `extras`.
 * `snapshot` is the fake runner for the 5th parameter of `searchTasks`.
 */
function fakeDb(
	result: (index: number) => Promise<unknown[]>,
	extras: Extras = {},
	options: { snapshotFails?: Error } = {},
) {
	const dbCalls: Call[] = [];
	const txCalls: Call[] = [];
	const snapshotDbs: unknown[] = [];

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
								if (inTransaction) {
									// A promise (the count select is awaited right after `where`)
									// that also offers `orderBy().limit()` (the list selects).
									const answer = result(index);
									return Object.assign(answer, {
										orderBy: (...columns: unknown[]) => ({
											limit: (n: number) => {
												call.orderBy = columns;
												call.limit = n;
												return answer;
											},
										}),
									});
								}
								return {
									groupBy: (...columns: unknown[]) => {
										call.groupBy = columns;
										return Promise.resolve(extras.subtaskCounts ?? []);
									},
								};
							},
						};
					}
					throw new Error("unexpected source");
				},
			};
		};
	}

	const tx = { select: selector(txCalls, true) };
	const db = { select: selector(dbCalls, false) } as unknown as AppDb;
	const snapshot = ((
		runOn: unknown,
		run: (inner: unknown) => Promise<unknown>,
	) => {
		snapshotDbs.push(runOn);
		return options.snapshotFails
			? Promise.reject(options.snapshotFails)
			: run(tx);
	}) as unknown as typeof readSnapshot;
	return { db, dbCalls, txCalls, snapshot, snapshotDbs };
}

function render(fragment: unknown) {
	return new PgDialect().sqlToQuery(fragment as SQL);
}

function shape(fragment: unknown) {
	const { sql: text, params } = render(fragment);
	return { sql: text, params };
}

function renderOrder(columns: unknown[] | undefined) {
	return columns && render(sql.join(columns as SQL[], sql`, `));
}

function taskRow(
	id: string,
	title: string,
	extra: Record<string, unknown> = {},
) {
	return {
		id,
		title,
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: new Date("2026-11-26T10:00:00.000Z"),
		updatedAt: new Date("2026-11-26T10:00:00.000Z"),
		description: "Notes",
		parentId: null,
		projectId: null,
		sectionId: null,
		...extra,
	};
}

describe("search conditions", () => {
	it("REQ-004 AC-19 text words become one LIKE each on the folded title, description and live subtask titles, with escape", () => {
		expect(
			shape(conditionSql({ text: "Rent  CAFÉ rent 50%" }, TODAY)),
		).toStrictEqual({
			sql: `(${WORD(1)} and ${WORD(2)} and ${WORD(3)})`,
			params: ["%Rent%", "%CAFÉ%", "%50\\%%"],
		});
		expect(shape(conditionSql({ text: "x" }, TODAY))).toStrictEqual({
			sql: WORD(1),
			params: ["%x%"],
		});
	});

	it("REQ-004 AC-19 the longest text binds every word as a parameter", () => {
		const words = Array.from(
			{ length: 50 },
			(_, n) => `w${n.toString().padStart(2, "0")}`,
		);
		const text = words.join(" ");
		expect([...text]).toHaveLength(199);

		const { sql: rendered, params } = shape(conditionSql({ text }, TODAY));

		expect(params).toHaveLength(50);
		expect(params[0]).toBe("%w00%");
		expect(params[49]).toBe("%w49%");
		expect(rendered).not.toContain("w49");
	});

	it("REQ-004 AC-19 project inbox is project_id is null", () => {
		expect(shape(conditionSql({ project: "inbox" }, TODAY))).toStrictEqual({
			sql: '"tasks"."project_id" is null',
			params: [],
		});
		expect(shape(conditionSql({ project: P1 }, TODAY))).toStrictEqual({
			sql: '"tasks"."project_id" = $1',
			params: [P1],
		});
	});

	it("REQ-004 AC-19 label is an exists on task_labels", () => {
		expect(shape(conditionSql({ label: L1 }, TODAY))).toStrictEqual({
			sql: LABEL(1),
			params: [L1],
		});
	});

	it.each([
		["p1", '"tasks"."priority" = $1', 1],
		["p1-p2", '"tasks"."priority" <= $1', 2],
		["p1-p3", '"tasks"."priority" <= $1', 3],
		["p4", '"tasks"."priority" = $1', 4],
	] as const)(
		"REQ-004 AC-19 priority %s is <= 2 or = n",
		(priority, text, n) => {
			expect(shape(conditionSql({ priority }, TODAY))).toStrictEqual({
				sql: text,
				params: [n],
			});
		},
	);

	it.each([
		["today", TODAY, '"tasks"."due_date" = $1', ["2026-11-22"]],
		[
			"overdue",
			TODAY,
			'("tasks"."due_date" < $1 and "tasks"."completed_at" is null)',
			["2026-11-22"],
		],
		[
			"this-week",
			"2026-11-22",
			'"tasks"."due_date" between $1 and $2',
			["2026-11-22", "2026-11-29"],
		],
		[
			"this-week",
			"2026-11-25",
			'"tasks"."due_date" between $1 and $2',
			["2026-11-25", "2026-11-29"],
		],
		["no-date", TODAY, '"tasks"."due_date" is null', []],
	] as const)(
		"REQ-004 AC-19 due %s on %s overdue adds completed_at is null",
		(due, today, text, params) => {
			expect(shape(conditionSql({ due }, today))).toStrictEqual({
				sql: text,
				params,
			});
		},
	);

	it("REQ-004 AC-19 this-week on 9999-12-31 ends at 9999-12-31", () => {
		expect(
			shape(conditionSql({ due: "this-week" }, "9999-12-31")).params,
		).toStrictEqual(["9999-12-31", "9999-12-31"]);
	});

	it("REQ-004 AC-19 kinds combine with AND and an empty object matches every visible task", () => {
		expect(
			shape(
				conditionSql(
					{
						due: "today",
						priority: "p4",
						label: L1,
						project: "inbox",
						text: "rent",
					},
					TODAY,
				),
			),
		).toStrictEqual({
			sql: `(${WORD(1)} and "tasks"."project_id" is null and ${LABEL(2)} and "tasks"."priority" = $3 and "tasks"."due_date" = $4)`,
			params: ["%rent%", L1, 4, "2026-11-22"],
		});
		expect(shape(conditionSql({}, TODAY))).toStrictEqual({
			sql: "true",
			params: [],
		});
	});
});

describe("filter counts", () => {
	/** Real drizzle over a fake pg client: it records the statements; rows come in selection order. */
	function sqlDb(rows: Record<string, unknown>[]) {
		const statements: { text: string; params: unknown[] }[] = [];
		const client = {
			query: async (
				config: { text: string; rowMode?: string },
				params: unknown[] = [],
			) => {
				statements.push({ text: config.text, params });
				return {
					rows:
						config.rowMode === "array"
							? rows.map((r) => Object.values(r))
							: rows,
					rowCount: rows.length,
				};
			},
		};
		const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
		return { db, statements };
	}

	it("filterCounts builds one statement with a count filter per filter", async () => {
		const { db, statements } = sqlDb([{ c0: "3", c1: "0" }]);

		const counts = await filterCounts(
			db,
			[{ label: L1 }, { priority: "p1" }],
			TODAY,
		);

		expect(counts).toStrictEqual([3, 0]);
		expect(statements).toHaveLength(1);
		const [statement] = statements;
		const head = `select count(*) filter (where ${LABEL(1)}), count(*) filter (where "tasks"."priority" = $2) from "tasks" where `;
		expect(statement?.text.startsWith(head)).toBe(true);
		const where = statement?.text.slice(head.length) ?? "";
		expect(where).toContain('"tasks"."parent_id" is null');
		expect(where).toContain(VISIBLE);
		expect(where.endsWith('"tasks"."completed_at" is null)')).toBe(true);
		expect(statement?.params).toEqual([L1, 1]);

		const none = sqlDb([]);
		expect(await filterCounts(none.db, [], TODAY)).toStrictEqual([]);
		expect(none.statements).toHaveLength(0);
	});
});

describe("search query", () => {
	it("REQ-004 AC-19 searchTasks selects open in T7 order, completed newest first and both counts in one snapshot", async () => {
		const { db, dbCalls, txCalls, snapshot, snapshotDbs } = fakeDb(
			async () => [],
		);

		const reply = await searchTasks(
			db,
			{ priority: "p4" },
			TODAY,
			{ preview: false },
			snapshot,
		);

		expect(snapshotDbs).toHaveLength(1);
		expect(snapshotDbs[0]).toBe(db);
		expect(dbCalls).toHaveLength(0);
		expect(txCalls).toHaveLength(3);
		const [open, counts, completed] = txCalls;
		expect(open?.fields).toBeUndefined();
		expect(open?.from).toBe(tasks);
		expect(shape(open?.where)).toStrictEqual({
			sql: `(${BASE} and "tasks"."priority" = $1 and "tasks"."completed_at" is null)`,
			params: [4],
		});
		expect(renderOrder(open?.orderBy)?.sql).toBe(T7_ORDER);
		expect(open?.limit).toBe(500);

		expect(shape(counts?.where)).toStrictEqual({
			sql: `(${BASE} and "tasks"."priority" = $1)`,
			params: [4],
		});
		const fields = counts?.fields as Record<string, never>;
		expect(render(fields.open).sql).toBe(
			'count(*) filter (where "tasks"."completed_at" is null)',
		);
		expect(render(fields.completed).sql).toBe(
			'count(*) filter (where "tasks"."completed_at" is not null)',
		);
		for (const field of [fields.open, fields.completed]) {
			const decoder = (
				field as unknown as {
					decoder: { mapFromDriverValue: (value: unknown) => unknown };
				}
			).decoder;
			expect(decoder.mapFromDriverValue("7")).toBe(7);
		}

		expect(shape(completed?.where)).toStrictEqual({
			sql: `(${BASE} and "tasks"."priority" = $1 and "tasks"."completed_at" is not null)`,
			params: [4],
		});
		expect(renderOrder(completed?.orderBy)?.sql).toBe(
			'"tasks"."completed_at" desc, "tasks"."id" asc',
		);
		expect(completed?.limit).toBe(200);

		expect(reply).toStrictEqual({
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		});
	});

	it("REQ-004 AC-19 rows carry labels, subtasks and the project ref, without description", async () => {
		const { db, snapshot } = fakeDb(
			async (index) => {
				if (index === 0) {
					return [taskRow(T1, "Pay rent", { projectId: P1 })];
				}
				if (index === 1) {
					return [{ open: 1, completed: 1 }];
				}
				return [
					taskRow(T2, "Paid rent", {
						completedAt: new Date("2026-10-01T10:00:00.000Z"),
					}),
				];
			},
			{
				labels: [{ taskId: T1, id: L1, name: "money", color: "green" }],
				subtaskCounts: [{ parentId: T1, done: 1, total: 2 }],
				projectRefs: [{ taskId: T1, id: P1, name: "Home", color: "blue" }],
			},
		);

		const reply = await searchTasks(
			db,
			{ text: "rent" },
			TODAY,
			{ preview: false },
			snapshot,
		);

		expect(reply).toStrictEqual({
			open: {
				tasks: [
					{
						id: T1,
						title: "Pay rent",
						priority: 4,
						dueDate: null,
						dueTime: null,
						recurrence: null,
						completedAt: null,
						createdAt: "2026-11-26T10:00:00.000Z",
						parentId: null,
						labels: [{ id: L1, name: "money", color: "green" }],
						subtasks: { done: 1, total: 2 },
						project: { id: P1, name: "Home", color: "blue" },
						sectionId: null,
					},
				],
				count: 1,
			},
			completed: {
				tasks: [
					{
						id: T2,
						title: "Paid rent",
						priority: 4,
						dueDate: null,
						dueTime: null,
						recurrence: null,
						completedAt: "2026-10-01T10:00:00.000Z",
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
		});
	});

	it("REQ-006 AC-26 preview limits open to 3 and returns completed null", async () => {
		const { db, txCalls, snapshot } = fakeDb(async (index) =>
			index === 1 ? [{ open: 5, completed: 2 }] : [],
		);

		const reply = await searchTasks(db, {}, TODAY, { preview: true }, snapshot);

		expect(txCalls).toHaveLength(2);
		expect(txCalls[0]?.limit).toBe(3);
		expect(reply).toStrictEqual({
			open: { tasks: [], count: 5 },
			completed: null,
		});
	});

	it("REQ-004 hides the query in its error", async () => {
		const run = (extra: object) => {
			const { db, snapshot } = fakeDb(async () => {
				throw Object.assign(
					new Error('Failed query: select from "tasks"\nparams: %secret%'),
					extra,
				);
			});
			return searchTasks(
				db,
				{ text: "secret" },
				TODAY,
				{ preview: false },
				snapshot,
			);
		};

		await expect(run({ cause: { code: "57014" } })).rejects.toThrow(
			/^filter query failed \(57014\)$/,
		);
		await expect(run({})).rejects.toThrow(/^filter query failed$/);
		await expect(run({ cause: { code: 123 } })).rejects.toThrow(
			/^filter query failed$/,
		);

		const { db, snapshot } = fakeDb(
			async () => [],
			{},
			{
				snapshotFails: Object.assign(
					new Error("Failed query: begin params: %secret%"),
					{ cause: { code: "40001" } },
				),
			},
		);
		await expect(
			searchTasks(db, { text: "secret" }, TODAY, { preview: false }, snapshot),
		).rejects.toThrow(/^filter query failed \(40001\)$/);
	});
});
