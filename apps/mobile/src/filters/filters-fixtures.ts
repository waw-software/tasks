// Shared by the P9 tests and the gallery: no react-native import, no jest globals.
import type { ConnectResult, FiltersBridge } from "@waw/api-contract/connect";
import type {
	FilterPatch,
	FilterTasksView,
	FilterView,
	NewFilterInput,
	SearchQuery,
	SearchView,
	TaskView,
} from "@waw/api-contract/today";
import { MONEY_ID, WORK_ID } from "../search/search-fixtures";
import { fixtureTask } from "../today/today-fixtures";

export { manualClock } from "../search/search-fixtures";

export const FILTERS_TODAY = "2026-11-22"; // a Sunday

const WORK = { id: WORK_ID, name: "Work", color: "blue" } as const;
const MONEY = { id: MONEY_ID, name: "money", color: "green" } as const;

export const THIS_WEEK_ID = "00000000-0000-4000-8000-000000000402";
export const PRIORITY_ONE_ID = "00000000-0000-4000-8000-000000000401";
export const DELETED_PROJECT_ID = "00000000-0000-4000-8000-0000000000d1";
export const ARCHIVED_PROJECT_ID = "00000000-0000-4000-8000-0000000000b5"; // "Old" in navList
export const DELETED_LABEL_ID = "00000000-0000-4000-8000-0000000000d2";

export const thisWeekAtWork: FilterView = {
	id: THIS_WEEK_ID,
	name: "This week at work",
	conditions: { project: WORK_ID, due: "this-week" },
	unknownKeys: [],
	createdAt: "2026-11-06T08:00:00.000Z",
	project: { state: "live", ...WORK },
	label: null,
};

export const priorityOne: FilterView = {
	id: PRIORITY_ONE_ID,
	name: "Priority 1",
	conditions: { priority: "p1" },
	unknownKeys: [],
	createdAt: "2026-11-05T08:00:00.000Z",
	project: null,
	label: null,
};

export const deletedProjectFilter: FilterView = {
	id: "00000000-0000-4000-8000-000000000403",
	name: "Old plans",
	conditions: { project: DELETED_PROJECT_ID },
	unknownKeys: [],
	createdAt: "2026-11-07T08:00:00.000Z",
	project: { state: "deleted", id: DELETED_PROJECT_ID },
	label: null,
};

export const archivedProjectFilter: FilterView = {
	id: "00000000-0000-4000-8000-000000000404",
	name: "Archived stuff",
	conditions: { project: ARCHIVED_PROJECT_ID },
	unknownKeys: [],
	createdAt: "2026-11-08T08:00:00.000Z",
	project: {
		state: "archived",
		id: ARCHIVED_PROJECT_ID,
		name: "Old",
		color: "black",
	},
	label: null,
};

export const deletedLabelFilter: FilterView = {
	id: "00000000-0000-4000-8000-000000000405",
	name: "Gone label",
	conditions: { label: DELETED_LABEL_ID },
	unknownKeys: [],
	createdAt: "2026-11-09T08:00:00.000Z",
	project: null,
	label: { state: "deleted", id: DELETED_LABEL_ID },
};

/** Made by a newer app: one condition key this client does not know. */
export const newerFilter: FilterView = {
	id: "00000000-0000-4000-8000-000000000406",
	name: "From the future",
	conditions: { priority: "p1" },
	unknownKeys: ["colour"],
	createdAt: "2026-11-10T08:00:00.000Z",
	project: null,
	label: null,
};

const weeklyReport: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000501",
	title: "Send the weekly report",
	priority: 2,
	dueDate: "2026-11-23",
	dueTime: "10:00",
	project: WORK,
});
const releaseNotes: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000502",
	title: "Prepare the release notes",
	priority: 1,
	dueDate: "2026-11-26",
	dueTime: "15:00",
	project: WORK,
});
const pullRequest: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000503",
	title: "Review the pull request",
	priority: 2,
	dueDate: FILTERS_TODAY,
	project: WORK,
});
const offsite: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000504",
	title: "Book the offsite venue",
	priority: 3,
	dueDate: "2026-11-24",
	project: WORK,
	labels: [MONEY],
});
const calendar: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000505",
	title: "Update the team calendar",
	priority: 4,
	dueDate: "2026-11-25",
	project: WORK,
});
const sprintBoard: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000506",
	title: "Close the sprint board",
	priority: 2,
	dueDate: "2026-11-20",
	completedAt: "2026-11-20T16:00:00.000Z",
	project: WORK,
});
const auditEmail: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000507",
	title: "Reply to the audit email",
	priority: 3,
	dueDate: "2026-11-19",
	completedAt: "2026-11-19T09:30:00.000Z",
	project: WORK,
});
const expenseReport: TaskView = fixtureTask({
	id: "00000000-0000-4000-8000-000000000508",
	title: "File the expense report",
	priority: 4,
	dueDate: "2026-11-18",
	completedAt: "2026-11-18T14:00:00.000Z",
	project: WORK,
});

export const thisWeekTasks: FilterTasksView = {
	filter: thisWeekAtWork,
	open: {
		tasks: [weeklyReport, releaseNotes, pullRequest, offsite, calendar],
		count: 5,
	},
	completed: { tasks: [sprintBoard, auditEmail, expenseReport], count: 3 },
};

/** The preview of the edit screen: 3 rows shown of 5. */
export const previewFive: SearchView = {
	open: { tasks: [weeklyReport, releaseNotes, pullRequest], count: 5 },
	completed: null,
};

export const previewTwo: SearchView = {
	open: { tasks: [releaseNotes, pullRequest], count: 2 },
	completed: null,
};

const createdAt = "2026-11-22T12:00:00.000Z";

/**
 * A bridge that records `search`, `create` and `update` and answers the happy path:
 * a search with priority p1 gives previewTwo, any other previewFive; create and update
 * give back the filter they were asked for. `over` replaces any call; replaced calls
 * are recorded too.
 */
export function fakeFiltersBridge(over: Partial<FiltersBridge> = {}): {
	bridge: FiltersBridge;
	calls: {
		search: SearchQuery[];
		create: NewFilterInput[];
		update: [string, FilterPatch][];
	};
} {
	const calls = {
		search: [] as SearchQuery[],
		create: [] as NewFilterInput[],
		update: [] as [string, FilterPatch][],
	};
	const bridge: FiltersBridge = {
		search: async (query) => {
			calls.search.push(query);
			if (over.search !== undefined) return over.search(query);
			const reply: ConnectResult<SearchView> = {
				ok: true,
				value: query.conditions.priority === "p1" ? previewTwo : previewFive,
			};
			return reply;
		},
		list: over.list ?? (async () => ({ ok: true, value: [] })),
		tasks: over.tasks ?? (async () => ({ ok: true, value: thisWeekTasks })),
		create: async (input) => {
			calls.create.push(input);
			if (over.create !== undefined) return over.create(input);
			return {
				ok: true,
				value: {
					id: "00000000-0000-4000-8000-000000000410",
					name: input.name,
					conditions: input.conditions,
					unknownKeys: [],
					createdAt,
					project: null,
					label: null,
				},
			};
		},
		update: async (id, patch) => {
			calls.update.push([id, patch]);
			if (over.update !== undefined) return over.update(id, patch);
			return {
				ok: true,
				value: {
					...thisWeekAtWork,
					id,
					name: patch.name ?? thisWeekAtWork.name,
					conditions: patch.conditions ?? thisWeekAtWork.conditions,
				},
			};
		},
	};
	return { bridge, calls };
}
