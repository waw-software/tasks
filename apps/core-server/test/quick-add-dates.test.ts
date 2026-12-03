import { describe, expect, it } from "vitest";
import {
	addMonthsClamped,
	inDateRange,
	MAX_DATE,
	MIN_DATE,
	matchDate,
	matchTime,
} from "../src/quick-add/dates.js";
import { splitWords } from "../src/quick-add/words.js";

const SUN = "2026-11-22"; // Sunday
const date = (text: string, today: string, at = 0) =>
	matchDate(splitWords(text), at, today);
const time = (text: string, at = 0) => matchTime(splitWords(text), at);

type Found = [
	text: string,
	first: number,
	count: number,
	value: string,
	today?: string,
];

describe("quick add dates", () => {
	it.each([
		{ text: "", words: [] },
		{ text: "   ", words: [] },
		{
			text: "Pay  rent",
			words: [
				{ text: "Pay", lower: "pay", start: 0, end: 3 },
				{ text: "rent", lower: "rent", start: 5, end: 9 },
			],
		},
		{
			text: " TOMORROW ",
			words: [{ text: "TOMORROW", lower: "tomorrow", start: 1, end: 9 }],
		},
		{
			// no-break space
			text: "Pay\u{a0}tomorrow",
			words: [
				{ text: "Pay", lower: "pay", start: 0, end: 3 },
				{ text: "tomorrow", lower: "tomorrow", start: 4, end: 12 },
			],
		},
		{
			// ideographic space
			text: "a\u{3000}b",
			words: [
				{ text: "a", lower: "a", start: 0, end: 1 },
				{ text: "b", lower: "b", start: 2, end: 3 },
			],
		},
		{
			// zero-width space is not a space
			text: "a\u{200b}b",
			words: [{ text: "a\u{200b}b", lower: "a\u{200b}b", start: 0, end: 3 }],
		},
		{
			text: "🎉 tomorrow",
			words: [
				{ text: "🎉", lower: "🎉", start: 0, end: 2 },
				{ text: "tomorrow", lower: "tomorrow", start: 3, end: 11 },
			],
		},
		{
			// ASCII-only fold: lower keeps the length of text
			text: "\u{130}stanbul Tomorrow",
			words: [
				{ text: "\u{130}stanbul", lower: "\u{130}stanbul", start: 0, end: 8 },
				{ text: "Tomorrow", lower: "tomorrow", start: 9, end: 17 },
			],
		},
		{
			// the Kelvin sign is not folded to k
			text: "\u{212a}ay",
			words: [{ text: "\u{212a}ay", lower: "\u{212a}ay", start: 0, end: 3 }],
		},
		{
			text: "tomorrow,",
			words: [{ text: "tomorrow,", lower: "tomorrow,", start: 0, end: 9 }],
		},
	])("REQ-005 splitWords keeps UTF-16 offsets", ({ text, words }) => {
		expect(splitWords(text)).toStrictEqual(words);
	});

	it("REQ-005 AC-21 date phrases", () => {
		const rows: Found[] = [
			["today", 0, 1, "2026-11-22"],
			["tomorrow", 0, 1, "2026-11-23"],
			["TOMORROW", 0, 1, "2026-11-23"],
			["Tomorrow", 0, 1, "2026-11-23"],
			["tomorrow", 0, 1, "2027-01-01", "2026-12-31"],
			["mon", 0, 1, "2026-11-23"],
			["monday", 0, 1, "2026-11-23"],
			["on monday", 0, 2, "2026-11-23"],
			["next monday", 0, 2, "2026-11-23"],
			["next mon", 0, 2, "2026-11-23"],
			["tue", 0, 1, "2026-11-24"],
			["tuesday", 0, 1, "2026-11-24"],
			["wed", 0, 1, "2026-11-25"],
			["wednesday", 0, 1, "2026-11-25"],
			["thu", 0, 1, "2026-11-26"],
			["thursday", 0, 1, "2026-11-26"],
			["fri", 0, 1, "2026-11-27"],
			["friday", 0, 1, "2026-11-27"],
			["sat", 0, 1, "2026-11-28"],
			["saturday", 0, 1, "2026-11-28"],
			["sun", 0, 1, "2026-11-29"],
			["sunday", 0, 1, "2026-11-29"],
			["monday", 0, 1, "2026-11-30", "2026-11-23"],
			["next monday", 0, 2, "2026-11-30", "2026-11-23"],
			["this weekend", 0, 2, "2026-11-28"],
			["this weekend", 0, 2, "2026-11-28", "2026-11-28"],
			["next week", 0, 2, "2026-11-23"],
			["next week", 0, 2, "2026-11-30", "2026-11-23"],
			["in 1 day", 0, 3, "2026-11-23"],
			["in 1 days", 0, 3, "2026-11-23"],
			["in 3 days", 0, 3, "2026-11-25"],
			["in 3 day", 0, 3, "2026-11-25"],
			["in 999 days", 0, 3, "2029-08-17"],
			["in 2 weeks", 0, 3, "2026-12-06"],
			["in 1 month", 0, 3, "2026-12-22"],
			["in 1 month", 0, 3, "2026-02-28", "2026-01-31"],
			["in 1 month", 0, 3, "2026-04-30", "2026-03-31"],
			["in 1 month", 0, 3, "2028-02-29", "2028-01-31"],
			["in 12 months", 0, 3, "2029-02-28", "2028-02-29"],
			["in 2 years", 0, 3, "2028-11-22"],
			["in 1 year", 0, 3, "2029-02-28", "2028-02-29"],
			["Dec 3", 0, 2, "2026-12-03"],
			["3 dec", 0, 2, "2026-12-03"],
			["December 3rd", 0, 2, "2026-12-03"],
			["3rd December", 0, 2, "2026-12-03"],
			["dec 3rd", 0, 2, "2026-12-03"],
			["DEC 3", 0, 2, "2026-12-03"],
			["Dec 03", 0, 2, "2026-12-03"],
			["Nov 22", 0, 2, "2026-11-22"],
			["Nov 1", 0, 2, "2027-11-01"],
			["Nov 21", 0, 2, "2027-11-21"],
			["Dec 3 2027", 0, 3, "2027-12-03"],
			["3 Dec 2027", 0, 3, "2027-12-03"],
			["December 3rd 2027", 0, 3, "2027-12-03"],
			// an explicit year is taken as written, even in the past
			["Dec 3 2025", 0, 3, "2025-12-03"],
			// 26 is not a year, so it stays text
			["Dec 3 26", 0, 2, "2026-12-03"],
			["Feb 29 2028", 0, 3, "2028-02-29"],
			["Feb 29", 0, 2, "2028-02-29"],
			["Sep 1", 0, 2, "2027-09-01"],
			["may 3", 0, 2, "2027-05-03"],
			["jan 1st", 0, 2, "2027-01-01"],
			["feb 2nd", 0, 2, "2027-02-02"],
			["mar 3rd", 0, 2, "2027-03-03"],
			["apr 4th", 0, 2, "2027-04-04"],
			["dec 11th", 0, 2, "2026-12-11"],
			["dec 12th", 0, 2, "2026-12-12"],
			["dec 13th", 0, 2, "2026-12-13"],
			["dec 21st", 0, 2, "2026-12-21"],
			["dec 22nd", 0, 2, "2026-12-22"],
			["dec 23rd", 0, 2, "2026-12-23"],
			["dec 31st", 0, 2, "2026-12-31"],
			["2026-12-03", 0, 1, "2026-12-03"],
			["2025-01-01", 0, 1, "2025-01-01"],
			["Pay rent tomorrow", 2, 1, "2026-11-23"],
			["on next monday", 1, 2, "2026-11-23"],
			["January 1", 0, 2, "2027-01-01"],
			["February 2", 0, 2, "2027-02-02"],
			["March 3", 0, 2, "2027-03-03"],
			["April 4", 0, 2, "2027-04-04"],
			["May 5", 0, 2, "2027-05-05"],
			["June 3", 0, 2, "2027-06-03"],
			["Jun 3", 0, 2, "2027-06-03"],
			["July 4", 0, 2, "2027-07-04"],
			["Jul 4", 0, 2, "2027-07-04"],
			["August 5", 0, 2, "2027-08-05"],
			["Aug 5", 0, 2, "2027-08-05"],
			["September 9", 0, 2, "2027-09-09"],
			["October 6", 0, 2, "2027-10-06"],
			["Oct 6", 0, 2, "2027-10-06"],
			["November 30", 0, 2, "2026-11-30"],
			// leap day: on the day itself, and across 2100, which is not a leap year
			["Feb 29", 0, 2, "2028-02-29", "2028-02-29"],
			["Feb 29", 0, 2, "2104-02-29", "2096-03-01"],
		];
		for (const [text, first, count, value, today = SUN] of rows) {
			expect(date(text, today, first), `${text} on ${today}`).toStrictEqual({
				first,
				count,
				value,
			});
		}
	});

	it("REQ-005 AC-21 not a date", () => {
		const texts = [
			"Feb 30",
			"Apr 31",
			"Dec 32",
			"Dec 0",
			"Feb 29 2027",
			"2026-02-30",
			"2026-13-01",
			"2026-1-1",
			"0000-01-01",
			"10000-01-01",
			"Dec 3 0000",
			"Dec 3 99999",
			// an oversized year must not leave a month-day match behind
			`Dec 3 ${"1".repeat(1000)}`,
			"3 Dec 123456789012",
			"December 3rd 00000",
			"3th dec",
			"1nd dec",
			"11st dec",
			"12nd dec",
			"13rd dec",
			"Sept 3",
			"in 0 days",
			"in 1000 days",
			"in 01 days",
			"in 3days",
			"in +3 days",
			"in -3 days",
			"in 1e3 days",
			"in ٣ days",
			"in Infinity days",
			"in 99999999999999999999 days",
			"in 3 fortnights",
			"in days",
			"in",
			"next",
			"on",
			"this",
			"weekend",
			"next weekend",
			"this monday",
			"yesterday",
			"İn 3 days",
			"shop1",
			"monday1",
			"tomorrow,",
			"(tomorrow)",
			"dec",
			"3",
			"on next monday",
			"Pay rent tomorrow",
		];
		for (const text of texts) {
			expect(date(text, SUN), text).toBeNull();
		}
		expect(date("tomorrow", SUN, 1), "index past the end").toBeNull();
		expect(date("tomorrow", SUN, -1), "negative index").toBeNull();
	});

	it("REQ-005 dates past 9999-12-31 are not recognised", () => {
		const found: Found[] = [
			["tomorrow", 0, 1, "9999-01-01", "9998-12-31"],
			["in 1 year", 0, 3, "9999-12-31", "9998-12-31"],
			["in 12 months", 0, 3, "9999-12-31", "9998-12-31"],
			["Dec 31", 0, 2, "9999-12-31", "9999-12-31"],
			["today", 0, 1, "9999-12-31", "9999-12-31"],
			["fri", 0, 1, "9999-12-31", "9999-12-25"],
		];
		for (const [text, first, count, value, today = SUN] of found) {
			expect(date(text, today), `${text} on ${today}`).toStrictEqual({
				first,
				count,
				value,
			});
		}
		for (const [text, today] of [
			["in 2 years", "9998-12-31"],
			["in 999 weeks", "9998-12-31"],
			["in 999 months", "9998-12-31"],
			["in 999 days", "9998-12-31"],
			["tomorrow", "9999-12-31"],
			["Jan 1", "9999-12-31"],
			["friday", "9999-12-31"],
			["sat", "9999-12-25"],
			["next week", "9999-12-31"],
			["this weekend", "9999-12-31"],
			["in 1 month", "9999-12-01"],
			["Dec 3 10000", SUN],
			// the next Feb 29 would be in the year 10000
			["Feb 29", "9996-03-01"],
		] as const) {
			expect(date(text, today), `${text} on ${today}`).toBeNull();
		}
	});

	it("REQ-005 inDateRange accepts only 0001-01-01..9999-12-31", () => {
		expect(MIN_DATE).toBe("0001-01-01");
		expect(MAX_DATE).toBe("9999-12-31");
		for (const text of ["0001-01-01", "9999-12-31", "2026-11-22"]) {
			expect(inDateRange(text), text).toBe(true);
		}
		for (const text of [
			"10000-01-01",
			"0000-12-31",
			"2026-02-30",
			"",
			"0NaN-NaN-NaN",
			"00-1-11-28",
		]) {
			expect(inDateRange(text), JSON.stringify(text)).toBe(false);
		}
	});

	it.each([
		{ from: "2026-01-31", months: 1, to: "2026-02-28" },
		{ from: "2026-03-31", months: 1, to: "2026-04-30" },
		{ from: "2028-01-31", months: 1, to: "2028-02-29" },
		{ from: "2028-02-29", months: 12, to: "2029-02-28" },
		{ from: "2026-11-22", months: 0, to: "2026-11-22" },
		{ from: "2026-03-31", months: -1, to: "2026-02-28" },
		{ from: "9998-12-31", months: 12, to: "9999-12-31" },
		{ from: "9999-12-31", months: 1, to: null },
		{ from: "0001-01-01", months: -1, to: null },
		{ from: "2026-11-22", months: 1.5, to: null },
		{ from: "2026-11-22", months: Number.NaN, to: null },
		{ from: "2026-02-30", months: 1, to: null },
	])(
		"REQ-005 addMonthsClamped clamps to the month end and to the range",
		({ from, months, to }) => {
			expect(addMonthsClamped(from, months)).toBe(to);
		},
	);

	it("REQ-005 AC-21 time phrases", () => {
		const rows: [text: string, first: number, count: number, value: string][] =
			[
				["at 9", 0, 2, "09:00"],
				["at 09", 0, 2, "09:00"],
				["at 0", 0, 2, "00:00"],
				["at 23", 0, 2, "23:00"],
				["at 9:00", 0, 2, "09:00"],
				["AT 9:00", 0, 2, "09:00"],
				["at 9pm", 0, 2, "21:00"],
				["at 9:30pm", 0, 2, "21:30"],
				["at noon", 0, 2, "12:00"],
				["9:00", 0, 1, "09:00"],
				["21:30", 0, 1, "21:30"],
				["00:00", 0, 1, "00:00"],
				["09:05", 0, 1, "09:05"],
				["23:59", 0, 1, "23:59"],
				["9am", 0, 1, "09:00"],
				["9AM", 0, 1, "09:00"],
				["09am", 0, 1, "09:00"],
				["1pm", 0, 1, "13:00"],
				["12am", 0, 1, "00:00"],
				["12pm", 0, 1, "12:00"],
				["12:30am", 0, 1, "00:30"],
				["9:30pm", 0, 1, "21:30"],
				["9:00am", 0, 1, "09:00"],
				["Call at 9", 1, 2, "09:00"],
			];
		for (const [text, first, count, value] of rows) {
			expect(time(text, first), text).toStrictEqual({ first, count, value });
		}
	});

	it("REQ-005 AC-21 not a time", () => {
		const texts = [
			"9",
			"25:00",
			"24:00",
			"9:60",
			"9:5",
			"9:005",
			"123:00",
			"at 24",
			"at 25",
			"at 123",
			"at",
			"at shop",
			"13pm",
			"0am",
			"00am",
			"9a.m.",
			"noon",
			"midnight",
			"at midnight",
			"shop1",
			"9pm!",
			"٩:00",
			"9:٣٠",
			"+9:00",
			"9:00:00",
			"9:9:9:9",
			// a time form followed by a separate am or pm word
			"9 am",
			"9:30 pm",
			"at 9:30 pm",
			"at 9 pm",
			"9:00 AM",
			"21:30 pm",
			"at 9 AM",
		];
		for (const text of texts) {
			expect(time(text), text).toBeNull();
		}
		expect(
			time("at 9:30 pm", 1),
			"9:30 before pm, inside at 9:30 pm",
		).toBeNull();
		expect(
			time("at 9:00 AM", 1),
			"9:00 before AM, inside at 9:00 AM",
		).toBeNull();
		expect(time("Call 9:30 pm", 1), "9:30 before pm after a word").toBeNull();
		expect(time("Call at 9", 2), "bare 9 after at").toBeNull();
		expect(time("9", 1), "index past the end").toBeNull();
	});

	it("REQ-005 a 1000-word input matches in under 50 ms", () => {
		const matchAll = (words: ReturnType<typeof splitWords>) => {
			// The minimum of 5 runs filters scheduler and GC noise; a super-linear parser fails every run.
			let fastest = Number.POSITIVE_INFINITY;
			let found = { dates: 0, times: 0 };
			for (let run = 0; run < 5; run += 1) {
				const started = performance.now();
				let dates = 0;
				let times = 0;
				for (let at = 0; at < words.length; at += 1) {
					if (matchDate(words, at, SUN) !== null) dates += 1;
					if (matchTime(words, at) !== null) times += 1;
				}
				fastest = Math.min(fastest, performance.now() - started);
				found = { dates, times };
			}
			return { found, elapsed: fastest };
		};

		const cycle = "call tomorrow at 9:30pm in 3 days Dec 3 x"; // 10 words
		const words = splitWords(
			Array.from({ length: 100 }, () => cycle).join(" "),
		);
		expect(words).toHaveLength(1000);
		const mixed = matchAll(words);
		expect(mixed.found).toStrictEqual({ dates: 300, times: 200 });
		expect(mixed.elapsed).toBeLessThan(50);

		// one 1000-character word, then 1000 words that only start a phrase
		const hostile = splitWords(`${"9:".repeat(500)}${" in".repeat(1000)}`);
		expect(hostile).toHaveLength(1001);
		const unmatched = matchAll(hostile);
		expect(unmatched.found).toStrictEqual({ dates: 0, times: 0 });
		expect(unmatched.elapsed).toBeLessThan(50);
	});
});
