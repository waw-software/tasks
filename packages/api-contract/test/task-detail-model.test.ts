import { describe, expect, it, vi } from "vitest";
import type {
	LabelCountView,
	TaskDetailView,
} from "../src/task-detail-client.js";
import {
	type CustomRepeat,
	customRule,
	deleteConfirm,
	dueText,
	labelPickerRows,
	monthGrid,
	nextDueDate,
	nextOccurrenceLine,
	parseCustom,
	priorityText,
	repeatFooter,
	repeatOptions,
	subtasksHeader,
} from "../src/task-detail-model.js";
import type { TaskView } from "../src/today-client.js";

// Copied literally from RECURRENCE_RULE_PATTERN in packages/api-contract/src/tasks.ts:21-22
// (the server's grammar); tasks.ts needs TypeBox, so it is not imported here.
const SERVER_RULE =
	/^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])|FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA|MO,TU,WE,TH,FR)|FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))$/;

const TODAY = "2026-11-22";

function detail(extra: Partial<TaskDetailView> = {}): TaskDetailView {
	return {
		id: "t1",
		title: "Pay rent",
		description: null,
		priority: 1,
		dueDate: "2026-11-01",
		dueTime: "09:00",
		recurrence: null,
		parentId: null,
		labels: [],
		subtasks: { done: 0, total: 0 },
		completedAt: null,
		createdAt: "2026-10-01T09:00:00.000Z",
		subtaskItems: [],
		nextDueDate: null,
		project: null,
		sectionId: null,
		section: null,
		...extra,
	};
}

function nextTask(dueDate: string): TaskView {
	return {
		id: "t2",
		title: "Pay rent",
		priority: 1,
		dueDate,
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		completedAt: null,
		createdAt: "2026-11-02T09:00:00.000Z",
	};
}

describe("dueText", () => {
	it("dueText table: recurring with time, every subset rule, today, tomorrow, past, other year, no date", () => {
		const rows = [
			[
				"2026-12-01",
				"09:00",
				"FREQ=MONTHLY;BYMONTHDAY=1",
				TODAY,
				"Every month on the 1st, 09:00",
			],
			[
				"2026-12-01",
				null,
				"FREQ=MONTHLY;BYMONTHDAY=1",
				TODAY,
				"Every month on the 1st",
			],
			["2026-11-22", "07:30", "FREQ=DAILY", TODAY, "Every day, 07:30"],
			["2026-11-22", null, "FREQ=WEEKLY", TODAY, "Every week"],
			["2026-11-22", null, "FREQ=WEEKLY;BYDAY=SU", TODAY, "Every Sunday"],
			[
				"2026-11-23",
				null,
				"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
				TODAY,
				"Every weekday",
			],
			["2026-11-22", null, "FREQ=MONTHLY", TODAY, "Every month"],
			[
				"2026-11-22",
				null,
				"FREQ=MONTHLY;BYMONTHDAY=22",
				TODAY,
				"Every month on the 22nd",
			],
			["2026-11-22", null, "FREQ=YEARLY", TODAY, "Every year"],
			["2026-11-22", null, "FREQ=DAILY;INTERVAL=3", TODAY, "Every 3 days"],
			["2026-11-22", null, "FREQ=WEEKLY;INTERVAL=2", TODAY, "Every 2 weeks"],
			["2026-11-22", null, "FREQ=MONTHLY;INTERVAL=6", TODAY, "Every 6 months"],
			["2026-11-22", null, "FREQ=YEARLY;INTERVAL=2", TODAY, "Every 2 years"],
			["2026-11-22", null, "FREQ=HOURLY", TODAY, "Today"],
			["2026-11-22", "10:00", null, TODAY, "Today, 10:00"],
			["2026-11-22", null, null, TODAY, "Today"],
			["2026-11-23", "10:00", null, TODAY, "Tomorrow, 10:00"],
			["2026-11-23", null, null, TODAY, "Tomorrow"],
			["2027-01-01", null, null, "2026-12-31", "Tomorrow"],
			["2026-11-21", null, null, TODAY, "Sat 21 Nov"],
			["2026-12-01", null, null, TODAY, "Tue 1 Dec"],
			["2026-12-01", "09:00", null, TODAY, "Tue 1 Dec, 09:00"],
			["2027-01-01", null, null, TODAY, "Fri 1 Jan 2027"],
			["2025-12-04", "18:00", null, TODAY, "Thu 4 Dec 2025, 18:00"],
			[null, null, null, TODAY, "No date"],
			[null, null, "FREQ=DAILY", TODAY, "No date"],
		] as const;
		for (const [dueDate, dueTime, recurrence, today, expected] of rows) {
			expect(
				dueText({ dueDate, dueTime, recurrence }, today),
				`${dueDate} ${dueTime} ${recurrence} on ${today}`,
			).toBe(expected);
		}
	});
});

