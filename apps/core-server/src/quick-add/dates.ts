import { addDays, parseCalendarDate } from "../tasks/local-day.js";
import type { Match, Word } from "./words.js";

export const MIN_DATE = "0001-01-01";
export const MAX_DATE = "9999-12-31";

const SUNDAY = 0;
const MONDAY = 1;
const SATURDAY = 6;
// Leap days are at most 8 years apart, as around 2100.
const MAX_YEARS_AHEAD = 8;
const MAX_DAY_LENGTH = 4;
const MAX_COUNT_LENGTH = 3;
const MAX_TIME_LENGTH = 7;
const ISO_LENGTH = 10;
const YEAR_LENGTH = 4;

const MONTHS = byName(
	[
		"january",
		"february",
		"march",
		"april",
		"may",
		"june",
		"july",
		"august",
		"september",
		"october",
		"november",
		"december",
	],
	1,
);

const WEEKDAYS = byName(
	[
		"sunday",
		"monday",
		"tuesday",
		"wednesday",
		"thursday",
		"friday",
		"saturday",
	],
	SUNDAY,
);

type Unit = { days: number } | { months: number };

const UNITS = new Map<string, Unit>([
	["day", { days: 1 }],
	["days", { days: 1 }],
	["week", { days: 7 }],
	["weeks", { days: 7 }],
	["month", { months: 1 }],
	["months", { months: 1 }],
	["year", { months: 12 }],
	["years", { months: 12 }],
]);

/** Each full name and its first three letters, numbered from `from`. */
function byName(names: string[], from: number): Map<string, number> {
	return new Map(
		names.flatMap((name, index): [string, number][] => [
			[name, from + index],
			[name.slice(0, 3), from + index],
		]),
	);
}

// Never compare with MIN_DATE or MAX_DATE as strings: "10000-01-01" sorts first.
export function inDateRange(date: string): boolean {
	return parseCalendarDate(date) !== null;
}

function isLeap(year: number): boolean {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
	if (month === 2) {
		return isLeap(year) ? 29 : 28;
	}
	return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function ymd(year: number, month: number, day: number): string {
	const monthText = String(month).padStart(2, "0");
	const dayText = String(day).padStart(2, "0");
	return `${String(year).padStart(4, "0")}-${monthText}-${dayText}`;
}

function parts(date: string): [year: number, month: number, day: number] {
	return [
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)),
		Number(date.slice(8, 10)),
	];
}

export function addMonthsClamped(date: string, months: number): string | null {
	if (parseCalendarDate(date) === null || !Number.isSafeInteger(months)) {
		return null;
	}
	const [year, month, day] = parts(date);
	const total = year * 12 + (month - 1) + months;
	const toYear = Math.floor(total / 12);
	if (toYear < 1 || toYear > 9999) {
		return null;
	}
	const toMonth = total - toYear * 12 + 1;
	return ymd(toYear, toMonth, Math.min(day, daysInMonth(toYear, toMonth)));
}

function addDaysInRange(date: string, days: number): string | null {
	const result = addDays(date, days);
	return inDateRange(result) ? result : null;
}

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function weekdayOf(date: string): number {
	const [year, month, day] = parts(date);
	const midnight = new Date(0);
	midnight.setUTCFullYear(year, month - 1, day);
	return midnight.getUTCDay();
}

/** The next such weekday strictly after today. */
function nextWeekday(today: string, weekday: number): string | null {
	return addDaysInRange(today, ((weekday - weekdayOf(today) + 6) % 7) + 1);
}

function readCount(word: string): number | null {
	return word.length <= MAX_COUNT_LENGTH && /^[1-9][0-9]{0,2}$/.test(word)
		? Number(word)
		: null;
}

function ordinalSuffix(day: number): string {
	if (day >= 11 && day <= 13) {
		return "th";
	}
	return ["th", "st", "nd", "rd"][day % 10] ?? "th";
}

function readDay(word: string): number | null {
	if (word.length > MAX_DAY_LENGTH) {
		return null;
	}
	const found = /^([0-9]{1,2})(st|nd|rd|th)?$/.exec(word);
	if (found === null) {
		return null;
	}
	const day = Number(found[1]);
	const suffix = found[2];
	if (day < 1 || day > 31) {
		return null;
	}
	return suffix === undefined || suffix === ordinalSuffix(day) ? day : null;
}

/** "invalid" is a word meant as a year that is none: the whole phrase fails. */
function readYear(word: string): number | "invalid" | null {
	if (word.length < YEAR_LENGTH || !/^[0-9]+$/.test(word)) {
		return null;
	}
	if (word.length > YEAR_LENGTH) {
		return "invalid";
	}
	const year = Number(word);
	return year === 0 ? "invalid" : year;
}

function realDate(year: number, month: number, day: number): string | null {
	return parseCalendarDate(ymd(year, month, day));
}

