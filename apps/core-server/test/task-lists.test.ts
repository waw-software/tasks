import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { listInbox, listProjectTasks } from "../src/tasks/task-lists.js";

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
		id: "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15",
		title: "Buy milk",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-29T10:00:00.000Z",
		updatedAt: "2026-11-29T10:00:00.000Z",
		description: "Two litres",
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

const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';

const T7 =
	'order by "tasks"."due_date" asc nulls last, "tasks"."due_time" asc nulls first, "tasks"."priority" asc, "tasks"."created_at" asc, "tasks"."id" asc';

const PA = "5a0e1f52-7c43-4b1d-8f6a-2d9c3b7e4a10";
const SA = "6b1f2a63-8d54-4c2e-9a7b-3e0d4c8f5b21";
const SB = "7c203b74-9e65-4d3f-8b8c-4f1e5d906c32";
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const T3 = "33333333-3333-4333-8333-333333333333";

type Kind = "project" | "sections" | "counts" | "open" | "completed" | "other";

/** Tells the statements of listProjectTasks apart by what they read, not by their exact shape. */
function kindOf(text: string): Kind {
	if (text.includes('from "projects"') && !text.includes("visible_project"))
		return "project";
	if (text.includes('from "sections"')) return "sections";
	if (text.includes("count(") && text.includes('"tasks"."project_id" = '))
		return "counts";
	if (text.includes('from "tasks"') && text.includes(" limit ")) {
		return text.includes('"completed_at" is not null') ? "completed" : "open";
	}
	return "other";
}

const HOME = {
	id: PA,
	name: "Home",
	color: "red",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: "2026-12-01T10:00:00.000Z",
	openTasks: 3,
};