describe("priorityText", () => {
	it("priorityText gives Priority 1 to Priority 4", () => {
		expect(priorityText(1)).toBe("Priority 1");
		expect(priorityText(2)).toBe("Priority 2");
		expect(priorityText(3)).toBe("Priority 3");
		expect(priorityText(4)).toBe("Priority 4");
	});
});

describe("repeatFooter", () => {
	it("REQ-003 AC-13 repeatFooter: open monthly → 'Repeats monthly · next on Tue 1 Dec'; completed with next → 'Next on Tue 1 Dec'", () => {
		const rule = "FREQ=MONTHLY;BYMONTHDAY=1";
		expect(
			repeatFooter(
				detail({ recurrence: rule, nextDueDate: "2026-12-01" }),
				TODAY,
			),
		).toBe("Repeats monthly · next on Tue 1 Dec");
		expect(
			repeatFooter(
				detail({
					recurrence: rule,
					completedAt: "2026-11-22T08:00:00.000Z",
				}),
				TODAY,
				nextTask("2026-12-01"),
			),
		).toBe("Next on Tue 1 Dec");
	});

	it("repeatFooter words, other years and null cases", () => {
		const monthly = "FREQ=MONTHLY;BYMONTHDAY=1";
		const done = "2026-11-22T08:00:00.000Z";
		expect(
			repeatFooter(
				detail({ recurrence: monthly, completedAt: done }),
				"2026-12-20",
				nextTask("2027-01-01"),
			),
		).toBe("Next on Fri 1 Jan 2027");
		expect(
			repeatFooter(
				detail({ recurrence: monthly, completedAt: done }),
				TODAY,
				null,
			),
		).toBeNull();
		expect(
			repeatFooter(detail({ recurrence: monthly, completedAt: done }), TODAY),
		).toBeNull();
		expect(
			repeatFooter(
				detail({ recurrence: null, completedAt: done }),
				TODAY,
				null,
			),
		).toBeNull();
		expect(repeatFooter(detail({ recurrence: null }), TODAY)).toBeNull();

		const rows = [
			["FREQ=DAILY", "2026-11-23", TODAY, "Repeats daily · next on Mon 23 Nov"],
			[
				"FREQ=WEEKLY",
				"2026-11-29",
				TODAY,
				"Repeats weekly · next on Sun 29 Nov",
			],
			[
				"FREQ=WEEKLY;BYDAY=SU",
				"2026-11-29",
				TODAY,
				"Repeats weekly · next on Sun 29 Nov",
			],
			[
				"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
				"2026-11-23",
				TODAY,
				"Repeats every weekday · next on Mon 23 Nov",
			],
			[
				"FREQ=MONTHLY",
				"2026-12-01",
				TODAY,
				"Repeats monthly · next on Tue 1 Dec",
			],
			[
				"FREQ=YEARLY",
				"2027-11-01",
				TODAY,
				"Repeats yearly · next on Mon 1 Nov 2027",
			],
			[
				"FREQ=DAILY;INTERVAL=2",
				"2026-11-24",
				TODAY,
				"Repeats every 2 days · next on Tue 24 Nov",
			],
			[
				"FREQ=WEEKLY;INTERVAL=2",
				"2026-11-29",
				TODAY,
				"Repeats every 2 weeks · next on Sun 29 Nov",
			],
			[
				"FREQ=MONTHLY;INTERVAL=3",
				"2027-02-01",
				TODAY,
				"Repeats every 3 months · next on Mon 1 Feb 2027",
			],
			[
				"FREQ=YEARLY;INTERVAL=2",
				"2028-11-01",
				TODAY,
				"Repeats every 2 years · next on Wed 1 Nov 2028",
			],
			[
				monthly,
				"2027-01-01",
				"2026-12-20",
				"Repeats monthly · next on Fri 1 Jan 2027",
			],
			[monthly, null, TODAY, "Repeats monthly"],
			["FREQ=HOURLY", "2026-12-01", TODAY, null],
		] as const;
		for (const [recurrence, nextDueDate, today, expected] of rows) {
			expect(
				repeatFooter(detail({ recurrence, nextDueDate }), today),
				`${recurrence} next ${nextDueDate} on ${today}`,
			).toBe(expected);
		}
	});
});

