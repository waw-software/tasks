import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { tasks } from "../src/db/schema.js";
import {
	cascadeCounts,
	createProject,
	deleteProject,
	listProjects,
	lockProjectsShare,
	lockProjectUpdate,
	PROJECTS_LOCK_KEY,
	updateProject,
} from "../src/tasks/project-store.js";
import { visibleTask } from "../src/tasks/visible.js";

type Statement = { text: string; params: unknown[] };

/** Records every statement; `respond` gives its rows as objects whose key ORDER is the selection order. */
function sqlDb(
	respond: (s: Statement) => Record<string, unknown>[] = () => [],
) {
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

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const S0 = "00000000-0000-4000-8000-000000000001";
const ARCHIVED = "2026-12-01T11:00:00.000Z";

/** A projects row in schema column order. */
function projectRow(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id: A,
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

/** The reply select (list and update) in selection order. */
function replyRow(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id: A,
		name: "Home",
		color: "red",
		parentId: null,
		pinned: false,
		archivedAt: null,
		createdAt: "2026-12-01T10:00:00.000Z",
		openTasks: "0",
		...overrides,
	};
}

const isAdvisory = (s: Statement) =>
	/^select pg_advisory_xact_lock\(\$1\)$/.test(s.text);
const isCount = (s: Statement) =>
	/^select count\(\*\) filter \(where "deleted_at" is null\)/.test(s.text);
const isInsert = (s: Statement) => /^insert into "projects"/.test(s.text);
const isTreeLock = (s: Statement) =>
	/"projects"\."parent_id" = \$2\) and "projects"\."deleted_at" is null\) order by "projects"\."id" asc for update$/.test(
		s.text,
	);
const isOneLock = (s: Statement) =>
	/^select .* from "projects" where \("projects"\."id" = \$1 and "projects"\."deleted_at" is null\) for update$/.test(
		s.text,
	);
const isRead = (s: Statement) =>
	/^select .* from "projects" where \("projects"\."id" = \$1 and "projects"\."deleted_at" is null\)$/.test(
		s.text,
	);
