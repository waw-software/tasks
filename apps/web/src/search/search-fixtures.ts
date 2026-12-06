import type {
	FilterSummaryView,
	SearchDraft,
	SearchQuery,
	SearchResultState,
	SearchRow,
	SearchSnapshot,
	SearchView,
	TaskView,
} from "@waw/api-contract/today";
import { PROJECT_IDS } from "../today/today-fixtures.ts";

export const SEARCH_TODAY = "2026-11-22";
export const SEARCH_TZ = "UTC";

export const FILTER_IDS = {
	p1: "00000000-0000-4000-8000-0000000000f1",
	week: "00000000-0000-4000-8000-0000000000f2",
};

export const galleryFilters: FilterSummaryView[] = [
	{
		id: FILTER_IDS.p1,
		name: "Priority 1",
		conditions: { priority: "p1" },
		unknownKeys: [],
		createdAt: "2026-10-01T08:00:00.000Z",
		project: null,
		label: null,
		count: 3,
	},
	{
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
		count: 5,
	},
];

export const rentDraft: SearchDraft = {
	text: "rent",
	conditions: { project: PROJECT_IDS.home },
};

const home = { id: PROJECT_IDS.home, name: "Home", color: "red" } as const;
const money = {
	id: "00000000-0000-4000-8000-0000000000a1",
	name: "money",
	color: "green",
} as const;

const payRent: TaskView = {
	id: "00000000-0000-4000-8000-0000000000b1",
	title: "Pay rent",
	priority: 1,
	dueDate: SEARCH_TODAY,
	dueTime: "09:00",
	recurrence: "monthly",
	completedAt: null,
	createdAt: "2026-10-01T08:00:00.000Z",
	description: null,
	parentId: null,
	labels: [money],
	subtasks: { done: 0, total: 0 },
	project: home,
	sectionId: null,
};

const insurance: TaskView = {
	id: "00000000-0000-4000-8000-0000000000b2",
	title: "Renew the rental insurance",
	priority: 3,
	dueDate: "2026-12-10",
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: "2026-10-02T08:00:00.000Z",
	description: null,
	parentId: null,
	labels: [money],
	subtasks: { done: 0, total: 0 },
	project: home,
	sectionId: null,
};

const paidRent: TaskView = {
	id: "00000000-0000-4000-8000-0000000000b3",
	title: "Pay rent",
	priority: 1,
	dueDate: "2026-10-01",
	dueTime: null,
	recurrence: null,
	completedAt: "2026-10-01T12:00:00Z",
	createdAt: "2026-09-01T08:00:00.000Z",
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: home,
	sectionId: null,
};

export const rentReply: SearchView = {
	open: { tasks: [payRent, insurance], count: 2 },
	completed: { tasks: [paidRent], count: 1 },
};

export function searchReply(_query: SearchQuery): SearchView {
	return rentReply;
}

function rowsOf(tasks: TaskView[], checked: boolean): SearchRow[] {
	return tasks.map((task) => ({ task, checked, pending: false }));
}

export function readySearch(
	over: Partial<SearchResultState> & { draft?: SearchDraft } = {},
): SearchSnapshot {
	return {
		status: "ready",
		draft: rentDraft,
		open: rowsOf(rentReply.open.tasks, false),
		openCount: rentReply.open.count,
		completed: rowsOf(rentReply.completed?.tasks ?? [], true),
		completedCount: rentReply.completed?.count ?? 0,
		failure: null,
		...over,
	};
}
