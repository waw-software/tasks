import { type ProjectRef, TaskIdParamsSchema } from "@waw/api-contract";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { tasks } from "../src/db/schema.js";
import { firstOccurrence } from "../src/quick-add/recurrence.js";
import { refusalReply } from "../src/tasks/task-input.js";
import {
	createTaskFull,
	deleteTask,
	getTaskDetail,
	type NewTaskFull,
	projectRefsOf,
	type StoreRefusal,
	type TaskChanges,
	type TaskRow,
	toTask,
	updateTask,
} from "../src/tasks/task-store.js";

const taskId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";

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

/** A task row in the schema column order, with driver values. */
function taskRow(overrides: Record<string, unknown> = {}) {
	return {
		id: taskId,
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

/** A project row in the schema column order, with driver values. */
function projectRow(overrides: Record<string, unknown> = {}) {
	return {
		id: PA,
		name: "Home",
		color: "red",
		parentId: null,
		position: 0,
		pinned: false,
		archivedAt: null,
		deletedAt: null,
		createdAt: "2026-12-01T10:00:00.000Z",
		updatedAt: "2026-12-01T10:00:00.000Z",
		...overrides,
	};
}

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

/** The first row of an insert as { column: value }. */
function insertOf(statement: Statement) {
	const match = /^insert into "\w+" \((.*?)\) values \((.*?)\)/s.exec(
		statement.text,
	);
	const columns = (match?.[1] ?? "")
		.split(", ")
		.map((c) => c.replaceAll('"', ""));
	const values = (match?.[2] ?? "").split(", ");
	const result: Record<string, unknown> = {};
	columns.forEach((column, index) => {
		const text = (values[index] ?? "").trim();
		const param = /^\$(\d+)$/.exec(text);
		result[column] = param ? statement.params[Number(param[1]) - 1] : text;
	});
	return result;
}

const P = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const G = "33333333-3333-4333-8333-333333333333";
const labelOne = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const labelTwo = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PA = "0a000000-0000-4000-8000-00000000000a";
const PB = "0b000000-0000-4000-8000-00000000000b";
const SA = "5a000000-0000-4000-8000-0000000000a1";
const SB = "5b000000-0000-4000-8000-0000000000b1";
const SX = "5f000000-0000-4000-8000-0000000000f1";

const homeRef: ProjectRef = { id: PA, name: "Home", color: "red" };

/** A task row as the store's functions see it: the timestamp columns are Dates. */
function domainRow(overrides: Record<string, unknown> = {}): TaskRow {
	const row: Record<string, unknown> = taskRow(overrides);
	for (const key of ["createdAt", "updatedAt", "completedAt", "deletedAt"]) {
		const value = row[key];
		if (typeof value === "string") {
			row[key] = new Date(value);
		}
	}
	return row as TaskRow;
}

type World = {
	projects?: Rows;
	sections?: Rows;
	refs?: Rows;
	rows?: Record<string, Record<string, unknown>>;
	children?: Rows;
	slots?: { live: number; last: number };
	inserted?: Record<string, unknown>;
	labelRows?: Rows;
	linkRows?: Rows;
	counts?: Rows;
	items?: Rows;
};

/** Answers the store's statements by their text, from the rows of a small world. */
function world(w: World) {
	let labelSelects = 0;
	return (s: Statement): Rows => {
		const { text, params } = s;
		if (/pg_advisory_xact_lock/.test(text)) {
			return [];
		}
		if (/inner join "tasks"/.test(text)) {
			return (w.refs ?? []).filter((r) => params.includes(r.taskId));
		}
		if (/from "projects" .* for share$/s.test(text)) {
			return (w.projects ?? []).filter((r) => params.includes(r.id));
		}
		if (/from "sections"/.test(text)) {
			return (w.sections ?? []).filter((r) => r.id === params[0]);
		}
		if (/^select .*from "labels"/s.test(text)) {
			if (/count\(/.test(text)) {
				return [{ count: 0 }];
			}
			labelSelects += 1;
			return labelSelects === 1 ? [] : (w.labelRows ?? []);
		}
		if (/^select .*from "task_labels"/s.test(text)) {
			return w.linkRows ?? [];
		}
		if (/^select .*from "tasks"/s.test(text)) {
			if (/coalesce\(max/.test(text)) {
				return w.slots ? [w.slots] : [];
			}
			if (/group by/.test(text)) {
				return w.counts ?? [];
			}
			if (/order by .*position/.test(text)) {
				return w.items ?? [];
			}
			if (text.endsWith(" for update") && /"parent_id" = \$1/.test(text)) {
				return w.children ?? [];
			}
			const found = w.rows?.[String(params[0])];
			return found ? [found] : [];
		}
		if (/^insert into "tasks"/.test(text)) {
			return w.inserted ? [w.inserted] : [];
		}
		if (/^update "tasks" .* returning /s.test(text)) {
			const found = w.rows?.[String(params.at(-1))];
			return found ? [found] : [];
		}
		return [];
	};
}

const stepLabels: Record<string, string> = {
	[PA]: "PA",
	[PB]: "PB",
	[SA]: "SA",
	[SB]: "SB",
	[SX]: "SX",
	[P]: "P",
	[S]: "S",
	[taskId]: "T",
};

function label(value: unknown) {
	return stepLabels[String(value)] ?? String(value);
}

/** The statements as short steps: transaction marks, locks, reads, writes. Others are dropped. */
function steps(statements: Statement[]) {
	const result: string[] = [];
	for (const { text, params } of statements) {
		if (text === "begin" || text === "commit" || text === "rollback") {
			result.push(text);
		} else if (/from "projects" .* for share$/s.test(text)) {
			result.push(`share:${params.map(label).join(",")}`);
		} else if (/^select .* from "tasks" .* for update$/s.test(text)) {
			result.push(
				/"parent_id" = \$1/.test(text)
					? `children:${label(params[0])}`
					: `lock:${label(params[0])}`,
			);
		} else if (
			/^select .* from "tasks" where \("tasks"\."id" = \$1 and "tasks"\."deleted_at" is null\)$/s.test(
				text,
			)
		) {
			result.push(`read:${label(params[0])}`);
		} else if (/^select "id" from "sections"/.test(text)) {
			result.push(`section:${label(params[0])}@${label(params[1])}`);
		} else if (/^update "tasks" .* returning /s.test(text)) {
			result.push(`update:${label(params.at(-1))}`);
		} else if (/^update "tasks" .*"parent_id" = /s.test(text)) {
			result.push(`update-children:${label(params.at(-1))}`);
		} else if (/^insert into "tasks"/.test(text)) {
			result.push("insert");
		} else if (/insert into "labels"/.test(text)) {
			result.push("labels");
		}
	}
	return result;
}

/** The steps of the first transaction, through its commit: the detail reads that follow are left out. */
function throughCommit(order: string[]) {
	return order.slice(0, order.indexOf("commit") + 1);
}

function marks(statements: Statement[]) {
	return statements
		.map((s) => s.text)
		.filter((t) => t === "begin" || t === "commit" || t === "rollback");
}

function shares(statements: Statement[]) {
	return statements.filter((s) => s.text.endsWith(" for share"));
}

function mainUpdate(statements: Statement[]) {
	return statements.find(
		(s) => /^update "tasks" set/.test(s.text) && s.text.includes(" returning "),
	);
}

/** Statements that write: none may be sent when a call is refused. */
function writes(statements: Statement[]) {
	return statements
		.map((s) => s.text)
		.filter((text) => /^(insert|update|delete)\b/.test(text));
}

const DELETED = "2026-11-30T08:00:00.000Z";

/** A database holding one deleted task: a select shows it only when it does not filter on deleted_at. */
function deletedTask(deleted: Record<string, unknown>) {
	return (s: Statement): Rows =>
		/^select .*from "tasks"/s.test(s.text) &&
		!s.text.includes('"deleted_at" is null')
			? [deleted]
			: [];
}

function tasksInsert(statements: Statement[]) {
	return statements.find((s) => /^insert into "tasks"/.test(s.text));
}

const subtaskDefaults: NewTaskFull = {
	title: "Pack",
	dueDate: null,
	dueTime: null,
	recurrence: null,
	priority: 4,
	description: null,
	labels: [],
	parentId: null,
};

async function update(
	rows: NonNullable<World["rows"]>,
	id: string,
	changes: TaskChanges,
) {
	const { db, statements } = sqlDb(world({ rows }));
	const result = await updateTask(db, id, changes, "2026-12-01");
	return { result, statements };
}

describe("task store", () => {
	it("REQ-004 createTaskFull stores title, due date and priority 4 by default", async () => {
		const { db, statements } = sqlDb(
			world({
				inserted: taskRow({
					title: "Buy milk",
					dueDate: "2026-11-30",
					priority: 2,
				}),
			}),
		);

		const task = await createTaskFull(db, {
			...subtaskDefaults,
			title: "Buy milk",
			dueDate: "2026-11-30",
			priority: 2,
		});

		const insert = tasksInsert(statements);
		expect(insert && insertOf(insert)).toMatchObject({
			id: expect.stringMatching(
				/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
			),
			title: "Buy milk",
			due_date: "2026-11-30",
			due_time: null,
			recurrence: null,
			priority: 2,
		});
		expect(task).toStrictEqual({
			id: taskId,
			title: "Buy milk",
			priority: 2,
			dueDate: "2026-11-30",
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});
		expect(tasks.priority.default).toBe(4);
		expect(tasks.priority.notNull).toBe(true);
	});

	it("REQ-005 createTaskFull stores dueTime and recurrence", async () => {
		const timed = sqlDb(
			world({
				inserted: taskRow({
					title: "Buy milk",
					dueDate: "2026-11-30",
					priority: 2,
					dueTime: "09:00:00",
					recurrence: "FREQ=DAILY",
				}),
			}),
		);

		const task = await createTaskFull(timed.db, {
			...subtaskDefaults,
			title: "Buy milk",
			dueDate: "2026-11-30",
			dueTime: "09:00",
			recurrence: "FREQ=DAILY",
			priority: 2,
		});

		const timedInsert = tasksInsert(timed.statements);
		expect(timedInsert && insertOf(timedInsert)).toMatchObject({
			title: "Buy milk",
			due_date: "2026-11-30",
			due_time: "09:00",
			recurrence: "FREQ=DAILY",
			recurrence_anchor: "2026-11-30",
			priority: 2,
		});
		expect(task).toStrictEqual({
			id: taskId,
			title: "Buy milk",
			priority: 2,
			dueDate: "2026-11-30",
			dueTime: "09:00",
			recurrence: "FREQ=DAILY",
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});

		const untimed = sqlDb(
			world({
				inserted: taskRow({
					title: "Buy milk",
					dueDate: "2026-11-30",
					priority: 2,
				}),
			}),
		);

		const plain = await createTaskFull(untimed.db, {
			...subtaskDefaults,
			title: "Buy milk",
			dueDate: "2026-11-30",
			priority: 2,
		});

		expect("refused" in plain).toBe(false);
		expect(plain).toMatchObject({ dueTime: null, recurrence: null });
	});

	it("a failing query throws a message without parameters", async () => {
		const { db } = sqlDb((s) => {
			if (/^insert into "tasks"/.test(s.text)) {
				throw Object.assign(
					new Error('Failed query: insert into "tasks"\nparams: Secret plan'),
					{ code: "23514" },
				);
			}
			return [];
		});

		await expect(
			createTaskFull(db, {
				...subtaskDefaults,
				title: "Secret plan",
				priority: 1,
			}),
		).rejects.toThrow(/^task query failed \(23514\)$/);
	});

	it("TaskIdParamsSchema refuses a urn:uuid: id and accepts a plain uuid", async () => {
		const server = Fastify();
		server.get(
			"/tasks/:id",
			{ schema: { params: TaskIdParamsSchema } },
			async (_request, reply) => reply.code(204).send(),
		);
		const status = async (id: string) =>
			(await server.inject({ method: "GET", url: `/tasks/${id}` })).statusCode;

		try {
			expect(await status(`urn:uuid:${taskId}`)).toBe(400);
			expect(await status(taskId)).toBe(204);
			expect(await status("abc")).toBe(400);
		} finally {
			await server.close();
		}
	});

	it("REQ-002 AC-12 updateTask with projectId locks the current and target projects for share in ascending id order before the task, sets project and section on the task and its live subtasks, clears the section on a project change", async () => {
		const stored = {
			[taskId]: taskRow({ projectId: PB, sectionId: SB }),
		};
		const moved = sqlDb(
			world({
				rows: stored,
				projects: [projectRow({ id: PA }), projectRow({ id: PB })],
			}),
		);

		await updateTask(moved.db, taskId, { projectId: PA }, "2026-12-01");

		expect(throughCommit(steps(moved.statements))).toStrictEqual([
			"begin",
			"read:T",
			"share:PA,PB",
			"read:T",
			"lock:T",
			"children:T",
			"update:T",
			"update-children:T",
			"commit",
		]);
		const main = mainUpdate(moved.statements);
		expect(main && setOf(main)).toMatchObject({
			project_id: PA,
			section_id: null,
		});
		const children = moved.statements.find((s) =>
			/^update "tasks" .*"parent_id" = /s.test(s.text),
		);
		expect(children && setOf(children)).toMatchObject({
			project_id: PA,
			section_id: null,
		});
		const clause = children?.text.split(" where ")[1] ?? "";
		expect(clause).toMatch(/"tasks"\."parent_id" = \$\d+/);
		expect(clause).toContain('"tasks"."deleted_at" is null');
		expect(children?.params).toContain(taskId);

		const placed = sqlDb(
			world({
				rows: stored,
				projects: [projectRow({ id: PA }), projectRow({ id: PB })],
				sections: [{ id: SA }],
			}),
		);

		await updateTask(
			placed.db,
			taskId,
			{ projectId: PA, sectionId: SA },
			"2026-12-01",
		);

		const order = steps(placed.statements);
		expect(order.indexOf("section:SA@PA")).toBeGreaterThan(
			order.indexOf("children:T"),
		);
		expect(order.indexOf("children:T")).toBeGreaterThanOrEqual(0);
		const placedMain = mainUpdate(placed.statements);
		expect(placedMain && setOf(placedMain)).toMatchObject({
			project_id: PA,
			section_id: SA,
		});
		const placedChildren = placed.statements.find((s) =>
			/^update "tasks" .*"parent_id" = /s.test(s.text),
		);
		expect(placedChildren && setOf(placedChildren)).toMatchObject({
			project_id: PA,
			section_id: SA,
		});
	});

	it("REQ-002 AC-12 updateTask with title and projectId applies both in one transaction", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [taskId]: taskRow() },
				projects: [projectRow()],
			}),
		);

		await updateTask(
			db,
			taskId,
			{ title: "Renamed", projectId: PA },
			"2026-12-01",
		);

		expect(marks(statements)).toStrictEqual(["begin", "commit"]);
		const mains = statements.filter(
			(s) =>
				/^update "tasks" set/.test(s.text) && s.text.includes(" returning "),
		);
		expect(mains).toHaveLength(1);
		expect(mains[0] && setOf(mains[0])).toMatchObject({
			title: "Renamed",
			project_id: PA,
		});
	});

	it("REQ-002 AC-12 updateTask: a refusal after ensureLabels rolls back: no label inserted, no field changed (statements end in rollback)", async () => {
		const answer = world({
			rows: { [taskId]: taskRow() },
			projects: [projectRow()],
			labelRows: [{ id: labelOne, name: "new", color: "green" }],
		});
		const { db, statements } = sqlDb((s) =>
			/^update "tasks" .* returning /s.test(s.text) ? [] : answer(s),
		);

		const result = await updateTask(
			db,
			taskId,
			{ labels: ["new"], projectId: PA },
			"2026-12-01",
		);

		expect(result).toStrictEqual({ refused: "not-found" });
		expect(statements.some((s) => /insert into "labels"/.test(s.text))).toBe(
			true,
		);
		expect(statements.at(-1)?.text).toBe("rollback");
		expect(marks(statements)).not.toContain("commit");
	});

	it("REQ-002 AC-12 updateTask: an M7 refusal (dueTime without dueDate) now rolls back the transaction", async () => {
		const { result, statements } = await update(
			{ [taskId]: taskRow() },
			taskId,
			{ dueTime: "09:00" },
		);

		expect(result).toStrictEqual({
			refused: "time-needs-date",
			field: "dueTime",
		});
		expect(statements.at(-1)?.text).toBe("rollback");
		expect(writes(statements)).toEqual([]);
	});

	it("REQ-002 AC-12 updateTask re-checks the task's project after the lock and retries once, then conflict", async () => {
		const respondWith = (lockedProjects: string[]) => {
			let locks = 0;
			const answer = world({
				rows: { [taskId]: taskRow({ projectId: PA }) },
				projects: [projectRow({ id: PA }), projectRow({ id: PB })],
			});
			return (s: Statement): Rows => {
				if (
					/^select .* from "tasks" .* for update$/s.test(s.text) &&
					!/"parent_id" = \$1/.test(s.text)
				) {
					const projectId = lockedProjects[Math.min(locks, 1)];
					locks += 1;
					return [taskRow({ projectId })];
				}
				return answer(s);
			};
		};

		const flipped = sqlDb(respondWith([PB, PA]));

		const retried = await updateTask(
			flipped.db,
			taskId,
			{ projectId: PB },
			"2026-12-01",
		);

		expect(retried).not.toHaveProperty("refused");
		expect(marks(flipped.statements)).toStrictEqual([
			"begin",
			"rollback",
			"begin",
			"commit",
		]);
		const order = steps(flipped.statements);
		expect(order.indexOf("rollback")).toBeGreaterThanOrEqual(0);
		expect(order.indexOf("rollback")).toBeLessThan(order.indexOf("update:T"));

		const stuck = sqlDb(respondWith([PB, PB]));

		const conflict = await updateTask(
			stuck.db,
			taskId,
			{ projectId: PB },
			"2026-12-01",
		);

		expect(conflict).toStrictEqual({ refused: "conflict" });
		expect(marks(stuck.statements)).toStrictEqual([
			"begin",
			"rollback",
			"begin",
			"rollback",
		]);
		expect(writes(stuck.statements)).toEqual([]);
	});

	it("REQ-002 AC-12 updateTask refuses an archived or deleted target, a deleted section and a section of another project", async () => {
		const cases: {
			name: string;
			stored: Record<string, unknown>;
			projects: Rows;
			sections?: Rows;
			changes: TaskChanges;
			refused: string;
		}[] = [
			{
				name: "archived target",
				stored: taskRow(),
				projects: [
					projectRow({ id: PB, archivedAt: "2026-12-01T11:00:00.000Z" }),
				],
				changes: { projectId: PB },
				refused: "project-missing",
			},
			{
				name: "deleted target",
				stored: taskRow(),
				projects: [],
				changes: { projectId: PB },
				refused: "project-missing",
			},
			{
				name: "deleted section or section of another project",
				stored: taskRow(),
				projects: [projectRow()],
				changes: { projectId: PA, sectionId: SX },
				refused: "section-missing",
			},
			{
				name: "section on a move to the Inbox",
				stored: taskRow({ projectId: PA }),
				projects: [projectRow()],
				changes: { projectId: null, sectionId: SX },
				refused: "section-missing",
			},
			{
				name: "section on an Inbox task",
				stored: taskRow(),
				projects: [],
				changes: { sectionId: SX },
				refused: "section-needs-project",
			},
			{
				name: "section move inside an archived project",
				stored: taskRow({ projectId: PA }),
				projects: [projectRow({ archivedAt: "2026-12-01T11:00:00.000Z" })],
				sections: [{ id: SA }],
				changes: { sectionId: SA },
				refused: "project-missing",
			},
			{
				name: "section cleared inside an archived project",
				stored: taskRow({ projectId: PA, sectionId: SA }),
				projects: [projectRow({ archivedAt: "2026-12-01T11:00:00.000Z" })],
				changes: { sectionId: null },
				refused: "project-missing",
			},
		];

		for (const c of cases) {
			const { db, statements } = sqlDb(
				world({
					rows: { [taskId]: c.stored },
					projects: c.projects,
					sections: c.sections ?? [],
				}),
			);

			const result = await updateTask(db, taskId, c.changes, "2026-12-01");

			expect(result, c.name).toStrictEqual({ refused: c.refused });
			expect(writes(statements), c.name).toEqual([]);
			expect(statements.at(-1)?.text, c.name).toBe("rollback");

			if (c.name.startsWith("deleted section")) {
				const order = steps(statements);
				expect(order.indexOf("section:SX@PA"), c.name).toBeGreaterThan(
					order.indexOf("share:PA"),
				);
				expect(order.indexOf("share:PA"), c.name).toBeGreaterThanOrEqual(0);
				const check = statements.find((s) =>
					/^select "id" from "sections"/.test(s.text),
				);
				expect(check?.text).toContain('"sections"."deleted_at" is null');
				expect(check?.params).toStrictEqual([SX, PA]);
			}
		}
	});

	it("REQ-002 AC-12 updateTask moves a task out of an archived project to the Inbox", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [taskId]: taskRow({ projectId: PA, sectionId: SA }) },
				projects: [projectRow({ archivedAt: "2026-12-01T11:00:00.000Z" })],
			}),
		);

		const result = await updateTask(
			db,
			taskId,
			{ projectId: null },
			"2026-12-01",
		);

		expect(result).not.toHaveProperty("refused");
		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			project_id: null,
			section_id: null,
		});
		expect(marks(statements)).toStrictEqual(["begin", "commit"]);
	});

	it("REQ-002 AC-12 updateTask refuses projectId on a subtask", async () => {
		const rows = {
			[P]: taskRow({ id: P }),
			[S]: taskRow({ id: S, parentId: P }),
		};

		const byProject = await update(rows, S, { projectId: PA });

		expect(byProject.result).toStrictEqual({
			refused: "subtask-field",
			field: "projectId",
		});
		expect(shares(byProject.statements)).toEqual([]);
		expect(writes(byProject.statements)).toEqual([]);

		const bySection = await update(rows, S, { sectionId: SA });

		expect(bySection.result).toStrictEqual({
			refused: "subtask-field",
			field: "sectionId",
		});
		expect(shares(bySection.statements)).toEqual([]);
		expect(writes(bySection.statements)).toEqual([]);
	});

	it("REQ-002 AC-12 updateTask without project keys takes no project lock", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [taskId]: taskRow({ projectId: PA }) },
				refs: [{ taskId, ...homeRef }],
			}),
		);

		const result = await updateTask(db, taskId, { title: "New" }, "2026-12-01");

		expect(shares(statements)).toEqual([]);
		const order = steps(statements);
		expect(order.some((step) => step.startsWith("children:"))).toBe(false);
		expect(throughCommit(order)).toStrictEqual([
			"begin",
			"read:T",
			"lock:T",
			"update:T",
			"commit",
		]);
		expect(result).toMatchObject({ project: homeRef });
	});
});

