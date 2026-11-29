import { addDays, parseCalendarDate } from "../tasks/local-day.js";
import { addMonthsClamped, inDateRange } from "./dates.js";
import type { Match, Word } from "./words.js";

export type Recurrence = { rule: string; text: string };

// P6 copies this as a literal: no backslashes, no nested quantifiers.
export const RECURRENCE_RULE_PATTERN =
	"^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])|FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA|MO,TU,WE,TH,FR)|FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))$";

const RULE = new RegExp(RECURRENCE_RULE_PATTERN, "u");
const BY_DAY = "FREQ=WEEKLY;BYDAY=";
const BY_MONTH_DAY = "FREQ=MONTHLY;BYMONTHDAY=";
const MAX_COUNT_LENGTH = 3;
const MIN_INTERVAL = 2;
const MIN_ORDINAL_LENGTH = 3;
const MAX_ORDINAL_LENGTH = 4;

// In the order of Date.getUTCDay: Sunday is 0.
const DAYS = [
	{ code: "SU", name: "Sunday" },
	{ code: "MO", name: "Monday" },
	{ code: "TU", name: "Tuesday" },
	{ code: "WE", name: "Wednesday" },
	{ code: "TH", name: "Thursday" },
	{ code: "FR", name: "Friday" },
	{ code: "SA", name: "Saturday" },
];

/** Each full name and its first three letters. */
const WEEKDAYS = new Map(
	DAYS.flatMap((day): [string, (typeof DAYS)[number]][] => {
		const name = day.name.toLowerCase();
		return [
			[name, day],
			[name.slice(0, 3), day],
		];
	}),
);

const DAILY: Recurrence = { rule: "FREQ=DAILY", text: "Every day" };
const WEEKLY: Recurrence = { rule: "FREQ=WEEKLY", text: "Every week" };
const MONTHLY: Recurrence = { rule: "FREQ=MONTHLY", text: "Every month" };
const YEARLY: Recurrence = { rule: "FREQ=YEARLY", text: "Every year" };

const ONE_WORD = new Map<string, Recurrence>([
	["daily", DAILY],
	["weekly", WEEKLY],
	["monthly", MONTHLY],
	["yearly", YEARLY],
]);

const AFTER_EVERY = new Map<string, Recurrence>([
	["day", DAILY],
	["week", WEEKLY],
	["month", MONTHLY],
	["year", YEARLY],
	["weekday", { rule: `${BY_DAY}MO,TU,WE,TH,FR`, text: "Every weekday" }],
]);

const UNITS = new Map<string, string>([
	["days", "DAILY"],
	["weeks", "WEEKLY"],
	["months", "MONTHLY"],
	["years", "YEARLY"],
]);

function readCount(word: string): number | null {
	if (word.length > MAX_COUNT_LENGTH || !/^[1-9][0-9]?[0-9]?$/.test(word)) {
		return null;
	}
	const count = Number(word);
	return count >= MIN_INTERVAL ? count : null;
}

function ordinalSuffix(day: number): string {
	if (day >= 11 && day <= 13) {
		return "th";
	}
	return ["th", "st", "nd", "rd"][day % 10] ?? "th";
}

/** "1st" to "31st", with the correct English suffix only. */
function readOrdinal(word: string): number | null {
	if (word.length < MIN_ORDINAL_LENGTH || word.length > MAX_ORDINAL_LENGTH) {
		return null;
	}
	const found = /^([1-9][0-9]?)(st|nd|rd|th)$/.exec(word);
	if (found === null) {
		return null;
	}
	const day = Number(found[1]);
	return day <= 31 && found[2] === ordinalSuffix(day) ? day : null;
}

/** The word after "every", when it ends the phrase. */
function readEveryOne(word: string): Recurrence | null {
	const fixed = AFTER_EVERY.get(word);
	if (fixed !== undefined) {
		return fixed;
	}
	const weekday = WEEKDAYS.get(word);
	if (weekday !== undefined) {
		return {
			rule: `${BY_DAY}${weekday.code}`,
			text: `Every ${weekday.name}`,
		};
	}
	const day = readOrdinal(word);
	return day === null
		? null
		: {
				rule: `${BY_MONTH_DAY}${day}`,
				text: `Every month on the ${day}${ordinalSuffix(day)}`,
			};
}

export function matchRecurrence(
	words: Word[],
	at: number,
): Match<Recurrence> | null {
	const word = words[at]?.lower;
	if (word === undefined) {
		return null;
	}
	const single = ONE_WORD.get(word);
	if (single !== undefined) {
		return { first: at, count: 1, value: { ...single } };
	}
	if (word !== "every") {
		return null;
	}
	const next = words[at + 1]?.lower ?? "";
	const one = readEveryOne(next);
	if (one !== null) {
		return { first: at, count: 2, value: { ...one } };
	}
	const interval = readCount(next);
	const unit = words[at + 2]?.lower ?? "";
	const frequency = UNITS.get(unit);
	if (interval === null || frequency === undefined) {
		return null;
	}
	return {
		first: at,
		count: 3,
		value: {
			rule: `FREQ=${frequency};INTERVAL=${interval}`,
			text: `Every ${interval} ${unit}`,
		},
	};
}

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function weekdayOf(date: string): number {
	const midnight = new Date(0);
	midnight.setUTCFullYear(
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)) - 1,
		Number(date.slice(8, 10)),
	);
	return midnight.getUTCDay();
}

/** The first date from today on whose weekday code is one of these. */
function onWeekday(today: string, codes: string[]): string | null {
	const from = weekdayOf(today);
	for (let ahead = 0; ahead < DAYS.length; ahead += 1) {
		const code = DAYS[(from + ahead) % DAYS.length]?.code;
		if (code !== undefined && codes.includes(code)) {
			const date = addDays(today, ahead);
			return inDateRange(date) ? date : null;
		}
	}
	return null;
}

/** That day of the month of `date`, or the month's last day when it is shorter. */
function dayInMonth(date: string, day: number): string {
	const month = date.slice(0, 8);
	// Day 28 is in every month; no month is shorter.
	for (let candidate = day; candidate > 28; candidate -= 1) {
		const real = parseCalendarDate(`${month}${candidate}`);
		if (real !== null) {
			return real;
		}
	}
	return `${month}${String(Math.min(day, 28)).padStart(2, "0")}`;
}

function onMonthDay(today: string, day: number): string | null {
	const thisMonth = dayInMonth(today, day);
	// Both are in range, so they compare as strings.
	if (thisMonth >= today) {
		return thisMonth;
	}
	const nextMonth = addMonthsClamped(`${today.slice(0, 8)}01`, 1);
	return nextMonth === null ? null : dayInMonth(nextMonth, day);
}

/** The first date on or after today on which the rule falls. */
export function firstOccurrence(rule: string, today: string): string | null {
	if (parseCalendarDate(today) === null || !RULE.test(rule)) {
		return null;
	}
	if (rule.startsWith(BY_DAY)) {
		return onWeekday(today, rule.slice(BY_DAY.length).split(","));
	}
	if (rule.startsWith(BY_MONTH_DAY)) {
		return onMonthDay(today, Number(rule.slice(BY_MONTH_DAY.length)));
	}
	return today;
}
