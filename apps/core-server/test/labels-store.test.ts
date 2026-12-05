import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import {
	createLabel,
	ensureLabels,
	LABELS_LOCK_KEY,
	listLabels,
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

	it("openTasks and tasks count live open top-level tasks", async () => {
		const { db, statements } = sqlDb(() => [
			{
				id: "33333333-3333-4333-8333-333333333333",
				name: "Home",
				color: "green",
				openTasks: "2",
				tasks: "2",
			},
		]);
		const result = await listLabels(db);
		const text = statements[0]?.text ?? "";
		expect(text).toContain('left join "task_labels"');
		expect(text).toContain('left join "tasks"');
		const counted =
			/count\("tasks"\."id"\) filter \(where \(?"tasks"\."completed_at" is null and "tasks"\."deleted_at" is null and "tasks"\."parent_id" is null\)?\)/;
		expect(text).toMatch(counted);
		expect(text.match(new RegExp(counted.source, "g"))).toHaveLength(2);
		expect(result).toEqual([
			{
				id: "33333333-3333-4333-8333-333333333333",
				name: "Home",
				color: "green",
				openTasks: 2,
				tasks: 2,
			},
		]);
	});
});
