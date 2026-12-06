import type {
	FilterTasksView,
	FilterView,
	SearchDraft,
	SearchQuery,
	SearchView,
	TaskView,
} from "@waw/api-contract/today";
import {
	FILTER_IDS,
	rentReply,
	SEARCH_TODAY,
} from "../search/search-fixtures.ts";
import { PROJECT_IDS } from "../today/today-fixtures.ts";

export const FILTER_TODAY = SEARCH_TODAY;

const work = { id: PROJECT_IDS.work, name: "Work", color: "blue" } as const;

function workTask(
	n: number,
	title: string,
	priority: 1 | 2 | 3 | 4,
	dueDate: string,
	dueTime: string | null,
	completedAt: string | null = null,
): TaskView {
	return {
		id: `00000000-0000-4000-8000-0000000000d${n}`,
		title,
		priority,
		dueDate,
		dueTime,
		recurrence: null,
		completedAt,
		createdAt: "2026-10-01T08:00:00.000Z",
		description: null,
		parentId: null,
		labels: [],
		subtasks: { done: 0, total: 0 },
		project: work,
		sectionId: null,
	};
}

const sendReport = workTask(
	1,
	"Send the weekly report",
	2,
	"2026-11-23",
	"10:00",
);
const releaseNotes = workTask(
	2,
	"Prepare the release notes",
	1,
	"2026-11-26",
	"15:00",
);
const reviewPr = workTask(3, "Review the pull request", 2, "2026-11-22", null);
const offsite = workTask(4, "Plan the offsite", 3, "2026-11-27", null);
const venue = workTask(5, "Book the venue", 4, "2026-11-28", null);
const agenda = workTask(
	6,
	"Send the agenda",
	2,
	"2026-11-20",
	null,
	"2026-11-20T10:00:00Z",
);

export const weekDraft: SearchDraft = {
	text: "",
	conditions: { project: PROJECT_IDS.work, due: "this-week" },
};

export const weekFilter: FilterView = {
	id: FILTER_IDS.week,
	name: "This week at work",
	conditions: { project: PROJECT_IDS.work, due: "this-week" },
	unknownKeys: [],
	createdAt: "2026-10-02T08:00:00.000Z",
	project: {
		state: "live",
		id: PROJECT_IDS.work,
		name: "Work",
		color: "blue",
	},
	label: null,
};

export const weekPreviewReply: SearchView = {
	open: { tasks: [sendReport, releaseNotes, reviewPr], count: 5 },
	completed: null,
};

export const rentPreviewReply: SearchView = {
	open: rentReply.open,
	completed: null,
};

export function previewReply(query: SearchQuery): SearchView {
	return query.conditions.project === PROJECT_IDS.work
		? weekPreviewReply
		: rentPreviewReply;
}

export const weekTasksReply: FilterTasksView = {
	filter: weekFilter,
	open: {
		tasks: [sendReport, releaseNotes, reviewPr, offsite, venue],
		count: 5,
	},
	completed: { tasks: [agenda], count: 1 },
};

export function filterWith(over: Partial<FilterView>): FilterView {
	return { ...weekFilter, ...over };
}

export const archivedProjectFilter: FilterView = filterWith({
	conditions: { project: PROJECT_IDS.old },
	project: {
		state: "archived",
		id: PROJECT_IDS.old,
		name: "Old",
		color: "black",
	},
});

const DELETED_PROJECT_ID = "00000000-0000-4000-8000-0000000000c9";
const DELETED_LABEL_ID = "00000000-0000-4000-8000-0000000000a9";

export const deletedProjectFilter: FilterView = filterWith({
	conditions: { project: DELETED_PROJECT_ID },
	project: { state: "deleted", id: DELETED_PROJECT_ID },
});

export const deletedLabelFilter: FilterView = filterWith({
	conditions: { label: DELETED_LABEL_ID },
	project: null,
	label: { state: "deleted", id: DELETED_LABEL_ID },
});

export const newerFilter: FilterView = filterWith({
	unknownKeys: ["color"],
	conditions: { ...weekFilter.conditions, text: "report" },
});
