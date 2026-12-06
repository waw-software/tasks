import { describe, expect, it, vi } from "vitest";
import {
	CHIP_TITLES,
	chipText,
	DUE_OPTIONS,
	defaultFilterName,
	doneLabel,
	FILTER_GONE_TEXT,
	FILTER_NAME_TAKEN_TEXT,
	filterCountLine,
	matchesHeader,
	matchesLine,
	moreText,
	NEWER_APP_TEXT,
	openHeader,
	PRIORITY_OPTIONS,
	refText,
	SAVE_HINT_TEXT,
	SEARCH_EMPTY_TEXT,
	SEARCH_IDLE_TEXT,
	type SearchDraft,
} from "../src/filters-model.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OTHER_ID = "9c8b7a6f-5e1d-4a2c-8b7e-4d9a1e8c2b3f";
const UNKNOWN_ID = "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60";

const NAMES = {
	project: (id: string) => (id === ID ? "Home" : null),
	label: (id: string) => (id === OTHER_ID ? "money" : null),
};

function draft(conditions: SearchDraft["conditions"]): SearchDraft {
	return { text: "", conditions };
}

describe("REQ-004 AC-19 chipText", () => {
	it.each([
		["project", draft({}), "Project"],
		["project", draft({ project: ID }), "Project: Home"],
		["project", draft({ project: "inbox" }), "Project: Inbox"],
		["project", draft({ project: UNKNOWN_ID }), "Project: Deleted project"],
		["priority", draft({ priority: "p1-p2" }), "Priority: P1 or P2"],
		["priority", draft({ priority: "p1-p3" }), "Priority: P1 to P3"],
		["label", draft({ label: OTHER_ID }), "Label: @money"],
		["label", draft({ label: UNKNOWN_ID }), "Label: Deleted label"],
		["label", draft({}), "Label"],
		["due", draft({ due: "this-week" }), "Date: This week"],
		["due", draft({}), "Date"],
	] as const)("REQ-004 AC-19 chipText %s %j is %s", (kind, value, expected) => {
		expect(chipText(kind, value, NAMES)).toBe(expected);
	});
});

describe("refText live, archived, deleted and null", () => {
	it.each([
		[{ state: "live", id: ID, name: "Home", color: "blue" }, "project", "Home"],
		[
			{ state: "archived", id: ID, name: "Old", color: "blue" },
			"project",
			"Archived project",
		],
		[{ state: "deleted", id: ID }, "project", "Deleted project"],
		[null, "project", "Inbox"],
		[
			{ state: "live", id: ID, name: "money", color: "green" },
			"label",
			"@money",
		],
		[{ state: "deleted", id: ID }, "label", "Deleted label"],
		[null, "label", "Deleted label"],
	] as const)("refText %j as %s is %s", (ref, kind, expected) => {
		expect(refText(ref, kind)).toBe(expected);
	});
});

describe("openHeader, filterCountLine, matchesHeader and matchesLine singular and plural", () => {
	it.each([
		[0, "0 open tasks"],
		[1, "1 open task"],
		[2, "2 open tasks"],
	])("openHeader(%i) is %s", (count, expected) => {
		expect(openHeader(count)).toBe(expected);
	});

	it.each([
		[0, "0 tasks"],
		[1, "1 task"],
		[5, "5 tasks"],
	])("filterCountLine(%i) is %s", (count, expected) => {
		expect(filterCountLine(count)).toBe(expected);
	});

	it.each([
		[1, "Matches now · 1 task"],
		[5, "Matches now · 5 tasks"],
	])("matchesHeader(%i) is %s", (count, expected) => {
		expect(matchesHeader(count)).toBe(expected);
	});

	it.each([
		[1, "Matches 1 open task now."],
		[2, "Matches 2 open tasks now."],
	])("matchesLine(%i) is %s", (count, expected) => {
		expect(matchesLine(count)).toBe(expected);
	});
});

describe("moreText null at equal counts", () => {
	it.each([
		[5, 3, "and 2 more"],
		[3, 3, null],
		[2, 3, null],
	])("moreText(%i, %i) is %j", (count, listed, expected) => {
		expect(moreText(count, listed)).toBe(expected);
	});
});

