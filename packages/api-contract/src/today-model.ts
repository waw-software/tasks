// The Today screen model of every app: pure, no TypeBox, no platform types, no host locale or zone.
import type {
	GroupName,
	GroupView,
	TaskView,
	TodayData,
} from "./today-client.js";

const DAY_MS = 86_400_000;
const HOUR_SECONDS = 3600;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const COUNT_WORDS = [
	"one",
	"two",
	"three",
	"four",
	"five",
	"six",
	"seven",
	"eight",
	"nine",
];

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function utcDay(date: string): Date {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const result = new Date(0);
	result.setUTCFullYear(year, month - 1, day);
	return result;
}

/** "22 Nov" */
function dayAndMonth(date: Date): string {
	return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

function weekday(date: Date): string {
	return WEEKDAYS[date.getUTCDay()] as string;
}

/** "Sun 22 Nov" */
function dayLabel(date: string): string {
	const day = utcDay(date);
	return `${weekday(day)} ${dayAndMonth(day)}`;
}

function partsOf(
	format: Intl.DateTimeFormat,
	instant: number,
): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
	const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
	for (const part of format.formatToParts(instant)) {
		parts[part.type] = part.value;
	}
	return parts;
}

// The day before 0001-01-01 is in year 0, which Intl calls 1 BC.
function yearOf(
	parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>>,
): number {
	return parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year);
}

/** Throws a RangeError on an invalid zone. */
function dateFormat(tz: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		era: "short",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
}

/** The wall-clock date of an instant, as YYYY-MM-DD. */
function wallDate(ms: number, format: Intl.DateTimeFormat): string {
	const parts = partsOf(format, ms);
	return `${String(yearOf(parts)).padStart(4, "0")}-${parts.month}-${parts.day}`;
}

/** The zone's UTC offset in minutes at a whole second. */
function offsetAt(format: Intl.DateTimeFormat, second: number): number {
	const parts = partsOf(format, second * 1000);
	const wall = new Date(0);
	wall.setUTCFullYear(
		yearOf(parts),
		Number(parts.month) - 1,
		Number(parts.day),
	);
	wall.setUTCHours(
		Number(parts.hour),
		Number(parts.minute),
		Number(parts.second),
		0,
	);
	return (wall.getTime() - second * 1000) / 60_000;
}

/** The first second in (low, high] that matches: `high` does, and none stops matching. */
function firstSecond(
	low: number,
	high: number,
	matches: (second: number) => boolean,
): number {
	let before = low;
	let reached = high;
	while (reached - before > 1) {
		const middle = Math.floor((before + reached) / 2);
		if (matches(middle)) {
			reached = middle;
		} else {
			before = middle;
		}
	}
	return reached;
}

export function localToday(now: Date, tz: string): string {
	return wallDate(now.getTime(), dateFormat(tz));
}

export function msUntilNextLocalMidnight(now: Date, tz: string): number {
	const dates = dateFormat(tz);
	const times = new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		era: "short",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	const today = wallDate(now.getTime(), dates);
	const after = (second: number) => wallDate(second * 1000, dates) > today;
	const until = (second: number) => second * 1000 - now.getTime();

	// The wall date can go back to the day before, so one binary search over the
	// whole range could miss the first midnight. The scan goes hour by hour and
	// assumes at most one offset change per hour, which holds for every zone in
	// tzdata: at a constant offset the wall clock only goes forward.
	let from = Math.floor(now.getTime() / 1000);
	const end = from + 50 * HOUR_SECONDS;
	while (from < end) {
		const to = Math.min(from + HOUR_SECONDS, end);
		const offset = offsetAt(times, from);
		const changed = (second: number) => offsetAt(times, second) !== offset;
		if (!changed(to)) {
			if (after(to)) return until(firstSecond(from, to, after));
			from = to;
		} else {
			const change = firstSecond(from, to, changed);
			if (after(change - 1)) {
				return until(firstSecond(from, change - 1, after));
			}
			if (after(change)) return until(change);
			from = change;
		}
	}
	throw new Error("no local midnight within 50 hours");
}

