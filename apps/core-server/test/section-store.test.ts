import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import {
	createSection,
	deleteSection,
	listSectionPage,
	renameSection,
} from "../src/tasks/section-store.js";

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
const S0 = "00000000-0000-4000-8000-000000000001";
const T1 = "00000000-0000-4000-8000-0000000000f1";
const T2 = "00000000-0000-4000-8000-0000000000f2";
const ARCHIVED = "2026-12-01T11:00:00.000Z";
const CREATED = "2026-12-01T10:00:00.000Z";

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
		createdAt: CREATED,
		updatedAt: CREATED,
		...overrides,
	};
}

/** A sections row in schema column order. */
function sectionRow(
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id: S0,
		projectId: A,
		name: "Bills",
		position: 0,
		deletedAt: null,
		createdAt: CREATED,
		updatedAt: CREATED,
		...overrides,
	};
}

const isOneLock = (s: Statement) =>
	/^select .* from "projects" where \("projects"\."id" = \$1 and "projects"\."deleted_at" is null\) for update$/.test(
		s.text,
	);
const isWrite = (s: Statement) => /^(update|insert|delete) /.test(s.text);
const isSectionRead = (s: Statement) =>
	/^select "project_id" from "sections" where \("sections"\."id" = \$1 and "sections"\."deleted_at" is null\)$/.test(
		s.text,
	);
const isSectionCount = (s: Statement) =>
	/^select count\(\*\) filter \(where "deleted_at" is null\), coalesce/.test(
		s.text,
	);
const isSectionInsert = (s: Statement) =>
	/^insert into "sections"/.test(s.text);
const isRenameUpdate = (s: Statement) =>
	/^update "sections" set "name"/.test(s.text);
const isTasksLock = (s: Statement) => /^select "id" from "tasks"/.test(s.text);

const COUNT_TEXT =
	'select count(*) filter (where "deleted_at" is null), coalesce(max("position"), -1) + 1 from "sections" where "sections"."project_id" = $1';
const RENAME_TEXT =
	'update "sections" set "name" = $1, "updated_at" = now() where ("sections"."id" = $2 and "sections"."deleted_at" is null) returning "id", "project_id", "name", "position", "deleted_at", "created_at", "updated_at"';
const TASKS_LOCK_TEXT =
	'select "id" from "tasks" where ("tasks"."parent_id" is null and "tasks"."deleted_at" is null and "tasks"."section_id" = $1) order by "tasks"."id" asc for update';
const SECTION_DELETE_TEXT =
	'update "sections" set "deleted_at" = now(), "updated_at" = now() where "sections"."id" = $1';
const TASKS_DELETE_TEXT =
	'update "tasks" set "deleted_at" = now() where ("tasks"."deleted_at" is null and ("tasks"."section_id" = $1 or "tasks"."parent_id" in (select "tasks"."id" from "tasks" where "tasks"."section_id" = $2)))';
const PAGE_HEAD =
	'select "sections"."id", "sections"."project_id", "sections"."name", "sections"."created_at" from "sections" inner join "projects" on "projects"."id" = "sections"."project_id" where ("sections"."deleted_at" is null and "projects"."deleted_at" is null and "projects"."archived_at" is null';

function uniqueViolation(constraint: string): Error {
	return Object.assign(
		new Error('Failed query: insert into "sections"\nparams: Bills'),
		{ code: "23505", constraint },
	);
}

