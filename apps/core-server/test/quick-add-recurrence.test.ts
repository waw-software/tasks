import { describe, expect, it } from "vitest";
import {
	firstOccurrence,
	matchRecurrence,
	RECURRENCE_RULE_PATTERN,
	type Recurrence,
} from "../src/quick-add/recurrence.js";
import { splitWords } from "../src/quick-add/words.js";

type Phrase = [
	text: string,
	at: number,
	first: number,
	count: number,
	rule: string,
	ruleText: string,
];

const phrases: Phrase[] = [
	["every day", 0, 0, 2, "FREQ=DAILY", "Every day"],
	["daily", 0, 0, 1, "FREQ=DAILY", "Every day"],
	[
		"every weekday",
		0,
		0,
		2,
		"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
		"Every weekday",
	],
	["every week", 0, 0, 2, "FREQ=WEEKLY", "Every week"],
	["weekly", 0, 0, 1, "FREQ=WEEKLY", "Every week"],
	["every sunday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=SU", "Every Sunday"],
	["every sun", 0, 0, 2, "FREQ=WEEKLY;BYDAY=SU", "Every Sunday"],
	["every monday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=MO", "Every Monday"],
	["every mon", 0, 0, 2, "FREQ=WEEKLY;BYDAY=MO", "Every Monday"],
	["every tuesday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=TU", "Every Tuesday"],
	["every tue", 0, 0, 2, "FREQ=WEEKLY;BYDAY=TU", "Every Tuesday"],
	["every wednesday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=WE", "Every Wednesday"],
	["every wed", 0, 0, 2, "FREQ=WEEKLY;BYDAY=WE", "Every Wednesday"],
	["every thursday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=TH", "Every Thursday"],
	["every thu", 0, 0, 2, "FREQ=WEEKLY;BYDAY=TH", "Every Thursday"],
	["every friday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=FR", "Every Friday"],
	["every fri", 0, 0, 2, "FREQ=WEEKLY;BYDAY=FR", "Every Friday"],
	["every saturday", 0, 0, 2, "FREQ=WEEKLY;BYDAY=SA", "Every Saturday"],
	["every sat", 0, 0, 2, "FREQ=WEEKLY;BYDAY=SA", "Every Saturday"],
	["every month", 0, 0, 2, "FREQ=MONTHLY", "Every month"],
	["monthly", 0, 0, 1, "FREQ=MONTHLY", "Every month"],
	["every 1st", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=1", "Every month on the 1st"],
	["every 2nd", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=2", "Every month on the 2nd"],
	["every 3rd", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=3", "Every month on the 3rd"],
	["every 4th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=4", "Every month on the 4th"],
	["every 5th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=5", "Every month on the 5th"],
	["every 6th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=6", "Every month on the 6th"],
	["every 7th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=7", "Every month on the 7th"],
	["every 8th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=8", "Every month on the 8th"],
	["every 9th", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=9", "Every month on the 9th"],
	[
		"every 10th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=10",
		"Every month on the 10th",
	],
	[
		"every 11th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=11",
		"Every month on the 11th",
	],
	[
		"every 12th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=12",
		"Every month on the 12th",
	],
	[
		"every 13th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=13",
		"Every month on the 13th",
	],
	[
		"every 14th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=14",
		"Every month on the 14th",
	],
	[
		"every 15th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=15",
		"Every month on the 15th",
	],
	[
		"every 16th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=16",
		"Every month on the 16th",
	],
	[
		"every 17th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=17",
		"Every month on the 17th",
	],
	[
		"every 18th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=18",
		"Every month on the 18th",
	],
	[
		"every 19th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=19",
		"Every month on the 19th",
	],
	[
		"every 20th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=20",
		"Every month on the 20th",
	],
	[
		"every 21st",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=21",
		"Every month on the 21st",
	],
	[
		"every 22nd",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=22",
		"Every month on the 22nd",
	],
	[
		"every 23rd",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=23",
		"Every month on the 23rd",
	],
	[
		"every 24th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=24",
		"Every month on the 24th",
	],
	[
		"every 25th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=25",
		"Every month on the 25th",
	],
	[
		"every 26th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=26",
		"Every month on the 26th",
	],
	[
		"every 27th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=27",
		"Every month on the 27th",
	],
	[
		"every 28th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=28",
		"Every month on the 28th",
	],
	[
		"every 29th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=29",
		"Every month on the 29th",
	],
	[
		"every 30th",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=30",
		"Every month on the 30th",
	],
	[
		"every 31st",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=31",
		"Every month on the 31st",
	],
	["every year", 0, 0, 2, "FREQ=YEARLY", "Every year"],
	["yearly", 0, 0, 1, "FREQ=YEARLY", "Every year"],
	["every 2 days", 0, 0, 3, "FREQ=DAILY;INTERVAL=2", "Every 2 days"],
	["every 10 days", 0, 0, 3, "FREQ=DAILY;INTERVAL=10", "Every 10 days"],
	["every 99 days", 0, 0, 3, "FREQ=DAILY;INTERVAL=99", "Every 99 days"],
	["every 100 days", 0, 0, 3, "FREQ=DAILY;INTERVAL=100", "Every 100 days"],
	["every 999 days", 0, 0, 3, "FREQ=DAILY;INTERVAL=999", "Every 999 days"],
	["every 2 weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=2", "Every 2 weeks"],
	["every 10 weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=10", "Every 10 weeks"],
	["every 99 weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=99", "Every 99 weeks"],
	["every 100 weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=100", "Every 100 weeks"],
	["every 999 weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=999", "Every 999 weeks"],
	["every 2 months", 0, 0, 3, "FREQ=MONTHLY;INTERVAL=2", "Every 2 months"],
	["every 10 months", 0, 0, 3, "FREQ=MONTHLY;INTERVAL=10", "Every 10 months"],
	["every 99 months", 0, 0, 3, "FREQ=MONTHLY;INTERVAL=99", "Every 99 months"],
	[
		"every 100 months",
		0,
		0,
		3,
		"FREQ=MONTHLY;INTERVAL=100",
		"Every 100 months",
	],
	[
		"every 999 months",
		0,
		0,
		3,
		"FREQ=MONTHLY;INTERVAL=999",
		"Every 999 months",
	],
	["every 2 years", 0, 0, 3, "FREQ=YEARLY;INTERVAL=2", "Every 2 years"],
	["every 10 years", 0, 0, 3, "FREQ=YEARLY;INTERVAL=10", "Every 10 years"],
	["every 99 years", 0, 0, 3, "FREQ=YEARLY;INTERVAL=99", "Every 99 years"],
	["every 100 years", 0, 0, 3, "FREQ=YEARLY;INTERVAL=100", "Every 100 years"],
	["every 999 years", 0, 0, 3, "FREQ=YEARLY;INTERVAL=999", "Every 999 years"],
	// upper and mixed case
	["every 1ST", 0, 0, 2, "FREQ=MONTHLY;BYMONTHDAY=1", "Every month on the 1st"],
	["EVERY 3 Weeks", 0, 0, 3, "FREQ=WEEKLY;INTERVAL=3", "Every 3 weeks"],
	["Every Tue", 0, 0, 2, "FREQ=WEEKLY;BYDAY=TU", "Every Tuesday"],
	// inside a sentence; the words after the phrase are not consumed
	[
		"Pay rent every 1st at 9:00",
		2,
		2,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=1",
		"Every month on the 1st",
	],
	["water plants daily please", 2, 2, 1, "FREQ=DAILY", "Every day"],
	[
		"review budget every 2 months with Sam",
		2,
		2,
		3,
		"FREQ=MONTHLY;INTERVAL=2",
		"Every 2 months",
	],
	// no-break space
	["pay\u{a0}every day", 1, 1, 2, "FREQ=DAILY", "Every day"],
	// "day" is left over
	[
		"every 2nd day",
		0,
		0,
		2,
		"FREQ=MONTHLY;BYMONTHDAY=2",
		"Every month on the 2nd",
	],
	// "every" before "daily" is no phrase; "daily" itself is
	["every daily", 1, 1, 1, "FREQ=DAILY", "Every day"],
];

// `matchAt` is the one index of the text where a later word does match.
const notRecognised: { text: string; matchAt?: number }[] = [
	{ text: "every" },
	{ text: "every weekend" },
	{ text: "every tues" },
	{ text: "every thurs" },
	{ text: "every other day" },
	{ text: "every 0 days" },
	{ text: "every 1 day" },
	{ text: "every 1 days" },
	{ text: "every 1000 days" },
	{ text: "every 02 days" },
	{ text: "every 2 day" },
	{ text: "every 32nd" },
	{ text: "every 0th" },
	{ text: "every 2st" },
	{ text: "every 1" },
	{ text: "every weekdays" },
	{ text: "every days" },
	{ text: "every 01st" },
	{ text: "every 00 days" },
	// fullwidth digit three
	{ text: "every \u{ff13} days" },
	// zero-width space: one word
	{ text: "every\u{200b}day" },
	{ text: "every 1e3 days" },
	{ text: "every 0x10 days" },
	{ text: "every +2 days" },
	{ text: "every -2 days" },
	{ text: "every 2.0 days" },
	{ text: "every 2e0 days" },
	// 1000-digit count and ordinal
	{ text: `every ${"9".repeat(1000)} days` },
	{ text: `every ${"1".repeat(1000)}th` },
	// Kelvin sign in place of k
	{ text: "wee\u{212a}ly" },
	// fullwidth m
	{ text: "every \u{ff4d}onday" },
	// Cyrillic a
	{ text: "every mond\u{430}y" },
	{ text: "daily," },
	{ text: "everyday" },
	{ text: "dailyx" },
	{ text: "every daily", matchAt: 1 },
];

type Occurrence = [rule: string, today: string, expected: string | null];

describe("quick add recurrence", () => {
	it.each(phrases)(
		"REQ-005 AC-21 recurrence phrases",
		(text, at, first, count, rule, ruleText) => {
			const value: Recurrence = { rule, text: ruleText };
			expect(matchRecurrence(splitWords(text), at), text).toEqual({
				first,
				count,
				value,
			});
		},
	);

	it.each(notRecognised)(
		"REQ-005 AC-21 recurrence negatives",
		({ text, matchAt }) => {
			const words = splitWords(text);
			for (let at = 0; at < words.length; at += 1) {
				if (at === matchAt) continue;
				expect(matchRecurrence(words, at), `${text} at ${at}`).toBeNull();
			}
			expect(
				matchRecurrence(words, words.length),
				"index past the end",
			).toBeNull();
			expect(matchRecurrence([], 0), "no words").toBeNull();
		},
	);

	it.each<Occurrence>([
		// every 1st
		["FREQ=MONTHLY;BYMONTHDAY=1", "2026-11-22", "2026-12-01"],
		["FREQ=MONTHLY;BYMONTHDAY=1", "2026-12-01", "2026-12-01"],
		// shorter months use their last day
		["FREQ=MONTHLY;BYMONTHDAY=31", "2027-02-01", "2027-02-28"],
		["FREQ=MONTHLY;BYMONTHDAY=29", "2028-02-10", "2028-02-29"],
		["FREQ=MONTHLY;BYMONTHDAY=29", "2027-02-10", "2027-02-28"],
		["FREQ=MONTHLY;BYMONTHDAY=31", "2026-04-30", "2026-04-30"],
		["FREQ=MONTHLY;BYMONTHDAY=30", "2026-01-31", "2026-02-28"],
		// every tuesday, on a Tuesday and on a Sunday
		["FREQ=WEEKLY;BYDAY=TU", "2026-11-24", "2026-11-24"],
		["FREQ=WEEKLY;BYDAY=TU", "2026-11-22", "2026-11-24"],
		// every weekday, on a Sunday, a Saturday and a Friday
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "2026-11-22", "2026-11-23"],
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "2026-11-28", "2026-11-30"],
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "2026-11-27", "2026-11-27"],
		// no BYDAY or BYMONTHDAY: today
		["FREQ=DAILY", "2026-11-22", "2026-11-22"],
		["FREQ=WEEKLY", "2026-11-22", "2026-11-22"],
		["FREQ=MONTHLY", "2026-11-22", "2026-11-22"],
		["FREQ=YEARLY", "2026-11-22", "2026-11-22"],
		["FREQ=DAILY;INTERVAL=2", "2026-11-22", "2026-11-22"],
		["FREQ=WEEKLY;INTERVAL=3", "2026-11-22", "2026-11-22"],
		["FREQ=MONTHLY;INTERVAL=99", "2026-11-22", "2026-11-22"],
		["FREQ=YEARLY;INTERVAL=999", "2026-11-22", "2026-11-22"],
		// century years: 2100 is not a leap year, 2000 is
		["FREQ=MONTHLY;BYMONTHDAY=29", "2100-02-10", "2100-02-28"],
		["FREQ=MONTHLY;BYMONTHDAY=29", "2000-02-10", "2000-02-29"],
		// year 0001: Date.UTC reads years 0-99 as 1900-1999
		["FREQ=WEEKLY;BYDAY=TU", "0001-01-01", "0001-01-02"],
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "0001-01-01", "0001-01-01"],
		["FREQ=MONTHLY;BYMONTHDAY=31", "0001-02-01", "0001-02-28"],
	])("REQ-005 first occurrence", (rule, today, expected) => {
		expect(firstOccurrence(rule, today), `${rule} on ${today}`).toBe(expected);
	});

	it.each<Occurrence>([
		["FREQ=YEARLY", "9999-06-01", "9999-06-01"],
		["FREQ=MONTHLY;BYMONTHDAY=31", "9999-12-31", "9999-12-31"],
		// 9999-12-31 is a Friday
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "9999-12-31", "9999-12-31"],
		["FREQ=MONTHLY;BYMONTHDAY=1", "9999-12-31", null],
		["FREQ=WEEKLY;BYDAY=SA", "9999-12-31", null],
		["FREQ=DAILY", "9999-12-31", "9999-12-31"],
		// today is not a date in 0001-01-01..9999-12-31
		["FREQ=DAILY", "2026-02-30", null],
		["FREQ=DAILY", "10000-01-01", null],
		["FREQ=DAILY", "0000-12-31", null],
		// a rule outside the pattern
		["FREQ=HOURLY", "9999-12-31", null],
	])("REQ-005 first occurrence near 9999-12-31", (rule, today, expected) => {
		expect(firstOccurrence(rule, today), `${rule} on ${today}`).toBe(expected);
	});

	it("REQ-005 recurrence rule pattern", () => {
		expect(RECURRENCE_RULE_PATTERN).toBe(
			"^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])|FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA|MO,TU,WE,TH,FR)|FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))$",
		);
		const pattern = new RegExp(RECURRENCE_RULE_PATTERN, "u");
		const ordinals = (
			"1st 2nd 3rd 4th 5th 6th 7th 8th 9th 10th " +
			"11th 12th 13th 14th 15th 16th 17th 18th 19th 20th " +
			"21st 22nd 23rd 24th 25th 26th 27th 28th 29th 30th 31st"
		).split(" ");
		const inputs = [
			"daily",
			"weekly",
			"monthly",
			"yearly",
			"every weekday",
			"every sunday",
			"every monday",
			"every tuesday",
			"every wednesday",
			"every thursday",
			"every friday",
			"every saturday",
			...ordinals.map((ordinal) => `every ${ordinal}`),
		];
		for (let n = 2; n <= 999; n += 1) {
			for (const unit of ["days", "weeks", "months", "years"]) {
				inputs.push(`every ${n} ${unit}`);
			}
		}
		expect(inputs).toHaveLength(4035);
		for (const input of inputs) {
			const rule = matchRecurrence(splitWords(input), 0)?.value.rule;
			expect(rule, input).toEqual(expect.stringMatching(pattern));
		}

		for (const [input, rule] of [
			["daily", "FREQ=DAILY"],
			["every weekday", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"],
			["every saturday", "FREQ=WEEKLY;BYDAY=SA"],
			["every 31st", "FREQ=MONTHLY;BYMONTHDAY=31"],
			["every 999 years", "FREQ=YEARLY;INTERVAL=999"],
		] as const) {
			expect(matchRecurrence(splitWords(input), 0)?.value.rule, input).toBe(
				rule,
			);
		}

		for (const rule of [
			"FREQ=DAILY;INTERVAL=1",
			"FREQ=DAILY;INTERVAL=1000",
			"FREQ=DAILY;INTERVAL=02",
			"FREQ=MONTHLY;BYMONTHDAY=0",
			"FREQ=MONTHLY;BYMONTHDAY=32",
			"FREQ=WEEKLY;BYDAY=MO,TU",
			"FREQ=DAILY;BYDAY=MO",
			"FREQ=WEEKLY;BYDAY=TU;INTERVAL=2",
			"freq=daily",
			"FREQ=DAILY;",
			" FREQ=DAILY",
			"FREQ=HOURLY",
			"FREQ=MONTHLY;BYMONTHDAY=01",
			"FREQ=WEEKLY;BYMONTHDAY=1",
			"FREQ=YEARLY;BYMONTHDAY=1",
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA",
			"FREQ=WEEKLY;BYDAY=FR,MO,TU,WE,TH",
			"FREQ=DAILY;INTERVAL=1e3",
			"FREQ=DAILY;INTERVAL=+2",
			"FREQ=DAILY;INTERVAL= 2",
			"FREQ=DAILY;INTERVAL=0x10",
			// fullwidth digit two
			"FREQ=DAILY;INTERVAL=\u{ff12}",
			"FREQ=DAILY\n",
			"",
		]) {
			const label = JSON.stringify(rule);
			expect(pattern.test(rule), label).toBe(false);
			expect(firstOccurrence(rule, "2026-11-22"), label).toBeNull();
		}
	});

	it("REQ-005 a 1000-word input matches recurrence in under 50 ms", () => {
		const matchAll = (words: ReturnType<typeof splitWords>) => {
			// The minimum of 5 runs filters scheduler and GC noise; a super-linear parser fails every run.
			let fastest = Number.POSITIVE_INFINITY;
			let found = 0;
			for (let run = 0; run < 5; run += 1) {
				const started = performance.now();
				let count = 0;
				for (let at = 0; at < words.length; at += 1) {
					if (matchRecurrence(words, at) !== null) count += 1;
				}
				fastest = Math.min(fastest, performance.now() - started);
				found = count;
			}
			return { found, elapsed: fastest };
		};
		const repeated = (cycle: string, times: number) =>
			splitWords(Array.from({ length: times }, () => cycle).join(" "));

		const everys = repeated("every", 1000);
		expect(everys).toHaveLength(1000);
		const starts = matchAll(everys);
		expect(starts.found).toBe(0);
		expect(starts.elapsed).toBeLessThan(50);

		const pairs = repeated("every 9", 500);
		expect(pairs).toHaveLength(1000);
		const unfinished = matchAll(pairs);
		expect(unfinished.found).toBe(0);
		expect(unfinished.elapsed).toBeLessThan(50);

		// 10 words
		const words = repeated(
			"pay every 3 weeks every tuesday x every 1st y",
			100,
		);
		expect(words).toHaveLength(1000);
		const mixed = matchAll(words);
		expect(mixed.found).toBe(300);
		expect(mixed.elapsed).toBeLessThan(50);

		// one 1000-digit word after "every"
		const long = splitWords(`every ${"9".repeat(1000)} days`);
		const unmatched = matchAll(long);
		expect(unmatched.found).toBe(0);
		expect(unmatched.elapsed).toBeLessThan(50);

		for (const rule of [
			`FREQ=WEEKLY;BYDAY=${"MO,".repeat(3000)}MO`,
			`FREQ=DAILY;INTERVAL=${"9".repeat(10000)}`,
		]) {
			// The minimum of 5 runs filters scheduler and GC noise; a super-linear parser fails every run.
			let fastest = Number.POSITIVE_INFINITY;
			let result: ReturnType<typeof firstOccurrence> | undefined;
			for (let run = 0; run < 5; run += 1) {
				const started = performance.now();
				result = firstOccurrence(rule, "2026-11-22");
				fastest = Math.min(fastest, performance.now() - started);
			}
			expect(result).toBeNull();
			expect(fastest).toBeLessThan(50);
		}
	});
});