function compareText(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

/** Ascending, with null last, or with `descending` its exact reverse: null first. */
function compareNullable<T>(
	a: T | null,
	b: T | null,
	compare: (a: T, b: T) => number,
): number {
	if (a === null || b === null) {
		return Number(a === null) - Number(b === null);
	}
	return compare(a, b);
}

function compareTime(a: string, b: string): number {
	return Date.parse(a) - Date.parse(b);
}

/** The order of the server's Today query. */
export function compareInGroup(
	group: GroupName,
	a: TaskView,
	b: TaskView,
): number {
	if (group === "completed") {
		return (
			compareNullable(b.completedAt, a.completedAt, compareTime) ||
			compareText(a.id, b.id)
		);
	}
	return (
		(group === "overdue"
			? compareNullable(a.dueDate, b.dueDate, compareText)
			: 0) ||
		a.priority - b.priority ||
		compareTime(a.createdAt, b.createdAt) ||
		compareText(a.id, b.id)
	);
}

/** The weekday within the last 6 days, else the date, with its year if that differs. */
export function overdueLabel(dueDate: string, today: string): string {
	const due = utcDay(dueDate);
	const now = utcDay(today);
	const days = (now.getTime() - due.getTime()) / DAY_MS;
	if (days >= 1 && days <= 6) return weekday(due);
	return due.getUTCFullYear() === now.getUTCFullYear()
		? dayAndMonth(due)
		: `${dayAndMonth(due)} ${due.getUTCFullYear()}`;
}

/** Today, Tomorrow, else the weekday and date, with its year if that differs from today's. */
export function dueDayLabel(dueDate: string, today: string): string {
	const due = utcDay(dueDate);
	const now = utcDay(today);
	const days = (due.getTime() - now.getTime()) / DAY_MS;
	if (days === 0) return "Today";
	if (days === 1) return "Tomorrow";
	return due.getUTCFullYear() === now.getUTCFullYear()
		? dayLabel(dueDate)
		: `${dayLabel(dueDate)} ${due.getUTCFullYear()}`;
}

export type TodayModel = {
	date: string;
	subtitle: string;
	groups: Record<GroupName, GroupView>;
	more: Record<GroupName, number>;
	progress: { done: number; total: number; left: number };
	state: "list" | "all-done" | "empty";
	tomorrowSentence: string | null;
	completedLabel: string | null;
};

function stateOf({ done, total, left }: TodayData["progress"]) {
	if (total === 0) return "empty";
	return left === 0 && done > 0 ? "all-done" : "list";
}

function subtitleOf(
	date: string,
	state: TodayModel["state"],
	left: number,
): string {
	const day = dayLabel(date);
	if (state === "empty") return day;
	if (state === "all-done") return `${day} · all done`;
	return `${day} · ${left} ${left === 1 ? "task" : "tasks"} left`;
}

function tomorrowSentenceOf(count: number): string {
	const amount = COUNT_WORDS[count - 1] ?? String(count);
	return `Tomorrow starts with ${amount} ${count === 1 ? "task" : "tasks"}.`;
}

/** The tasks of a group that its list leaves out. */
function moreOf({ tasks, count }: GroupView): number {
	return Math.max(0, count - tasks.length);
}

export function todayModel(data: TodayData): TodayModel {
	const { date, overdue, today, completed, tomorrow, progress } = data;
	const state = stateOf(progress);
	return {
		date,
		subtitle: subtitleOf(date, state, progress.left),
		groups: { overdue, today, completed, tomorrow },
		more: {
			overdue: moreOf(overdue),
			today: moreOf(today),
			completed: moreOf(completed),
			tomorrow: moreOf(tomorrow),
		},
		progress,
		state,
		tomorrowSentence:
			state === "all-done" && tomorrow.count > 0
				? tomorrowSentenceOf(tomorrow.count)
				: null,
		completedLabel:
			completed.count > 0 ? `${completed.count} completed today` : null,
	};
}