describe("subtasksHeader", () => {
	it("REQ-002 AC-08 subtasksHeader 1 of 3", () => {
		expect(subtasksHeader(1, 3)).toBe("SUBTASKS · 1 OF 3");
	});

	it("subtasksHeader table: none, 0 of 2, 2 of 2", () => {
		for (const [done, total, expected] of [
			[0, 0, "SUBTASKS"],
			[0, 2, "SUBTASKS · 0 OF 2"],
			[2, 2, "SUBTASKS · 2 OF 2"],
		] as const) {
			expect(subtasksHeader(done, total), `${done} of ${total}`).toBe(expected);
		}
	});
});

describe("deleteConfirm", () => {
	it("deleteConfirm 0/1/3", () => {
		expect(deleteConfirm("Pay rent", 0)).toStrictEqual({
			title: "Delete “Pay rent”?",
			body: null,
		});
		expect(deleteConfirm("Pay rent", 1)).toStrictEqual({
			title: "Delete “Pay rent”?",
			body: "Its 1 subtask is deleted with it.",
		});
		expect(deleteConfirm("Pay rent", 3)).toStrictEqual({
			title: "Delete “Pay rent”?",
			body: "Its 3 subtasks are deleted with it.",
		});
	});
});

describe("repeatOptions", () => {
	it("repeatOptions for Sun 2026-11-22: Every week on Sunday, Every month on the 22nd", () => {
		expect(repeatOptions("2026-11-22")).toStrictEqual([
			{ label: "Never", rule: null },
			{ label: "Every day", rule: "FREQ=DAILY" },
			{ label: "Every week on Sunday", rule: "FREQ=WEEKLY;BYDAY=SU" },
			{
				label: "Every month on the 22nd",
				rule: "FREQ=MONTHLY;BYMONTHDAY=22",
			},
			{ label: "Custom", rule: "custom" },
		]);
	});

	const DATES = [
		[
			"2026-11-01",
			"Every week on Sunday",
			"FREQ=WEEKLY;BYDAY=SU",
			"Every month on the 1st",
			"FREQ=MONTHLY;BYMONTHDAY=1",
		],
		[
			"2026-12-02",
			"Every week on Wednesday",
			"FREQ=WEEKLY;BYDAY=WE",
			"Every month on the 2nd",
			"FREQ=MONTHLY;BYMONTHDAY=2",
		],
		[
			"2026-12-03",
			"Every week on Thursday",
			"FREQ=WEEKLY;BYDAY=TH",
			"Every month on the 3rd",
			"FREQ=MONTHLY;BYMONTHDAY=3",
		],
		[
			"2026-12-11",
			"Every week on Friday",
			"FREQ=WEEKLY;BYDAY=FR",
			"Every month on the 11th",
			"FREQ=MONTHLY;BYMONTHDAY=11",
		],
		[
			"2026-12-12",
			"Every week on Saturday",
			"FREQ=WEEKLY;BYDAY=SA",
			"Every month on the 12th",
			"FREQ=MONTHLY;BYMONTHDAY=12",
		],
		[
			"2026-12-13",
			"Every week on Sunday",
			"FREQ=WEEKLY;BYDAY=SU",
			"Every month on the 13th",
			"FREQ=MONTHLY;BYMONTHDAY=13",
		],
		[
			"2026-12-21",
			"Every week on Monday",
			"FREQ=WEEKLY;BYDAY=MO",
			"Every month on the 21st",
			"FREQ=MONTHLY;BYMONTHDAY=21",
		],
		[
			"2026-11-24",
			"Every week on Tuesday",
			"FREQ=WEEKLY;BYDAY=TU",
			"Every month on the 24th",
			"FREQ=MONTHLY;BYMONTHDAY=24",
		],
		[
			"2026-12-23",
			"Every week on Wednesday",
			"FREQ=WEEKLY;BYDAY=WE",
			"Every month on the 23rd",
			"FREQ=MONTHLY;BYMONTHDAY=23",
		],
		[
			"2026-12-31",
			"Every week on Thursday",
			"FREQ=WEEKLY;BYDAY=TH",
			"Every month on the 31st",
			"FREQ=MONTHLY;BYMONTHDAY=31",
		],
	] as const;

	it("repeatOptions ordinals and weekdays", () => {
		for (const [date, weekLabel, weekRule, monthLabel, monthRule] of DATES) {
			const options = repeatOptions(date);
			expect(options, date).toHaveLength(5);
			expect(options[2], `${date} weekly`).toStrictEqual({
				label: weekLabel,
				rule: weekRule,
			});
			expect(options[3], `${date} monthly`).toStrictEqual({
				label: monthLabel,
				rule: monthRule,
			});
		}
	});

	it("every generated rule matches the server grammar", () => {
		for (const [date] of DATES) {
			for (const option of repeatOptions(date)) {
				if (option.rule === null || option.rule === "custom") continue;
				expect(option.rule, `${date} ${option.label}`).toMatch(SERVER_RULE);
			}
		}
	});
});

