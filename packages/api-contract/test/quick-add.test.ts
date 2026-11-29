import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import * as root from "../src/index.js";
import {
	PARSE_TEXT_MAX,
	ParseBodySchema,
	ParseResultSchema,
} from "../src/quick-add.js";

// The AC-21 result.
const VALID = {
	text: "Pay rent every 1st at 9:00 p1 #Home @money",
	title: "Pay rent #Home @money",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: {
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		text: "Every month on the 1st",
	},
	priority: 1,
	project: "Home",
	labels: ["money"],
	tokens: [
		{ kind: "recurrence", start: 9, end: 18 },
		{ kind: "time", start: 19, end: 26 },
		{ kind: "priority", start: 27, end: 29 },
		{ kind: "project", start: 30, end: 35 },
		{ kind: "label", start: 36, end: 42 },
	],
};

describe("quick add contract", () => {
	it("REQ-010 AC-36 a ParseResult with an added field validates", () => {
		expect(Value.Check(ParseResultSchema, VALID), "as is").toBe(true);
		expect(
			Value.Check(ParseResultSchema, { ...VALID, reminder: null }),
			"top level",
		).toBe(true);
		expect(
			Value.Check(ParseResultSchema, {
				...VALID,
				tokens: [{ kind: "recurrence", start: 9, end: 18, color: "x" }],
			}),
			"in a token",
		).toBe(true);
		expect(
			Value.Check(ParseResultSchema, {
				...VALID,
				recurrence: { ...VALID.recurrence, until: null },
			}),
			"in recurrence",
		).toBe(true);
	});

	it("REQ-010 a ParseResult with null values and every token kind validates", () => {
		expect(
			Value.Check(ParseResultSchema, {
				text: "x",
				title: "x",
				dueDate: null,
				dueTime: null,
				recurrence: null,
				priority: null,
				project: null,
				labels: [],
				tokens: [],
			}),
			"null values",
		).toBe(true);
		expect(
			Value.Check(ParseResultSchema, {
				...VALID,
				tokens: [
					{ kind: "date", start: 0, end: 1 },
					{ kind: "time", start: 2, end: 3 },
					{ kind: "recurrence", start: 4, end: 5 },
					{ kind: "priority", start: 6, end: 7 },
					{ kind: "project", start: 8, end: 9 },
					{ kind: "label", start: 10, end: 11 },
				],
			}),
			"every token kind",
		).toBe(true);
	});

	it("REQ-010 a ParseResult with a wrong value is refused", () => {
		const withoutLabels = Object.fromEntries(
			Object.entries(VALID).filter(([key]) => key !== "labels"),
		);
		for (const [name, value] of [
			[
				"a token kind reminder",
				{ ...VALID, tokens: [{ kind: "reminder", start: 9, end: 18 }] },
			],
			["priority 5", { ...VALID, priority: 5 }],
			["priority 0", { ...VALID, priority: 0 }],
			["labels removed", withoutLabels],
			["dueTime 9:00", { ...VALID, dueTime: "9:00" }],
			["dueTime 24:00", { ...VALID, dueTime: "24:00" }],
			["dueTime 23:60", { ...VALID, dueTime: "23:60" }],
			["dueDate with slashes", { ...VALID, dueDate: "2026/12/01" }],
		] as const) {
			expect(Value.Check(ParseResultSchema, value), name).toBe(false);
		}
	});

	it("REQ-010 the parse body is closed", () => {
		expect(
			Value.Check(ParseBodySchema, { text: "x", date: "2026-11-22" }),
		).toBe(true);
		for (const [name, body] of [
			["an extra key", { text: "x", date: "2026-11-22", tz: "UTC" }],
			["empty text", { text: "", date: "2026-11-22" }],
			["a malformed date", { text: "x", date: "22-11-2026" }],
			["a missing date", { text: "x" }],
		] as const) {
			expect(Value.Check(ParseBodySchema, body), name).toBe(false);
		}
	});

	it("REQ-010 the package root exports the parse contract", () => {
		expect(root.ParseBodySchema).toBe(ParseBodySchema);
		expect(root.ParseResultSchema).toBe(ParseResultSchema);
		expect(root.PARSE_TEXT_MAX).toBe(1000);
		expect(PARSE_TEXT_MAX).toBe(1000);
	});
});
