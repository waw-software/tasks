import { describe, expect, it } from "vitest";
import {
	CONDITION_KEYS,
	checkConditions,
	type DueChoice,
	type DueRange,
	dueRange,
	FILTER_TEXT_MAX,
	isEmptyConditions,
	likePattern,
	searchWords,
	unknownConditionKeys,
} from "../src/filter-conditions.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const ID_UPPER = "3F2B8C1E-9A4D-4E7B-8C2A-1D5E6F7A8B9C";

describe("condition constants", () => {
	it("names the five keys and the text limit", () => {
		expect(CONDITION_KEYS).toStrictEqual([
			"text",
			"project",
			"label",
			"priority",
			"due",
		]);
		expect(FILTER_TEXT_MAX).toBe(200);
	});
});

describe("REQ-006 AC-26 checkConditions accepts each kind and an empty object", () => {
	it.each<[string, unknown, unknown]>([
		["empty", {}, {}],
		["text", { text: "rent" }, { text: "rent" }],
		["project inbox", { project: "inbox" }, { project: "inbox" }],
		["project id", { project: ID }, { project: ID }],
		["label id", { label: ID }, { label: ID }],
		["priority p1", { priority: "p1" }, { priority: "p1" }],
		["priority p1-p2", { priority: "p1-p2" }, { priority: "p1-p2" }],
		["priority p1-p3", { priority: "p1-p3" }, { priority: "p1-p3" }],
		["priority p4", { priority: "p4" }, { priority: "p4" }],
		["due today", { due: "today" }, { due: "today" }],
		["due overdue", { due: "overdue" }, { due: "overdue" }],
		["due this-week", { due: "this-week" }, { due: "this-week" }],
		["due no-date", { due: "no-date" }, { due: "no-date" }],
		[
			"all five keys",
			{ text: "rent", project: ID, label: ID, priority: "p1", due: "today" },
			{ text: "rent", project: ID, label: ID, priority: "p1", due: "today" },
		],
		[
			"text of 200 code points",
			{ text: "a".repeat(200) },
			{ text: "a".repeat(200) },
		],
		[
			"text of 200 astral code points (400 UTF-16 units)",
			{ text: "\u{1D49C}".repeat(200) },
			{ text: "\u{1D49C}".repeat(200) },
		],
	])("%s", (_name, input, value) => {
		expect(checkConditions(input)).toStrictEqual({ ok: true, value });
	});

	it("isEmptyConditions is true for {} and false when a key is set", () => {
		expect(isEmptyConditions({})).toBe(true);
		expect(isEmptyConditions({ due: "today" })).toBe(false);
	});
});

describe("refuses an unknown key, text of 201 code points, a control character, a lone surrogate, project home, label not a uuid, priority p2, due next-7-days, null, an array", () => {
	it.each<[string, unknown]>([
		["colour", { colour: "red" }],
		["text with an extra key", { text: "a", next: 1 }],
		["__proto__ key", JSON.parse('{"__proto__":1}')],
		["unknown key checked before a bad text", { text: 5, x: 1 }],
	])("unknown-key: %s", (_name, input) => {
		expect(checkConditions(input)).toStrictEqual({
			ok: false,
			reason: "unknown-key",
		});
	});

	it.each<[string, unknown]>([
		["text of 201 code points", { text: "a".repeat(201) }],
		["text of 201 astral code points", { text: "\u{1D49C}".repeat(201) }],
		["text with BEL", { text: "a\u0007b" }],
		["text with a newline", { text: "a\nb" }],
		["text with a C1 control", { text: "a\u0085" }],
		["text with a lone high surrogate", { text: "a\ud800" }],
		["text with a lone low surrogate", { text: "\udc00b" }],
		["empty text", { text: "" }],
		["blank text", { text: "   " }],
		["numeric text", { text: 5 }],
		["undefined text", { text: undefined }],
		["project home", { project: "home" }],
		["project Inbox", { project: "Inbox" }],
		["empty project", { project: "" }],
		["label inbox", { label: "inbox" }],
		["label not a uuid", { label: "not-a-uuid" }],
		["priority p2", { priority: "p2" }],
		["priority P1", { priority: "P1" }],
		["due next-7-days", { due: "next-7-days" }],
		["due null", { due: null }],
		["null", null],
		["an array", []],
		["an array of objects", [{ text: "a" }]],
		["a string", "text"],
		["a number", 5],
		["a Date", new Date(0)],
		["a Map", new Map()],
	])("bad-value: %s", (_name, input) => {
		expect(checkConditions(input)).toStrictEqual({
			ok: false,
			reason: "bad-value",
		});
	});
});

