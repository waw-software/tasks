import { describe, expect, it } from "vitest";
import {
	defaultPressedDay,
	firstMonday,
	headerLine,
	LAST_DATE,
	mondayOf,
	swipeStep,
	weekPage,
} from "../src/upcoming-model.js";

/** The seven days of Monday 2026-11-23 when today is Wednesday 2026-11-25. */
const WEEK_OF_WEDNESDAY = [
	{
		date: "2026-11-23",
		state: "past",
		note: null,
		listLabel: "Mon 23 Nov",
		columnLabel: "Mon 23",
		stripDay: "Mo",
		stripNumber: "23",
		fullLabel: "Monday 23 November",
	},
	{
		date: "2026-11-24",
		state: "past",
		note: null,
		listLabel: "Tue 24 Nov",
		columnLabel: "Tue 24",
		stripDay: "Tu",
		stripNumber: "24",
		fullLabel: "Tuesday 24 November",
	},
	{
		date: "2026-11-25",
		state: "past",
		note: null,
		listLabel: "Wed 25 Nov",
		columnLabel: "Wed 25",
		stripDay: "We",
		stripNumber: "25",
		fullLabel: "Wednesday 25 November",
	},
	{
		date: "2026-11-26",
		state: "open",
		note: "Tomorrow",
		listLabel: "Thu 26 Nov",
		columnLabel: "Thu 26",
		stripDay: "Th",
		stripNumber: "26",
		fullLabel: "Thursday 26 November",
	},
	{
		date: "2026-11-27",
		state: "open",
		note: null,
		listLabel: "Fri 27 Nov",
		columnLabel: "Fri 27",
		stripDay: "Fr",
		stripNumber: "27",
		fullLabel: "Friday 27 November",
	},
	{
		date: "2026-11-28",
		state: "open",
		note: null,
		listLabel: "Sat 28 Nov",
		columnLabel: "Sat 28",
		stripDay: "Sa",
		stripNumber: "28",
		fullLabel: "Saturday 28 November",
	},
	{
		date: "2026-11-29",
		state: "open",
		note: null,
		listLabel: "Sun 29 Nov",
		columnLabel: "Sun 29",
		stripDay: "Su",
		stripNumber: "29",
		fullLabel: "Sunday 29 November",
	},
];

/** The last week (Monday 9999-12-27) seen on Monday 9999-12-20. */
const LAST_WEEK = [
	{
		date: "9999-12-27",
		state: "open",
		note: null,
		listLabel: "Mon 27 Dec",
		columnLabel: "Mon 27",
		stripDay: "Mo",
		stripNumber: "27",
		fullLabel: "Monday 27 December",
	},
	{
		date: "9999-12-28",
		state: "open",
		note: null,
		listLabel: "Tue 28 Dec",
		columnLabel: "Tue 28",
		stripDay: "Tu",
		stripNumber: "28",
		fullLabel: "Tuesday 28 December",
	},
	{
		date: "9999-12-29",
		state: "open",
		note: null,
		listLabel: "Wed 29 Dec",
		columnLabel: "Wed 29",
		stripDay: "We",
		stripNumber: "29",
		fullLabel: "Wednesday 29 December",
	},
	{
		date: "9999-12-30",
		state: "open",
		note: null,
		listLabel: "Thu 30 Dec",
		columnLabel: "Thu 30",
		stripDay: "Th",
		stripNumber: "30",
		fullLabel: "Thursday 30 December",
	},
	{
		date: "9999-12-31",
		state: "open",
		note: null,
		listLabel: "Fri 31 Dec",
		columnLabel: "Fri 31",
		stripDay: "Fr",
		stripNumber: "31",
		fullLabel: "Friday 31 December",
	},
	{
		date: "",
		state: "out-of-range",
		note: null,
		listLabel: "Sat",
		columnLabel: "Sat",
		stripDay: "Sa",
		stripNumber: "",
		fullLabel: "Saturday",
	},
	{
		date: "",
		state: "out-of-range",
		note: null,
		listLabel: "Sun",
		columnLabel: "Sun",
		stripDay: "Su",
		stripNumber: "",
		fullLabel: "Sunday",
	},
];