function upcomingDate(
	month: number,
	day: number,
	today: string,
): string | null {
	const [thisYear] = parts(today);
	for (let ahead = 0; ahead <= MAX_YEARS_AHEAD; ahead += 1) {
		const date = realDate(thisYear + ahead, month, day);
		// Both are in range here, so they compare as strings.
		if (date !== null && date >= today) {
			return date;
		}
	}
	return null;
}

function found(
	first: number,
	count: number,
	value: string | null,
): Match<string> | null {
	return value === null ? null : { first, count, value };
}

/** "today", "tomorrow", a weekday with or without a prefix, and the like. */
function matchRelative(
	words: Word[],
	at: number,
	today: string,
): Match<string> | null {
	const word = words[at]?.lower ?? "";
	const next = words[at + 1]?.lower ?? "";
	if (word === "today") {
		return found(at, 1, today);
	}
	if (word === "tomorrow") {
		return found(at, 1, addDaysInRange(today, 1));
	}
	if (word === "next" && next === "week") {
		return found(at, 2, nextWeekday(today, MONDAY));
	}
	if (word === "this" && next === "weekend") {
		const days = (SATURDAY - weekdayOf(today) + 7) % 7;
		return found(at, 2, addDaysInRange(today, days));
	}
	const prefixed = word === "on" || word === "next";
	const weekday = WEEKDAYS.get(prefixed ? next : word);
	return weekday === undefined
		? null
		: found(at, prefixed ? 2 : 1, nextWeekday(today, weekday));
}

/** "in 3 days" */
function matchOffset(
	words: Word[],
	at: number,
	today: string,
): Match<string> | null {
	if (words[at]?.lower !== "in") {
		return null;
	}
	const count = readCount(words[at + 1]?.lower ?? "");
	const unit = UNITS.get(words[at + 2]?.lower ?? "");
	if (count === null || unit === undefined) {
		return null;
	}
	const date =
		"days" in unit
			? addDaysInRange(today, count * unit.days)
			: addMonthsClamped(today, count * unit.months);
	return found(at, 3, date);
}

/** "Dec 3" or "3 dec", with or without a year. */
function matchMonthDay(
	words: Word[],
	at: number,
	today: string,
): Match<string> | null {
	const word = words[at]?.lower ?? "";
	const next = words[at + 1]?.lower ?? "";
	const monthFirst = MONTHS.get(word);
	const month = monthFirst ?? MONTHS.get(next);
	const day = readDay(monthFirst === undefined ? word : next);
	if (month === undefined || day === null) {
		return null;
	}
	const year = readYear(words[at + 2]?.lower ?? "");
	if (year === "invalid") {
		return null;
	}
	return year === null
		? found(at, 2, upcomingDate(month, day, today))
		: found(at, 3, realDate(year, month, day));
}

function matchIsoDate(words: Word[], at: number): Match<string> | null {
	const word = words[at]?.lower ?? "";
	return word.length === ISO_LENGTH
		? found(at, 1, parseCalendarDate(word))
		: null;
}

export function matchDate(
	words: Word[],
	at: number,
	today: string,
): Match<string> | null {
	if (words[at] === undefined || parseCalendarDate(today) === null) {
		return null;
	}
	return (
		matchRelative(words, at, today) ??
		matchOffset(words, at, today) ??
		matchMonthDay(words, at, today) ??
		matchIsoDate(words, at)
	);
}

function clock(hour: number, minute: number): string {
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** A time in one word. A bare hour is a time only after "at". */
function readTime(word: string, afterAt: boolean): string | null {
	if (word.length > MAX_TIME_LENGTH) {
		return null;
	}
	const shape = /^([0-9]{1,2})(?::([0-9][0-9]))?(am|pm)?$/.exec(word);
	if (shape === null) {
		return null;
	}
	const [, hourText, minuteText, half] = shape;
	const hour = Number(hourText);
	const minute = Number(minuteText ?? "0");
	if (minute > 59) {
		return null;
	}
	if (half !== undefined) {
		if (hour < 1 || hour > 12) {
			return null;
		}
		return clock((hour % 12) + (half === "pm" ? 12 : 0), minute);
	}
	if ((minuteText === undefined && !afterAt) || hour > 23) {
		return null;
	}
	return clock(hour, minute);
}

export function matchTime(words: Word[], at: number): Match<string> | null {
	const word = words[at]?.lower;
	if (word === undefined) {
		return null;
	}
	const afterAt = word === "at";
	const count = afterAt ? 2 : 1;
	const timeWord = afterAt ? (words[at + 1]?.lower ?? "") : word;
	const value =
		afterAt && timeWord === "noon" ? "12:00" : readTime(timeWord, afterAt);
	// "9:30 pm" must not be read as 09:30.
	const following = words[at + count]?.lower;
	if (following === "am" || following === "pm") {
		return null;
	}
	return found(at, count, value);
}
