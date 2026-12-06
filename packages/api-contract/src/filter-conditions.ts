// The filter conditions of every app and the server: pure, no TypeBox, no clock.
import { DEVICE_TOKEN_ID_PATTERN } from "./credential-patterns.js";
import { hasControlCharacter, hasLoneSurrogate } from "./task-title.js";
import { firstMonday, LAST_DATE } from "./upcoming-model.js";

export const FILTERS_MAX = 200;
/** Code points, after trim. */
export const FILTER_TEXT_MAX = 200;
export const FILTER_PREVIEW_ROWS = 3;
export const PRIORITY_CHOICES = ["p1", "p1-p2", "p1-p3", "p4"] as const;
export const DUE_CHOICES = [
	"today",
	"overdue",
	"this-week",
	"no-date",
] as const;
export const CONDITION_KEYS = [
	"text",
	"project",
	"label",
	"priority",
	"due",
] as const;

export type PriorityChoice = (typeof PRIORITY_CHOICES)[number];
export type DueChoice = (typeof DUE_CHOICES)[number];
export type FilterConditions = {
	text?: string;
	project?: "inbox" | string;
	label?: string;
	priority?: PriorityChoice;
	due?: DueChoice;
};

export type ConditionCheck =
	| { ok: true; value: FilterConditions }
	| { ok: false; reason: "unknown-key" | "bad-value" };

export type DueRange =
	| { kind: "on"; date: string }
	| { kind: "before"; date: string }
	| { kind: "between"; from: string; to: string }
	| { kind: "none" };

const DAY_MS = 86_400_000;
const UUID = new RegExp(DEVICE_TOKEN_ID_PATTERN);

function isKnownKey(key: string): boolean {
	return (CONDITION_KEYS as readonly string[]).includes(key);
}

function isPriority(value: unknown): value is PriorityChoice {
	return (PRIORITY_CHOICES as readonly unknown[]).includes(value);
}

function isDue(value: unknown): value is DueChoice {
	return (DUE_CHOICES as readonly unknown[]).includes(value);
}

function checkText(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}
	if (hasControlCharacter(value) || hasLoneSurrogate(value)) {
		return null;
	}
	const trimmed = value.trim();
	if (trimmed.length < 1 || [...trimmed].length > FILTER_TEXT_MAX) {
		return null;
	}
	return trimmed;
}

/** Exactly the known keys; text trimmed 1..200 code points; ids lower-cased. */
export function checkConditions(value: unknown): ConditionCheck {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { ok: false, reason: "bad-value" };
	}
	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) {
		return { ok: false, reason: "bad-value" };
	}
	const input = value as Record<string, unknown>;
	if (Object.keys(input).some((key) => !isKnownKey(key))) {
		return { ok: false, reason: "unknown-key" };
	}
	const out: FilterConditions = {};
	if ("text" in input) {
		const text = checkText(input.text);
		if (text === null) {
			return { ok: false, reason: "bad-value" };
		}
		out.text = text;
	}
	if ("project" in input) {
		const project = input.project;
		if (project === "inbox") {
			out.project = "inbox";
		} else if (typeof project === "string" && UUID.test(project)) {
			out.project = project.toLowerCase();
		} else {
			return { ok: false, reason: "bad-value" };
		}
	}
	if ("label" in input) {
		const label = input.label;
		if (typeof label !== "string" || !UUID.test(label)) {
			return { ok: false, reason: "bad-value" };
		}
		out.label = label.toLowerCase();
	}
	if ("priority" in input) {
		if (!isPriority(input.priority)) {
			return { ok: false, reason: "bad-value" };
		}
		out.priority = input.priority;
	}
	if ("due" in input) {
		if (!isDue(input.due)) {
			return { ok: false, reason: "bad-value" };
		}
		out.due = input.due;
	}
	return { ok: true, value: out };
}

export function isEmptyConditions(c: FilterConditions): boolean {
	return CONDITION_KEYS.every((key) => c[key] === undefined);
}

/** Trim, split on /\s+/u, drop empties, de-duplicate (exact, after toLowerCase). */
export function searchWords(text: string): string[] {
	const seen = new Set<string>();
	const words: string[] = [];
	for (const word of text.trim().split(/\s+/u)) {
		if (word.length === 0) {
			continue;
		}
		const key = word.toLowerCase();
		if (!seen.has(key)) {
			seen.add(key);
			words.push(word);
		}
	}
	return words;
}

/** "%" + word with "\", "%" and "_" escaped by "\" + "%"; used with ESCAPE '\'. */
export function likePattern(word: string): string {
	return `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function utcMs(date: string): number {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const result = new Date(0);
	result.setUTCFullYear(year, month - 1, day);
	return result.getTime();
}

function dateOf(ms: number): string {
	const day = new Date(ms);
	const year = String(day.getUTCFullYear()).padStart(4, "0");
	const month = String(day.getUTCMonth() + 1).padStart(2, "0");
	const date = String(day.getUTCDate()).padStart(2, "0");
	return `${year}-${month}-${date}`;
}

/** today → on; overdue → before today; no-date → none;
 *  this-week → today to the Sunday after the next Monday, capped at 9999-12-31. */
export function dueRange(due: DueChoice, today: string): DueRange {
	if (due === "today") {
		return { kind: "on", date: today };
	}
	if (due === "overdue") {
		return { kind: "before", date: today };
	}
	if (due === "no-date") {
		return { kind: "none" };
	}
	const end = Math.min(
		utcMs(firstMonday(today)) + 6 * DAY_MS,
		utcMs(LAST_DATE),
	);
	return { kind: "between", from: today, to: dateOf(end) };
}

/** Keys of a decoded reply object that this client does not know. */
export function unknownConditionKeys(value: Record<string, unknown>): string[] {
	return Object.keys(value).filter((key) => !isKnownKey(key));
}
