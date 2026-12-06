import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
	FilterConditionsSchema,
	FilterConflictSchema,
	FilterSummarySchema,
	SearchGroupSchema,
	SearchResponseSchema,
} from "../src/filters.js";
import { ListTaskSchema } from "../src/tasks.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";

const SUMMARY = {
	id: ID,
	name: "Money",
	conditions: { text: "rent", project: ID },
	createdAt: "2026-11-20T09:00:00.000Z",
	project: { state: "live", id: ID, name: "Home", color: "red" },
	label: null,
	count: 2,
};

describe("REQ-010 AC-36 FilterSummarySchema accepts an added key on the filter and on conditions", () => {
	it("accepts the summary", () => {
		expect(Value.Check(FilterSummarySchema, SUMMARY)).toBe(true);
	});

	it("accepts an added key on the filter and on its conditions", () => {
		expect(
			Value.Check(FilterSummarySchema, {
				...SUMMARY,
				extra: 1,
				conditions: { ...SUMMARY.conditions, colour: "red" },
			}),
		).toBe(true);
	});

	it("refuses a negative count", () => {
		expect(Value.Check(FilterSummarySchema, { ...SUMMARY, count: -1 })).toBe(
			false,
		);
	});

	it("refuses a summary without count", () => {
		const { count: _count, ...withoutCount } = SUMMARY;
		expect(Value.Check(FilterSummarySchema, withoutCount)).toBe(false);
	});

	it("accepts a deleted project reference", () => {
		expect(
			Value.Check(FilterSummarySchema, {
				...SUMMARY,
				project: { state: "deleted", id: ID },
			}),
		).toBe(true);
	});

	it("refuses an unknown project state", () => {
		expect(
			Value.Check(FilterSummarySchema, {
				...SUMMARY,
				project: { state: "gone", id: ID },
			}),
		).toBe(false);
	});

	it("accepts a name of 120 astral code points (240 UTF-16 units)", () => {
		expect(
			Value.Check(FilterSummarySchema, {
				...SUMMARY,
				name: "\u{1D49C}".repeat(120),
			}),
		).toBe(true);
	});
});

describe("FilterConditionsSchema", () => {
	it("REQ-010 AC-36 FilterConditionsSchema allows added keys", () => {
		expect(FilterConditionsSchema).toHaveProperty("additionalProperties", true);
		expect(
			Value.Check(FilterConditionsSchema, { due: "today", colour: "red" }),
		).toBe(true);
	});
});

describe("FilterConflictSchema", () => {
	it("FilterConflictSchema lists name_taken, too_many_filters and conflict", () => {
		for (const error of ["name_taken", "too_many_filters", "conflict"]) {
			expect(Value.Check(FilterConflictSchema, { error })).toBe(true);
		}
		expect(
			Value.Check(FilterConflictSchema, { error: "too_many_projects" }),
		).toBe(false);
		expect(Value.Check(FilterConflictSchema, {})).toBe(false);
	});
});

describe("SearchResponseSchema completed is null or a group", () => {
	it.each([
		["null", { open: { tasks: [], count: 0 }, completed: null }, true],
		[
			"a group",
			{ open: { tasks: [], count: 0 }, completed: { tasks: [], count: 3 } },
			true,
		],
		["missing", { open: { tasks: [], count: 0 } }, false],
		["an array", { open: { tasks: [], count: 0 }, completed: [] }, false],
	])("completed %s → %s", (_name, value, expected) => {
		expect(Value.Check(SearchResponseSchema, value)).toBe(expected);
	});
});

describe("SearchGroupSchema tasks are ListTaskSchema", () => {
	it("items are ListTaskSchema and at most 500", () => {
		expect(SearchGroupSchema.properties.tasks.items).toStrictEqual(
			ListTaskSchema,
		);
		expect(SearchGroupSchema.properties.tasks).toMatchObject({ maxItems: 500 });
	});
});
