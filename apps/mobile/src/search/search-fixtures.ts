// Shared by the P8 tests and the gallery: no react-native import, no jest globals.
import type { ConnectResult } from "@waw/api-contract/connect";
import type {
	FilterSummaryView,
	SearchPort,
	SearchQuery,
	SearchSnapshot,
	SearchStore,
	SearchView,
	TaskView,
	TodayClock,
} from "@waw/api-contract/today";
import { fixtureTask } from "../today/today-fixtures";

export const SEARCH_TODAY = "2026-11-22"; // a Sunday
export const SEARCH_NOW = "2026-11-22T12:00:00.000Z";
export const SEARCH_TZ = "UTC";

// The ids of navList / navLabels in today-fixtures.ts.
export const HOME_ID = "00000000-0000-4000-8000-0000000000b4";
export const WORK_ID = "00000000-0000-4000-8000-0000000000b2";
export const MONEY_ID = "00000000-0000-4000-8000-0000000000a1";

export const PAY_RENT_ID = "00000000-0000-4000-8000-000000000301";
export const RENEW_ID = "00000000-0000-4000-8000-000000000302";
export const PAID_RENT_ID = "00000000-0000-4000-8000-000000000303";

const HOME = { id: HOME_ID, name: "Home", color: "red" } as const;
const WORK = { id: WORK_ID, name: "Work", color: "blue" } as const;
const MONEY = { id: MONEY_ID, name: "money", color: "green" } as const;

/** A clock whose timers run only when `fire()` is called. */
export function manualClock(now: string = SEARCH_NOW): {
	clock: TodayClock;
	pending(): number;
	fire(): void;
} {
	const timers = new Set<() => void>();
	const clock: TodayClock = {
		now: () => new Date(now),
		timeZone: () => SEARCH_TZ,
		setTimer(_ms, run) {
			timers.add(run);
			return () => {
				timers.delete(run);
			};
		},
	};
	return {
		clock,
		pending: () => timers.size,
		fire() {
			const due = [...timers];
			timers.clear();
			for (const run of due) run();
		},
	};
}

const payRent: TaskView = fixtureTask({
	id: PAY_RENT_ID,
	title: "Pay rent",
	priority: 1,
	dueDate: SEARCH_TODAY,
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	labels: [MONEY],
	project: HOME,
});
const renew: TaskView = fixtureTask({
	id: RENEW_ID,
	title: "Renew the rental insurance",
	priority: 3,
	dueDate: "2026-12-10",
	labels: [MONEY],
	project: HOME,
});
const paidRent: TaskView = fixtureTask({
	id: PAID_RENT_ID,
	title: "Pay rent",
	priority: 1,
	dueDate: "2026-10-01",
	completedAt: "2026-10-01T09:00:00.000Z",
	labels: [MONEY],
	project: HOME,
});

export const rentResult: SearchView = {
	open: { tasks: [payRent, renew], count: 2 },
	completed: { tasks: [paidRent], count: 1 },
};

export const noMatchResult: SearchView = {
	open: { tasks: [], count: 0 },
	completed: { tasks: [], count: 0 },
};

export const searchReadySnapshot: SearchSnapshot = {
	status: "ready",
	draft: { text: "rent", conditions: { project: HOME_ID } },
	open: rentResult.open.tasks.map((task) => ({
		task,
		checked: false,
		pending: false,
	})),
	openCount: rentResult.open.count,
	completed: (rentResult.completed?.tasks ?? []).map((task) => ({
		task,
		checked: true,
		pending: false,
	})),
	completedCount: rentResult.completed?.count ?? 0,
	failure: null,
};

export function fixedSearchStore(snapshot: SearchSnapshot): SearchStore {
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		setText: () => {},
		setCondition: () => {},
		setDraft: () => {},
		refresh: async () => {},
		toggle: async () => {},
		onResume: () => {},
		dispose: () => {},
	};
}

function allTasks(view: SearchView): TaskView[] {
	return [...view.open.tasks, ...(view.completed?.tasks ?? [])];
}

export function fakeSearchPort(
	reply: ConnectResult<SearchView> = { ok: true, value: rentResult },
): {
	port: SearchPort & {
		setCompleted(
			id: string,
			completed: boolean,
			date?: string,
		): Promise<ConnectResult<TaskView>>;
	};
	queries: SearchQuery[];
	completions: { id: string; completed: boolean }[];
	setReply(next: ConnectResult<SearchView>): void;
	setCompletedReply(next: ConnectResult<TaskView>): void;
} {
	let current = reply;
	let completedReply: ConnectResult<TaskView> | null = null;
	const queries: SearchQuery[] = [];
	const completions: { id: string; completed: boolean }[] = [];
	return {
		port: {
			search: async (query) => {
				queries.push(query);
				return current;
			},
			setCompleted: async (id, completed) => {
				completions.push({ id, completed });
				if (completedReply !== null) return completedReply;
				const task = allTasks(rentResult).find((t) => t.id === id);
				if (task === undefined) return { ok: false, error: "unreachable" };
				return {
					ok: true,
					value: {
						...task,
						completedAt: completed ? "2026-11-22T12:00:00.000Z" : null,
					},
				};
			},
		},
		queries,
		completions,
		setReply(next) {
			current = next;
		},
		setCompletedReply(next) {
			completedReply = next;
		},
	};
}

export const browseFilters: FilterSummaryView[] = [
	{
		id: "00000000-0000-4000-8000-000000000401",
		name: "Priority 1",
		conditions: { priority: "p1" },
		unknownKeys: [],
		createdAt: "2026-11-05T08:00:00.000Z",
		project: null,
		label: null,
		count: 3,
	},
	{
		id: "00000000-0000-4000-8000-000000000402",
		name: "This week at work",
		conditions: { project: WORK_ID, due: "this-week" },
		unknownKeys: [],
		createdAt: "2026-11-06T08:00:00.000Z",
		project: { state: "live", ...WORK },
		label: null,
		count: 5,
	},
];
