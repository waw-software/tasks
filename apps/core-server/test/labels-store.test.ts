import type { LabelHue } from "@waw/api-contract";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import {
	createLabel,
	deleteLabel,
	ensureLabels,
	LABELS_LOCK_KEY,
	listLabels,
	updateLabel,
} from "../src/tasks/labels-store.js";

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

const isCount = (s: Statement) => /^select count\(\*\)/.test(s.text);
const isInsert = (s: Statement) => /^insert into "labels"/.test(s.text);
const isLabelSelect = (s: Statement) =>
	/^select .* from "labels" where/.test(s.text);

const L1 = "11111111-1111-4111-8111-111111111111";
const L2 = "22222222-2222-4222-8222-222222222222";
const VISIBLE =
	'("tasks"."deleted_at" is null and ("tasks"."project_id" is null or exists (select 1 from "projects" as "visible_project" where "visible_project"."id" = "tasks"."project_id" and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))';
const OTHER_NAME_SQL =
	'select "id" from "labels" where (lower("labels"."name") = lower($1) and "labels"."id" <> $2) limit $3';

const isAdvisory = (s: Statement) =>
	/pg_advisory_xact_lock\(\$1\)/.test(s.text);
const isLabelById = (s: Statement) =>
	s.text ===
	'select "id", "name", "color" from "labels" where "labels"."id" = $1';
const isOtherName = (s: Statement) => s.text === OTHER_NAME_SQL;
const isUpdate = (s: Statement) => /^update "labels"/.test(s.text);
const isDelete = (s: Statement) => /^delete from "labels"/.test(s.text);

function uniqueViolation(constraint: string): Error {
	return Object.assign(new Error('Failed query: update "labels"'), {
		code: "23505",
		constraint,
	});
}

/** Rows for the label store's reads: `existing` for the name lookup, `count` for the total. */
function labelsResponder(
	existing: Record<string, unknown>[],
	count: number,
): (s: Statement) => Record<string, unknown>[] {
	return (s) => {
		if (isCount(s)) return [{ count }];
		if (isLabelSelect(s)) return existing;
		return [];
	};
}