describe("customRule and parseCustom", () => {
	const ROUND_TRIP: [CustomRepeat, string][] = [
		[{ n: 1, unit: "days" }, "FREQ=DAILY"],
		[{ n: 1, unit: "weeks" }, "FREQ=WEEKLY"],
		[{ n: 1, unit: "months" }, "FREQ=MONTHLY"],
		[{ n: 1, unit: "years" }, "FREQ=YEARLY"],
		[{ n: 3, unit: "days" }, "FREQ=DAILY;INTERVAL=3"],
		[{ n: 2, unit: "weeks" }, "FREQ=WEEKLY;INTERVAL=2"],
		[{ n: 6, unit: "months" }, "FREQ=MONTHLY;INTERVAL=6"],
		[{ n: 2, unit: "years" }, "FREQ=YEARLY;INTERVAL=2"],
		[{ n: 10, unit: "days" }, "FREQ=DAILY;INTERVAL=10"],
		[{ n: 999, unit: "days" }, "FREQ=DAILY;INTERVAL=999"],
		[{ n: 1, unit: "weeks", weekday: "MO" }, "FREQ=WEEKLY;BYDAY=MO"],
		[{ n: 1, unit: "weeks", weekday: "TU" }, "FREQ=WEEKLY;BYDAY=TU"],
		[{ n: 1, unit: "weeks", weekday: "WE" }, "FREQ=WEEKLY;BYDAY=WE"],
		[{ n: 1, unit: "weeks", weekday: "TH" }, "FREQ=WEEKLY;BYDAY=TH"],
		[{ n: 1, unit: "weeks", weekday: "FR" }, "FREQ=WEEKLY;BYDAY=FR"],
		[{ n: 1, unit: "weeks", weekday: "SA" }, "FREQ=WEEKLY;BYDAY=SA"],
		[{ n: 1, unit: "weeks", weekday: "SU" }, "FREQ=WEEKLY;BYDAY=SU"],
		[
			{ n: 1, unit: "weeks", weekday: "weekdays" },
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
		],
		[{ n: 1, unit: "months", monthDay: 1 }, "FREQ=MONTHLY;BYMONTHDAY=1"],
		[{ n: 1, unit: "months", monthDay: 22 }, "FREQ=MONTHLY;BYMONTHDAY=22"],
		[{ n: 1, unit: "months", monthDay: 31 }, "FREQ=MONTHLY;BYMONTHDAY=31"],
	];

	it("customRule ↔ parseCustom round trip over every subset shape", () => {
		for (const [custom, rule] of ROUND_TRIP) {
			expect(customRule(custom), rule).toBe(rule);
			expect(rule).toMatch(SERVER_RULE);
			expect(parseCustom(rule), rule).toStrictEqual(custom);
		}
	});

	it("n > 1 with a weekday gives null", () => {
		expect(customRule({ n: 2, unit: "weeks", weekday: "MO" })).toBeNull();
		const rows: CustomRepeat[] = [
			{ n: 2, unit: "weeks", weekday: "weekdays" },
			{ n: 2, unit: "months", monthDay: 15 },
			{ n: 0, unit: "days" },
			{ n: -1, unit: "days" },
			{ n: 1000, unit: "days" },
			{ n: 1.5, unit: "days" },
			{ n: Number.NaN, unit: "days" },
			{ n: 1, unit: "days", weekday: "MO" },
			{ n: 1, unit: "months", weekday: "MO" },
			{ n: 1, unit: "years", weekday: "weekdays" },
			{ n: 1, unit: "weeks", monthDay: 3 },
			{ n: 1, unit: "years", monthDay: 3 },
			{ n: 1, unit: "months", monthDay: 0 },
			{ n: 1, unit: "months", monthDay: 32 },
			{ n: 1, unit: "months", monthDay: 1.5 },
			{ n: 1, unit: "weeks", weekday: "MO", monthDay: 3 },
		];
		for (const custom of rows) {
			expect(customRule(custom), JSON.stringify(custom)).toBeNull();
		}
	});

	it("parseCustom outside the subset gives null", () => {
		for (const rule of [
			"",
			"FREQ=HOURLY",
			"FREQ=DAILY;INTERVAL=1",
			"FREQ=DAILY;INTERVAL=1000",
			"FREQ=DAILY;INTERVAL=02",
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
			"FREQ=WEEKLY;BYDAY=MO,WE",
			"FREQ=WEEKLY;BYDAY=TU,MO,WE,TH,FR",
			"FREQ=MONTHLY;BYMONTHDAY=0",
			"FREQ=MONTHLY;BYMONTHDAY=32",
			"FREQ=MONTHLY;BYMONTHDAY=01",
			"FREQ=YEARLY;BYMONTH=1",
			"freq=daily",
			" FREQ=DAILY",
			"custom",
		]) {
			expect(parseCustom(rule), JSON.stringify(rule)).toBeNull();
		}
	});
});

