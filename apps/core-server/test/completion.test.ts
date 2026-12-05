import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { completeTask, uncompleteTask } from "../src/tasks/completion.js";

type Statement = { text: string; params: unknown[] };
type Rows = Record<string, unknown>[];

/** Records every statement; `respond` gives its rows as objects whose key ORDER is the selection order. */
function sqlDb(respond: (s: Statement) => Rows = () => []) {
	const statements: Statement[] = [];
	const client = {
		query: async (
			config: { text: string; rowMode?: string },
			params: unknown[] = [],
		) => {
			const statement = { text: config.text, params };
			statements.push(statement);
			const rows = respond(statement);
			return {
				rows:
					config.rowMode === "array" ? rows.map((r) => Object.values(r)) : rows,
				rowCount: rows.length,
			};
		},
	};
	const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
	return { db, statements };
}

const NOW = "2026-12-04T09:00:00.000Z";
const FIRST_DONE = "2026-12-01T08:00:00.000Z";

/** A task row in the schema column order, with driver values. */
function taskRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "00000000-0000-4000-8000-000000000000",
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

type TaskRowShape = ReturnType<typeof taskRow>;

function lockTargets(statements: Statement[]) {
	return statements
		.filter((s) => s.text.endsWith(" for update"))
		.map(
			(s) =>
				`${/"parent_id" = \$1/.test(s.text) ? "children" : "row"}:${s.params[0]}`,
		);
}

function assignments(clause: string, params: unknown[]) {
	const result: Record<string, unknown> = {};
	for (const [, column, value] of clause.matchAll(
		/"(\w+)" = ([^,]+?)(?:,|$)/g,
	)) {
		const text = (value ?? "").trim();
		const param = /^\$(\d+)$/.exec(text);
		result[column ?? ""] = param ? params[Number(param[1]) - 1] : text;
	}
	return result;
}

/** The `set` clause of an update as { column: value }. */
function setOf(statement: Statement) {
	const clause = /^update "tasks" set (.*?)(?: where .*)?$/s.exec(
		statement.text,
	)?.[1];
	return assignments(clause ?? "", statement.params);
}

/** Every row of an insert into `table` as { column: value }; `default` and a missing column read as null. */
function insertsOf(statements: Statement[], table: string) {
	return statements.flatMap((statement) => {
		const match = new RegExp(
			`^insert into "${table}" \\((.*?)\\) values (.*?)(?: returning .*)?$`,
			"s",
		).exec(statement.text);
		if (!match) {
			return [];
		}
		const columns = (match[1] ?? "")
			.split(", ")
			.map((c) => c.replaceAll('"', ""));
		const tuples = (match[2] ?? "").trim().slice(1, -1).split("), (");
		return tuples.map((tuple) => {
			const values = tuple.split(", ");
			const result: Record<string, unknown> = {};
			columns.forEach((column, index) => {
				const text = (values[index] ?? "").trim();
				const param = /^\$(\d+)$/.exec(text);
				result[column] = param
					? statement.params[Number(param[1]) - 1]
					: text === "default"
						? null
						: text;
			});
			return result;
		});
	});
}

function field(row: Record<string, unknown> | undefined, column: string) {
	return row?.[column] ?? null;
}

/** Statements that write: none may be sent when a call is refused. */
function writes(statements: Statement[]) {
	return statements
		.map((s) => s.text)
		.filter((text) => /^(insert|update|delete)\b/.test(text));
}

const camel = (column: string) =>
	column.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

type World = {
	rows: TaskRowShape[];
	labels?: Record<string, { name: string; color: string }>;
	links?: [taskId: string, labelId: string][];
	/** Throws this error on every `insert into "tasks"`. */
	insertError?: Error;
};