describe("task lists", () => {
	it("REQ-002 AC-06 listInbox lists open top-level visible tasks without a project in T7 order, at most 500, with the full count, without description", async () => {
		const { db, statements } = sqlDb((s) => {
			if (/^select "id", "title"/.test(s.text) && / limit /.test(s.text))
				return [taskRow({ id: T2, title: "Second" }), taskRow({ id: T1 })];
			if (/^select count\(\*\) from "tasks"/.test(s.text))
				return [{ count: 742 }];
			return [];
		});

		const result = await listInbox(db);

		const where =
			'"tasks"."parent_id" is null and "tasks"."completed_at" is null and "tasks"."project_id" is null and ' +
			VISIBLE;
		const rows = statements.find(
			(s) => /^select "id", "title"/.test(s.text) && / limit /.test(s.text),
		) as Statement;
		expect(rows.text).toContain(where);
		expect(rows.text.endsWith(`${T7} limit $1`)).toBe(true);
		expect(rows.params).toEqual([500]);
		const count = statements.find((s) =>
			/^select count\(\*\) from "tasks"/.test(s.text),
		) as Statement;
		expect(count.text).toContain(where);

		expect(result.count).toBe(742);
		expect(result.tasks.map((t) => t.id)).toEqual([T2, T1]);
		for (const task of result.tasks) {
			expect("description" in task).toBe(false);
			expect(task.project).toBeNull();
			expect(task.sectionId).toBeNull();
		}
		for (const statement of statements)
			expect(statement.text).not.toMatch(/inner join "tasks"/);
	});

	it("REQ-002 AC-07 listProjectTasks answers the project, its live sections, open tasks in T7 order and completed newest first ≤ 200, without description", async () => {
		const { db, statements } = sqlDb((s) => {
			const kind = kindOf(s.text);
			if (kind === "project") return [HOME];
			if (kind === "sections")
				return [
					{
						id: SA,
						projectId: PA,
						name: "Bills",
						createdAt: "2026-12-01T11:00:00.000Z",
						tasks: 2,
					},
					{
						id: SB,
						projectId: PA,
						name: "Repairs",
						createdAt: "2026-12-01T12:00:00.000Z",
						tasks: 0,
					},
				];
			if (kind === "counts") return [{ open: 3, completed: 250 }];
			if (kind === "completed")
				return [
					taskRow({
						id: T3,
						completedAt: "2026-12-04T08:00:00.000Z",
						projectId: PA,
						sectionId: null,
					}),
				];
			if (kind === "open")
				return [
					taskRow({ id: T1, projectId: PA, sectionId: SA }),
					taskRow({ id: T2, projectId: PA, sectionId: null }),
				];
			return [];
		});

		const result = await listProjectTasks(db, PA);

		if (result === null) throw new Error("expected a project");
		expect(result.project).toEqual({
			id: PA,
			name: "Home",
			color: "red",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-12-01T10:00:00.000Z",
			openTasks: 3,
		});
		expect(result.sections).toEqual([
			{
				id: SA,
				projectId: PA,
				name: "Bills",
				createdAt: "2026-12-01T11:00:00.000Z",
				tasks: 2,
			},
			{
				id: SB,
				projectId: PA,
				name: "Repairs",
				createdAt: "2026-12-01T12:00:00.000Z",
				tasks: 0,
			},
		]);

		const of = (kind: Kind) =>
			statements.filter((s) => kindOf(s.text) === kind);
		const [projectSelect] = of("project");
		const [sections] = of("sections");
		const [counts] = of("counts");
		const open = of("open")[0];
		const completed = of("completed")[0];
		if (!projectSelect || !sections || !counts || !open || !completed)
			throw new Error("a statement is missing");

		expect(projectSelect.params[0]).toBe(PA);
		expect(projectSelect.text).toContain('"projects"."deleted_at" is null');
		expect(projectSelect.text).not.toContain('"projects"."archived_at"');

		expect(sections.text).toContain('"sections"."project_id" = $1');
		expect(sections.text).toContain('"sections"."deleted_at" is null');
		expect(
			sections.text.endsWith(
				'order by "sections"."position" asc, "sections"."created_at" asc, "sections"."id" asc limit $2',
			),
		).toBe(true);
		expect(sections.params).toEqual([PA, 200]);

		expect(open.text.endsWith(`${T7} limit $2`)).toBe(true);
		expect(open.params).toEqual([PA, 500]);
		expect(open.text).toContain('"tasks"."completed_at" is null');
		expect(open.text).not.toContain('"tasks"."completed_at" is not null');
		expect(
			completed.text.endsWith(
				'order by "tasks"."completed_at" desc, "tasks"."id" asc limit $2',
			),
		).toBe(true);
		expect(completed.params).toEqual([PA, 200]);
		expect(completed.text).toContain('"tasks"."completed_at" is not null');
		for (const statement of [open, completed, counts]) {
			expect(statement.text).toContain('"tasks"."project_id" = ');
			expect(statement.params).toContain(PA);
			expect(statement.text).toContain('"tasks"."parent_id" is null');
			expect(statement.text).toContain('"tasks"."deleted_at" is null');
			expect(statement.text).not.toContain("visible_project");
		}

		const ref = { id: PA, name: "Home", color: "red" };
		expect(result.tasks.map((t) => [t.id, t.project, t.sectionId])).toEqual([
			[T1, ref, SA],
			[T2, ref, null],
		]);
		expect(result.count).toBe(3);
		expect(result.completed.count).toBe(250);
		expect(result.completed.tasks.map((t) => t.id)).toEqual([T3]);
		for (const task of [...result.tasks, ...result.completed.tasks])
			expect("description" in task).toBe(false);
	});

	it("REQ-002 AC-07 listProjectTasks counts each section's live top-level tasks, open and completed, not subtasks or deleted tasks", async () => {
		const { db, statements } = sqlDb((s) => {
			const kind = kindOf(s.text);
			if (kind === "project") return [HOME];
			if (kind === "sections")
				return [
					{
						id: SA,
						projectId: PA,
						name: "Bills",
						createdAt: "2026-12-01T11:00:00.000Z",
						tasks: "3",
					},
					{
						id: SB,
						projectId: PA,
						name: "Repairs",
						createdAt: "2026-12-01T12:00:00.000Z",
						tasks: 0,
					},
				];
			if (kind === "counts") return [{ open: 0, completed: 0 }];
			return [];
		});

		const result = await listProjectTasks(db, PA);

		if (result === null) throw new Error("expected a project");
		expect(result.sections).toEqual([
			{
				id: SA,
				projectId: PA,
				name: "Bills",
				createdAt: "2026-12-01T11:00:00.000Z",
				tasks: 3,
			},
			{
				id: SB,
				projectId: PA,
				name: "Repairs",
				createdAt: "2026-12-01T12:00:00.000Z",
				tasks: 0,
			},
		]);

		const sections = statements.find((s) => kindOf(s.text) === "sections");
		if (!sections) throw new Error("the sections statement is missing");
		expect(sections.text).toMatch(/from "tasks"/);
		expect(sections.text).toMatch(/("tasks"\.)?"parent_id" is null/);
		expect(sections.text).toMatch(/("tasks"\.)?"section_id"/);
		expect(sections.text).toContain('"tasks"."section_id" = "sections"."id"');
		expect(sections.text).toContain('"tasks"."parent_id" is null');
		expect(sections.text).toContain('"tasks"."deleted_at" is null');
		expect(sections.text).not.toMatch(/"completed_at"/);
		expect(sections.text).toMatch(/count\(/);
	});

	it("REQ-002 AC-07 listProjectTasks: null for a deleted project; an archived one is listed", async () => {
		const gone = sqlDb(() => []);
		expect(await listProjectTasks(gone.db, PA)).toBeNull();
		expect(gone.statements.map((s) => kindOf(s.text))).toEqual(["project"]);

		const archived = sqlDb((s) => {
			const kind = kindOf(s.text);
			if (kind === "project")
				return [{ ...HOME, archivedAt: "2026-12-02T09:00:00.000Z" }];
			if (kind === "counts") return [{ open: 1, completed: 0 }];
			if (kind === "open") return [taskRow({ id: T1, projectId: PA })];
			return [];
		});
		const result = await listProjectTasks(archived.db, PA);
		if (result === null) throw new Error("expected a project");
		expect(result.project.archivedAt).toBe("2026-12-02T09:00:00.000Z");
		expect(result.tasks.map((t) => t.id)).toEqual([T1]);
	});
});
