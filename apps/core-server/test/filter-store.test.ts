import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import {
	createFilter,
	FILTERS_LOCK_KEY,
	listFilters,
	updateFilter,
} from "../src/tasks/filter-store.js";

type Statement = { text: string; params: unknown[] };
type Values = Record<string, unknown>;

const F1 = "00000000-0000-4000-8000-0000000000f1";
const F2 = "00000000-0000-4000-8000-0000000000f2";
const P1 = "00000000-0000-4000-8000-0000000000a1";
const L1 = "00000000-0000-4000-8000-0000000000b1";
const T0 = "2026-12-01T10:00:00.000Z";
const TODAY = "2026-12-06";

/** A filters row joined with its project and label, keyed `table.column`. */
function row(overrides: Values = {}): Values {
	return {
		"filters.id": F1,
		"filters.name": "Money",
		"filters.conditions": { priority: "p1" },
		"filters.created_at": T0,
		"filters.updated_at": T0,
		"projects.id": null,
		"projects.name": null,
		"projects.color": null,
		"projects.archived_at": null,
		"projects.deleted_at": null,
		"labels.id": null,
		"labels.name": null,
		"labels.color": null,
		...overrides,
	};
}

// A selected expression is `"table"."column"` (or `"column"` for the filters table).
function pick(token: string, values: Values): unknown {
	const bare = token.replace(/ as "\w+"$/, "");
	const match = /^(?:"(\w+)"\.)?"(\w+)"$/.exec(bare);
	if (!match) return null;
	return values[`${match[1] ?? "filters"}.${match[2]}`] ?? null;
}

function columns(list: string, values: Values): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	list.split(", ").forEach((token, i) => {
		out[`c${i}`] = pick(token, values);
	});
	return out;
}

/**
 * Real drizzle over a fake pg client that records every statement. Rows come back in the
 * selection order of the statement (`rowMode: "array"`), looked up by the selected columns.
 * `state` is the stored filter (null: none); an insert replaces it with the inserted values.
 */
