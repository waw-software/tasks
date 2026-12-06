// The pure view logic of quick add for every app: highlights, chips, the task to save and
// the schedule text of a row. No TypeBox at runtime: the types come from today-client.
import {
	checkLabelName,
	LABELS_PER_TASK_MAX,
	mergeLabelNames,
} from "./task-fields.js";
import { nameKey, type ProjectColorName } from "./project-fields.js";
import { checkTaskTitle, type TitleError } from "./task-title.js";
import type {
	NewTaskInput,
	ParseView,
	QuickAddToken,
	QuickAddTokenKind,
	TaskView,
} from "./today-client.js";
import { dueDayLabel, overdueLabel } from "./today-model.js";

export type ProjectChoice = {
	id: string;
	name: string;
	color: ProjectColorName;
};

export type HighlightSegment = {
	text: string;
	kind: QuickAddTokenKind | null;
	color?: ProjectColorName;
};

/** Keeps the #project of the view only when it names one of the projects (case ignored). */
export function matchProject(
	view: ParseView,
	projects: readonly ProjectChoice[],
): { view: ParseView; project: ProjectChoice | null } {
	if (view.project !== null) {
		const key = nameKey(view.project);
		const found = projects.find((p) => nameKey(p.name) === key);
		if (found !== undefined) return { view, project: found };
	}
	return {
		view: {
			...view,
			project: null,
			tokens: view.tokens.filter((token) => token.kind !== "project"),
		},
		project: null,
	};
}

/** The token kinds a server of these capabilities understands. */
export function shownKinds(
	hasCapability: (name: string) => boolean,
): ReadonlySet<QuickAddTokenKind> {
	const kinds = new Set<QuickAddTokenKind>();
	if (!hasCapability("quick-add")) return kinds;
	kinds.add("date");
	kinds.add("time");
	kinds.add("recurrence");
	kinds.add("priority");
	if (hasCapability("projects")) kinds.add("project");
	if (hasCapability("task-detail")) kinds.add("label");
	return kinds;
}

function usable(
	token: QuickAddToken,
	cursor: number,
	length: number,
	shown: ReadonlySet<QuickAddTokenKind>,
): boolean {
	return (
		shown.has(token.kind) &&
		Number.isSafeInteger(token.start) &&
		Number.isSafeInteger(token.end) &&
		token.start >= cursor &&
		token.start < token.end &&
		token.end <= length
	);
}

/** The text in order as segments; a token of a shown kind is one segment, the rest is plain. */
export function highlightSegments(
	text: string,
	tokens: QuickAddToken[],
	shown: ReadonlySet<QuickAddTokenKind>,
	project?: ProjectChoice | null,
): HighlightSegment[] {
	const segments: HighlightSegment[] = [];
	const push = (part: string, kind: QuickAddTokenKind | null) => {
		if (part.length === 0) return;
		const last = segments[segments.length - 1];
		if (kind === null && last !== undefined && last.kind === null) {
			last.text += part;
		} else if (kind === "project" && project != null) {
			segments.push({ text: part, kind, color: project.color });
		} else {
			segments.push({ text: part, kind });
		}
	};
	let cursor = 0;
	for (const token of tokens) {
		if (!usable(token, cursor, text.length, shown)) continue;
		push(text.slice(cursor, token.start), null);
		push(text.slice(token.start, token.end), token.kind);
		cursor = token.end;
	}
	push(text.slice(cursor), null);
	return segments;
}

export type QuickAddChip = {
	kind: QuickAddTokenKind;
	text: string;
	priority?: 1 | 2 | 3 | 4;
	color?: ProjectColorName;
};

/** What the parser understood, in the order date, recurrence, time, priority, project, labels. */
export function quickAddChips(
	view: ParseView,
	today: string,
	shown: ReadonlySet<QuickAddTokenKind>,
	project?: ProjectChoice | null,
): QuickAddChip[] {
	const chips: QuickAddChip[] = [];
	if (
		shown.has("date") &&
		view.dueDate !== null &&
		view.tokens.some((token) => token.kind === "date")
	) {
		chips.push({ kind: "date", text: dueDayLabel(view.dueDate, today) });
	}
	if (shown.has("recurrence") && view.recurrence !== null) {
		chips.push({ kind: "recurrence", text: view.recurrence.text });
	}
	if (shown.has("time") && view.dueTime !== null) {
		chips.push({ kind: "time", text: view.dueTime });
	}
	if (shown.has("priority") && view.priority !== null) {
		chips.push({
			kind: "priority",
			text: `Priority ${view.priority}`,
			priority: view.priority,
		});
	}
	if (shown.has("project") && view.project !== null) {
		chips.push(
			project != null
				? { kind: "project", text: project.name, color: project.color }
				: { kind: "project", text: view.project },
		);
	}
	if (shown.has("label")) {
		for (const label of view.labels) {
			chips.push({ kind: "label", text: `@${label}` });
		}
	}
	return chips;
}