describe("monthGrid", () => {
	const N = null;

	it("monthGrid 2026-11 starts with six nulls then 1 on Sunday", () => {
		expect(monthGrid("2026-11")).toStrictEqual([
			[N, N, N, N, N, N, "2026-11-01"],
			[
				"2026-11-02",
				"2026-11-03",
				"2026-11-04",
				"2026-11-05",
				"2026-11-06",
				"2026-11-07",
				"2026-11-08",
			],
			[
				"2026-11-09",
				"2026-11-10",
				"2026-11-11",
				"2026-11-12",
				"2026-11-13",
				"2026-11-14",
				"2026-11-15",
			],
			[
				"2026-11-16",
				"2026-11-17",
				"2026-11-18",
				"2026-11-19",
				"2026-11-20",
				"2026-11-21",
				"2026-11-22",
			],
			[
				"2026-11-23",
				"2026-11-24",
				"2026-11-25",
				"2026-11-26",
				"2026-11-27",
				"2026-11-28",
				"2026-11-29",
			],
			["2026-11-30", N, N, N, N, N, N],
		]);
	});

	it("monthGrid 2028-02 has 29 days", () => {
		const grid = monthGrid("2028-02");
		expect(grid).toStrictEqual([
			[
				N,
				"2028-02-01",
				"2028-02-02",
				"2028-02-03",
				"2028-02-04",
				"2028-02-05",
				"2028-02-06",
			],
			[
				"2028-02-07",
				"2028-02-08",
				"2028-02-09",
				"2028-02-10",
				"2028-02-11",
				"2028-02-12",
				"2028-02-13",
			],
			[
				"2028-02-14",
				"2028-02-15",
				"2028-02-16",
				"2028-02-17",
				"2028-02-18",
				"2028-02-19",
				"2028-02-20",
			],
			[
				"2028-02-21",
				"2028-02-22",
				"2028-02-23",
				"2028-02-24",
				"2028-02-25",
				"2028-02-26",
				"2028-02-27",
			],
			["2028-02-28", "2028-02-29", N, N, N, N, N],
		]);
		expect(grid.flat().filter((cell) => cell !== null)).toHaveLength(29);
	});

	it("monthGrid 2027-02 starts on Monday: four weeks, no null", () => {
		expect(monthGrid("2027-02")).toStrictEqual([
			[
				"2027-02-01",
				"2027-02-02",
				"2027-02-03",
				"2027-02-04",
				"2027-02-05",
				"2027-02-06",
				"2027-02-07",
			],
			[
				"2027-02-08",
				"2027-02-09",
				"2027-02-10",
				"2027-02-11",
				"2027-02-12",
				"2027-02-13",
				"2027-02-14",
			],
			[
				"2027-02-15",
				"2027-02-16",
				"2027-02-17",
				"2027-02-18",
				"2027-02-19",
				"2027-02-20",
				"2027-02-21",
			],
			[
				"2027-02-22",
				"2027-02-23",
				"2027-02-24",
				"2027-02-25",
				"2027-02-26",
				"2027-02-27",
				"2027-02-28",
			],
		]);
	});

	it("monthGrid 2026-06 and 2026-12 full grids", () => {
		expect(monthGrid("2026-06")).toStrictEqual([
			[
				"2026-06-01",
				"2026-06-02",
				"2026-06-03",
				"2026-06-04",
				"2026-06-05",
				"2026-06-06",
				"2026-06-07",
			],
			[
				"2026-06-08",
				"2026-06-09",
				"2026-06-10",
				"2026-06-11",
				"2026-06-12",
				"2026-06-13",
				"2026-06-14",
			],
			[
				"2026-06-15",
				"2026-06-16",
				"2026-06-17",
				"2026-06-18",
				"2026-06-19",
				"2026-06-20",
				"2026-06-21",
			],
			[
				"2026-06-22",
				"2026-06-23",
				"2026-06-24",
				"2026-06-25",
				"2026-06-26",
				"2026-06-27",
				"2026-06-28",
			],
			["2026-06-29", "2026-06-30", N, N, N, N, N],
		]);
		expect(monthGrid("2026-12")).toStrictEqual([
			[
				N,
				"2026-12-01",
				"2026-12-02",
				"2026-12-03",
				"2026-12-04",
				"2026-12-05",
				"2026-12-06",
			],
			[
				"2026-12-07",
				"2026-12-08",
				"2026-12-09",
				"2026-12-10",
				"2026-12-11",
				"2026-12-12",
				"2026-12-13",
			],
			[
				"2026-12-14",
				"2026-12-15",
				"2026-12-16",
				"2026-12-17",
				"2026-12-18",
				"2026-12-19",
				"2026-12-20",
			],
			[
				"2026-12-21",
				"2026-12-22",
				"2026-12-23",
				"2026-12-24",
				"2026-12-25",
				"2026-12-26",
				"2026-12-27",
			],
			["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", N, N, N],
		]);
	});

	it("every week has 7 cells", () => {
		for (const month of [
			"2026-11",
			"2028-02",
			"2027-02",
			"2026-06",
			"2026-12",
		]) {
			for (const week of monthGrid(month)) {
				expect(week, month).toHaveLength(7);
			}
		}
	});
});

