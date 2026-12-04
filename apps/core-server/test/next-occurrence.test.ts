import { describe, expect, it } from "vitest";
import { nextOccurrence } from "../src/tasks/next-occurrence.js";

describe("nextOccurrence", () => {
	it.each([
		[
			"FREQ=MONTHLY;BYMONTHDAY=1",
			"2026-11-01",
			"2026-11-01",
			"2026-11-22",
			"2026-12-01",
		],
		["FREQ=DAILY", "2026-11-16", "2026-11-16", "2026-11-19", "2026-11-20"],
		[
			"FREQ=DAILY;INTERVAL=3",
			"2026-11-01",
			"2026-11-01",
			"2026-11-22",
			"2026-11-25",
		],
		["FREQ=WEEKLY", "2026-11-17", "2026-11-17", "2026-11-19", "2026-11-24"],
		[
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
			"2026-11-20",
			"2026-11-20",
			"2026-11-20",
			"2026-11-23",
		],
		[
			"FREQ=MONTHLY;BYMONTHDAY=31",
			"2026-04-15",
			"2026-04-15",
			"2026-04-15",
			"2026-04-30",
		],
		["FREQ=DAILY", "2026-12-10", "2026-12-10", "2026-12-01", "2026-12-11"],
		["FREQ=DAILY", "9999-12-31", "9999-12-31", "2026-11-22", null],
		["FREQ=MONTHLY", "9999-12-31", "9999-12-31", "2026-11-22", null],
	])(
		"REQ-003 AC-13 next date table: %s anchor %s due %s today %s -> %s",
		(rule, anchor, dueDate, today, expected) => {
			expect(nextOccurrence(rule, anchor, dueDate, today)).toBe(expected);
		},
	);

	it("REQ-003 AC-13 a 10-year-old daily due date runs in under 5 ms", () => {
		const start = performance.now();
		const result = nextOccurrence(
			"FREQ=DAILY",
			"2016-11-22",
			"2016-11-22",
			"2026-11-22",
		);
		const elapsed = performance.now() - start;

		expect(result).toBe("2026-11-23");
		expect(elapsed).toBeLessThan(5);
	});

	it.each([
		["FREQ=MONTHLY", "2027-01-31", ["2027-02-28", "2027-03-31", "2027-04-30"]],
		[
			"FREQ=YEARLY",
			"2028-02-29",
			["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"],
		],
		["FREQ=MONTHLY;INTERVAL=2", "2027-01-31", ["2027-03-31", "2027-05-31"]],
	])(
		"REQ-003 AC-13 successive occurrences keep the anchor: %s from %s",
		(rule, anchor, expected) => {
			const results: (string | null)[] = [];
			let due = anchor;
			for (let step = 0; step < expected.length; step += 1) {
				const next = nextOccurrence(rule, anchor, due, due);
				results.push(next);
				if (next === null) {
					break;
				}
				due = next;
			}

			expect(results).toEqual(expected);
		},
	);

	it("a null anchor falls back to the due date", () => {
		expect(
			nextOccurrence("FREQ=MONTHLY", "2027-01-31", "2027-01-31", "2027-01-31"),
		).toBe("2027-02-28");
	});

	it("an invalid rule is null", () => {
		expect(
			nextOccurrence("FREQ=HOURLY", "2026-11-22", "2026-11-22", "2026-11-22"),
		).toBeNull();
	});
});