describe("stores text trimmed and lower-cases ids", () => {
	it("trims the text", () => {
		expect(checkConditions({ text: "  Pay rent  " })).toStrictEqual({
			ok: true,
			value: { text: "Pay rent" },
		});
	});

	it("trims a text of 200 code points padded with spaces", () => {
		expect(checkConditions({ text: ` ${"a".repeat(200)} ` })).toStrictEqual({
			ok: true,
			value: { text: "a".repeat(200) },
		});
	});

	it("lower-cases the project and label ids", () => {
		expect(
			checkConditions({ project: ID_UPPER, label: ID_UPPER }),
		).toStrictEqual({ ok: true, value: { project: ID, label: ID } });
	});
});

describe("REQ-004 AC-19 searchWords splits, drops empties and de-duplicates ignoring case", () => {
	it.each<[string, string[]]>([
		["  Pay  rent ", ["Pay", "rent"]],
		["rent RENT", ["rent"]],
		["", []],
		["   ", []],
		["x\u3000y", ["x", "y"]],
		["Café café", ["Café"]],
	])("%j → %j", (input, expected) => {
		expect(searchWords(input)).toStrictEqual(expected);
	});
});

describe("likePattern escapes \\, % and _", () => {
	it.each<[string, string]>([
		["rent", "%rent%"],
		["50%", "%50\\%%"],
		["a_b", "%a\\_b%"],
		["C:\\dir", "%C:\\\\dir%"],
		["\\%_", "%\\\\\\%\\_%"],
	])("%j → %j", (input, expected) => {
		expect(likePattern(input)).toBe(expected);
	});
});

describe("REQ-004 AC-19 dueRange", () => {
	it.each<[DueChoice, string, DueRange]>([
		[
			"this-week",
			"2026-11-22",
			{ kind: "between", from: "2026-11-22", to: "2026-11-29" },
		],
		[
			"this-week",
			"2026-11-25",
			{ kind: "between", from: "2026-11-25", to: "2026-11-29" },
		],
		[
			"this-week",
			"2026-11-28",
			{ kind: "between", from: "2026-11-28", to: "2026-11-29" },
		],
		[
			"this-week",
			"2026-11-29",
			{ kind: "between", from: "2026-11-29", to: "2026-12-06" },
		],
		[
			"this-week",
			"0001-01-01",
			{ kind: "between", from: "0001-01-01", to: "0001-01-07" },
		],
		[
			"this-week",
			"9999-12-26",
			{ kind: "between", from: "9999-12-26", to: "9999-12-31" },
		],
		[
			"this-week",
			"9999-12-31",
			{ kind: "between", from: "9999-12-31", to: "9999-12-31" },
		],
		["overdue", "2026-11-25", { kind: "before", date: "2026-11-25" }],
		["today", "2026-11-25", { kind: "on", date: "2026-11-25" }],
		["no-date", "2026-11-25", { kind: "none" }],
	])("%s on %s", (due, today, expected) => {
		expect(dueRange(due, today)).toStrictEqual(expected);
	});
});

describe("unknownConditionKeys lists only unknown keys", () => {
	it.each<[Record<string, unknown>, string[]]>([
		[{ text: "a", colour: "red", due: "today", z: 1 }, ["colour", "z"]],
		[{}, []],
		[{ text: "a", project: "inbox" }, []],
	])("%j → %j", (input, expected) => {
		expect(unknownConditionKeys(input)).toStrictEqual(expected);
	});
});