describe("nextOccurrenceLine", () => {
	it("nextOccurrenceLine with time, without time, other year, tomorrow", () => {
		expect(nextOccurrenceLine("2026-12-01", "09:00", "2026-11-22")).toBe(
			"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
		);
		expect(nextOccurrenceLine("2026-12-01", null, "2026-11-22")).toBe(
			"Next one appears after you complete this one: Tue 1 Dec.",
		);
		expect(nextOccurrenceLine("2027-01-01", "09:00", "2026-12-20")).toBe(
			"Next one appears after you complete this one: Fri 1 Jan 2027, 09:00.",
		);
		expect(nextOccurrenceLine("2026-11-23", null, "2026-11-22")).toBe(
			"Next one appears after you complete this one: Mon 23 Nov.",
		);
	});
});

describe("nextDueDate", () => {
	it("REQ-003 nextDueDate: monthly on the 1st due 2026-11-01, today 2026-11-22 gives 2026-12-01", () => {
		expect(nextDueDate("FREQ=MONTHLY;BYMONTHDAY=1", "2026-11-01", TODAY)).toBe(
			"2026-12-01",
		);
	});

	it.each([
		["FREQ=DAILY", "2026-11-22", "2026-11-22", "2026-11-23"],
		["FREQ=WEEKLY;INTERVAL=2", "2026-11-22", "2026-11-22", "2026-12-06"],
		[
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
			"2026-11-27",
			"2026-11-22",
			"2026-11-30",
		],
		["FREQ=WEEKLY;BYDAY=MO", "2026-11-02", "2026-11-22", "2026-11-23"],
		["FREQ=MONTHLY", "2026-01-31", "2026-01-31", "2026-02-28"],
		["FREQ=YEARLY", "2028-02-29", "2028-02-29", "2029-02-28"],
		["FREQ=DAILY;INTERVAL=3", "2026-11-01", "2026-11-22", "2026-11-25"],
	])(
		"nextDueDate table: %s due %s today %s gives %s",
		(rule, due, today, expected) => {
			expect(nextDueDate(rule, due, today)).toBe(expected);
		},
	);

	it("nextDueDate gives null for a rule outside the subset, a bad date, and past 9999-12-31", () => {
		expect(nextDueDate("FREQ=HOURLY", "2026-11-22", TODAY)).toBeNull();
		expect(nextDueDate("FREQ=DAILY", "2026-02-30", TODAY)).toBeNull();
		expect(nextDueDate("FREQ=DAILY", "9999-12-31", "9999-12-31")).toBeNull();
	});
});