describe("section store", () => {
	it("REQ-002 AC-07 createSection locks the project for update, refuses an archived or deleted project, the 201st section and a name equal ignoring case", async () => {
		const fresh = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isSectionCount(s)) return [{ count: 199, nextPosition: 7 }];
			if (isSectionInsert(s))
				return [
					sectionRow({
						id: s.params[0],
						projectId: s.params[1],
						name: s.params[2],
						position: s.params[3],
					}),
				];
			return [];
		});
		const result = await createSection(fresh.db, A.toUpperCase(), "Bills");
		const insert = fresh.statements.find(isSectionInsert);
		expect(result).toEqual({
			id: insert?.params[0],
			projectId: A,
			name: "Bills",
			createdAt: CREATED,
		});
		const texts = fresh.statements;
		expect(texts[0]?.text).toBe("begin");
		expect(isOneLock(texts[1] as Statement)).toBe(true);
		expect(texts[1]?.params).toEqual([A]);
		expect(isSectionCount(texts[2] as Statement)).toBe(true);
		expect(isSectionInsert(texts[3] as Statement)).toBe(true);
		expect(texts.at(-1)?.text).toBe("commit");
		expect(texts.some((s) => /pg_advisory_xact_lock/.test(s.text))).toBe(false);

		const missing = sqlDb();
		expect(await createSection(missing.db, A, "Bills")).toEqual({
			refused: "project-missing",
		});
		expect(missing.statements.filter(isSectionCount)).toHaveLength(0);
		expect(missing.statements.filter(isSectionInsert)).toHaveLength(0);

		const archived = sqlDb((s) =>
			isOneLock(s) ? [projectRow({ archivedAt: ARCHIVED })] : [],
		);
		expect(await createSection(archived.db, A, "Bills")).toEqual({
			refused: "project-missing",
		});
		expect(archived.statements.filter(isSectionInsert)).toHaveLength(0);

		const full = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isSectionCount(s)) return [{ count: 200, nextPosition: 9 }];
			return [];
		});
		expect(await createSection(full.db, A, "Bills")).toEqual({
			refused: "too-many-sections",
		});
		expect(full.statements.filter(isSectionInsert)).toHaveLength(0);

		const failing = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isSectionCount(s)) return [{ count: 1, nextPosition: 1 }];
			if (isSectionInsert(s)) throw uniqueViolation("sections_name_key");
			return [];
		});
		expect(await createSection(failing.db, A, "Bills")).toEqual({
			refused: "name-taken",
		});
		expect(failing.statements.some((s) => s.text === "rollback")).toBe(true);

		const other = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isSectionCount(s)) return [{ count: 1, nextPosition: 1 }];
			if (isSectionInsert(s)) throw uniqueViolation("sections_pkey");
			return [];
		});
		const error = await createSection(other.db, A, "Bills").catch(
			(e: Error) => e,
		);
		expect((error as Error).message).toMatch(
			/^section query failed \(23505\)$/,
		);
		expect((error as Error).message).not.toContain("Bills");

		for (const name of ["", " Bills", "a\u0007", "x".repeat(121)]) {
			const bad = sqlDb();
			await expect(createSection(bad.db, A, name)).rejects.toThrow(
				"invalid section name",
			);
			expect(bad.statements).toHaveLength(0);
		}
	});

	it("REQ-002 AC-07 createSection position is max+1", async () => {
		const fresh = sqlDb((s) => {
			if (isOneLock(s)) return [projectRow()];
			if (isSectionCount(s)) return [{ count: 3, nextPosition: 7 }];
			if (isSectionInsert(s))
				return [sectionRow({ id: s.params[0], position: s.params[3] })];
			return [];
		});
		await createSection(fresh.db, A, "Bills");
		const count = fresh.statements.find(isSectionCount);
		expect(count?.text).toBe(COUNT_TEXT);
		expect(count?.params).toEqual([A]);
		const insert = fresh.statements.find(isSectionInsert);
		expect(insert?.params).toEqual([insert?.params[0], A, "Bills", 7]);
		expect(typeof insert?.params[0]).toBe("string");
	});

	it("renameSection allows a case-only change of its own name", async () => {
		const respond = (s: Statement) => {
			if (isSectionRead(s)) return [{ projectId: A }];
			if (isOneLock(s)) return [projectRow()];
			if (isRenameUpdate(s)) return [sectionRow({ id: S0, name: s.params[0] })];
			// The project already has the section "bills" (this one): any duplicate-name pre-check finds it.
			if (/^select .* from "sections"/.test(s.text))
				return [sectionRow({ id: S0, projectId: A, name: "bills" })];
			return [];
		};
		const fresh = sqlDb(respond);
		const result = await renameSection(fresh.db, S0.toUpperCase(), "Bills");
		expect(result).toEqual({
			id: S0,
			projectId: A,
			name: "Bills",
			createdAt: CREATED,
		});
		const texts = fresh.statements;
		expect(texts[0]?.text).toBe("begin");
		expect(isSectionRead(texts[1] as Statement)).toBe(true);
		expect(texts[1]?.params).toEqual([S0]);
		expect(isOneLock(texts[2] as Statement)).toBe(true);
		expect(texts[2]?.params).toEqual([A]);
		expect(texts[3]?.text).toBe(RENAME_TEXT);
		expect(texts[3]?.params).toEqual(["Bills", S0]);
		expect(texts[4]?.text).toBe("commit");
		expect(texts.some((s) => s.text.includes("lower("))).toBe(false);

		const taken = sqlDb((s) => {
			if (isRenameUpdate(s)) throw uniqueViolation("sections_name_key");
			return respond(s);
		});
		expect(await renameSection(taken.db, S0, "Bills")).toEqual({
			refused: "name-taken",
		});

		const gone = sqlDb((s) => (isSectionRead(s) ? [] : respond(s)));
		expect(await renameSection(gone.db, S0, "Bills")).toEqual({
			refused: "not-found",
		});
		expect(gone.statements.filter(isOneLock)).toHaveLength(0);
		expect(gone.statements.filter(isRenameUpdate)).toHaveLength(0);

		const unlocked = sqlDb((s) => (isOneLock(s) ? [] : respond(s)));
		expect(await renameSection(unlocked.db, S0, "Bills")).toEqual({
			refused: "not-found",
		});
		expect(unlocked.statements.filter(isRenameUpdate)).toHaveLength(0);

		const vanished = sqlDb((s) => (isRenameUpdate(s) ? [] : respond(s)));
		expect(await renameSection(vanished.db, S0, "Bills")).toEqual({
			refused: "not-found",
		});

		const archived = sqlDb((s) =>
			isOneLock(s) ? [projectRow({ archivedAt: ARCHIVED })] : respond(s),
		);
		expect(await renameSection(archived.db, S0, "Bills")).toEqual({
			id: S0,
			projectId: A,
			name: "Bills",
			createdAt: CREATED,
		});

		const bad = sqlDb(respond);
		await expect(renameSection(bad.db, S0, " Bills")).rejects.toThrow(
			"invalid section name",
		);
		expect(bad.statements).toHaveLength(0);
	});

	it("deleteSection marks the section and its tasks (top-level and subtasks) deleted in one transaction after locking the project", async () => {
		const respond = (s: Statement) => {
			if (isSectionRead(s)) return [{ projectId: A }];
			if (isOneLock(s)) return [projectRow()];
			if (isTasksLock(s)) return [{ id: T1 }, { id: T2 }];
			return [];
		};
		const fresh = sqlDb(respond);
		expect(await deleteSection(fresh.db, S0.toUpperCase())).toBe(true);
		const texts = fresh.statements;
		expect(texts).toHaveLength(8);
		expect(texts[0]?.text).toBe("begin");
		expect(isSectionRead(texts[1] as Statement)).toBe(true);
		expect(texts[1]?.params).toEqual([S0]);
		expect(isOneLock(texts[2] as Statement)).toBe(true);
		expect(texts[2]?.params).toEqual([A]);
		expect(isSectionRead(texts[3] as Statement)).toBe(true);
		expect(texts[3]?.params).toEqual([S0]);
		expect(texts[4]?.text).toBe(TASKS_LOCK_TEXT);
		expect(texts[4]?.params).toEqual([S0]);
		expect(texts[5]?.text).toBe(SECTION_DELETE_TEXT);
		expect(texts[5]?.params).toEqual([S0]);
		expect(texts[6]?.text).toBe(TASKS_DELETE_TEXT);
		expect(texts[6]?.params).toEqual([S0, S0]);
		expect(texts[7]?.text).toBe("commit");
		const firstWrite = texts.findIndex(isWrite);
		expect(firstWrite).toBe(5);
		expect(texts.filter(isWrite)).toHaveLength(2);

		const none = sqlDb((s) => (isSectionRead(s) ? [] : respond(s)));
		expect(await deleteSection(none.db, S0)).toBe(false);
		expect(none.statements.filter(isOneLock)).toHaveLength(0);
		expect(none.statements.filter(isWrite)).toHaveLength(0);

		const unlocked = sqlDb((s) => (isOneLock(s) ? [] : respond(s)));
		expect(await deleteSection(unlocked.db, S0)).toBe(false);
		expect(unlocked.statements.filter(isWrite)).toHaveLength(0);

		let reads = 0;
		const racing = sqlDb((s) => {
			if (isSectionRead(s)) {
				reads += 1;
				return reads === 1 ? [{ projectId: A }] : [];
			}
			return respond(s);
		});
		expect(await deleteSection(racing.db, S0)).toBe(false);
		expect(racing.statements.filter(isWrite)).toHaveLength(0);

		const archived = sqlDb((s) =>
			isOneLock(s) ? [projectRow({ archivedAt: ARCHIVED })] : respond(s),
		);
		expect(await deleteSection(archived.db, S0)).toBe(true);
		const writes = archived.statements.filter(isWrite);
		expect(writes.map((w) => w.text)).toEqual([
			SECTION_DELETE_TEXT,
			TASKS_DELETE_TEXT,
		]);
		expect(writes.map((w) => w.params)).toEqual([[S0], [S0, S0]]);
		expect(archived.statements.at(-1)?.text).toBe("commit");
		expect(archived.statements.at(-2)?.text).toBe(TASKS_DELETE_TEXT);
	});

	it("REQ-002 AC-12 listSectionPage selects live sections of live non-archived projects with id > after, ordered by id, limit + 1 rows, next = last id only when a further row exists", async () => {
		const row = (id: string, name: string) => ({
			id,
			projectId: A,
			name,
			createdAt: CREATED,
		});
		const S1 = "00000000-0000-4000-8000-000000000002";
		const S2 = "00000000-0000-4000-8000-000000000003";
		const S3 = "00000000-0000-4000-8000-000000000004";

		const more = sqlDb(() => [
			row(S1, "Bills"),
			row(S2, "Trips"),
			row(S3, "Extra"),
		]);
		expect(await listSectionPage(more.db, null, 2)).toEqual({
			sections: [
				{ id: S1, projectId: A, name: "Bills", createdAt: CREATED },
				{ id: S2, projectId: A, name: "Trips", createdAt: CREATED },
			],
			next: S2,
		});
		expect(more.statements).toHaveLength(1);
		expect(more.statements[0]?.text).toBe(
			`${PAGE_HEAD}) order by "sections"."id" asc limit $1`,
		);
		expect(more.statements[0]?.params).toEqual([3]);

		const last = sqlDb(() => [row(S1, "Bills"), row(S2, "Trips")]);
		expect(await listSectionPage(last.db, S0.toUpperCase(), 2)).toEqual({
			sections: [
				{ id: S1, projectId: A, name: "Bills", createdAt: CREATED },
				{ id: S2, projectId: A, name: "Trips", createdAt: CREATED },
			],
			next: null,
		});
		expect(last.statements[0]?.text).toBe(
			`${PAGE_HEAD} and "sections"."id" > $1) order by "sections"."id" asc limit $2`,
		);
		expect(last.statements[0]?.params).toEqual([S0, 3]);

		const empty = sqlDb();
		expect(await listSectionPage(empty.db, null, 2)).toEqual({
			sections: [],
			next: null,
		});

		for (const limit of [0, 501, 1.5]) {
			const bad = sqlDb();
			await expect(listSectionPage(bad.db, null, limit)).rejects.toThrow(
				"invalid section page limit",
			);
			expect(bad.statements).toHaveLength(0);
		}

		const max = sqlDb();
		await listSectionPage(max.db, null, 500);
		expect(max.statements[0]?.params).toEqual([501]);
	});
});
