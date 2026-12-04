import { addMonthsClamped, inDateRange } from "../quick-add/dates.ts";
import {
	firstOccurrence,
	RECURRENCE_RULE_PATTERN,
} from "../quick-add/recurrence.ts";
import { addDays, parseCalendarDate } from "./local-day.ts";

const RULE = new RegExp(RECURRENCE_RULE_PATTERN, "u");
const DAY_MS = 86_400_000;
const DAYS_IN_WEEK = 7;
const MONTHS_IN_YEAR = 12;

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function dayNumber(date: string): number {
	const midnight = new Date(0);
	midnight.setUTCFullYear(
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)) - 1,
		Number(date.slice(8, 10)),
	);
	return Math.round(midnight.getTime() / DAY_MS);
}

function monthNumber(date: string): number {
	return Number(date.slice(0, 4)) * MONTHS_IN_YEAR + Number(date.slice(5, 7));
}

function readInterval(rule: string): number {
	const found = /INTERVAL=([0-9]+)/.exec(rule);
	return found === null ? 1 : Number(found[1]);
}

function inRange(date: string): string | null {
	return inDateRange(date) ? date : null;
}

/**
 * The first date after both the due date and today on which the rule falls.
 * Every result is computed from the anchor, never from the previous
 * occurrence, so month ends and 29 February do not drift.
 */
export function nextOccurrence(
	rule: string,
	anchor: string,
	dueDate: string,
	today: string,
): string | null {
	if (
		!RULE.test(rule) ||
		parseCalendarDate(anchor) === null ||
		parseCalendarDate(dueDate) === null ||
		parseCalendarDate(today) === null
	) {
		return null;
	}
	const base = dueDate > today ? dueDate : today;
	if (rule.includes(";BYDAY=") || rule.includes(";BYMONTHDAY=")) {
		return firstOccurrence(rule, addDays(base, 1));
	}
	const interval = readInterval(rule);
	if (rule.startsWith("FREQ=DAILY") || rule.startsWith("FREQ=WEEKLY")) {
		const step = rule.startsWith("FREQ=DAILY")
			? interval
			: interval * DAYS_IN_WEEK;
		const diff = dayNumber(base) - dayNumber(anchor);
		const k = Math.max(1, Math.floor(diff / step) + 1);
		return inRange(addDays(anchor, k * step));
	}
	const step = rule.startsWith("FREQ=MONTHLY")
		? interval
		: interval * MONTHS_IN_YEAR;
	const monthDiff = monthNumber(base) - monthNumber(anchor);
	let k = Math.max(1, Math.floor(monthDiff / step));
	let result = addMonthsClamped(anchor, k * step);
	// A month shorter than the anchor's day can clamp the result back to base.
	while (result !== null && result <= base) {
		k += 1;
		result = addMonthsClamped(anchor, k * step);
	}
	return result;
}