describe("labelPickerRows", () => {
	const labels: LabelCountView[] = [
		{ id: "l1", name: "calls", color: "blue", openTasks: 3 },
		{ id: "l2", name: "errands", color: "violet", openTasks: 4 },
		{ id: "l3", name: "money", color: "green", openTasks: 6 },
		{ id: "l4", name: "waiting", color: "amber", openTasks: 2 },
	];
	const names = (count: number): string[] =>
		Array.from({ length: count }, (_, index) => `n${index}`);

	function pairs(result: ReturnType<typeof labelPickerRows>) {
		return result.rows.map((row) => [row.label.name, row.checked]);
	}

	const ALL_UNCHECKED = [
		["calls", false],
		["errands", false],
		["money", false],
		["waiting", false],
	];
	const ALL_MONEY = [
		["calls", false],
		["errands", false],
		["money", true],
		["waiting", false],
	];

	it("labelPickerRows: create for an unmatched valid name, none for 'Money' when 'money' exists, none for 'a b', full at 20", () => {
		expect(labelPickerRows(labels, [], "rent").create).toBe("rent");
		expect(labelPickerRows(labels, [], "Money").create).toBeNull();
		expect(labelPickerRows(labels, [], "a b").create).toBeNull();
		expect(labelPickerRows(labels, names(20), "").full).toBe(true);
		expect(labelPickerRows(labels, names(19), "").full).toBe(false);
	});

	it("labelPickerRows table", () => {
		const twenty = ["money", ...names(19)];
		const withCaseDup = [...names(18), "Dup", "dup"];
		const rows: [
			string,
			string[],
			string,
			unknown[],
			string | null,
			boolean,
		][] = [
			["money checked", ["money"], "", ALL_MONEY, null, false],
			["blank query", ["money"], "  ", ALL_MONEY, null, false],
			["substring al", [], "al", [["calls", false]], "al", false],
			["MON", [], "MON", [["money", false]], "MON", false],
			[
				"Money selected, mon",
				["Money"],
				"mon",
				[["money", true]],
				"mon",
				false,
			],
			["Money exists", [], "Money", [["money", false]], null, false],
			[" money ", [], " money ", [["money", false]], null, false],
			["@mon", [], "@mon", [["money", false]], "mon", false],
			["rent", [], "rent", [], "rent", false],
			["Bills_2026-q1", [], "Bills_2026-q1", [], "Bills_2026-q1", false],
			["a b", [], "a b", [], null, false],
			["65 chars", [], "x".repeat(65), [], null, false],
			["64 chars", [], "x".repeat(64), [], "x".repeat(64), false],
			["rent selected", ["rent"], "Rent", [], null, false],
			["20 names", twenty, "", ALL_MONEY, null, true],
			[
				"19 names",
				twenty.slice(0, 19),
				"",
				ALL_UNCHECKED.map(([name]) => [name, name === "money"]),
				null,
				false,
			],
			["20 entries, 19 keys", withCaseDup, "", ALL_UNCHECKED, null, false],
			["20 names, rent", twenty, "rent", [], "rent", true],
		];
		for (const [message, selected, query, expectedRows, create, full] of rows) {
			const result = labelPickerRows(labels, selected, query);
			expect(pairs(result), message).toStrictEqual(expectedRows);
			expect(result.create, message).toBe(create);
			expect(result.full, message).toBe(full);
			for (const row of result.rows) {
				expect(labels.includes(row.label), message).toBe(true);
			}
		}
		const sample = labelPickerRows(labels, [], "");
		sample.rows.forEach((row, index) => {
			expect(row.label).toBe(labels[index]);
		});
	});
});

describe("@waw/api-contract/today", () => {
	it("@waw/api-contract/today exports the detail model without TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		vi.doMock("typebox/value", () => {
			throw new Error("typebox at runtime");
		});
		try {
			const entry = await import("../src/today.js");
			expect(entry.dueText).toBeTypeOf("function");
			expect(entry.repeatFooter).toBeTypeOf("function");
			expect(entry.monthGrid).toBeTypeOf("function");
			expect(entry.labelPickerRows).toBeTypeOf("function");
			expect(entry.customRule).toBeTypeOf("function");
			expect(entry.parseCustom).toBeTypeOf("function");
			expect(entry.priorityText).toBeTypeOf("function");
			expect(entry.subtasksHeader).toBeTypeOf("function");
			expect(entry.deleteConfirm).toBeTypeOf("function");
			expect(entry.repeatOptions).toBeTypeOf("function");
			expect(entry.nextOccurrenceLine).toBeTypeOf("function");
			expect(entry.nextDueDate).toBeTypeOf("function");
		} finally {
			vi.doUnmock("typebox");
			vi.doUnmock("typebox/value");
			vi.resetModules();
		}
	});
});