describe("labels store", () => {
	it("REQ-002 labels unique ignoring case keep the first spelling", async () => {
		const fresh = sqlDb(labelsResponder([], 0));
		await fresh.db.transaction((tx) =>
			ensureLabels(tx, ["Money", "money", "MONEY"]),
		);
		const inserts = fresh.statements.filter(isInsert);
		expect(inserts).toHaveLength(1);
		const params = inserts[0]?.params ?? [];
		expect(params).toContain("Money");
		expect(params).not.toContain("money");
		expect(params).not.toContain("MONEY");

		const known = {
			id: "11111111-1111-4111-8111-111111111111",
			name: "money",
			color: "green",
		};
		const existing = sqlDb(labelsResponder([known], 1));
		const result = await existing.db.transaction((tx) =>
			ensureLabels(tx, ["MONEY"]),
		);
		expect(existing.statements.filter(isInsert)).toHaveLength(0);
		expect(result).toEqual([known]);
	});

	it("the colour is HUES[count % 4]", async () => {
		const one = sqlDb(labelsResponder([], 5));
		await one.db.transaction((tx) => ensureLabels(tx, ["Home"]));
		expect(one.statements.find(isInsert)?.params).toContain("blue");

		const two = sqlDb(labelsResponder([], 3));
		await two.db.transaction((tx) => ensureLabels(tx, ["Home", "Work"]));
		const hues = (two.statements.find(isInsert)?.params ?? []).filter(
			(p) => typeof p === "string" && /^(green|blue|amber|violet)$/.test(p),
		);
		expect(hues).toEqual(["violet", "green"]);
	});

	it("ensureLabels takes the advisory lock and inserts with on conflict (lower(name)) do nothing", async () => {
		const { db, statements } = sqlDb(labelsResponder([], 0));
		await db.transaction((tx) => ensureLabels(tx, ["Home"]));
		expect(statements).toHaveLength(7);
		expect(statements[0]?.text).toMatch(/^begin/);
		expect(statements[1]?.text).toMatch(/pg_advisory_xact_lock\(\$1\)/);
		expect(statements[1]?.params).toEqual([72026207]);
		expect(LABELS_LOCK_KEY).toBe(72026207);
		expect(statements[2]?.text).toMatch(/^select .* from "labels" where/);
		expect(statements[3]?.text).toMatch(/^select count\(\*\)/);
		expect(statements[4]?.text).toMatch(/^insert into "labels"/);
		expect(statements[4]?.text).toMatch(
			/on conflict \(lower\("?name"?\)\) do nothing/,
		);
		expect(statements[5]?.text).toMatch(/^select .* from "labels" where/);
		expect(statements[6]?.text).toMatch(/^commit/);

		const empty = sqlDb();
		const result = await empty.db.transaction((tx) => ensureLabels(tx, []));
		expect(result).toEqual([]);
		expect(empty.statements.map((s) => s.text)).toEqual(["begin", "commit"]);
	});

	it("the 501st label is refused", async () => {
		const full = sqlDb(labelsResponder([], 500));
		const result = await full.db.transaction((tx) =>
			ensureLabels(tx, ["Extra"]),
		);
		expect(result).toEqual({ refused: "too-many-labels" });
		expect(full.statements.filter(isInsert)).toHaveLength(0);

		const created = sqlDb(labelsResponder([], 500));
		expect(await createLabel(created.db, "Extra")).toEqual({
			refused: "too-many-labels",
		});
		expect(created.statements.filter(isInsert)).toHaveLength(0);

		let inserted: Record<string, unknown>[] = [];
		const empty = sqlDb((s) => {
			if (isCount(s)) return [{ count: 0 }];
			if (isInsert(s)) {
				const [id, name, color] = s.params;
				inserted = [{ id, name, color }];
				return [{}];
			}
			return isLabelSelect(s) ? inserted : [];
		});
		const fresh = await createLabel(empty.db, "Extra");
		const insertParams = empty.statements.find(isInsert)?.params ?? [];
		expect(empty.statements.filter(isInsert)).toHaveLength(1);
		expect(fresh).toEqual({
			label: { id: insertParams[0], name: "Extra", color: "green" },
			created: true,
		});
		expect(typeof insertParams[0]).toBe("string");

		const known = {
			id: "22222222-2222-4222-8222-222222222222",
			name: "Extra",
			color: "green",
		};
		const existing = sqlDb(labelsResponder([known], 1));
		expect(await createLabel(existing.db, "extra")).toEqual({
			label: known,
			created: false,
		});
		expect(existing.statements.filter(isInsert)).toHaveLength(0);
	});

	it("createLabel reports created false when the insert hits the unique index", async () => {
		const winner = {
			id: "44444444-4444-4444-8444-444444444444",
			name: "Money",
			color: "blue",
		};
		let conflicted = false;
		const { db, statements } = sqlDb((s) => {
			if (isCount(s)) return [{ count: 0 }];
			if (isInsert(s)) {
				conflicted = true;
				return [];
			}
			return isLabelSelect(s) && conflicted ? [winner] : [];
		});
		expect(await createLabel(db, "money")).toEqual({
			label: winner,
			created: false,
		});
		expect(statements.filter(isInsert)).toHaveLength(1);
	});

	it("REQ-002 updateLabel under the labels lock refuses another label's name ignoring case and allows a case-only change", async () => {
		const current = { id: L1, name: "money", color: "green" };
		const taken = sqlDb((s) => {
			if (isLabelById(s)) return [current];
			if (isOtherName(s)) return [{ id: L2 }];
			return [];
		});
		expect(
			await updateLabel(taken.db, L1.toUpperCase(), { name: "Home" }),
		).toEqual({ refused: "name-taken" });
		const takenTexts = taken.statements.map((s) => s.text);
		expect(takenTexts[0]).toBe("begin");
		expect(isAdvisory(taken.statements[1] as Statement)).toBe(true);
		expect(taken.statements[1]?.params).toEqual([72026207]);
		expect(taken.statements[2]?.params).toEqual([L1]);
		expect(taken.statements[3]?.text).toBe(OTHER_NAME_SQL);
		expect(taken.statements[3]?.params).toEqual(["Home", L1, 1]);
		expect(taken.statements.some(isUpdate)).toBe(false);

		const caseOnly = sqlDb((s) => {
			if (isLabelById(s)) return [current];
			if (isUpdate(s)) return [{ id: L1, name: "Money", color: "green" }];
			return [];
		});
		expect(await updateLabel(caseOnly.db, L1, { name: "Money" })).toEqual({
			id: L1,
			name: "Money",
			color: "green",
		});
		const update = caseOnly.statements.find(isUpdate);
		expect(update?.text).toBe(
			'update "labels" set "name" = $1 where "labels"."id" = $2 returning "id", "name", "color"',
		);
		expect(update?.params).toEqual(["Money", L1]);
		expect(caseOnly.statements.map((s) => s.text)).toEqual([
			"begin",
			"select pg_advisory_xact_lock($1)",
			'select "id", "name", "color" from "labels" where "labels"."id" = $1',
			OTHER_NAME_SQL,
			'update "labels" set "name" = $1 where "labels"."id" = $2 returning "id", "name", "color"',
			"commit",
		]);
		expect(caseOnly.statements[1]?.params).toEqual([72026207]);
		expect(caseOnly.statements[2]?.params).toEqual([L1]);

		const raced = sqlDb((s) => {
			if (isLabelById(s)) return [current];
			if (isUpdate(s)) throw uniqueViolation("labels_name_key");
			return [];
		});
		expect(await updateLabel(raced.db, L1, { name: "Home" })).toEqual({
			refused: "name-taken",
		});

		const missing = sqlDb();
		expect(await updateLabel(missing.db, L1, { name: "Home" })).toEqual({
			refused: "not-found",
		});
		expect(missing.statements.some(isUpdate)).toBe(false);

		for (const name of ["", "a\u0007"]) {
			const bad = sqlDb();
			await expect(updateLabel(bad.db, L1, { name })).rejects.toThrow(
				"invalid label name",
			);
			expect(bad.statements).toHaveLength(0);
		}
	});

	it("REQ-002 updateLabel sets a hue", async () => {
		const current = { id: L1, name: "money", color: "green" };
		const hue = sqlDb((s) => {
			if (isLabelById(s)) return [current];
			if (isUpdate(s)) return [{ id: L1, name: "money", color: "violet" }];
			return [];
		});
		expect(await updateLabel(hue.db, L1, { color: "violet" })).toEqual({
			id: L1,
			name: "money",
			color: "violet",
		});
		expect(hue.statements.some(isOtherName)).toBe(false);
		const update = hue.statements.find(isUpdate);
		expect(update?.text).toBe(
			'update "labels" set "color" = $1 where "labels"."id" = $2 returning "id", "name", "color"',
		);
		expect(update?.params).toEqual(["violet", L1]);
		expect(hue.statements.map((s) => s.text)).toEqual([
			"begin",
			"select pg_advisory_xact_lock($1)",
			'select "id", "name", "color" from "labels" where "labels"."id" = $1',
			'update "labels" set "color" = $1 where "labels"."id" = $2 returning "id", "name", "color"',
			"commit",
		]);
		expect(hue.statements[1]?.params).toEqual([72026207]);

		const both = sqlDb((s) => {
			if (isLabelById(s)) return [current];
			if (isUpdate(s)) return [{ id: L1, name: "Cash", color: "blue" }];
			return [];
		});
		await updateLabel(both.db, L1, { name: "Cash", color: "blue" });
		const bothUpdate = both.statements.find(isUpdate);
		expect(bothUpdate?.text).toBe(
			'update "labels" set "name" = $1, "color" = $2 where "labels"."id" = $3 returning "id", "name", "color"',
		);
		expect(bothUpdate?.params).toEqual(["Cash", "blue", L1]);

		const bad = sqlDb();
		await expect(
			updateLabel(bad.db, L1, { color: "red" as LabelHue }),
		).rejects.toThrow("invalid label color");
		expect(bad.statements).toHaveLength(0);
	});

	it("REQ-002 updateLabel does not update any task row", async () => {
		const current = { id: L1, name: "money", color: "green" };
		for (const changes of [
			{ name: "Cash" },
			{ color: "amber" as LabelHue },
			{},
		]) {
			const { db, statements } = sqlDb((s) => {
				if (isLabelById(s)) return [current];
				if (isUpdate(s)) return [{ ...current, ...changes }];
				return [];
			});
			const result = await updateLabel(db, L1, changes);
			expect(statements.some((s) => /"tasks"|"task_labels"/.test(s.text))).toBe(
				false,
			);
			if (Object.keys(changes).length === 0) {
				expect(statements.some(isUpdate)).toBe(false);
				expect(result).toEqual(current);
			}
		}
	});

	it("deleteLabel deletes the row (task_labels cascades) and does not update any task row", async () => {
		const gone = sqlDb((s) => (isDelete(s) ? [{ id: L1 }] : []));
		expect(await deleteLabel(gone.db, L1.toUpperCase())).toBe(true);
		expect(gone.statements.map((s) => s.text)).toEqual([
			"begin",
			gone.statements[1]?.text,
			'delete from "labels" where "labels"."id" = $1 returning "id"',
			"commit",
		]);
		expect(isAdvisory(gone.statements[1] as Statement)).toBe(true);
		expect(gone.statements[1]?.params).toEqual([72026207]);
		expect(gone.statements[2]?.params).toEqual([L1]);
		expect(
			gone.statements.some((s) => /"tasks"|"task_labels"/.test(s.text)),
		).toBe(false);

		const none = sqlDb();
		expect(await deleteLabel(none.db, L1)).toBe(false);
	});

	it("listLabels openTasks uses the visible-task fragment", async () => {
		const { db, statements } = sqlDb();
		await listLabels(db);
		const text = statements[0]?.text ?? "";
		expect(text).toContain(
			`count("tasks"."id") filter (where "tasks"."completed_at" is null and "tasks"."parent_id" is null and ${VISIBLE})`,
		);
		expect(text).toContain('left join "task_labels"');
		expect(text).toContain('left join "tasks"');
		expect(text).toContain(
			'order by lower("labels"."name") asc, "labels"."id" asc',
		);
	});

	it("REQ-002 listLabels tasks counts distinct live linked tasks with no completion, parent or project filter", async () => {
		const { db, statements } = sqlDb(() => [
			{ id: L1, name: "Home", color: "green", openTasks: "1", tasks: "2" },
		]);
		const result = await listLabels(db);
		expect(statements[0]?.text).toContain(
			'count(distinct "tasks"."id") filter (where "tasks"."deleted_at" is null) from "labels"',
		);
		expect(result).toEqual([
			{ id: L1, name: "Home", color: "green", openTasks: 1, tasks: 2 },
		]);
	});
});