export type ManualFields = {
	dueDate?: string | "none";
	dueTime?: string | "none";
	priority?: 1 | 2 | 3 | 4;
	labels?: string[];
	recurrence?: string | "none";
};

/** Text with each removed span replaced by a space, words joined by one space. */
function titleWithout(text: string, removed: QuickAddToken[]): string {
	let rest = "";
	let cursor = 0;
	for (const token of removed) {
		rest += `${text.slice(cursor, token.start)} `;
		cursor = token.end;
	}
	rest += text.slice(cursor);
	return rest.split(/\s+/).filter(Boolean).join(" ");
}

/** The current parse, its shown tokens, and the date a shown date or recurrence token gives. */
function parsedPartsOf(
	view: ParseView | null,
	text: string,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
): {
	parsed: ParseView | null;
	shownTokens: QuickAddToken[];
	parsedDate: string | null;
} {
	const parsed = quickAdd && view !== null && view.text === text ? view : null;
	const shownTokens: QuickAddToken[] = [];
	if (parsed !== null) {
		let cursor = 0;
		for (const token of parsed.tokens) {
			if (!usable(token, cursor, text.length, shown)) continue;
			shownTokens.push(token);
			cursor = token.end;
		}
	}
	const parsedDate =
		parsed !== null &&
		shownTokens.some(
			(token) => token.kind === "date" || token.kind === "recurrence",
		)
			? parsed.dueDate
			: null;
	return { parsed, shownTokens, parsedDate };
}

/**
 * Whether the due date of the task would be the default day: no manual date (a date or
 * "none") and no shown date or recurrence token in a current parse.
 */
export function usesDefaultDueDate(
	view: ParseView | null,
	text: string,
	manual: ManualFields,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
): boolean {
	return (
		manual.dueDate === undefined &&
		parsedPartsOf(view, text, shown, quickAdd).parsedDate === null
	);
}

/**
 * The task to create: the text without the tokens the app shows, the parsed values of those
 * tokens, and the manual fields over them. Without quick-add no dueTime or recurrence. The
 * default day is the due date when no manual date and no parsed date or recurrence gives one.
 */
export function taskInputOf(
	view: ParseView | null,
	text: string,
	manual: ManualFields,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
	projectId?: string | null,
	defaultDueDate?: string | null,
): NewTaskInput | { error: TitleError } {
	const raw = checkTaskTitle(text);
	if (
		!raw.ok &&
		(raw.error === "control-character" || raw.error === "malformed")
	) {
		return { error: raw.error };
	}
	const { parsed, shownTokens, parsedDate } = parsedPartsOf(
		view,
		text,
		shown,
		quickAdd,
	);
	const has = (kind: QuickAddTokenKind) =>
		shownTokens.some((token) => token.kind === kind);

	const dueDate =
		manual.dueDate === "none"
			? null
			: (manual.dueDate ?? parsedDate ?? defaultDueDate ?? null);
	// A time with no date stays in the title, unless the user chose "No date" or "No time".
	const timeRemoved =
		dueDate !== null || manual.dueDate === "none" || manual.dueTime === "none";
	const removed = shownTokens.filter(
		(token) => token.kind !== "time" || timeRemoved,
	);

	let title: string;
	if (parsed === null) {
		if (!raw.ok) return { error: raw.error };
		title = raw.title;
	} else {
		const checked = checkTaskTitle(titleWithout(text, removed));
		if (!checked.ok) return { error: checked.error };
		title = checked.title;
	}

	const parsedTime =
		parsed !== null && timeRemoved && has("time") ? parsed.dueTime : null;
	const parsedRule =
		parsed !== null && has("recurrence") && parsed.recurrence !== null
			? parsed.recurrence.rule
			: null;
	const parsedPriority =
		parsed !== null && has("priority") ? parsed.priority : null;

	const dueTime =
		!quickAdd || manual.dueTime === "none" || dueDate === null
			? null
			: (manual.dueTime ?? parsedTime);
	const recurrence =
		!quickAdd || dueDate === null || manual.recurrence === "none"
			? null
			: (manual.recurrence ?? parsedRule);
	const priority = manual.priority ?? parsedPriority;
	const labels = shown.has("label")
		? mergeLabelNames(
				[
					...(parsed !== null && has("label") ? parsed.labels : []),
					...(manual.labels ?? []),
				].filter((name) => checkLabelName(name).ok),
			).slice(0, LABELS_PER_TASK_MAX)
		: [];

	return {
		title,
		...(dueDate === null ? {} : { dueDate }),
		...(dueTime === null ? {} : { dueTime }),
		...(recurrence === null ? {} : { recurrence }),
		...(priority === null ? {} : { priority }),
		...(labels.length === 0 ? {} : { labels }),
		...(shown.has("project") && projectId != null ? { projectId } : {}),
	};
}