/** A small stateful database answering the store's statements by their text; writes change its rows. */
function completionWorld(w: World) {
	const rows: Record<string, TaskRowShape> = {};
	for (const row of w.rows) {
		rows[row.id] = { ...row };
	}
	const links: [string, string][] = [...(w.links ?? [])];
	const isKey = (value: unknown): value is string =>
		typeof value === "string" && value in rows;
	const live = (row: TaskRowShape | undefined) =>
		row && row.deletedAt === null ? row : undefined;
	const childrenOf = (parentId: unknown) =>
		Object.values(rows)
			.filter((r) => r.parentId === parentId && r.deletedAt === null)
			.sort((a, b) =>
				a.position === b.position
					? a.id.localeCompare(b.id)
					: a.position - b.position,
			);

	function applySet(row: TaskRowShape, statement: Statement) {
		const target = row as Record<string, unknown>;
		for (const [column, text] of Object.entries(setOf(statement))) {
			let value: unknown = text;
			if (text === "now()") {
				value = NOW;
			} else if (text === "null") {
				value = null;
			} else if (typeof text === "string" && text.startsWith("coalesce")) {
				value = target[camel(column)] ?? NOW;
			}
			target[camel(column)] =
				value instanceof Date ? value.toISOString() : value;
		}
	}

	const respond = (s: Statement): Rows => {
		const { text, params } = s;
		if (/^select .*from "task_labels"/s.test(text)) {
			return links
				.filter(([taskId]) => params.includes(taskId))
				.map(([taskId, labelId]) => ({
					taskId,
					id: labelId,
					name: w.labels?.[labelId]?.name,
					color: w.labels?.[labelId]?.color,
				}));
		}
		if (/^select .*from "tasks"/s.test(text)) {
			if (/group by/.test(text)) {
				return params
					.map((parentId) => {
						const children = childrenOf(parentId);
						return {
							parentId,
							done: children.filter((c) => c.completedAt !== null).length,
							total: children.length,
						};
					})
					.filter((counts) => counts.total > 0);
			}
			if (/"parent_id" = \$1/.test(text)) {
				return childrenOf(params[0]).map((r) => ({ ...r }));
			}
			const found = live(rows[String(params[0])]);
			return found ? [{ ...found }] : [];
		}
		if (/^insert into "tasks"/.test(text)) {
			if (w.insertError) {
				throw w.insertError;
			}
			const created = insertsOf([s], "tasks").map((values) => {
				const overrides: Record<string, unknown> = {
					createdAt: NOW,
					updatedAt: NOW,
				};
				for (const [column, value] of Object.entries(values)) {
					if (value !== null) {
						overrides[camel(column)] = value;
					}
				}
				const row = taskRow(overrides);
				rows[row.id] = row;
				return { ...row };
			});
			return / returning /.test(text) ? created : [];
		}
		if (/^insert into "task_labels"/.test(text)) {
			for (const values of insertsOf([s], "task_labels")) {
				links.push([String(values.task_id), String(values.label_id)]);
			}
			return [];
		}
		if (/^update "tasks"/.test(text)) {
			const returning = / returning /.test(text);
			if (/"updated_at" = (?:"tasks"\.)?"created_at"/.test(text)) {
				const row = live(rows[String(params.find(isKey))]);
				if (
					row &&
					row.updatedAt === row.createdAt &&
					row.completedAt === null
				) {
					applySet(row, s);
					return returning ? [{ ...row }] : [];
				}
				return [];
			}
			const set = setOf(s);
			const targets =
				"deleted_at" in set
					? /"parent_id" = \$1/.test(text)
						? childrenOf(params[0])
						: params.filter(isKey).map((id) => rows[id] as TaskRowShape)
					: [rows[String([...params].reverse().find(isKey))]].filter(
							(r): r is TaskRowShape => r !== undefined,
						);
			for (const row of targets) {
				applySet(row, s);
			}
			return returning ? targets.map((r) => ({ ...r })) : [];
		}
		return [];
	};
	return { respond, rows, links };
}

