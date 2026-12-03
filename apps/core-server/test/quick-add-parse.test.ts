import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../src/quick-add/parse.js";

describe("quick add parse", () => {
	it("REQ-005 AC-21 the mockup sentence", () => {
		const text = "Pay rent every 1st at 9:00 p1 #Home @money";
		const result = parseQuickAdd(text, "2026-11-22");

		expect(result).toStrictEqual({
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
		});
		expect(text.length).toBe(42);
		expect(
			result.tokens.map((token) => text.slice(token.start, token.end)),
		).toStrictEqual(["every 1st", "at 9:00", "p1", "#Home", "@money"]);
	});

	it("REQ-005 AC-21 the last date wins, the earlier stays in the title", () => {
		expect(
			parseQuickAdd("Call mom tomorrow at 9 Dec 3", "2026-11-22"),
			"last date wins",
		).toStrictEqual({
			text: "Call mom tomorrow at 9 Dec 3",
			title: "Call mom tomorrow",
			dueDate: "2026-12-03",
			dueTime: "09:00",
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [
				{ kind: "time", start: 18, end: 22 },
				{ kind: "date", start: 23, end: 28 },
			],
		});
		expect(
			parseQuickAdd(
				"Call p1 #Work tomorrow at 9:00 p3 #Home at 10:00",
				"2026-11-22",
			),
			"last of each kind",
		).toStrictEqual({
			text: "Call p1 #Work tomorrow at 9:00 p3 #Home at 10:00",
			title: "Call p1 #Work at 9:00 #Home",
			dueDate: "2026-11-23",
			dueTime: "10:00",
			recurrence: null,
			priority: 3,
			project: "Home",
			labels: [],
			tokens: [
				{ kind: "date", start: 14, end: 22 },
				{ kind: "priority", start: 31, end: 33 },
				{ kind: "project", start: 34, end: 39 },
				{ kind: "time", start: 40, end: 48 },
			],
		});
		expect(
			parseQuickAdd("Water plants every day every monday", "2026-11-22"),
			"last recurrence",
		).toStrictEqual({
			text: "Water plants every day every monday",
			title: "Water plants every day",
			dueDate: "2026-11-23",
			dueTime: null,
			recurrence: { rule: "FREQ=WEEKLY;BYDAY=MO", text: "Every Monday" },
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "recurrence", start: 23, end: 35 }],
		});
	});

	it("REQ-005 AC-21 the earliest-starting match wins an overlap", () => {
		expect(parseQuickAdd("Pay at 9 Dec 3", "2026-11-22")).toStrictEqual({
			text: "Pay at 9 Dec 3",
			title: "Pay",
			dueDate: "2026-12-03",
			dueTime: "09:00",
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [
				{ kind: "time", start: 4, end: 8 },
				{ kind: "date", start: 9, end: 14 },
			],
		});
		expect(
			parseQuickAdd("Pay at 9 Dec", "2026-11-22"),
			"no later date",
		).toStrictEqual({
			text: "Pay at 9 Dec",
			title: "Pay Dec",
			dueDate: null,
			dueTime: "09:00",
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "time", start: 4, end: 8 }],
		});
	});

	it("REQ-005 AC-21 an explicit date with a recurrence keeps the date and adds a date token", () => {
		expect(parseQuickAdd("Pay every monday Dec 3", "2026-11-22")).toStrictEqual(
			{
				text: "Pay every monday Dec 3",
				title: "Pay",
				dueDate: "2026-12-03",
				dueTime: null,
				recurrence: { rule: "FREQ=WEEKLY;BYDAY=MO", text: "Every Monday" },
				priority: null,
				project: null,
				labels: [],
				tokens: [
					{ kind: "recurrence", start: 4, end: 16 },
					{ kind: "date", start: 17, end: 22 },
				],
			},
		);
	});

	it("REQ-005 AC-21 p5, # and @ alone are text", () => {
		expect(parseQuickAdd("p5 # @ a#b shop1", "2026-11-22")).toStrictEqual({
			text: "p5 # @ a#b shop1",
			title: "p5 # @ a#b shop1",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [],
		});
	});

	it("REQ-005 AC-21 labels are unique in order", () => {
		expect(
			parseQuickAdd("Buy @milk @bread @milk @Milk", "2026-11-22"),
		).toStrictEqual({
			text: "Buy @milk @bread @milk @Milk",
			title: "Buy @milk @bread @milk @Milk",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: ["milk", "bread", "Milk"],
			tokens: [
				{ kind: "label", start: 4, end: 9 },
				{ kind: "label", start: 10, end: 16 },
				{ kind: "label", start: 17, end: 22 },
				{ kind: "label", start: 23, end: 28 },
			],
		});
	});

	it("REQ-005 AC-21 project and label names take Unicode letters and digits, 1 to 64 code points", () => {
		// Cyrillic letters
		const DOM = "#\u{414}\u{43e}\u{43c}";
		// a letter outside the BMP: two UTF-16 units
		const A = "\u{1D49C}";

		const unicode = `Buy ${DOM} @\u{fc}ber_2 @x-y`;
		expect(parseQuickAdd(unicode, "2026-11-22"), "unicode").toStrictEqual({
			text: unicode,
			title: unicode,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: "\u{414}\u{43e}\u{43c}",
			labels: ["\u{fc}ber_2", "x-y"],
			tokens: [
				{ kind: "project", start: 4, end: 8 },
				{ kind: "label", start: 9, end: 16 },
				{ kind: "label", start: 17, end: 21 },
			],
		});

		const longest = `#${A.repeat(64)} @${"b".repeat(64)}`;
		expect(longest.length).toBe(195);
		expect(
			parseQuickAdd(longest, "2026-11-22"),
			"64 code points",
		).toStrictEqual({
			text: longest,
			title: longest,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: A.repeat(64),
			labels: ["b".repeat(64)],
			tokens: [
				{ kind: "project", start: 0, end: 129 },
				{ kind: "label", start: 130, end: 195 },
			],
		});

		const tooLong = `#${A.repeat(65)} @${"b".repeat(65)}`;
		expect(tooLong.length).toBe(198);
		expect(
			parseQuickAdd(tooLong, "2026-11-22"),
			"65 code points",
		).toStrictEqual({
			text: tooLong,
			title: tooLong,
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [],
		});
	});

	it("REQ-005 AC-21 the title keeps # and @ and collapses spaces", () => {
		const text = "  Buy   milk  #Shop   @errands   tomorrow  ";
		expect(text.length).toBe(43);
		expect(parseQuickAdd(text, "2026-11-22"), "keeps #/@").toStrictEqual({
			text: "  Buy   milk  #Shop   @errands   tomorrow  ",
			title: "Buy milk #Shop @errands",
			dueDate: "2026-11-23",
			dueTime: null,
			recurrence: null,
			priority: null,
			project: "Shop",
			labels: ["errands"],
			tokens: [
				{ kind: "project", start: 14, end: 19 },
				{ kind: "label", start: 22, end: 30 },
				{ kind: "date", start: 33, end: 41 },
			],
		});
		expect(
			parseQuickAdd("Buy  tomorrow  milk", "2026-11-22"),
			"collapse mid",
		).toStrictEqual({
			text: "Buy  tomorrow  milk",
			title: "Buy milk",
			dueDate: "2026-11-23",
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "date", start: 5, end: 13 }],
		});
	});

	it('REQ-005 AC-21 only tokens gives the title ""', () => {
		expect(parseQuickAdd("Tomorrow at 9:00 P3", "2026-11-22")).toStrictEqual({
			text: "Tomorrow at 9:00 P3",
			title: "",
			dueDate: "2026-11-23",
			dueTime: "09:00",
			recurrence: null,
			priority: 3,
			project: null,
			labels: [],
			tokens: [
				{ kind: "date", start: 0, end: 8 },
				{ kind: "time", start: 9, end: 16 },
				{ kind: "priority", start: 17, end: 19 },
			],
		});
	});

	it("REQ-005 AC-21 an emoji before a token shifts offsets by 2", () => {
		expect(
			parseQuickAdd("Call tomorrow p2", "2026-11-22"),
			"emoji, without",
		).toStrictEqual({
			text: "Call tomorrow p2",
			title: "Call",
			dueDate: "2026-11-23",
			dueTime: null,
			recurrence: null,
			priority: 2,
			project: null,
			labels: [],
			tokens: [
				{ kind: "date", start: 5, end: 13 },
				{ kind: "priority", start: 14, end: 16 },
			],
		});
		expect(
			parseQuickAdd("Call\u{1F600} tomorrow p2", "2026-11-22"),
			"emoji, with",
		).toStrictEqual({
			text: "Call\u{1F600} tomorrow p2",
			title: "Call\u{1F600}",
			dueDate: "2026-11-23",
			dueTime: null,
			recurrence: null,
			priority: 2,
			project: null,
			labels: [],
			tokens: [
				{ kind: "date", start: 7, end: 15 },
				{ kind: "priority", start: 16, end: 18 },
			],
		});
	});

	it("REQ-005 every 1st from 9999-12-31 stays text", () => {
		expect(
			parseQuickAdd("Pay every 1st", "9999-12-31"),
			"range, today 9999-12-31",
		).toStrictEqual({
			text: "Pay every 1st",
			title: "Pay every 1st",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [],
		});
		expect(
			parseQuickAdd("Pay every 1st", "9999-11-30"),
			"range control, today 9999-11-30",
		).toStrictEqual({
			text: "Pay every 1st",
			title: "Pay",
			dueDate: "9999-12-01",
			dueTime: null,
			recurrence: {
				rule: "FREQ=MONTHLY;BYMONTHDAY=1",
				text: "Every month on the 1st",
			},
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "recurrence", start: 4, end: 13 }],
		});
		expect(
			parseQuickAdd("every 1st today", "9999-12-31"),
			"every 1st today",
		).toStrictEqual({
			text: "every 1st today",
			title: "every 1st",
			dueDate: "9999-12-31",
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "date", start: 10, end: 15 }],
		});
	});

	it("REQ-005 hostile text stays text", () => {
		expect(
			parseQuickAdd(
				"in 99999999999 days \uD800 x\u0001y #\uD800",
				"2026-11-22",
			),
			"hostile, no throw",
		).toStrictEqual({
			text: "in 99999999999 days \uD800 x\u0001y #\uD800",
			title: "in 99999999999 days \uD800 x\u0001y #\uD800",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [],
		});
		expect(
			parseQuickAdd("Tomorrow, P1. #Home, at 9:00.", "2026-11-22"),
			"punctuation",
		).toStrictEqual({
			text: "Tomorrow, P1. #Home, at 9:00.",
			title: "Tomorrow, P1. #Home, at 9:00.",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [],
		});
	});

	it("REQ-005 1000 code points of every every … and of 9:9:9:… parse in under 50 ms", () => {
		for (const text of [
			"every ".repeat(167).slice(0, 1000),
			"9:".repeat(500),
		]) {
			const label = text.slice(0, 12);
			expect([...text].length, label).toBe(1000);
			// The minimum of 5 runs filters scheduler and GC noise; a super-linear parser fails every run.
			let fastest = Number.POSITIVE_INFINITY;
			let result: ReturnType<typeof parseQuickAdd> | undefined;
			for (let run = 0; run < 5; run += 1) {
				const started = performance.now();
				result = parseQuickAdd(text, "2026-11-22");
				fastest = Math.min(fastest, performance.now() - started);
			}
			expect(fastest, label).toBeLessThan(50);
			expect(result, label).toStrictEqual({
				text,
				title: text,
				dueDate: null,
				dueTime: null,
				recurrence: null,
				priority: null,
				project: null,
				labels: [],
				tokens: [],
			});
		}
	});
});