describe("doneLabel Done on 1 Oct and Done on 1 Oct 2025 across years in Pacific/Kiritimati", () => {
	it.each([
		["2026-09-30T10:00:00.000Z", "2026-12-06", "Done on 1 Oct"],
		["2025-09-30T10:00:00.000Z", "2026-12-06", "Done on 1 Oct 2025"],
		["2025-12-31T10:30:00.000Z", "2026-01-01", "Done on 1 Jan"],
		["2026-09-30T09:59:59.000Z", "2026-12-06", "Done on 30 Sep"],
	])("doneLabel(%s, today %s) is %s", (completedAt, today, expected) => {
		expect(doneLabel(completedAt, "Pacific/Kiritimati", today)).toBe(expected);
	});
});

describe("defaultFilterName trims and cuts at 120 code points", () => {
	it.each([
		["  Pay rent  ", "Pay rent"],
		["a".repeat(130), "a".repeat(120)],
		["\u{1D49C}".repeat(121), "\u{1D49C}".repeat(120)],
		["", ""],
		[`${"a".repeat(119)} b`, "a".repeat(119)],
	])("defaultFilterName(%j) is the expected name", (text, expected) => {
		expect(defaultFilterName(text)).toBe(expected);
	});
});

describe("PRIORITY_OPTIONS, DUE_OPTIONS and CHIP_TITLES", () => {
	it("PRIORITY_OPTIONS lists the four priority choices", () => {
		expect(PRIORITY_OPTIONS).toStrictEqual([
			{ value: "p1", label: "Priority 1", chip: "P1" },
			{ value: "p1-p2", label: "Priority 1 or 2", chip: "P1 or P2" },
			{ value: "p1-p3", label: "Priority 1 to 3", chip: "P1 to P3" },
			{ value: "p4", label: "Priority 4", chip: "P4" },
		]);
	});

	it("DUE_OPTIONS lists the four due choices", () => {
		expect(DUE_OPTIONS).toStrictEqual([
			{ value: "today", label: "Today" },
			{ value: "overdue", label: "Overdue" },
			{ value: "this-week", label: "This week" },
			{ value: "no-date", label: "No date" },
		]);
	});

	it("CHIP_TITLES names the four chips", () => {
		expect(CHIP_TITLES).toStrictEqual({
			project: "Project",
			priority: "Priority",
			label: "Label",
			due: "Date",
		});
	});
});

describe("REQ-004 AC-19 the T16 texts are verbatim", () => {
	it("REQ-004 AC-19 the T16 texts are verbatim", () => {
		expect(SEARCH_IDLE_TEXT).toBe(
			"Type to search your tasks, or pick a condition.",
		);
		expect(SEARCH_EMPTY_TEXT).toBe("No tasks match.");
		expect(SAVE_HINT_TEXT).toBe(
			"Search often for the same thing? Save it as a filter and it shows up in Browse.",
		);
		expect(FILTER_GONE_TEXT).toBe("This filter no longer exists.");
		expect(FILTER_NAME_TAKEN_TEXT).toBe("A filter with this name exists");
		expect(NEWER_APP_TEXT).toBe(
			"This filter was made by a newer version of the app. Edit it on a newer app.",
		);
	});
});

describe("@waw/api-contract/today", () => {
	it("@waw/api-contract/today exports the filters client, rules and model without TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		vi.doMock("typebox/value", () => {
			throw new Error("typebox at runtime");
		});
		try {
			const entry = await import("../src/today.js");
			expect(entry.searchTasks).toBeTypeOf("function");
			expect(entry.decodeSearch).toBeTypeOf("function");
			expect(entry.checkConditions).toBeTypeOf("function");
			expect(entry.dueRange).toBeTypeOf("function");
			expect(entry.chipText).toBeTypeOf("function");
			expect(entry.doneLabel).toBeTypeOf("function");
		} finally {
			vi.doUnmock("typebox");
			vi.doUnmock("typebox/value");
			vi.resetModules();
		}
	});
});