const C = "c0000000-0000-4000-8000-00000000000c";
const N = "e0000000-0000-4000-8000-00000000000e";
const D = "f0000000-0000-4000-8000-00000000000f";
const N1 = "d0000000-0000-4000-8000-0000000000d1";
const N2 = "d0000000-0000-4000-8000-0000000000d2";
const S1 = "b0000000-0000-4000-8000-0000000000b1";
const S2 = "b0000000-0000-4000-8000-0000000000b2";
const P = "a0000000-0000-4000-8000-0000000000a1";
const S = "a0000000-0000-4000-8000-0000000000a2";
const labelOne = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const monthly = (overrides: Record<string, unknown> = {}) =>
	taskRow({
		id: C,
		title: "Pay rent",
		description: "Notes",
		priority: 2,
		dueDate: "2027-01-31",
		dueTime: "09:00:00",
		recurrence: "FREQ=MONTHLY",
		recurrenceAnchor: "2027-01-31",
		...overrides,
	});

const subtask = (id: string, parentId: string, overrides = {}) =>
	taskRow({ id, parentId, ...overrides });

const nextRow = (overrides: Record<string, unknown> = {}) =>
	taskRow({
		id: N,
		title: "Pay rent",
		dueDate: "2027-02-28",
		recurrence: "FREQ=MONTHLY",
		recurrenceAnchor: "2027-01-31",
		...overrides,
	});

const PA = "11111111-1111-4111-8111-111111111111";
const PB = "22222222-2222-4222-8222-222222222222";
const SA = "33333333-3333-4333-8333-333333333333";

const projectRow = (id: string) => ({
	id,
	name: "Home",
	color: "red",
	parentId: null,
	position: 0,
	pinned: false,
	archivedAt: null,
	deletedAt: null,
	createdAt: "2026-11-29T10:00:00.000Z",
	updatedAt: "2026-11-29T10:00:00.000Z",
});

const SHARE_LOCK = /from "projects" .* for share$/s;
const LABELS_LOCK = "select pg_advisory_xact_lock($1)";

/**
 * Wraps the world: the project share lock answers project PA, the refs query answers the tasks
 * of its params that have a project, and the `for update` select of C answers the project
 * `lockedProject(call)` (1-based) when given.
 */
function withProjects(
	world: ReturnType<typeof completionWorld>,
	lockedProject?: (call: number) => string,
) {
	let calls = 0;
	return (s: Statement): Rows => {
		if (SHARE_LOCK.test(s.text)) {
			return [projectRow(PA)];
		}
		if (/inner join "tasks"/.test(s.text)) {
			return s.params.flatMap((id) => {
				const row = world.rows[String(id)];
				return row?.projectId
					? [
							{
								taskId: row.id,
								id: String(row.projectId),
								name: "Home",
								color: "red",
							},
						]
					: [];
			});
		}
		const rows = world.respond(s);
		if (lockedProject && s.text.endsWith(" for update") && s.params[0] === C) {
			calls += 1;
			const projectId = lockedProject(calls);
			return rows.map((r) => ({ ...r, projectId }));
		}
		return rows;
	};
}

/** The update of `statements` that sets `column`. */
function updateSetting(statements: Statement[], column: string) {
	return statements.find(
		(s) => /^update "tasks" set/.test(s.text) && column in setOf(s),
	);
}

