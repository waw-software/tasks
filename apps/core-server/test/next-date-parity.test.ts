import { nextDueDate } from "@waw/api-contract/today";
import { describe, expect, it } from "vitest";
import { RECURRENCE_RULE_PATTERN } from "../src/quick-add/recurrence.js";
import { nextOccurrence } from "../src/tasks/next-occurrence.js";

const DAY_MS = 86_400_000;
const MIN_DATE = "0001-01-01";
const MAX_DATE = "9999-12-31";

const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const MONTH_DAYS = [1, 15, 28, 29, 30, 31];

const RULES = [
	...FREQUENCIES.flatMap((freq) => [
		`FREQ=${freq}`,
		`FREQ=${freq};INTERVAL=2`,
		`FREQ=${freq};INTERVAL=3`,
	]),
	...WEEKDAYS.map((day) => `FREQ=WEEKLY;BYDAY=${day}`),
	"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
	...MONTH_DAYS.map((day) => `FREQ=MONTHLY;BYMONTHDAY=${day}`),
];

const DUE_DATES = [
	"2026-01-31",
	"2026-02-28",
	"2028-02-29",
	"2026-11-22",
	"2026-12-31",
	"9999-12-30",
];

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function shift(date: string, days: number): string {
	const moment = new Date(0);
	moment.setUTCFullYear(
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)) - 1,
		Number(date.slice(8, 10)),
	);
	const shifted = new Date(moment.getTime() + days * DAY_MS);
	const text = [
		String(shifted.getUTCFullYear()).padStart(4, "0"),
		String(shifted.getUTCMonth() + 1).padStart(2, "0"),
		String(shifted.getUTCDate()).padStart(2, "0"),
	].join("-");
	if (text < MIN_DATE) {
		return MIN_DATE;
	}
	return text > MAX_DATE ? MAX_DATE : text;
}

describe("client and server next date", () => {
	it("REQ-003 client nextDueDate equals the server nextOccurrence with the due date as anchor", () => {
		const pattern = new RegExp(RECURRENCE_RULE_PATTERN, "u");
		for (const rule of RULES) {
			expect(pattern.test(rule), rule).toBe(true);
		}
		for (const rule of RULES) {
			for (const due of DUE_DATES) {
				for (const today of [due, shift(due, -10), shift(due, 45)]) {
					expect(nextDueDate(rule, due, today), `${rule} ${due} ${today}`).toBe(
						nextOccurrence(rule, due, due, today),
					);
				}
			}
		}
	});
});