const isChildren = (s: Statement) =>
	/^select "id" from "projects" where \("projects"\."parent_id" = \$1/.test(
		s.text,
	);
const isReply = (s: Statement) =>
	/left join "tasks" on "tasks"\."project_id" = "projects"\."id"/.test(s.text);
const isWrite = (s: Statement) => /^(update|insert|delete) /.test(s.text);

const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';

function uniqueViolation(constraint: string): Error {
	return Object.assign(
		new Error('Failed query: insert into "projects"\nparams: Home'),
		{ code: "23505", constraint },
	);
}

describe("project store", () => {
	it("REQ-002 createProject takes the projects advisory lock, counts non-deleted projects, refuses the 501st", async () => {
		const fresh = sqlDb((s) => {
			if (isCount(s)) return [{ count: 499, nextPosition: 12 }];
			if (isInsert(s))
				return [
					projectRow({
						id: s.params[0],
						name: s.params[1],
						color: s.params[2],
						parentId: s.params[3],
						position: s.params[4],
						pinned: s.params[5],
					}),
				];
			return [];
		});
		const result = await createProject(fresh.db, {
			name: "Home",
			color: null,
			parentId: null,
			pinned: false,
		});
		const insert = fresh.statements.find(isInsert);
		expect(result).toEqual({
			id: insert?.params[0],
			name: "Home",
			color: "blue",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-12-01T10:00:00.000Z",
			openTasks: 0,
		});
		const texts = fresh.statements;
		expect(texts[0]?.text).toBe("begin");
		expect(isAdvisory(texts[1] as Statement)).toBe(true);
		expect(texts[1]?.params).toEqual([72026208]);
		expect(PROJECTS_LOCK_KEY).toBe(72026208);
		expect(isCount(texts[2] as Statement)).toBe(true);
		expect(isInsert(texts[3] as Statement)).toBe(true);
		expect(texts[3]?.params[4]).toBe(12);
		expect(texts.at(-1)?.text).toBe("commit");

		const full = sqlDb((s) =>
			isCount(s) ? [{ count: 500, nextPosition: 3 }] : [],
		);
		const refused = await createProject(full.db, {
			name: "Home",
			color: null,
			parentId: null,
			pinned: false,
		});
		expect(refused).toEqual({ refused: "too-many-projects" });
		expect(full.statements.filter(isInsert)).toHaveLength(0);
	});

	it("REQ-002 createProject rotates the colour from the count", async () => {
		const cases: [number, "violet" | null, string][] = [
			[0, null, "red"],
			[7, null, "blue"],
			[11, null, "black"],
			[7, "violet", "violet"],
		];
		for (const [count, color, expected] of cases) {
			const fresh = sqlDb((s) => {
				if (isCount(s)) return [{ count, nextPosition: 0 }];
				if (isInsert(s)) return [projectRow({ color: s.params[2] })];
				return [];
			});
			await createProject(fresh.db, {
				name: "Home",
				color,
				parentId: null,
				pinned: false,
			});
			expect(
				fresh.statements.find(isInsert)?.params,
				`count ${count}, colour ${color}`,
			).toContain(expected);
		}
	});

	it("REQ-002 createProject maps a unique violation to name-taken", async () => {
		const input = {
			name: "Home",
			color: null,
			parentId: null,
			pinned: false,
		};
		const taken = sqlDb((s) => {
			if (isCount(s)) return [{ count: 1, nextPosition: 1 }];
			if (isInsert(s)) throw uniqueViolation("projects_name_key");
			return [];
		});
		expect(await createProject(taken.db, input)).toEqual({
			refused: "name-taken",
		});
		expect(taken.statements.some((s) => s.text === "rollback")).toBe(true);

		const pkey = sqlDb((s) => {
			if (isCount(s)) return [{ count: 1, nextPosition: 1 }];
			if (isInsert(s)) throw uniqueViolation("projects_pkey");
			return [];
		});
		await expect(createProject(pkey.db, input)).rejects.toThrow(
			/^project query failed \(23505\)$/,
		);

		const check = sqlDb((s) => {
			if (isCount(s)) return [{ count: 1, nextPosition: 1 }];
			if (isInsert(s))
				throw Object.assign(new Error("Failed query: params: Home"), {
					code: "23514",
				});
			return [];
		});
		const failure = await createProject(check.db, input).then(
			() => undefined,
			(error: Error) => error,
		);
		expect(failure?.message).toMatch(/^project query failed \(23514\)$/);
		expect(failure?.message).not.toContain("Home");

		const rename = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (/^update "projects"/.test(s.text))
				throw uniqueViolation("projects_name_key");
			return [];
		});
		expect(await updateProject(rename.db, A, { name: "Work" })).toEqual({
			refused: "name-taken",
		});
	});

	it("REQ-002 createProject refuses a parent that is a sub-project / archived / itself", async () => {
		const parents = [
			[],
			[projectRow({ id: B, parentId: A })],
			[projectRow({ id: B, archivedAt: ARCHIVED })],
		];
		for (const rows of parents) {
			const fresh = sqlDb((s) => {
				if (isCount(s)) return [{ count: 1, nextPosition: 1 }];
				if (isRead(s)) return rows;
				return [];
			});
			const result = await createProject(fresh.db, {
				name: "Home",
				color: null,
				parentId: B.toUpperCase(),
				pinned: false,
			});
			expect(result).toEqual({ refused: "parent-invalid" });
			expect(fresh.statements.filter(isWrite)).toHaveLength(0);
			expect(fresh.statements.find(isRead)?.params).toEqual([B]);
		}

		const itself = sqlDb((s) => (isOneLock(s) ? [projectRow()] : []));
		expect(
			await updateProject(itself.db, A.toUpperCase(), { parentId: A }),
		).toEqual({ refused: "parent-invalid" });
		expect(itself.statements.filter(isWrite)).toHaveLength(0);
	});

	it("REQ-002 updateProject refuses a parent for a project with sub-projects", async () => {
		const blocked = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isRead(s)) return [projectRow({ id: B })];
			if (isChildren(s)) return [{ id: C }];
			return [];
		});
		expect(await updateProject(blocked.db, A, { parentId: B })).toEqual({
			refused: "parent-has-children",
		});
		expect(blocked.statements.filter(isWrite)).toHaveLength(0);

		const free = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isRead(s)) return [projectRow({ id: B })];
			if (isChildren(s)) return [];
			if (isReply(s)) return [replyRow({ parentId: B })];
			return [];
		});
		const result = await updateProject(free.db, A, { parentId: B });
		expect(result).toMatchObject({ id: A, parentId: B });
		const writes = free.statements.filter(isWrite);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.text).toBe(
			'update "projects" set "parent_id" = $1, "updated_at" = now() where "projects"."id" = $2',
		);
		expect(writes[0]?.params).toEqual([B, A]);
		const advisory = free.statements.findIndex(isAdvisory);
		const lock = free.statements.findIndex(isOneLock);
		expect(advisory).toBeGreaterThanOrEqual(0);
		expect(advisory).toBeLessThan(lock);
	});

	it("REQ-002 updateProject archive sets archived_at on the project and its live sub-projects", async () => {
		const fresh = sqlDb((s) => {
			if (isTreeLock(s))
				return [projectRow({ id: S0, parentId: A }), projectRow({ id: A })];
			if (isReply(s)) return [replyRow({ archivedAt: ARCHIVED })];
			return [];
		});
		await updateProject(fresh.db, A.toUpperCase(), { archived: true });
		const texts = fresh.statements;
		expect(texts[0]?.text).toBe("begin");
		expect(isAdvisory(texts[1] as Statement)).toBe(true);
		expect(isTreeLock(texts[2] as Statement)).toBe(true);
		expect(texts[2]?.params).toEqual([A, A]);
		expect(texts[3]?.text).toMatch(
			/^update "projects" set "archived_at" = now\(\), "updated_at" = now\(\) where \("projects"\."id" in \(\$1, \$2\) and "projects"\."archived_at" is null\)$/,
		);
		expect(texts[3]?.params).toEqual([S0, A]);
		expect(isReply(texts[4] as Statement)).toBe(true);
		expect(texts[5]?.text).toBe("commit");
	});

	it("REQ-002 updateProject unarchive of a sub-project under an archived parent is parent-archived", async () => {
		const blocked = sqlDb((s) => {
			if (isTreeLock(s))
				return [projectRow({ id: C, parentId: A, archivedAt: ARCHIVED })];
			if (isRead(s)) return [projectRow({ id: A, archivedAt: ARCHIVED })];
			return [];
		});
		expect(await updateProject(blocked.db, C, { archived: false })).toEqual({
			refused: "parent-archived",
		});
		expect(blocked.statements.filter(isWrite)).toHaveLength(0);

		const open = sqlDb((s) => {
			if (isTreeLock(s))
				return [projectRow({ id: C, parentId: A, archivedAt: ARCHIVED })];
			if (isRead(s)) return [projectRow({ id: A })];
			if (isReply(s)) return [replyRow({ id: C, parentId: A })];
			return [];
		});
		await updateProject(open.db, C, { archived: false });
		const writes = open.statements.filter(isWrite);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.text).toMatch(
			/^update "projects" set "archived_at" = \$1, "updated_at" = now\(\) where \("projects"\."id" in \(\$2\) and "projects"\."archived_at" is not null\)$/,
		);
		expect(writes[0]?.params).toEqual([null, C]);
	});

	it("REQ-002 updateProject an archived project accepts only archived", async () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ name: "New" }, "name"],
			[{ color: "blue" }, "color"],
			[{ parentId: null }, "parentId"],
			[{ pinned: true }, "pinned"],
			[{ archived: false, pinned: true }, "pinned"],
		];
		for (const [changes, field] of cases) {
			const fresh = sqlDb((s) => {
				if (isOneLock(s) || isTreeLock(s))
					return [projectRow({ archivedAt: ARCHIVED })];
				return [];
			});
			expect(await updateProject(fresh.db, A, changes), field).toEqual({
				refused: "archived-field",
				field,
			});
			expect(fresh.statements.filter(isWrite), field).toHaveLength(0);
		}
	});

	it("REQ-002 deleteProject locks the project and its sub-projects for update in ascending id order, then marks sections and tasks (top-level and subtasks) deleted in one transaction", async () => {
		const fresh = sqlDb((s) =>
			isTreeLock(s)
				? [projectRow({ id: S0, parentId: A }), projectRow({ id: A })]
				: [],
		);
		expect(await deleteProject(fresh.db, A.toUpperCase())).toBe(true);
		const texts = fresh.statements;
		expect(texts[0]?.text).toBe("begin");
		expect(isAdvisory(texts[1] as Statement)).toBe(true);
		expect(isTreeLock(texts[2] as Statement)).toBe(true);
		expect(texts[2]?.params).toEqual([A, A]);
		expect(texts.slice(0, 3).filter(isWrite)).toHaveLength(0);
		expect(texts[3]?.text).toMatch(
			/^select "id" from "tasks" where \("tasks"\."parent_id" is null and "tasks"\."deleted_at" is null and "tasks"\."project_id" in \(\$1, \$2\)\) order by "tasks"\."id" asc for update$/,
		);
		expect(texts[3]?.params).toEqual([S0, A]);
		const writes = texts.filter(isWrite);
		expect(texts.indexOf(texts[3] as Statement)).toBeLessThan(
			texts.indexOf(writes[0] as Statement),
		);
		expect(writes).toHaveLength(3);
		expect(writes[0]?.text).toBe(
			'update "projects" set "deleted_at" = now(), "updated_at" = now() where "projects"."id" in ($1, $2)',
		);
		expect(writes[0]?.params).toEqual([S0, A]);
		expect(writes[1]?.text).toContain(
			'"sections"."project_id" in ($1, $2) and "sections"."deleted_at" is null',
		);
		expect(writes[1]?.params).toEqual([S0, A]);
		expect(writes[1]?.text).toMatch(
			/^update "sections" set "deleted_at" = now\(\)/,
		);
		expect(writes[2]?.text).toMatch(
			/^update "tasks" set "deleted_at" = now\(\)/,
		);
		expect(writes[2]?.text).toContain(
			'"tasks"."deleted_at" is null and ("tasks"."project_id" in ($1, $2) or "tasks"."parent_id" in (select "tasks"."id" from "tasks" where "tasks"."project_id" in ($3, $4)))',
		);
		expect(writes[2]?.params).toEqual([S0, A, S0, A]);
		expect(texts.at(-1)?.text).toBe("commit");
		expect(texts.indexOf(writes[2] as Statement)).toBe(texts.length - 2);

		const none = sqlDb();
		expect(await deleteProject(none.db, A)).toBe(false);
		expect(none.statements.filter(isWrite)).toHaveLength(0);

		const missing = sqlDb((s) =>
			isTreeLock(s) ? [projectRow({ id: C, parentId: A })] : [],
		);
		expect(await deleteProject(missing.db, A)).toBe(false);
		expect(missing.statements.filter(isWrite)).toHaveLength(0);
	});

	it("REQ-002 listProjects counts with the visible-task fragment and today ≤ date, and selects no sections", async () => {
		const fresh = sqlDb((s) => {
			if (isReply(s))
				return [
					replyRow({ openTasks: "3" }),
					replyRow({
						id: B,
						name: "Old",
						color: "black",
						archivedAt: ARCHIVED,
					}),
				];
			if (
				/^select count\(\*\) filter \(where "project_id" is null\)/.test(s.text)
			)
				return [{ inbox: "2", today: "5" }];
			return [];
		});
		expect(await listProjects(fresh.db, "2026-12-01")).toEqual({
			projects: [
				{
					id: A,
					name: "Home",
					color: "red",
					parentId: null,
					pinned: false,
					archivedAt: null,
					createdAt: "2026-12-01T10:00:00.000Z",
					openTasks: 3,
				},
				{
					id: B,
					name: "Old",
					color: "black",
					parentId: null,
					pinned: false,
					archivedAt: ARCHIVED,
					createdAt: "2026-12-01T10:00:00.000Z",
					openTasks: 0,
				},
			],
			counts: { inbox: 2, today: 5 },
		});
		expect(fresh.statements).toHaveLength(2);
		expect(fresh.statements.some((s) => s.text === "begin")).toBe(false);
		const [list, counts] = fresh.statements as [Statement, Statement];
		expect(isReply(list)).toBe(true);
		expect(list.text).toContain(VISIBLE);
		expect(list.text).toContain(
			'"tasks"."parent_id" is null and "tasks"."completed_at" is null',
		);
		expect(list.text).toContain('where "projects"."deleted_at" is null');
		expect(list.text).toContain(
			'order by "projects"."position" asc, "projects"."created_at" asc, "projects"."id" asc',
		);
		expect(counts.text).toContain('count(*) filter (where "due_date" <= $1)');
		expect(counts.text).toContain(
			'count(*) filter (where "project_id" is null)',
		);
		expect(counts.text).toContain(VISIBLE);
		expect(counts.text).toContain(
			`where ("tasks"."parent_id" is null and "tasks"."completed_at" is null and ${VISIBLE})`,
		);
		expect(counts.params).toEqual(["2026-12-01"]);
		for (const statement of fresh.statements)
			expect(statement.text).not.toContain('"sections"');

		const render = sqlDb();
		const rendered = render.db
			.select({ n: sql`count(*)` })
			.from(tasks)
			.where(visibleTask)
			.toSQL().sql;
		expect(rendered).toBe(`select count(*) from "tasks" where ${VISIBLE}`);
	});

	it("REQ-002 cascadeCounts counts live top-level tasks (open and completed) of the project and of every live sub-project including archived ones, live sections of all of them, and live sub-projects; no visible-task filter; no subtasks", async () => {
		const fresh = sqlDb(() => [
			{ found: "1", tasks: "4", sections: "2", sub_projects: "1" },
		]);
		expect(await cascadeCounts(fresh.db, A.toUpperCase())).toEqual({
			tasks: 4,
			sections: 2,
			subProjects: 1,
		});
		expect(fresh.statements).toHaveLength(1);
		const [statement] = fresh.statements as [Statement];
		expect(statement.text).not.toContain("begin");
		expect(statement.text).not.toContain("for update");
		expect(statement.text).not.toContain("for share");
		const projectSet =
			/\(select "projects"\."id" from "projects" where "projects"\."deleted_at" is null and \("projects"\."id" = \$\d+ or "projects"\."parent_id" = \$\d+\)\)/;
		expect(statement.text).toMatch(
			new RegExp(
				`"tasks"\\."parent_id" is null and "tasks"\\."deleted_at" is null and "tasks"\\."project_id" in ${projectSet.source}`,
			),
		);
		expect(statement.text).toMatch(
			new RegExp(
				`"sections"\\."deleted_at" is null and "sections"\\."project_id" in ${projectSet.source}`,
			),
		);
		expect(statement.text).toMatch(
			/"projects"\."parent_id" = \$\d+ and "projects"\."deleted_at" is null\) as sub_projects/,
		);
		expect(statement.text).toMatch(
			/"projects"\."id" = \$\d+ and "projects"\."deleted_at" is null\) as found/,
		);
		expect(statement.text).not.toContain("completed_at");
		expect(statement.text).not.toContain("archived_at");
		expect(statement.text).not.toContain("visible_project");
		expect(statement.params).toHaveLength(6);
		for (const param of statement.params) expect(param).toBe(A);

		const unknown = sqlDb(() => [
			{ found: "0", tasks: "0", sections: "0", sub_projects: "0" },
		]);
		expect(await cascadeCounts(unknown.db, A)).toBeNull();
	});

	it("REQ-002 updateProject unarchive of a top-level project clears it and its sub-projects", async () => {
		const fresh = sqlDb((s) => {
			if (isTreeLock(s))
				return [
					projectRow({ id: S0, parentId: A, archivedAt: ARCHIVED }),
					projectRow({ id: A, archivedAt: ARCHIVED }),
				];
			if (isReply(s)) return [replyRow()];
			return [];
		});
		const result = await updateProject(fresh.db, A, { archived: false });
		expect(result).toMatchObject({ id: A, archivedAt: null });
		const writes = fresh.statements.filter(isWrite);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.text).toMatch(
			/^update "projects" set "archived_at" = \$1, "updated_at" = now\(\) where \("projects"\."id" in \(\$2, \$3\) and "projects"\."archived_at" is not null\)$/,
		);
		expect(writes[0]?.params).toEqual([null, S0, A]);
		expect(fresh.statements.filter(isRead)).toHaveLength(0);
	});

	it("REQ-002 deleteProject of a sub-project marks only its own tree", async () => {
		const fresh = sqlDb((s) =>
			isTreeLock(s) ? [projectRow({ id: C, parentId: A })] : [],
		);
		expect(await deleteProject(fresh.db, C)).toBe(true);
		const lock = fresh.statements.find(isTreeLock);
		expect(lock?.params).toEqual([C, C]);
		const taskLock = fresh.statements.find((s) =>
			/^select "id" from "tasks" .* for update$/.test(s.text),
		);
		expect(taskLock?.params).toEqual([C]);
		const writes = fresh.statements.filter(isWrite);
		expect(writes.map((w) => w.params)).toEqual([[C], [C], [C, C]]);
		for (const statement of fresh.statements)
			expect(statement.params).not.toContain(A);
	});

	it("REQ-002 createProject with a live top-level parent creates a sub-project", async () => {
		const fresh = sqlDb((s) => {
			if (isCount(s)) return [{ count: 3, nextPosition: 3 }];
			if (isRead(s)) return [projectRow({ id: B })];
			if (isInsert(s))
				return [
					projectRow({
						id: s.params[0],
						name: s.params[1],
						color: s.params[2],
						parentId: s.params[3],
						position: s.params[4],
						pinned: s.params[5],
					}),
				];
			return [];
		});
		const result = await createProject(fresh.db, {
			name: "Sub",
			color: null,
			parentId: B.toUpperCase(),
			pinned: false,
		});
		expect(fresh.statements.find(isRead)?.params).toEqual([B]);
		expect(fresh.statements.find(isInsert)?.params[3]).toBe(B);
		expect(result).toMatchObject({ name: "Sub", parentId: B, color: "amber" });
	});

	it("lockProjectsShare locks in ascending id order", async () => {
		const fresh = sqlDb((s) =>
			/^select .* from "projects"/.test(s.text)
				? [projectRow({ id: A }), projectRow({ id: B })]
				: [],
		);
		const locked = await fresh.db.transaction((tx) =>
			lockProjectsShare(tx, [B.toUpperCase(), A, B]),
		);
		const selects = fresh.statements.filter((s) => /^select /.test(s.text));
		expect(selects).toHaveLength(1);
		expect(selects[0]?.text).toMatch(
			/order by "projects"\."id" asc for share$/,
		);
		expect(selects[0]?.text).toContain(
			'"projects"."id" in ($1, $2) and "projects"."deleted_at" is null',
		);
		expect(selects[0]?.params).toEqual([A, B]);
		expect([...locked.keys()]).toEqual([A, B]);

		const empty = sqlDb();
		const none = await empty.db.transaction((tx) => lockProjectsShare(tx, []));
		expect(none.size).toBe(0);
		expect(empty.statements.map((s) => s.text)).toEqual(["begin", "commit"]);
	});

	it("lockProjectUpdate locks one live project for update", async () => {
		const fresh = sqlDb((s) => (isOneLock(s) ? [projectRow()] : []));
		const row = await fresh.db.transaction((tx) =>
			lockProjectUpdate(tx, A.toUpperCase()),
		);
		expect(row).toMatchObject({ id: A, name: "Home" });
		const lock = fresh.statements.find(isOneLock);
		expect(lock?.params).toEqual([A]);

		const empty = sqlDb();
		expect(
			await empty.db.transaction((tx) => lockProjectUpdate(tx, A)),
		).toBeNull();
	});

	it("createProject and updateProject throw on a name that checkProjectName refuses", async () => {
		for (const name of ["", " Home", "a\u0007"]) {
			const fresh = sqlDb();
			await expect(
				createProject(fresh.db, {
					name,
					color: null,
					parentId: null,
					pinned: false,
				}),
				JSON.stringify(name),
			).rejects.toThrow("invalid project name");
			await expect(
				updateProject(fresh.db, A, { name }),
				JSON.stringify(name),
			).rejects.toThrow("invalid project name");
			expect(fresh.statements).toHaveLength(0);
		}
	});
});