describe("task completion", () => {
	it("REQ-003 AC-13 completing a recurring task inserts one next row with the copied fields, the unchanged recurrence_anchor, labels and unchecked subtasks in position order", async () => {
		const world = completionWorld({
			rows: [
				monthly(),
				subtask(S2, C, { title: "Book", position: 2 }),
				subtask(S1, C, {
					title: "Pack",
					position: 1,
					completedAt: FIRST_DONE,
				}),
			],
			labels: { [labelOne]: { name: "Money", color: "green" } },
			links: [[C, labelOne]],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		const inserted = insertsOf(statements, "tasks");
		expect(inserted).toHaveLength(3);
		const [next, first, second] = inserted;
		const newId = String(next?.id);
		expect(next).toMatchObject({
			title: "Pay rent",
			description: "Notes",
			priority: 2,
			due_time: "09:00:00",
			recurrence: "FREQ=MONTHLY",
			recurrence_anchor: "2027-01-31",
			due_date: "2027-02-28",
		});
		expect(field(next, "completed_at")).toBeNull();
		expect(field(next, "parent_id")).toBeNull();
		expect(newId).not.toBe(C);
		expect(first).toMatchObject({
			title: "Pack",
			position: 1,
			parent_id: newId,
		});
		expect(second).toMatchObject({
			title: "Book",
			position: 2,
			parent_id: newId,
		});
		expect(field(first, "completed_at")).toBeNull();
		expect(field(second, "completed_at")).toBeNull();
		expect(
			statements.some(
				(s) =>
					/^select .*from "tasks"/s.test(s.text) &&
					/"parent_id" = \$1/.test(s.text) &&
					s.params[0] === C &&
					/order by .*"position"/.test(s.text),
			),
		).toBe(true);
		expect(insertsOf(statements, "task_labels")).toEqual([
			{ task_id: newId, label_id: labelOne },
		]);
		const link = updateSetting(statements, "next_occurrence_id");
		expect(link && setOf(link).next_occurrence_id).toBe(newId);
		expect(link?.params.at(-1)).toBe(C);
		expect(world.rows[C]?.completedAt).toBe(NOW);
		expect(reply?.id).toBe(C);
		expect(reply?.completedAt).toBe(NOW);
		expect(reply?.nextOccurrence?.id).toBe(newId);
		expect(reply?.nextOccurrence?.dueDate).toBe("2027-02-28");
		expect(reply?.nextOccurrence?.subtasks).toEqual({ done: 0, total: 2 });
		expect(reply?.nextOccurrence?.labels).toEqual([
			{ id: labelOne, name: "Money", color: "green" },
		]);
	});

	it("an M6 row (anchor null) gives the next row the old due date as anchor", async () => {
		const world = completionWorld({
			rows: [
				monthly({
					dueDate: "2026-11-01",
					recurrenceAnchor: null,
				}),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		await completeTask(db, C, "2026-11-01");

		const inserted = insertsOf(statements, "tasks");
		expect(inserted).toHaveLength(1);
		expect(inserted[0]).toMatchObject({
			recurrence_anchor: "2026-11-01",
			due_date: "2026-12-01",
		});
	});

	it("a second complete creates nothing and returns the same nextOccurrence", async () => {
		const world = completionWorld({
			rows: [
				monthly({ completedAt: FIRST_DONE, nextOccurrenceId: N }),
				nextRow(),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		expect(writes(statements)).toEqual([]);
		expect(reply?.completedAt).toBe(FIRST_DONE);
		expect(reply?.nextOccurrence?.id).toBe(N);
	});

	it("uncomplete removes an untouched next occurrence and its subtasks", async () => {
		const world = completionWorld({
			rows: [
				monthly({ completedAt: FIRST_DONE, nextOccurrenceId: N }),
				nextRow(),
				subtask(N1, N, { title: "Pack", position: 1 }),
				subtask(N2, N, { title: "Book", position: 2 }),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await uncompleteTask(db, C);

		expect(lockTargets(statements)).toEqual([
			`row:${C}`,
			`row:${N}`,
			`children:${N}`,
		]);
		const conditional = statements.find((s) =>
			/"updated_at" = (?:"tasks"\.)?"created_at"/.test(s.text),
		);
		expect(conditional?.text).toMatch(/"completed_at" is null/);
		expect(conditional?.text).toMatch(/"deleted_at" is null/);
		expect(world.rows[N1]?.deletedAt).toBe(NOW);
		expect(world.rows[N2]?.deletedAt).toBe(NOW);
		expect(world.rows[N]?.deletedAt).toBe(NOW);
		expect(world.rows[C]?.nextOccurrenceId).toBeNull();
		expect(world.rows[C]?.completedAt).toBeNull();
		expect(reply?.id).toBe(C);
		expect(reply?.completedAt).toBeNull();
		expect(reply?.nextOccurrence).toBeNull();
	});

	it("uncomplete keeps a touched next occurrence", async () => {
		const world = completionWorld({
			rows: [
				monthly({ completedAt: FIRST_DONE, nextOccurrenceId: N }),
				nextRow({ updatedAt: "2026-12-02T10:00:00.000Z" }),
				subtask(N1, N, { title: "Pack", position: 1 }),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await uncompleteTask(db, C);

		expect(lockTargets(statements)).toEqual([`row:${C}`, `row:${N}`]);
		expect(
			statements.filter((s) => /set "deleted_at"/.test(s.text)),
		).toHaveLength(1);
		expect(world.rows[N]?.deletedAt).toBeNull();
		expect(world.rows[N1]?.deletedAt).toBeNull();
		expect(world.rows[C]?.nextOccurrenceId).toBe(N);
		expect(world.rows[C]?.completedAt).toBeNull();
		expect(reply?.completedAt).toBeNull();
		expect(reply?.nextOccurrence?.id).toBe(N);
	});

	it("complete after uncomplete-keep links the kept row and creates no second one", async () => {
		const world = completionWorld({
			rows: [monthly({ nextOccurrenceId: N }), nextRow()],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		expect(insertsOf(statements, "tasks")).toEqual([]);
		expect(updateSetting(statements, "next_occurrence_id")).toBeUndefined();
		expect(world.rows[C]?.completedAt).toBe(NOW);
		expect(reply?.nextOccurrence?.id).toBe(N);
	});

	it("a completed occurrence whose next was deleted creates a new next on re-complete", async () => {
		const world = completionWorld({
			rows: [
				monthly({ nextOccurrenceId: D }),
				nextRow({ id: D, deletedAt: "2026-12-02T10:00:00.000Z" }),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		const inserted = insertsOf(statements, "tasks");
		expect(inserted).toHaveLength(1);
		const newId = String(inserted[0]?.id);
		expect(newId).not.toBe(D);
		const link = updateSetting(statements, "next_occurrence_id");
		expect(link && setOf(link).next_occurrence_id).toBe(newId);
		expect(link?.params.at(-1)).toBe(C);
		expect(reply?.nextOccurrence?.id).toBe(newId);
	});

	it("a subtask's completion locks the parent, then the subtask, and bumps the parent's updated_at", async () => {
		const world = completionWorld({
			rows: [
				taskRow({ id: P, title: "Trip" }),
				subtask(S, P, { title: "Pack", position: 1 }),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, S, "2027-01-31");

		expect(lockTargets(statements)).toEqual([`row:${P}`, `row:${S}`]);
		const touch = statements.find(
			(s) =>
				/^update "tasks" set/.test(s.text) &&
				s.params.at(-1) === P &&
				Object.keys(setOf(s)).join() === "updated_at",
		);
		expect(touch && setOf(touch)).toEqual({ updated_at: "now()" });
		expect(world.rows[S]?.completedAt).toBe(NOW);
		expect(world.rows[P]?.updatedAt).toBe(NOW);
		expect(insertsOf(statements, "tasks")).toEqual([]);
		expect(reply?.id).toBe(S);
		expect(reply?.completedAt).toBe(NOW);
		expect(reply?.nextOccurrence).toBeNull();
	});

	it("T12 lock order: uncomplete locks the completed row, then the next row, then the next row's subtasks", async () => {
		const world = completionWorld({
			rows: [
				monthly({ completedAt: FIRST_DONE, nextOccurrenceId: N }),
				nextRow(),
				subtask(N1, N, { position: 1 }),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		await uncompleteTask(db, C);

		expect(lockTargets(statements)).toEqual([
			`row:${C}`,
			`row:${N}`,
			`children:${N}`,
		]);
	});

	it("T12 lock order: complete locks the completed row, then its linked next row", async () => {
		const world = completionWorld({
			rows: [monthly({ nextOccurrenceId: N }), nextRow()],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		expect(lockTargets(statements)).toEqual([`row:${C}`, `row:${N}`]);
		expect(insertsOf(statements, "tasks")).toEqual([]);
		expect(reply?.nextOccurrence?.id).toBe(N);
	});

	it("a repeated toggle of a subtask writes nothing and leaves the parent untouched", async () => {
		const open = completionWorld({
			rows: [
				taskRow({ id: P, title: "Trip" }),
				subtask(S, P, { title: "Pack", position: 1 }),
			],
		});
		const opening = sqlDb(open.respond);

		const reopened = await uncompleteTask(opening.db, S);

		expect(lockTargets(opening.statements)).toEqual([`row:${P}`, `row:${S}`]);
		expect(writes(opening.statements)).toEqual([]);
		expect(reopened?.id).toBe(S);
		expect(reopened?.completedAt).toBeNull();

		const done = completionWorld({
			rows: [
				taskRow({ id: P, title: "Trip" }),
				subtask(S, P, {
					title: "Pack",
					position: 1,
					completedAt: FIRST_DONE,
				}),
			],
		});
		const completing = sqlDb(done.respond);

		const completed = await completeTask(completing.db, S, "2027-01-31");

		expect(lockTargets(completing.statements)).toEqual([
			`row:${P}`,
			`row:${S}`,
		]);
		expect(writes(completing.statements)).toEqual([]);
		expect(completed?.id).toBe(S);
		expect(completed?.completedAt).toBe(FIRST_DONE);
	});

	it("a deleted task is null", async () => {
		const world = completionWorld({
			rows: [monthly({ deletedAt: "2026-12-02T10:00:00.000Z" })],
		});
		const { db, statements } = sqlDb(world.respond);

		expect(await completeTask(db, C, "2027-01-31")).toBeNull();
		expect(await uncompleteTask(db, C)).toBeNull();
		expect(writes(statements)).toEqual([]);
	});

	it("an unknown id is null", async () => {
		const { db, statements } = sqlDb(completionWorld({ rows: [] }).respond);

		expect(await completeTask(db, C, "2027-01-31")).toBeNull();
		expect(await uncompleteTask(db, C)).toBeNull();
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-004 completing a completed task keeps its first completion time", async () => {
		const world = completionWorld({
			rows: [taskRow({ id: C, completedAt: FIRST_DONE })],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2026-12-04");

		expect(reply?.completedAt).toBe(FIRST_DONE);
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-004 uncompleting a completed task clears completed_at and bumps updated_at", async () => {
		const world = completionWorld({
			rows: [taskRow({ id: C, completedAt: FIRST_DONE })],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await uncompleteTask(db, C);

		const clear = updateSetting(statements, "completed_at");
		expect(clear && setOf(clear).completed_at).toBeNull();
		expect(clear && setOf(clear).updated_at).toBe("now()");
		expect(clear?.params.at(-1)).toBe(C);
		expect(reply?.completedAt).toBeNull();
		expect(reply?.nextOccurrence).toBeNull();
	});

	it("upper-case ids are the same task", async () => {
		const world = completionWorld({ rows: [taskRow({ id: C })] });
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C.toUpperCase(), "2027-01-31");

		expect(lockTargets(statements)).toEqual([`row:${C}`]);
		expect(reply?.id).toBe(C);
		expect(reply?.completedAt).toBe(NOW);
	});

	it("a failing query throws a message without parameters", async () => {
		const world = completionWorld({
			rows: [monthly({ title: "Secret plan" })],
			insertError: Object.assign(new Error("check violation"), {
				code: "23514",
			}),
		});
		const { db } = sqlDb(world.respond);

		await expect(completeTask(db, C, "2027-01-31")).rejects.toThrow(
			/^task query failed \(23514\)$/,
		);
	});

	it("REQ-003 AC-13 the next occurrence and its subtasks copy project_id and section_id", async () => {
		const world = completionWorld({
			rows: [
				monthly({ projectId: PA, sectionId: SA }),
				subtask(S1, C, {
					title: "Pack",
					position: 1,
					projectId: PA,
					sectionId: SA,
				}),
			],
		});
		const { db, statements } = sqlDb(withProjects(world));

		const reply = await completeTask(db, C, "2027-01-31");

		const [next, child] = insertsOf(statements, "tasks");
		expect(next).toMatchObject({ project_id: PA, section_id: SA });
		expect(child).toMatchObject({
			title: "Pack",
			project_id: PA,
			section_id: SA,
		});
		const ref = { id: PA, name: "Home", color: "red" };
		expect(reply?.nextOccurrence?.project).toEqual(ref);
		expect(reply?.nextOccurrence?.sectionId).toBe(SA);
		expect(reply?.project).toEqual(ref);
	});

	it("complete locks the task's project for share before the task and re-checks it", async () => {
		const shareIndex = (statements: Statement[]) =>
			statements.findIndex(
				(s) => SHARE_LOCK.test(s.text) && s.params[0] === PA,
			);

		// (a) the share lock comes before the first row lock of C
		const a = completionWorld({
			rows: [taskRow({ id: C, projectId: PA })],
		});
		const first = sqlDb(withProjects(a));
		await completeTask(first.db, C, "2027-01-31");
		const lockIndex = first.statements.findIndex(
			(s) => s.text.endsWith(" for update") && s.params[0] === C,
		);
		expect(shareIndex(first.statements)).toBeGreaterThanOrEqual(0);
		expect(shareIndex(first.statements)).toBeLessThan(lockIndex);

		// (b) the project moved between the read and the lock: one retry completes
		const b = completionWorld({
			rows: [taskRow({ id: C, projectId: PA })],
		});
		const retried = sqlDb(withProjects(b, (call) => (call === 1 ? PB : PA)));
		const reply = await completeTask(retried.db, C, "2027-01-31");
		const texts = retried.statements.map((s) => s.text);
		expect(texts.filter((t) => t === "begin")).toHaveLength(2);
		const firstEnd = texts.indexOf("rollback");
		expect(firstEnd).toBeGreaterThan(0);
		expect(writes(retried.statements.slice(0, firstEnd))).toEqual([]);
		expect(reply?.id).toBe(C);
		expect(reply?.completedAt).toBe(NOW);

		// (c) the project moved again: a conflict and nothing written
		const c = completionWorld({
			rows: [taskRow({ id: C, projectId: PA })],
		});
		const conflicted = sqlDb(withProjects(c, () => PB));
		await expect(
			completeTask(conflicted.db, C, "2027-01-31"),
		).rejects.toMatchObject({ message: "conflict", statusCode: 409 });
		const conflictTexts = conflicted.statements.map((s) => s.text);
		expect(conflictTexts.filter((t) => t === "begin")).toHaveLength(2);
		expect(conflictTexts.filter((t) => t === "rollback")).toHaveLength(2);
		expect(writes(conflicted.statements)).toEqual([]);

		// (d) a task without a project takes no share lock
		const d = completionWorld({ rows: [taskRow({ id: C })] });
		const plain = sqlDb(withProjects(d));
		await completeTask(plain.db, C, "2027-01-31");
		expect(plain.statements.some((s) => SHARE_LOCK.test(s.text))).toBe(false);
	});

	it("uncomplete locks the projects of the task and its next occurrence for share before the tasks and re-checks them", async () => {
		const rows = (projectOfC: string | null, projectOfN: string | null) => [
			monthly({
				completedAt: FIRST_DONE,
				nextOccurrenceId: N,
				projectId: projectOfC,
			}),
			nextRow({ projectId: projectOfN }),
		];

		// (a) one share statement, ascending, before the first row lock
		const a = completionWorld({ rows: rows(PB, PA) });
		const first = sqlDb(withProjects(a, () => PB));
		const reopened = await uncompleteTask(first.db, C);
		const shareIndex = first.statements.findIndex((s) =>
			/ for share$/.test(s.text),
		);
		const lockIndex = first.statements.findIndex((s) =>
			s.text.endsWith(" for update"),
		);
		expect(shareIndex).toBeGreaterThanOrEqual(0);
		expect(first.statements[shareIndex]?.params).toEqual([PA, PB]);
		expect(shareIndex).toBeLessThan(lockIndex);
		expect(a.rows[N]?.deletedAt).toBe(NOW);
		expect(reopened?.completedAt).toBeNull();
		expect(reopened?.nextOccurrence).toBeNull();

		// (b) the project of C moved between the read and the lock: one retry reopens it
		const b = completionWorld({ rows: rows(PB, PA) });
		const retried = sqlDb(withProjects(b, (call) => (call === 1 ? PA : PB)));
		const again = await uncompleteTask(retried.db, C);
		const texts = retried.statements.map((s) => s.text);
		expect(texts.filter((t) => t === "begin")).toHaveLength(2);
		const firstEnd = texts.indexOf("rollback");
		expect(firstEnd).toBeGreaterThan(0);
		expect(writes(retried.statements.slice(0, firstEnd))).toEqual([]);
		expect(again?.id).toBe(C);
		expect(again?.completedAt).toBeNull();

		// (c) the lock always disagrees: a conflict and nothing written
		const c = completionWorld({ rows: rows(PB, PA) });
		const conflicted = sqlDb(withProjects(c, () => PA));
		await expect(uncompleteTask(conflicted.db, C)).rejects.toMatchObject({
			message: "conflict",
			statusCode: 409,
		});
		const conflictTexts = conflicted.statements.map((s) => s.text);
		expect(conflictTexts.filter((t) => t === "begin")).toHaveLength(2);
		expect(conflictTexts.filter((t) => t === "rollback")).toHaveLength(2);
		expect(writes(conflicted.statements)).toEqual([]);

		// (d) no project, no share lock
		const d = completionWorld({ rows: rows(null, null) });
		const plain = sqlDb(withProjects(d));
		await uncompleteTask(plain.db, C);
		expect(plain.statements.some((s) => / for share$/.test(s.text))).toBe(
			false,
		);
	});

	it("createNext takes the labels advisory lock before it reads the labels", async () => {
		const world = completionWorld({
			rows: [monthly()],
			labels: { [labelOne]: { name: "Money", color: "green" } },
			links: [[C, labelOne]],
		});
		const { db, statements } = sqlDb(world.respond);

		await completeTask(db, C, "2027-01-31");

		const insertIndex = statements.findIndex((s) =>
			/^insert into "tasks"/.test(s.text),
		);
		const lockIndex = statements.findIndex((s) => s.text === LABELS_LOCK);
		const readIndex = statements.findIndex(
			(s, index) =>
				index > insertIndex && /^select .*from "task_labels"/s.test(s.text),
		);
		const lastRowLock = statements.reduce(
			(last, s, index) => (/ for (update|share)$/.test(s.text) ? index : last),
			-1,
		);
		expect(lockIndex).toBeGreaterThanOrEqual(0);
		expect(statements[lockIndex]?.params).toEqual([72026207]);
		expect(lockIndex).toBeGreaterThan(insertIndex);
		expect(lockIndex).toBeLessThan(readIndex);
		expect(lockIndex).toBeGreaterThan(lastRowLock);
	});

	it("no next occurrence past 9999-12-31", async () => {
		const world = completionWorld({
			rows: [
				monthly({
					dueDate: "9999-12-31",
					recurrence: "FREQ=DAILY",
					recurrenceAnchor: "9999-12-31",
				}),
			],
		});
		const { db, statements } = sqlDb(world.respond);

		const reply = await completeTask(db, C, "2027-01-31");

		expect(insertsOf(statements, "tasks")).toEqual([]);
		expect(updateSetting(statements, "next_occurrence_id")).toBeUndefined();
		expect(world.rows[C]?.completedAt).toBe(NOW);
		expect(reply?.nextOccurrence).toBeNull();
	});
});
