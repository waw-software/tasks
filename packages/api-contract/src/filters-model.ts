import type {
	DueChoice,
	FilterConditions,
	PriorityChoice,
} from "./filter-conditions.js";
import type {
	FilterConditionsView,
	FilterLabelRefView,
	FilterProjectRefView,
} from "./filters-client.js";
import { localToday } from "./today-model.js";

export type ChipKind = "project" | "priority" | "label" | "due";

export type SearchDraft = {
	text: string;
	conditions: Omit<FilterConditionsView, "text">;
};

export const CHIP_TITLES: Record<ChipKind, string> = {
	project: "Project",
	priority: "Priority",
	label: "Label",
	due: "Date",
};

export const PRIORITY_OPTIONS: readonly {
	value: PriorityChoice;
	label: string;
	chip: string;
}[] = [
	{ value: "p1", label: "Priority 1", chip: "P1" },
	{ value: "p1-p2", label: "Priority 1 or 2", chip: "P1 or P2" },
	{ value: "p1-p3", label: "Priority 1 to 3", chip: "P1 to P3" },
	{ value: "p4", label: "Priority 4", chip: "P4" },
];

export const DUE_OPTIONS: readonly { value: DueChoice; label: string }[] = [
	{ value: "today", label: "Today" },
	{ value: "overdue", label: "Overdue" },
	{ value: "this-week", label: "This week" },
	{ value: "no-date", label: "No date" },
];

export const SEARCH_IDLE_TEXT =
	"Type to search your tasks, or pick a condition.";
export const SEARCH_EMPTY_TEXT = "No tasks match.";
export const SAVE_HINT_TEXT =
	"Search often for the same thing? Save it as a filter and it shows up in Browse.";
export const FILTER_GONE_TEXT = "This filter no longer exists.";
export const FILTER_NAME_TAKEN_TEXT = "A filter with this name exists";
export const NEWER_APP_TEXT =
	"This filter was made by a newer version of the app. Edit it on a newer app.";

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
] as const;

const FILTER_NAME_MAX = 120;

function tasksText(count: number): string {
	return count === 1 ? "task" : "tasks";
}

export function chipText(
	kind: ChipKind,
	draft: SearchDraft,
	names: {
		project(id: string): string | null;
		label(id: string): string | null;
	},
): string {
	const title = CHIP_TITLES[kind];
	const conditions: Omit<FilterConditions, "text"> = draft.conditions;
	switch (kind) {
		case "project": {
			const id = conditions.project;
			if (id === undefined) return title;
			if (id === "inbox") return `${title}: Inbox`;
			return `${title}: ${names.project(id) ?? "Deleted project"}`;
		}
		case "label": {
			const id = conditions.label;
			if (id === undefined) return title;
			const name = names.label(id);
			return `${title}: ${name === null ? "Deleted label" : `@${name}`}`;
		}
		case "priority": {
			const value = conditions.priority;
			if (value === undefined) return title;
			const option = PRIORITY_OPTIONS.find((o) => o.value === value);
			return `${title}: ${option?.chip ?? value}`;
		}
		case "due": {
			const value = conditions.due;
			if (value === undefined) return title;
			const option = DUE_OPTIONS.find((o) => o.value === value);
			return `${title}: ${option?.label ?? value}`;
		}
	}
}

export function refText(
	ref: FilterProjectRefView | FilterLabelRefView | null,
	kind: "project" | "label",
): string {
	if (ref === null) return kind === "project" ? "Inbox" : "Deleted label";
	if (ref.state === "deleted") {
		return kind === "project" ? "Deleted project" : "Deleted label";
	}
	if (ref.state === "archived") return "Archived project";
	return kind === "label" ? `@${ref.name}` : ref.name;
}

export function openHeader(count: number): string {
	return `${count} open ${tasksText(count)}`;
}

export function filterCountLine(count: number): string {
	return `${count} ${tasksText(count)}`;
}

export function matchesHeader(count: number): string {
	return `Matches now · ${filterCountLine(count)}`;
}

export function matchesLine(count: number): string {
	return `Matches ${openHeader(count)} now.`;
}

export function moreText(count: number, listed: number): string | null {
	return count > listed ? `and ${count - listed} more` : null;
}

export function doneLabel(
	completedAt: string,
	timeZone: string,
	today: string,
): string {
	const date = localToday(new Date(completedAt), timeZone);
	const month = MONTHS[Number(date.slice(5, 7)) - 1];
	const day = Number(date.slice(8, 10));
	const year = date.slice(0, 4);
	const base = `Done on ${day} ${month}`;
	return year === today.slice(0, 4) ? base : `${base} ${year}`;
}

export function defaultFilterName(text: string): string {
	return [...text.trim()].slice(0, FILTER_NAME_MAX).join("").trimEnd();
}