describe("task store, task detail", () => {
	it("REQ-002 createTaskFull writes description, labels and parentId", async () => {
		const top = sqlDb(
			world({
				inserted: taskRow({ description: "Notes" }),
				labelRows: [
					{ id: labelOne, name: "Money", color: "green" },
					{ id: labelTwo, name: "Home", color: "blue" },
				],
			}),
		);

		const created = await createTaskFull(top.db, {
			...subtaskDefaults,
			title: "Buy milk",
			description: "Notes",
			labels: ["Money", "money", "Home"],
		});

		const insert = tasksInsert(top.statements);
		expect(insert && insertOf(insert)).toMatchObject({
			description: "Notes",
			parent_id: null,
		});
		const newId = insert ? insertOf(insert).id : undefined;
		const links = top.statements.find((s) =>
			/^insert into "task_labels"/.test(s.text),
		);
		expect(links?.params).toEqual([newId, labelOne, newId, labelTwo]);
		expect(created).toMatchObject({
			description: "Notes",
			labels: [
				{ id: labelTwo, name: "Home", color: "blue" },
				{ id: labelOne, name: "Money", color: "green" },
			],
		});

		const sub = sqlDb(
			world({
				rows: { [P]: taskRow({ id: P }) },
				slots: { live: 2, last: 5 },
				inserted: taskRow({ parentId: P, position: 6 }),
			}),
		);

		const subtask = await createTaskFull(sub.db, {
			...subtaskDefaults,
			parentId: P,
		});

		const subInsert = tasksInsert(sub.statements);
		expect(subInsert && insertOf(subInsert)).toMatchObject({
			parent_id: P,
			position: 6,
		});
		expect(subtask).toMatchObject({ parentId: P });
	});

	it("REQ-002 AC-09 a subtask of a subtask is refused", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: {
					[P]: taskRow({ id: P, parentId: G }),
					[G]: taskRow({ id: G }),
				},
			}),
		);

		const result = await createTaskFull(db, {
			...subtaskDefaults,
			parentId: P,
		});

		expect(result).toStrictEqual({ refused: "parent-is-subtask" });
		expect(writes(statements)).toEqual([]);
	});

	it("a subtask with dueDate is refused", async () => {
		const { db, statements } = sqlDb(world({}));

		const result = await createTaskFull(db, {
			...subtaskDefaults,
			parentId: P,
			dueDate: "2026-12-01",
		});

		expect(result).toStrictEqual({
			refused: "subtask-field",
			field: "dueDate",
		});
		expect(writes(statements)).toEqual([]);
	});

	it("the 101st subtask is refused", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [P]: taskRow({ id: P }) },
				slots: { live: 100, last: 100 },
			}),
		);

		const result = await createTaskFull(db, {
			...subtaskDefaults,
			parentId: P,
		});

		expect(result).toStrictEqual({ refused: "too-many-subtasks" });
		expect(writes(statements)).toEqual([]);
	});

	it("AC-11 updateTask dueTime null keeps dueDate", async () => {
		const { statements } = await update(
			{
				[taskId]: taskRow({ dueDate: "2026-12-01", dueTime: "09:00:00" }),
			},
			taskId,
			{ dueTime: null },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: "2026-12-01",
			due_time: null,
			recurrence: null,
			updated_at: "now()",
		});
	});

	it("dueDate null clears time, recurrence and anchor", async () => {
		const { statements } = await update(
			{
				[taskId]: taskRow({
					dueDate: "2026-12-01",
					dueTime: "09:00:00",
					recurrence: "FREQ=DAILY",
					recurrenceAnchor: "2026-12-01",
				}),
			},
			taskId,
			{ dueDate: null },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: null,
			due_time: null,
			recurrence: null,
			recurrence_anchor: null,
		});
	});

	it("recurrence without date refused", async () => {
		const { result, statements } = await update(
			{ [taskId]: taskRow() },
			taskId,
			{ recurrence: "FREQ=DAILY" },
		);

		expect(result).toStrictEqual({
			refused: "recurrence-needs-date",
			field: "recurrence",
		});
		expect(writes(statements)).toEqual([]);
	});

	it("a BYDAY rule moves the date forward to the weekday", async () => {
		const { statements } = await update(
			{ [taskId]: taskRow({ dueDate: "2026-12-02" }) },
			taskId,
			{ recurrence: "FREQ=WEEKLY;BYDAY=FR" },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: "2026-12-04",
			recurrence_anchor: "2026-12-04",
		});
	});

	it("REQ-003 a BYDAY rule with no date before 9999-12-31 is refused and writes nothing", async () => {
		expect(firstOccurrence("FREQ=WEEKLY;BYDAY=MO", "9999-12-31")).toBeNull();
		const { db, statements } = sqlDb(
			world({ rows: { [taskId]: taskRow({ dueDate: "9999-12-31" }) } }),
		);

		const result = await updateTask(
			db,
			taskId,
			{ recurrence: "FREQ=WEEKLY;BYDAY=MO" },
			"2026-12-01",
		);

		expect(result).toEqual({
			refused: "rule-has-no-date",
			field: "recurrence",
		});
		expect(writes(statements)).toEqual([]);
		expect(statements.map((s) => s.text)).toContain("rollback");
	});

	it("a subtask accepts only title", async () => {
		const { result, statements } = await update(
			{
				[P]: taskRow({ id: P }),
				[S]: taskRow({ id: S, parentId: P }),
			},
			S,
			{ priority: 1 },
		);

		expect(result).toStrictEqual({
			refused: "subtask-field",
			field: "priority",
		});
		expect(writes(statements)).toEqual([]);
	});

	it("T6 a write to a subtask bumps the parent's updated_at", async () => {
		const { statements } = await update(
			{
				[P]: taskRow({ id: P }),
				[S]: taskRow({ id: S, parentId: P }),
			},
			S,
			{ title: "x" },
		);

		const touch = statements.find((s) =>
			/^update "tasks" set "updated_at" = now\(\) where "tasks"."id" = \$1$/.test(
				s.text,
			),
		);
		expect(touch?.params).toEqual([P]);
	});

	it("T11 deleteTask marks the task and its subtasks; a second delete is false", async () => {
		const first = sqlDb(
			world({
				rows: { [taskId]: taskRow() },
				children: [taskRow({ id: S, parentId: taskId })],
			}),
		);

		expect(await deleteTask(first.db, taskId)).toBe(true);

		const marked = first.statements.find((s) =>
			/^update "tasks" set/.test(s.text),
		);
		expect(marked && setOf(marked)).toMatchObject({ deleted_at: "now()" });
		expect(marked?.params).toEqual([taskId, taskId]);
		expect(marked?.text).toMatch(
			/where \(\("tasks"\."id" = \$1 or "tasks"\."parent_id" = \$2\) and "tasks"\."deleted_at" is null\)$/,
		);

		const second = sqlDb(deletedTask(taskRow({ deletedAt: DELETED })));

		expect(await deleteTask(second.db, taskId)).toBe(false);
		expect(writes(second.statements)).toEqual([]);
	});

	it("REQ-003 AC-13 createTaskFull with recurrence sets recurrence_anchor = dueDate", async () => {
		const full = sqlDb(
			world({
				inserted: taskRow({
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					recurrenceAnchor: "2026-12-01",
				}),
			}),
		);

		await createTaskFull(full.db, {
			...subtaskDefaults,
			dueDate: "2026-12-01",
			recurrence: "FREQ=DAILY",
		});

		const insert = tasksInsert(full.statements);
		expect(insert && insertOf(insert)).toMatchObject({
			recurrence_anchor: "2026-12-01",
		});
	});

	it("a PATCH of dueDate on a recurring task resets the anchor to the new date", async () => {
		const { statements } = await update(
			{
				[taskId]: taskRow({
					dueDate: "2026-01-31",
					recurrence: "FREQ=MONTHLY",
					recurrenceAnchor: "2026-01-31",
				}),
			},
			taskId,
			{ dueDate: "2026-12-10" },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: "2026-12-10",
			recurrence_anchor: "2026-12-10",
		});
	});

	it("a PATCH of recurrence sets the anchor to the resulting dueDate (after a BYDAY move)", async () => {
		const { statements } = await update(
			{ [taskId]: taskRow({ dueDate: "2026-12-02" }) },
			taskId,
			{ recurrence: "FREQ=WEEKLY;BYDAY=MO" },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: "2026-12-07",
			recurrence_anchor: "2026-12-07",
		});
	});

	it("a PATCH of title keeps the anchor", async () => {
		const { statements } = await update(
			{
				[taskId]: taskRow({
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					recurrenceAnchor: "2026-12-01",
				}),
			},
			taskId,
			{ title: "Renamed" },
		);

		const main = mainUpdate(statements);
		expect(Object.keys(main ? setOf(main) : {}).sort()).toEqual([
			"title",
			"updated_at",
		]);
	});

	it("clearing recurrence clears the anchor", async () => {
		const { statements } = await update(
			{
				[taskId]: taskRow({
					dueDate: "2026-12-01",
					recurrence: "FREQ=DAILY",
					recurrenceAnchor: "2026-12-01",
				}),
			},
			taskId,
			{ recurrence: null },
		);

		const main = mainUpdate(statements);
		expect(main && setOf(main)).toMatchObject({
			recurrence: null,
			recurrence_anchor: null,
			due_date: "2026-12-01",
		});
	});

	it("T12 a subtask update locks the parent before the subtask", async () => {
		const { statements } = await update(
			{
				[P]: taskRow({ id: P }),
				[S]: taskRow({ id: S, parentId: P }),
			},
			S,
			{ title: "x" },
		);

		expect(lockTargets(statements)).toEqual([`row:${P}`, `row:${S}`]);
	});

	it("deleting a top-level task locks it before its subtasks", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [taskId]: taskRow() },
				children: [taskRow({ id: S, parentId: taskId })],
			}),
		);

		await deleteTask(db, taskId);

		expect(lockTargets(statements)).toEqual([
			`row:${taskId}`,
			`children:${taskId}`,
		]);
		const children = statements.find(
			(s) => s.text.endsWith(" for update") && /"parent_id" = \$1/.test(s.text),
		);
		expect(children?.text).toContain('"deleted_at" is null');
		expect(children?.text).toMatch(/order by "id" for update$/);
	});

	it("upper-case ids are the same task", async () => {
		const lower = "abcdef01-2345-4678-89ab-cdef01234567";
		const upper = lower.toUpperCase();

		const edited = await update({ [lower]: taskRow({ id: lower }) }, upper, {
			title: "x",
		});

		expect(lockTargets(edited.statements)).toEqual([`row:${lower}`]);
		expect(mainUpdate(edited.statements)).toBeDefined();
		expect(edited.result).not.toHaveProperty("refused");

		const removal = sqlDb(world({ rows: { [lower]: taskRow({ id: lower }) } }));

		expect(await deleteTask(removal.db, upper)).toBe(true);
		expect(lockTargets(removal.statements)).toEqual([
			`row:${lower}`,
			`children:${lower}`,
		]);

		const creation = sqlDb(
			world({
				rows: { [lower]: taskRow({ id: lower }) },
				slots: { live: 0, last: 0 },
				inserted: taskRow({ parentId: lower, position: 1 }),
			}),
		);

		const created = await createTaskFull(creation.db, {
			...subtaskDefaults,
			parentId: upper,
		});

		expect(created).not.toHaveProperty("refused");
		const insert = tasksInsert(creation.statements);
		expect(insert && insertOf(insert)).toMatchObject({ parent_id: lower });
	});

	it("a PATCH of dueTime on an undated task keeps its stored recurrence", async () => {
		const stored = {
			[taskId]: taskRow({ recurrence: "FREQ=DAILY", dueDate: null }),
		};

		const timed = await update(stored, taskId, { dueTime: null });

		const main = mainUpdate(timed.statements);
		expect(main && setOf(main)).toMatchObject({
			due_date: null,
			due_time: null,
			recurrence: "FREQ=DAILY",
			recurrence_anchor: null,
		});
		expect(timed.result).not.toHaveProperty("refused");

		const cleared = await update(stored, taskId, { recurrence: null });

		const clearedUpdate = mainUpdate(cleared.statements);
		expect(clearedUpdate && setOf(clearedUpdate)).toMatchObject({
			recurrence: null,
		});
	});

	it("a subtask create locks the parent", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [P]: taskRow({ id: P }) },
				slots: { live: 0, last: 0 },
				inserted: taskRow({ parentId: P, position: 1 }),
			}),
		);

		await createTaskFull(db, { ...subtaskDefaults, parentId: P });

		expect(lockTargets(statements)).toEqual([`row:${P}`]);
		const lock = statements.findIndex((s) => s.text.endsWith(" for update"));
		const insert = statements.findIndex((s) =>
			/^insert into "tasks"/.test(s.text),
		);
		expect(lock).toBeGreaterThanOrEqual(0);
		expect(lock).toBeLessThan(insert);
	});

	it("getTaskDetail returns labels, subtask counts and items, and nextDueDate null", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [P]: taskRow({ id: P, title: "Trip" }) },
				linkRows: [{ taskId: P, id: labelOne, name: "Home", color: "blue" }],
				counts: [{ parentId: P, done: 1, total: 2 }],
				items: [
					taskRow({
						id: S,
						title: "Pack",
						parentId: P,
						position: 1,
						completedAt: "2026-11-30T08:00:00.000Z",
					}),
					taskRow({ id: G, title: "Book", parentId: P, position: 2 }),
				],
			}),
		);

		const detail = await getTaskDetail(db, P, "2026-12-04");

		expect(detail).toMatchObject({
			id: P,
			labels: [{ id: labelOne, name: "Home", color: "blue" }],
			subtasks: { done: 1, total: 2 },
			nextDueDate: null,
			project: null,
			sectionId: null,
			section: null,
		});
		expect(detail?.subtaskItems.map((item) => item.id)).toEqual([S, G]);

		const live = '"deleted_at" is null';
		const lookup = statements.find(
			(s) =>
				/^select .* from "tasks"/s.test(s.text) &&
				!/group by|order by/.test(s.text),
		);
		const counted = statements.find((s) => /group by/.test(s.text));
		const listed = statements.find((s) => /order by .*position/.test(s.text));
		expect(lookup?.text).toContain(live);
		expect(counted?.text).toContain(live);
		expect(listed?.text).toContain(live);

		const unknown = sqlDb(() => []);

		expect(await getTaskDetail(unknown.db, P, "2026-12-04")).toBeNull();

		const deleted = sqlDb(deletedTask(taskRow({ id: P, deletedAt: DELETED })));

		expect(await getTaskDetail(deleted.db, P, "2026-12-04")).toBeNull();
	});

	it("REQ-003 AC-13 getTaskDetail fills nextDueDate from the anchor", async () => {
		const anchored = sqlDb(
			world({
				rows: {
					[P]: taskRow({
						id: P,
						dueDate: "2027-01-31",
						recurrence: "FREQ=MONTHLY",
						recurrenceAnchor: "2027-01-31",
					}),
				},
			}),
		);

		const detail = await getTaskDetail(anchored.db, P, "2027-02-10");

		expect(detail?.nextDueDate).toBe("2027-02-28");

		const legacy = sqlDb(
			world({
				rows: {
					[P]: taskRow({
						id: P,
						dueDate: "2026-11-01",
						recurrence: "FREQ=MONTHLY",
						recurrenceAnchor: null,
					}),
				},
			}),
		);

		const m6 = await getTaskDetail(legacy.db, P, "2026-11-22");

		expect(m6?.nextDueDate).toBe("2026-12-01");

		// Ignoring today gives 2027-03-31; anchoring on the due date gives 2027-04-28.
		const later = sqlDb(
			world({
				rows: {
					[P]: taskRow({
						id: P,
						dueDate: "2027-02-28",
						recurrence: "FREQ=MONTHLY",
						recurrenceAnchor: "2027-01-31",
					}),
				},
			}),
		);

		const caught = await getTaskDetail(later.db, P, "2027-04-01");

		expect(caught?.nextDueDate).toBe("2027-04-30");
	});

	it("REQ-003 AC-13 getTaskDetail nextDueDate is the kept next occurrence's date", async () => {
		const N = "44444444-4444-4444-8444-444444444444";
		const open = taskRow({
			id: P,
			dueDate: "2027-01-31",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2027-01-31",
			nextOccurrenceId: N,
		});

		// N is live and was edited to 2027-03-05: completing C re-links it.
		const kept = sqlDb(
			world({
				rows: {
					[P]: open,
					[N]: taskRow({ id: N, dueDate: "2027-03-05" }),
				},
			}),
		);

		const withKept = await getTaskDetail(kept.db, P, "2027-02-10");

		expect(withKept?.nextDueDate).toBe("2027-03-05");

		// N is deleted: the lookup of live rows does not return it, so the formula applies.
		const gone = sqlDb(world({ rows: { [P]: open } }));

		const withDeleted = await getTaskDetail(gone.db, P, "2027-02-10");

		expect(withDeleted?.nextDueDate).toBe("2027-02-28");
	});

	it("REQ-003 AC-13 getTaskDetail nextDueDate is null when the kept next occurrence has no due date", async () => {
		const N = "44444444-4444-4444-8444-444444444444";
		const open = taskRow({
			id: P,
			dueDate: "2027-01-31",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2027-01-31",
			nextOccurrenceId: N,
		});
		const { db } = sqlDb(
			world({
				rows: {
					[P]: open,
					[N]: taskRow({ id: N, dueDate: null }),
				},
			}),
		);

		const detail = await getTaskDetail(db, P, "2027-02-10");

		expect(detail?.nextDueDate).toBeNull();
	});

	it("REQ-003 AC-13 getTaskDetail nextDueDate is null for a plain, a completed and a subtask row", async () => {
		const recurring = {
			dueDate: "2027-01-31",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2027-01-31",
		};
		const rows = {
			[P]: taskRow({ id: P, dueDate: "2027-01-31" }),
			[G]: taskRow({
				id: G,
				...recurring,
				completedAt: "2027-02-01T08:00:00.000Z",
			}),
			[S]: taskRow({ id: S, parentId: P }),
		};

		for (const id of [P, G, S]) {
			const { db } = sqlDb(world({ rows }));

			const detail = await getTaskDetail(db, id, "2027-02-10");

			expect(detail?.id, id).toBe(id);
			expect(detail?.nextDueDate, id).toBeNull();
		}
	});

	it("REQ-002 the detail of a subtask answers section null and project null", async () => {
		const { db } = sqlDb(
			world({
				rows: {
					[P]: taskRow({ id: P }),
					[S]: taskRow({ id: S, parentId: P }),
				},
			}),
		);

		const detail = await getTaskDetail(db, S, "2027-02-10");

		expect(detail?.parentId).toBe(P);
		expect(detail?.section).toBeNull();
		expect(detail?.project).toBeNull();
		expect(detail?.sectionId).toBeNull();
		expect(detail && "section" in detail).toBe(true);
		expect(detail && "project" in detail).toBe(true);
		expect(detail && "sectionId" in detail).toBe(true);
	});

	it("REQ-002 toTask answers project {id,name,color} from projectRefsOf", async () => {
		const { db, statements } = sqlDb(world({ refs: [{ taskId, ...homeRef }] }));

		const refs = await projectRefsOf(db, [taskId]);

		expect(refs).toStrictEqual(new Map([[taskId, homeRef]]));
		expect(statements).toHaveLength(1);
		const [refsQuery] = statements;
		expect(refsQuery?.text).toMatch(/from "projects" inner join "tasks"/);
		expect(refsQuery?.text).toContain('"projects"."deleted_at" is null');
		expect(refsQuery?.text).not.toContain("archived_at");
		expect(refsQuery?.params).toStrictEqual([taskId]);

		const none = sqlDb(world({}));

		expect((await projectRefsOf(none.db, [])).size).toBe(0);
		expect(none.statements).toStrictEqual([]);

		const placed = toTask(domainRow({ projectId: PA, sectionId: SA }), {
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: homeRef,
		});

		expect(placed.project).toStrictEqual(homeRef);
		expect(placed.sectionId).toBe(SA);
		expect(toTask(domainRow()).project).toBeNull();
	});

	it("REQ-002 getTaskDetail of a task in a section answers project and section {id, name}", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [taskId]: taskRow({ projectId: PA, sectionId: SA }) },
				refs: [{ taskId, ...homeRef }],
				sections: [{ id: SA, name: "Bills" }],
			}),
		);

		const detail = await getTaskDetail(db, taskId, "2026-12-04");

		expect(detail?.project).toStrictEqual(homeRef);
		expect(detail?.sectionId).toBe(SA);
		expect(detail?.section).toStrictEqual({ id: SA, name: "Bills" });
		const lookup = statements.find((s) =>
			/^select "id", "name" from "sections"/.test(s.text),
		);
		expect(lookup?.params).toStrictEqual([SA]);
	});

	it("REQ-002 createTaskFull refuses sectionId without projectId; locks the target project for share before inserting", async () => {
		const orphan = sqlDb(world({}));

		expect(
			await createTaskFull(orphan.db, { ...subtaskDefaults, sectionId: SA }),
		).toStrictEqual({ refused: "section-needs-project" });
		expect(orphan.statements).toStrictEqual([]);

		const placed = sqlDb(
			world({
				projects: [projectRow()],
				sections: [{ id: SA }],
				inserted: taskRow({ projectId: PA, sectionId: SA }),
				refs: [{ taskId, ...homeRef }],
			}),
		);

		const created = await createTaskFull(placed.db, {
			...subtaskDefaults,
			projectId: PA,
			sectionId: SA,
		});

		expect(steps(placed.statements)).toStrictEqual([
			"begin",
			"share:PA",
			"section:SA@PA",
			"insert",
			"commit",
		]);
		const insert = tasksInsert(placed.statements);
		expect(insert && insertOf(insert)).toMatchObject({
			project_id: PA,
			section_id: SA,
		});
		expect(created).toMatchObject({ project: homeRef, sectionId: SA });

		const archived = sqlDb(
			world({
				projects: [projectRow({ archivedAt: "2026-12-01T11:00:00.000Z" })],
				sections: [{ id: SA }],
			}),
		);

		expect(
			await createTaskFull(archived.db, {
				...subtaskDefaults,
				projectId: PA,
				sectionId: SA,
			}),
		).toStrictEqual({ refused: "project-missing" });
		expect(tasksInsert(archived.statements)).toBeUndefined();
		expect(archived.statements.at(-1)?.text).toBe("rollback");

		const deleted = sqlDb(world({ projects: [], sections: [{ id: SA }] }));

		expect(
			await createTaskFull(deleted.db, { ...subtaskDefaults, projectId: PA }),
		).toStrictEqual({ refused: "project-missing" });
		expect(tasksInsert(deleted.statements)).toBeUndefined();
	});

	it("REQ-002 createTaskFull refuses a deleted section and a section of another project under the share lock", async () => {
		const { db, statements } = sqlDb(
			world({ projects: [projectRow()], sections: [] }),
		);

		const result = await createTaskFull(db, {
			...subtaskDefaults,
			projectId: PA,
			sectionId: SX,
		});

		expect(result).toStrictEqual({ refused: "section-missing" });
		const share = statements.findIndex((s) =>
			/from "projects" .* for share$/s.test(s.text),
		);
		const check = statements.findIndex((s) =>
			/^select "id" from "sections"/.test(s.text),
		);
		expect(share).toBeGreaterThanOrEqual(0);
		expect(check).toBeGreaterThan(share);
		expect(statements[check]?.text).toContain(
			'"sections"."deleted_at" is null',
		);
		expect(statements[check]?.params).toStrictEqual([SX, PA]);
		expect(tasksInsert(statements)).toBeUndefined();
		expect(statements.at(-1)?.text).toBe("rollback");
	});

	it("REQ-002 a subtask created under a project task copies project and section", async () => {
		const { db, statements } = sqlDb(
			world({
				rows: { [P]: taskRow({ id: P, projectId: PA, sectionId: SA }) },
				projects: [projectRow()],
				slots: { live: 0, last: 0 },
				inserted: taskRow({
					parentId: P,
					position: 1,
					projectId: PA,
					sectionId: SA,
				}),
				refs: [{ taskId, ...homeRef }],
			}),
		);

		const created = await createTaskFull(db, {
			...subtaskDefaults,
			parentId: P,
		});

		const order = steps(statements);
		expect(order.slice(0, 5)).toStrictEqual([
			"begin",
			"read:P",
			"share:PA",
			"read:P",
			"lock:P",
		]);
		expect(order.slice(-2)).toStrictEqual(["insert", "commit"]);
		const insert = tasksInsert(statements);
		expect(insert && insertOf(insert)).toMatchObject({
			project_id: PA,
			section_id: SA,
		});
		expect(created).toMatchObject({ project: homeRef });

		const moved = sqlDb(world({}));

		expect(
			await createTaskFull(moved.db, {
				...subtaskDefaults,
				parentId: P,
				projectId: PB,
			}),
		).toStrictEqual({ refused: "subtask-field", field: "projectId" });
		expect(moved.statements).toStrictEqual([]);
	});
});

describe("refusalReply", () => {
	const bad = (message: string) => ({
		status: 400,
		body: {
			statusCode: 400,
			code: "FST_ERR_VALIDATION",
			error: "Bad Request",
			message,
		},
	});

	it.each([
		[
			{ refused: "project-missing" },
			bad("body/projectId must name a live project"),
		],
		[
			{ refused: "section-missing" },
			bad("body/sectionId must name a section of the project"),
		],
		[
			{ refused: "section-needs-project" },
			bad("body/sectionId must not be set without body/projectId"),
		],
		[{ refused: "conflict" }, { status: 409, body: { error: "conflict" } }],
		[
			{ refused: "subtask-field", field: "projectId" },
			bad("body/projectId is not allowed on a subtask"),
		],
	] as [StoreRefusal, unknown][])(
		"REQ-002 AC-12 refusalReply maps the project refusals",
		(refusal, reply) => {
			expect(refusalReply(refusal)).toStrictEqual(reply);
		},
	);
});