const stateOf = (
	days: { date: string; state: string; note: string | null }[],
) => days.map((day) => [day.date, day.state, day.note]);

describe("upcoming week math", () => {
	it("LAST_DATE is 9999-12-31", () => {
		expect(LAST_DATE).toBe("9999-12-31");
	});

	it.each([
		["Sun 2026-11-22", "2026-11-22", "2026-11-16"],
		["Mon 2026-11-23", "2026-11-23", "2026-11-23"],
		["Wed 2026-11-25", "2026-11-25", "2026-11-23"],
		["Sun 2026-11-29", "2026-11-29", "2026-11-23"],
		["Mon 2026-11-30", "2026-11-30", "2026-11-30"],
		["Fri 2027-01-01", "2027-01-01", "2026-12-28"],
		["Fri 9999-12-31", "9999-12-31", "9999-12-27"],
	])("REQ-004 AC-18 mondayOf: %s", (_name, date, monday) => {
		expect(mondayOf(date)).toBe(monday);
	});

	it.each([
		[
			"Sunday 2026-11-22 (tomorrow is Monday: no dimmed day)",
			"2026-11-22",
			"2026-11-23",
		],
		["Wednesday 2026-11-25", "2026-11-25", "2026-11-23"],
		["Saturday 2026-11-28 (tomorrow is Sunday)", "2026-11-28", "2026-11-23"],
		["Sunday 2026-11-29 (tomorrow is Monday 30)", "2026-11-29", "2026-11-30"],
		["Thursday 2026-12-31 (tomorrow is in 2027)", "2026-12-31", "2026-12-28"],
		["Thursday 9999-12-30", "9999-12-30", "9999-12-27"],
		["Friday 9999-12-31 (capped at LAST_DATE)", "9999-12-31", "9999-12-27"],
	])("REQ-004 AC-18 firstMonday: %s", (_name, today, monday) => {
		expect(firstMonday(today)).toBe(monday);
	});

	it("REQ-004 AC-18 firstMonday on Wednesday 2026-11-25: Mon–Wed past and the query from 2026-11-26 days 4", () => {
		const page = weekPage("2026-11-23", "2026-11-25");

		expect(page.monday).toBe("2026-11-23");
		expect(page.days).toStrictEqual(WEEK_OF_WEDNESDAY);
		expect(page.query).toStrictEqual({ from: "2026-11-26", days: 4 });
		expect(page.isFirst).toBe(true);
		expect(page.previous).toBeNull();
		expect(page.next).toBe("2026-11-30");
		expect(page.rangeLabel).toBe("23 to 29 November");
		expect(page.monthLabel).toBe("November");
	});

	it("REQ-004 AC-18 firstMonday on Sunday 2026-11-22: the first page has no dimmed day", () => {
		const page = weekPage("2026-11-23", "2026-11-22");

		expect(stateOf(page.days)).toStrictEqual([
			["2026-11-23", "open", "Tomorrow"],
			["2026-11-24", "open", null],
			["2026-11-25", "open", null],
			["2026-11-26", "open", null],
			["2026-11-27", "open", null],
			["2026-11-28", "open", null],
			["2026-11-29", "open", null],
		]);
		expect(page.query).toStrictEqual({ from: "2026-11-23", days: 7 });
		expect(page.isFirst).toBe(true);
	});

	it.each([
		[
			"a week after the first page",
			"2026-11-30",
			"2026-11-25",
			[
				["2026-11-30", "open", null],
				["2026-12-01", "open", null],
				["2026-12-02", "open", null],
				["2026-12-03", "open", null],
				["2026-12-04", "open", null],
				["2026-12-05", "open", null],
				["2026-12-06", "open", null],
			],
		],
		[
			"the week of tomorrow when tomorrow is in the next year",
			"2026-12-28",
			"2026-12-31",
			[
				["2026-12-28", "past", null],
				["2026-12-29", "past", null],
				["2026-12-30", "past", null],
				["2026-12-31", "past", null],
				["2027-01-01", "open", "Tomorrow"],
				["2027-01-02", "open", null],
				["2027-01-03", "open", null],
			],
		],
	])(
		"REQ-004 AC-17 tomorrow carries the note Tomorrow; no other day does: %s",
		(_name, monday, today, expected) => {
			expect(stateOf(weekPage(monday, today).days)).toStrictEqual(expected);
		},
	);

	it("REQ-004 AC-18 labels: Mon 23 Nov, Mon 23, Mo, 23, Monday 23 November", () => {
		const monday = weekPage("2026-11-23", "2026-11-22").days[0];

		expect(monday).toStrictEqual({
			date: "2026-11-23",
			state: "open",
			note: "Tomorrow",
			listLabel: "Mon 23 Nov",
			columnLabel: "Mon 23",
			stripDay: "Mo",
			stripNumber: "23",
			fullLabel: "Monday 23 November",
		});
		const december = weekPage("2026-11-30", "2026-11-25").days;
		expect(december[2]).toStrictEqual({
			date: "2026-12-02",
			state: "open",
			note: null,
			listLabel: "Wed 2 Dec",
			columnLabel: "Wed 2",
			stripDay: "We",
			stripNumber: "2",
			fullLabel: "Wednesday 2 December",
		});
	});

	it.each([
		[
			"23 to 29 November / November",
			"2026-11-23",
			"2026-11-25",
			"23 to 29 November",
			"November",
		],
		[
			"30 November to 6 December / Nov – Dec",
			"2026-11-30",
			"2026-11-25",
			"30 November to 6 December",
			"Nov – Dec",
		],
		[
			"28 December 2026 to 3 January 2027 / Dec 2026 – Jan 2027",
			"2026-12-28",
			"2026-11-25",
			"28 December 2026 to 3 January 2027",
			"Dec 2026 – Jan 2027",
		],
		[
			"4 to 10 January 2027 / January 2027 with today in 2026",
			"2027-01-04",
			"2026-11-25",
			"4 to 10 January 2027",
			"January 2027",
		],
		[
			"29 November to 5 December 2027 / Nov – Dec 2027 with today in 2026",
			"2027-11-29",
			"2026-11-25",
			"29 November to 5 December 2027",
			"Nov – Dec 2027",
		],
		[
			"4 to 10 January with today in 2027",
			"2027-01-04",
			"2027-01-02",
			"4 to 10 January",
			"January",
		],
		[
			"27 to 31 December with today in 9999",
			"9999-12-27",
			"9999-12-20",
			"27 to 31 December",
			"December",
		],
		[
			"27 to 31 December 9999 with today in 2026",
			"9999-12-27",
			"2026-11-25",
			"27 to 31 December 9999",
			"December 9999",
		],
	])(
		"REQ-004 AC-18 rangeLabel and monthLabel: %s",
		(_name, monday, today, range, month) => {
			const page = weekPage(monday, today);

			expect(page.rangeLabel).toBe(range);
			expect(page.monthLabel).toBe(month);
		},
	);

	it("REQ-004 AC-18 the last week: monday 9999-12-27 → query days 5, Sat and Sun out-of-range, next null", () => {
		const page = weekPage("9999-12-27", "9999-12-20");

		expect(page.monday).toBe("9999-12-27");
		expect(page.days).toStrictEqual(LAST_WEEK);
		expect(page.query).toStrictEqual({ from: "9999-12-27", days: 5 });
		expect(page.isFirst).toBe(false);
		expect(page.previous).toBe("9999-12-20");
		expect(page.next).toBeNull();
		expect(page.rangeLabel).toBe("27 to 31 December");
		expect(page.monthLabel).toBe("December");
	});

	it("REQ-004 AC-18 today 9999-12-31: every day past or out-of-range, query null", () => {
		expect(firstMonday("9999-12-31")).toBe("9999-12-27");

		const page = weekPage("9999-12-27", "9999-12-31");

		expect(stateOf(page.days)).toStrictEqual([
			["9999-12-27", "past", null],
			["9999-12-28", "past", null],
			["9999-12-29", "past", null],
			["9999-12-30", "past", null],
			["9999-12-31", "past", null],
			["", "out-of-range", null],
			["", "out-of-range", null],
		]);
		expect(page.query).toBeNull();
		expect(page.isFirst).toBe(true);
		expect(page.previous).toBeNull();
		expect(page.next).toBeNull();
		expect(defaultPressedDay(page)).toBeNull();
	});

	it("REQ-004 AC-18 the last week with today in 2026 carries the year", () => {
		const page = weekPage("9999-12-27", "2026-11-25");

		expect(page.query).toStrictEqual({ from: "9999-12-27", days: 5 });
		expect(page.rangeLabel).toBe("27 to 31 December 9999");
		expect(page.monthLabel).toBe("December 9999");
		expect(page.next).toBeNull();
	});

	it.each([
		["the first page", "2026-11-23", "2026-11-25", null],
		["the second page", "2026-11-30", "2026-11-25", "2026-11-23"],
		["the third page", "2026-12-07", "2026-11-25", "2026-11-30"],
		["the first page when today is Sunday", "2026-11-23", "2026-11-22", null],
		[
			"the page after the first when today is Sunday",
			"2026-11-30",
			"2026-11-22",
			"2026-11-23",
		],
	])(
		"REQ-004 previous is null on the first page and the Monday before otherwise: %s",
		(_name, monday, today, previous) => {
			expect(weekPage(monday, today).previous).toBe(previous);
		},
	);

	it.each([
		["6 tasks", 6, "23 to 29 November · 6 tasks"],
		["1 task", 1, "23 to 29 November · 1 task"],
		["0 tasks", 0, "23 to 29 November · 0 tasks"],
	])("REQ-004 headerLine: · %s", (_name, count, line) => {
		expect(headerLine(weekPage("2026-11-23", "2026-11-25"), count)).toBe(line);
	});

	it.each([
		["Wednesday today, first page", "2026-11-23", "2026-11-25", "2026-11-26"],
		["Sunday today, first page", "2026-11-23", "2026-11-22", "2026-11-23"],
		["a later page", "2026-11-30", "2026-11-25", "2026-11-30"],
		["the last week", "9999-12-27", "9999-12-20", "9999-12-27"],
		["today 9999-12-31", "9999-12-27", "9999-12-31", null],
	])(
		"REQ-004 defaultPressedDay is the first open day: %s",
		(_name, monday, today, expected) => {
			expect(defaultPressedDay(weekPage(monday, today))).toBe(expected);
		},
	);

	it.each([
		["dx -60 dy 10", -60, 10, 1],
		["dx 60 dy 0", 60, 0, -1],
		["dx 60 dy -10", 60, -10, -1],
		["dx 40", 40, 0, 0],
		["dx -60 dy 80", -60, 80, 0],
		["dx -60 dy 60 (not more than dy)", -60, 60, 0],
		["dx -48 (not more than 48)", -48, 0, 0],
		["dx 48 (not more than 48)", 48, 0, 0],
		["dx -49", -49, 0, 1],
		["dx 49", 49, 0, -1],
		["dx 0 dy 0", 0, 0, 0],
	])("REQ-004 AC-18 swipeStep: %s", (_name, dx, dy, step) => {
		expect(swipeStep(dx, dy)).toBe(step);
	});
});
