import { recurrenceText } from "@waw/api-contract/today";
import { describe, expect, it } from "vitest";
import {
	matchRecurrence,
	RECURRENCE_RULE_PATTERN,
} from "../src/quick-add/recurrence.js";
import { splitWords } from "../src/quick-add/words.js";

const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const UNITS = ["days", "weeks", "months", "years"];
const WEEKDAY_NAMES = [
	"sunday",
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
];
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const ORDINALS = [
	"1st",
	"2nd",
	"3rd",
	"4th",
	"5th",
	"6th",
	"7th",
	"8th",
	"9th",
	"10th",
	"11th",
	"12th",
	"13th",
	"14th",
	"15th",
	"16th",
	"17th",
	"18th",
	"19th",
	"20th",
	"21st",
	"22nd",
	"23rd",
	"24th",
	"25th",
	"26th",
	"27th",
	"28th",
	"29th",
	"30th",
	"31st",
];

function range(from: number, to: number): number[] {
	return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function inputPhrases(): string[] {
	const phrases = [
		"daily",
		"weekly",
		"monthly",
		"yearly",
		"every day",
		"every week",
		"every month",
		"every year",
		"every weekday",
	];
	for (const name of WEEKDAY_NAMES) {
		phrases.push(`every ${name}`, `every ${name.slice(0, 3)}`);
	}
	for (const ordinal of ORDINALS) {
		phrases.push(`every ${ordinal}`);
	}
	for (const count of range(2, 999)) {
		for (const unit of UNITS) {
			phrases.push(`every ${count} ${unit}`);
		}
	}
	return phrases;
}

function allowedRules(): string[] {
	const rules = FREQUENCIES.map((freq) => `FREQ=${freq}`);
	for (const freq of FREQUENCIES) {
		for (const count of range(2, 999)) {
			rules.push(`FREQ=${freq};INTERVAL=${count}`);
		}
	}
	for (const code of WEEKDAY_CODES) {
		rules.push(`FREQ=WEEKLY;BYDAY=${code}`);
	}
	rules.push("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
	for (const day of range(1, 31)) {
		rules.push(`FREQ=MONTHLY;BYMONTHDAY=${day}`);
	}
	return rules;
}

describe("quick add recurrence wording", () => {
	it("REQ-005 the client's recurrenceText matches the server's text for every recurrence rule", () => {
		const expected = allowedRules();
		const pattern = new RegExp(RECURRENCE_RULE_PATTERN, "u");
		expect(expected.filter((rule) => !pattern.test(rule))).toEqual([]);

		const problems: string[] = [];
		const parsed = new Set<string>();
		for (const phrase of inputPhrases()) {
			const value = matchRecurrence(splitWords(phrase), 0)?.value;
			if (value === undefined) {
				problems.push(`${phrase}: no match`);
				continue;
			}
			parsed.add(value.rule);
			const client = recurrenceText(value.rule);
			if (client !== value.text) {
				problems.push(
					`${phrase}: server ${JSON.stringify(value.text)} client ${JSON.stringify(client)}`,
				);
			}
		}

		expect(problems).toEqual([]);
		expect([...parsed].sort()).toEqual([...expected].sort());
	});
});