/** The placeholder hint of quick add for the kinds this server and app understand. */
export function quickAddHint(o: {
	labels: boolean;
	projects: boolean;
	desktop: boolean;
}): string {
	return `Type it the way you say it: dates, p1 to p4${o.projects ? ", #project" : ""}${o.labels ? ", @label" : ""}.${o.desktop ? " The shortcut works from any app while WAW Tasks is running." : ""}`;
}

const PLAIN_RULES = new Map<string, string>([
	["FREQ=DAILY", "Every day"],
	["FREQ=WEEKLY", "Every week"],
	["FREQ=MONTHLY", "Every month"],
	["FREQ=YEARLY", "Every year"],
	["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday"],
]);
const UNITS: Record<string, string> = {
	DAILY: "days",
	WEEKLY: "weeks",
	MONTHLY: "months",
	YEARLY: "years",
};
const WEEKDAY_NAMES: Record<string, string> = {
	SU: "Sunday",
	MO: "Monday",
	TU: "Tuesday",
	WE: "Wednesday",
	TH: "Thursday",
	FR: "Friday",
	SA: "Saturday",
};
const INTERVAL_RULE =
	/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])$/;
const WEEKDAY_RULE = /^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$/;
const MONTH_DAY_RULE = /^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01])$/;

function ordinal(day: number): string {
	if (day >= 11 && day <= 13) return `${day}th`;
	return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/** The server's wording of a rule, or null for a rule this client does not know. */
export function recurrenceText(rule: string): string | null {
	const plain = PLAIN_RULES.get(rule);
	if (plain !== undefined) return plain;
	const interval = INTERVAL_RULE.exec(rule);
	if (interval !== null) {
		return `Every ${interval[2]} ${UNITS[interval[1] as string]}`;
	}
	const weekday = WEEKDAY_RULE.exec(rule);
	if (weekday !== null) {
		return `Every ${WEEKDAY_NAMES[weekday[1] as string]}`;
	}
	const monthDay = MONTH_DAY_RULE.exec(rule);
	if (monthDay !== null) {
		return `Every month on the ${ordinal(Number(monthDay[1]))}`;
	}
	return null;
}

/** The second line of a Today row: overdue label, or on its day the time and the repeat. */
export function scheduleTextOf(
	task: TaskView,
	today: string,
): string | undefined {
	if (task.dueDate === null) return undefined;
	if (task.dueDate < today) return overdueLabel(task.dueDate, today);
	if (task.dueDate > today) return undefined;
	const parts: string[] = [];
	if (task.dueTime !== null) parts.push(task.dueTime);
	if (task.recurrence !== null) {
		const text = recurrenceText(task.recurrence);
		if (text !== null) parts.push(text);
	}
	return parts.length === 0 ? undefined : parts.join(" · ");
}

export type ManualDateChoice =
	| "today"
	| "tomorrow"
	| "this-weekend"
	| "next-week";

/** The date of a shortcut, or null past 9999-12-31. */
export function manualDueDate(
	choice: ManualDateChoice,
	today: string,
): string | null {
	const [year, month, day] = today.split("-").map(Number) as [
		number,
		number,
		number,
	];
	// Date.UTC would read the years 0 to 99 as 1900 to 1999.
	const date = new Date(0);
	date.setUTCFullYear(year, month - 1, day);
	const weekday = date.getUTCDay();
	const offsets: Record<ManualDateChoice, number> = {
		today: 0,
		tomorrow: 1,
		"this-weekend": (6 - weekday + 7) % 7,
		"next-week": (1 - weekday + 7) % 7 || 7,
	};
	date.setUTCDate(date.getUTCDate() + offsets[choice]);
	if (date.getUTCFullYear() > 9999) return null;
	const pad = (value: number, size: number) =>
		String(value).padStart(size, "0");
	return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}