function sqlDb(
	options: {
		state?: Values | null;
		listed?: Values[];
		filtersCount?: number;
		counts?: string[];
		fail?: (s: Statement) => Error | undefined;
	} = {},
) {
	const statements: Statement[] = [];
	let state: Values | null = options.state ?? null;
	const client = {
		query: async (
			config: { text: string; rowMode?: string },
			params: unknown[] = [],
		) => {
			const s = { text: config.text, params };
			statements.push(s);
			const failure = options.fail?.(s);
			if (failure) throw failure;
			const rows = respond(s);
			return {
				rows:
					config.rowMode === "array" ? rows.map((r) => Object.values(r)) : rows,
				rowCount: rows.length,
			};
		},
	};
	function respond(s: Statement): Record<string, unknown>[] {
		const { text } = s;
		const insert =
			/^insert into "filters" \(([^)]*)\) values \((.*?)\)(?: returning (.*))?$/.exec(
				text,
			);
		if (insert) {
			const names = (insert[1] ?? "")
				.split(", ")
				.map((n) => n.replace(/"/g, ""));
			const tokens = (insert[2] ?? "").split(", ");
			const next = row({ "filters.id": F1 });
			names.forEach((name, i) => {
				const token = tokens[i] ?? "";
				const bound = /^\$(\d+)$/.exec(token);
				if (!bound) return;
				const value = s.params[Number(bound[1]) - 1];
				next[`filters.${name}`] =
					name === "conditions" && typeof value === "string"
						? JSON.parse(value)
						: value;
			});
			state = next;
			return [columns(insert[3] ?? '"id"', state)];
		}
		const update = /^update "filters" set .*?(?: returning (.*))?$/.exec(text);
		if (update) {
			return state ? [columns(update[1] ?? '"id"', state)] : [];
		}
		if (
			/^select count\(/.test(text) &&
			text.includes('from "filters"') &&
			!text.includes('from "tasks"')
		) {
			return [{ count: options.filtersCount ?? 0 }];
		}
		if (/^select count\(/.test(text) && text.includes('from "tasks"')) {
			return [
				Object.fromEntries(
					(options.counts ?? []).map((count, i) => [`c${i}`, count]),
				),
			];
		}
		const select = /^select (.*?) from "filters"/.exec(text);
		if (select) {
			const list = select[1] ?? "";
			if (/ order by /.test(text)) {
				return (options.listed ?? []).map((r) => columns(list, r));
			}
			return state ? [columns(list, state)] : [];
		}
		return [];
	}
	const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
	return { db, statements };
}

const isAdvisory = (s: Statement) =>
	/^select pg_advisory_xact_lock\(\$1\)$/.test(s.text);
const isFiltersCount = (s: Statement) =>
	/^select count\(/.test(s.text) &&
	s.text.includes('from "filters"') &&
	!s.text.includes('from "tasks"');
const isInsert = (s: Statement) => /^insert into "filters"/.test(s.text);
const isUpdate = (s: Statement) => /^update "filters"/.test(s.text);
const isList = (s: Statement) =>
	/^select .* from "filters"/.test(s.text) && / order by /.test(s.text);
const isTaskCounts = (s: Statement) =>
	/^select count\(/.test(s.text) && s.text.includes('from "tasks"');

function uniqueViolation(constraint: string): Error {
	return Object.assign(
		new Error('Failed query: insert into "filters"\nparams: Money'),
		{ code: "23505", constraint },
	);
}

describe("filter store", () => {
	it("REQ-006 AC-26 create takes the advisory lock and refuses the 201st", async () => {
		expect(FILTERS_LOCK_KEY).toBe(72026209);

		const full = sqlDb({ filtersCount: 200 });
		const refused = await createFilter(full.db, {
			name: "Money",
			conditions: { text: "rent" },
		});
		expect(refused).toEqual({ refused: "too-many" });
		const lock = full.statements.findIndex(isAdvisory);
		const count = full.statements.findIndex(isFiltersCount);
		expect(lock).toBeGreaterThanOrEqual(0);
		expect(full.statements[lock]?.params).toEqual([72026209]);
		expect(count).toBeGreaterThan(lock);
		expect(full.statements.filter(isInsert)).toHaveLength(0);

		const room = sqlDb({ filtersCount: 199 });
		const created = await createFilter(room.db, {
			name: "Money",
			conditions: { text: "rent" },
		});
		expect(room.statements.findIndex(isAdvisory)).toBeLessThan(
			room.statements.findIndex(isInsert),
		);
		expect(room.statements.findIndex(isFiltersCount)).toBeLessThan(
			room.statements.findIndex(isInsert),
		);
		expect(created).toMatchObject({
			name: "Money",
			conditions: { text: "rent" },
			createdAt: T0,
		});
	});

	it("a unique violation is name-taken", async () => {
		const input = { name: "Money", conditions: { text: "rent" } };
		const insertTaken = sqlDb({
			fail: (s) =>
				isInsert(s) ? uniqueViolation("filters_name_key") : undefined,
		});
		expect(await createFilter(insertTaken.db, input)).toEqual({
			refused: "name-taken",
		});

		const updateTaken = sqlDb({
			state: row(),
			fail: (s) =>
				isUpdate(s) ? uniqueViolation("filters_name_key") : undefined,
		});
		expect(await updateFilter(updateTaken.db, F1, { name: "Rent" })).toEqual({
			refused: "name-taken",
		});

		const pkey = sqlDb({
			fail: (s) => (isInsert(s) ? uniqueViolation("filters_pkey") : undefined),
		});
		const error = await createFilter(pkey.db, input).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toMatch(/^filter query failed/);
		expect((error as Error).message).not.toContain("Money");
	});

	it("update of a missing id is not-found", async () => {
		const { db, statements } = sqlDb({ state: null });

		expect(await updateFilter(db, F1, { name: "Rent" })).toEqual({
			refused: "not-found",
		});

		const lock = statements.findIndex(isAdvisory);
		expect(lock).toBeGreaterThanOrEqual(0);
		expect(statements[lock]?.params).toEqual([72026209]);
		expect(statements.findIndex(isUpdate)).toBeGreaterThan(lock);
	});

	it("refs: deleted project → deleted, archived → archived, missing label → deleted", async () => {
		const live = {
			"projects.id": P1,
			"projects.name": "Home",
			"projects.color": "red",
		};
		const { db } = sqlDb({
			listed: [
				row({
					"filters.id": F1,
					"filters.conditions": { project: P1, label: L1 },
					...live,
					"projects.deleted_at": T0,
				}),
				row({
					"filters.id": F2,
					"filters.conditions": { project: P1, label: L1 },
					...live,
					"projects.archived_at": T0,
					"labels.id": L1,
					"labels.name": "money",
					"labels.color": "green",
				}),
				row({
					"filters.id": "00000000-0000-4000-8000-0000000000f3",
					"filters.conditions": { project: P1 },
					...live,
				}),
				row({
					"filters.id": "00000000-0000-4000-8000-0000000000f4",
					"filters.conditions": { project: "inbox" },
				}),
				row({
					"filters.id": "00000000-0000-4000-8000-0000000000f5",
					"filters.conditions": { due: "today" },
				}),
			],
			counts: ["0", "0", "0", "0", "0"],
		});

		const list = await listFilters(db, TODAY);

		expect(list.map((f) => [f.project, f.label])).toEqual([
			[
				{ state: "deleted", id: P1 },
				{ state: "deleted", id: L1 },
			],
			[
				{ state: "archived", id: P1, name: "Home", color: "red" },
				{ state: "live", id: L1, name: "money", color: "green" },
			],
			[{ state: "live", id: P1, name: "Home", color: "red" }, null],
			[null, null],
			[null, null],
		]);
	});

	it("list orders by created_at, id", async () => {
		const { db, statements } = sqlDb({
			listed: [
				row({ "filters.id": F1, "filters.conditions": { priority: "p1" } }),
				row({
					"filters.id": F2,
					"filters.name": "Rent",
					"filters.conditions": { label: L1 },
				}),
			],
			counts: ["3", "5"],
		});

		const list = await listFilters(db, TODAY);

		const select = statements.find(isList);
		expect(select?.text).toContain('left join "projects"');
		expect(select?.text).toContain('left join "labels"');
		expect(
			select?.text.endsWith(
				'order by "filters"."created_at" asc, "filters"."id" asc',
			),
		).toBe(true);
		expect(list.map((f) => [f.id, f.name, f.count])).toEqual([
			[F1, "Money", 3],
			[F2, "Rent", 5],
		]);
		expect(list[0]).toMatchObject({ createdAt: T0 });

		const empty = sqlDb({ listed: [] });
		expect(await listFilters(empty.db, TODAY)).toEqual([]);
		expect(empty.statements.filter(isTaskCounts)).toHaveLength(0);
	});

	it("a stored filter with an unknown condition key counts 0 and keeps its conditions", async () => {
		const stored = { label: L1, colour: "red" };
		const { db, statements } = sqlDb({
			listed: [
				row({ "filters.id": F1, "filters.conditions": stored }),
				row({
					"filters.id": F2,
					"filters.name": "Rent",
					"filters.conditions": { priority: "p1" },
				}),
			],
			counts: ["4"],
		});

		const list = await listFilters(db, TODAY);

		expect(list.map((f) => f.count)).toEqual([0, 4]);
		expect(list[0]?.conditions).toEqual(stored);
		const counts = statements.find(isTaskCounts);
		expect(counts?.text.match(/count\(\*\) filter/g)).toHaveLength(1);
	});

	it("an update with conditions of a filter holding an unknown key is a conflict", async () => {
		const stored = row({
			"filters.conditions": { due: "today", colour: "red" },
		});

		const replaced = sqlDb({ state: stored });
		expect(
			await updateFilter(replaced.db, F1, { conditions: { due: "overdue" } }),
		).toEqual({ refused: "conflict" });
		expect(replaced.statements.filter(isUpdate)).toHaveLength(0);

		const renamed = sqlDb({ state: stored });
		const result = await updateFilter(renamed.db, F1, { name: "New" });
		expect(result).not.toHaveProperty("refused");
		const update = renamed.statements.find(isUpdate);
		expect(update?.text).toMatch(/^update "filters" set .*"name" = \$/);
		expect(update?.text).not.toContain('"conditions"');
		expect(update?.params).toContain("New");
	});
});
