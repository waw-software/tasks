// The task-detail screen model of web and mobile: pure, no TypeBox, no platform types, no host locale or zone.
import { recurrenceText } from "./quick-add-client.js";
import type { LabelCountView, TaskDetailView } from "./task-detail-client.js";
import {
	checkLabelName,
	LABELS_PER_TASK_MAX,
	labelKey,
} from "./task-fields.js";
import type { TaskView } from "./today-client.js";
import { dueDayLabel } from "./today-model.js";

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
const FULL_WEEKDAYS = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];
const BYDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

const FREQ_OF_UNIT = {
	days: "DAILY",
	weeks: "WEEKLY",
	months: "MONTHLY",
	years: "YEARLY",
} as const;
const UNIT_OF_FREQ = {
	DAILY: "days",
	WEEKLY: "weeks",
	MONTHLY: "months",
	YEARLY: "years",
} as const;
const PLAIN_RULE = /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)$/;
const INTERVAL_RULE =
	/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])$/;
const WEEKDAY_RULE = /^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$/;
const WEEKDAYS_RULE = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
const MONTH_DAY_RULE = /^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01])$/;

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

/** "Tue 1 Dec", with the year when it is not today's; never "Today" or "Tomorrow". */
function dateText(date: string, today: string): string {
	const day = utcDay(date);
	const text = `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
	const year = day.getUTCFullYear();
	return year === utcDay(today).getUTCFullYear() ? text : `${text} ${year}`;
}

function ordinal(day: number): string {
	if (day >= 11 && day <= 13) return `${day}th`;
	return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/** The Due line of the detail. */
export function dueText(
	task: Pick<TaskView, "dueDate" | "dueTime" | "recurrence">,
	today: string,
): string {
	if (task.dueDate === null) return "No date";
	const repeat =
		task.recurrence === null ? null : recurrenceText(task.recurrence);
	const base = repeat ?? dueDayLabel(task.dueDate, today);
	return task.dueTime === null ? base : `${base}, ${task.dueTime}`;
}

export function priorityText(p: 1 | 2 | 3 | 4): string {
	return `Priority ${p}`;
}

function footerWords(rule: string): string | null {
	if (rule === WEEKDAYS_RULE) return "every weekday";
	const plain = PLAIN_RULE.exec(rule);
	if (plain !== null) {
		return {
			DAILY: "daily",
			WEEKLY: "weekly",
			MONTHLY: "monthly",
			YEARLY: "yearly",
		}[plain[1] as keyof typeof UNIT_OF_FREQ];
	}
	const interval = INTERVAL_RULE.exec(rule);
	if (interval !== null) {
		return `every ${interval[2]} ${UNIT_OF_FREQ[interval[1] as keyof typeof UNIT_OF_FREQ]}`;
	}
	if (WEEKDAY_RULE.test(rule)) return "weekly";
	if (MONTH_DAY_RULE.test(rule)) return "monthly";
	return null;
}

/** The line under the repeat of the detail: the next occurrence of an open or a completed repeating task. */
export function repeatFooter(
	task: TaskDetailView,
	today: string,
	next?: TaskView | null,
): string | null {
	if (task.completedAt !== null) {
		const nextDate = next?.dueDate ?? null;
		return nextDate === null ? null : `Next on ${dateText(nextDate, today)}`;
	}
	if (task.recurrence === null) return null;
	const words = footerWords(task.recurrence);
	if (words === null) return null;
	return task.nextDueDate === null
		? `Repeats ${words}`
		: `Repeats ${words} · next on ${dateText(task.nextDueDate, today)}`;
}

export function subtasksHeader(done: number, total: number): string {
	return total === 0 ? "SUBTASKS" : `SUBTASKS · ${done} OF ${total}`;
}

export function deleteConfirm(
	title: string,
	subtasks: number,
): { title: string; body: string | null } {
	let body: string | null = null;
	if (subtasks === 1) body = "Its 1 subtask is deleted with it.";
	else if (subtasks >= 2)
		body = `Its ${subtasks} subtasks are deleted with it.`;
	return { title: `Delete “${title}”?`, body };
}

export type RepeatOption =
	| { label: string; rule: string | null }
	| { label: "Custom"; rule: "custom" };

export function repeatOptions(dueDate: string): RepeatOption[] {
	const day = utcDay(dueDate);
	const weekday = day.getUTCDay();
	const monthDay = day.getUTCDate();
	return [
		{ label: "Never", rule: null },
		{ label: "Every day", rule: "FREQ=DAILY" },
		{
			label: `Every week on ${FULL_WEEKDAYS[weekday]}`,
			rule: `FREQ=WEEKLY;BYDAY=${BYDAY_CODES[weekday]}`,
		},
		{
			label: `Every month on the ${ordinal(monthDay)}`,
			rule: `FREQ=MONTHLY;BYMONTHDAY=${monthDay}`,
		},
		{ label: "Custom", rule: "custom" },
	];
}

export type CustomRepeat = {
	n: number;
	unit: "days" | "weeks" | "months" | "years";
	weekday?: "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU" | "weekdays";
	monthDay?: number;
};

/** The rule of a custom repeat, or null when the server would not accept it. */
export function customRule(c: CustomRepeat): string | null {
	if (!Number.isInteger(c.n) || c.n < 1 || c.n > 999) return null;
	const frequency = FREQ_OF_UNIT[c.unit];
	if (frequency === undefined) return null;
	const hasWeekday = c.weekday !== undefined;
	const hasMonthDay = c.monthDay !== undefined;
	if (hasWeekday && hasMonthDay) return null;
	if (hasWeekday) {
		if (c.unit !== "weeks" || c.n !== 1) return null;
		if (c.weekday === "weekdays") return WEEKDAYS_RULE;
		if (!(BYDAY_CODES as readonly string[]).includes(c.weekday as string)) {
			return null;
		}
		return `FREQ=WEEKLY;BYDAY=${c.weekday}`;
	}
	if (hasMonthDay) {
		const monthDay = c.monthDay as number;
		if (c.unit !== "months" || c.n !== 1) return null;
		if (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31) {
			return null;
		}
		return `FREQ=MONTHLY;BYMONTHDAY=${monthDay}`;
	}
	return c.n === 1 ? `FREQ=${frequency}` : `FREQ=${frequency};INTERVAL=${c.n}`;
}

/** The custom repeat of a rule of the server's subset, or null for any other rule. */
export function parseCustom(rule: string): CustomRepeat | null {
	const plain = PLAIN_RULE.exec(rule);
	if (plain !== null) {
		return { n: 1, unit: UNIT_OF_FREQ[plain[1] as keyof typeof UNIT_OF_FREQ] };
	}
	const interval = INTERVAL_RULE.exec(rule);
	if (interval !== null) {
		return {
			n: Number(interval[2]),
			unit: UNIT_OF_FREQ[interval[1] as keyof typeof UNIT_OF_FREQ],
		};
	}
	if (rule === WEEKDAYS_RULE) {
		return { n: 1, unit: "weeks", weekday: "weekdays" };
	}
	const weekday = WEEKDAY_RULE.exec(rule);
	if (weekday !== null) {
		return {
			n: 1,
			unit: "weeks",
			weekday: weekday[1] as NonNullable<CustomRepeat["weekday"]>,
		};
	}
	const monthDay = MONTH_DAY_RULE.exec(rule);
	if (monthDay !== null) {
		return { n: 1, unit: "months", monthDay: Number(monthDay[1]) };
	}
	return null;
}

/** The weeks of a "YYYY-MM" month, Monday first: 7 cells each, a "YYYY-MM-DD" date or null for padding. */
export function monthGrid(month: string): (string | null)[][] {
	const [year, monthNumber] = month.split("-").map(Number) as [number, number];
	const lead = (utcDay(`${month}-01`).getUTCDay() + 6) % 7;
	const last = new Date(0);
	last.setUTCFullYear(year, monthNumber, 0);
	const days = last.getUTCDate();
	const cells: (string | null)[] = Array.from({ length: lead }, () => null);
	for (let day = 1; day <= days; day += 1) {
		cells.push(`${month}-${String(day).padStart(2, "0")}`);
	}
	while (cells.length % 7 !== 0) cells.push(null);
	const weeks: (string | null)[][] = [];
	for (let start = 0; start < cells.length; start += 7) {
		weeks.push(cells.slice(start, start + 7));
	}
	return weeks;
}

export function nextOccurrenceLine(
	nextDue: string,
	time: string | null,
	today: string,
): string {
	return `Next one appears after you complete this one: ${dateText(nextDue, today)}${time ? `, ${time}` : ""}.`;
}

export type LabelRow = { label: LabelCountView; checked: boolean };

export function labelPickerRows(
	labels: LabelCountView[],
	selected: string[],
	query: string,
): { rows: LabelRow[]; create: string | null; full: boolean } {
	const trimmed = query.trim();
	const q = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
	const key = labelKey(q);
	const selectedKeys = new Set(selected.map(labelKey));
	const rows = labels
		.filter((label) => labelKey(label.name).includes(key))
		.map((label) => ({
			label,
			checked: selectedKeys.has(labelKey(label.name)),
		}));
	const exists =
		selectedKeys.has(key) ||
		labels.some((label) => labelKey(label.name) === key);
	return {
		rows,
		create: q !== "" && checkLabelName(q).ok && !exists ? q : null,
		full: selectedKeys.size >= LABELS_PER_TASK_MAX,
	};
}
