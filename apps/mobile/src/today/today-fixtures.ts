import type {
	InboxView,
	LabelCountView,
	NavSnapshot,
	ProjectListView,
	TaskView,
	TodayData,
	TodaySnapshot,
} from "@waw/api-contract/today";
import { todayModel } from "@waw/api-contract/today";

export type ReadySnapshot = Extract<TodaySnapshot, { status: "ready" }>;

export const FIXTURE_DATE = "2026-11-22"; // a Sunday
const TOMORROW_DATE = "2026-11-23";

export function fixtureTask(
	fields: Pick<TaskView, "id" | "title"> & Partial<TaskView>,
): TaskView {
	return {
		priority: 4,
		dueDate: FIXTURE_DATE,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-01T08:00:00.000Z",
		...fields,
	};
}

function fixtureId(number: number): string {
	return `00000000-0000-4000-8000-0000000000${String(number).padStart(2, "0")}`;
}

function groupOf(tasks: TaskView[]): TodayData["today"] {
	return { tasks, count: tasks.length };
}

const tomorrowTasks: TaskView[] = [
	fixtureTask({
		id: fixtureId(8),
		title: "Send the weekly report",
		priority: 2,
		dueDate: TOMORROW_DATE,
	}),
	fixtureTask({
		id: fixtureId(9),
		title: "Electricity bill",
		dueDate: TOMORROW_DATE,
	}),
];

export const mixedData: TodayData = {
	date: FIXTURE_DATE,
	overdue: groupOf([
		fixtureTask({
			id: fixtureId(1),
			title: "Send the invoice to the client",
			priority: 1,
			dueDate: "2026-11-20",
		}),
	]),
	today: groupOf([
		fixtureTask({ id: fixtureId(2), title: "Pay rent", priority: 1 }),
		fixtureTask({
			id: fixtureId(3),
			title: "Review the pull request",
			priority: 2,
		}),
		fixtureTask({ id: fixtureId(4), title: "Buy milk" }),
		fixtureTask({
			id: fixtureId(5),
			title: "Call the dentist",
			createdAt: "2026-11-02T08:00:00.000Z",
		}),
	]),
	completed: groupOf([
		fixtureTask({
			id: fixtureId(6),
			title: "Water the plants",
			completedAt: "2026-11-22T09:00:00.000Z",
		}),
		fixtureTask({
			id: fixtureId(7),
			title: "Book the train",
			completedAt: "2026-11-22T08:00:00.000Z",
		}),
	]),
	tomorrow: groupOf(tomorrowTasks),
	progress: { done: 2, total: 7, left: 5 },
};

const allDoneTitles = [
	"Water the plants",
	"Book the train",
	"Pay rent",
	"Review the pull request",
	"Buy milk",
	"Call the dentist",
	"Send the invoice to the client",
];

export const allDoneData: TodayData = {
	date: FIXTURE_DATE,
	overdue: groupOf([]),
	today: groupOf([]),
	completed: groupOf(
		allDoneTitles.map((title, index) =>
			fixtureTask({
				id: fixtureId(10 + index),
				title,
				// Newest first.
				completedAt: `2026-11-22T${String(15 - index).padStart(2, "0")}:00:00.000Z`,
			}),
		),
	),
	tomorrow: groupOf(tomorrowTasks),
	progress: { done: 7, total: 7, left: 0 },
};

export const emptyData: TodayData = {
	date: FIXTURE_DATE,
	overdue: groupOf([]),
	today: groupOf([]),
	completed: groupOf([]),
	tomorrow: groupOf([]),
	progress: { done: 0, total: 0, left: 0 },
};

const HOME = {
	id: "00000000-0000-4000-8000-0000000000b4",
	name: "Home",
	color: "red",
} as const;
const WORK = {
	id: "00000000-0000-4000-8000-0000000000b2",
	name: "Work",
	color: "blue",
} as const;
const PERSONAL = {
	id: "00000000-0000-4000-8000-0000000000b3",
	name: "Personal",
	color: "green",
} as const;

const MONEY = {
	id: "00000000-0000-4000-8000-0000000000a1",
	name: "money",
	color: "green",
} as const;
const CALLS = {
	id: "00000000-0000-4000-8000-0000000000a2",
	name: "calls",
	color: "blue",
} as const;
const WAITING = {
	id: "00000000-0000-4000-8000-0000000000a3",
	name: "waiting",
	color: "amber",
} as const;
const ERRANDS = {
	id: "00000000-0000-4000-8000-0000000000a4",
	name: "errands",
	color: "violet",
} as const;

export const NAV_HOST = "tasks.example";

function withProject(
	tasks: TaskView[],
	index: number,
	project: NonNullable<TaskView["project"]> | null,
	labels: TaskView["labels"] = [],
): TaskView {
	const task = tasks[index];
	if (task === undefined) throw new Error(`no fixture task ${index}`);
	return { ...task, project, labels };
}

/** mixedData with the project of each task; "Book the train" is an Inbox task. */
export const projectsData: TodayData = {
	...mixedData,
	overdue: groupOf([withProject(mixedData.overdue.tasks, 0, WORK)]),
	today: groupOf([
		withProject(mixedData.today.tasks, 0, HOME, [MONEY]),
		withProject(mixedData.today.tasks, 1, WORK),
		withProject(mixedData.today.tasks, 2, HOME, [ERRANDS]),
		withProject(mixedData.today.tasks, 3, PERSONAL, [CALLS]),
	]),
	completed: groupOf([
		withProject(mixedData.completed.tasks, 0, HOME),
		withProject(mixedData.completed.tasks, 1, null),
	]),
};

export const navList: ProjectListView = {
	projects: [
		{
			id: "00000000-0000-4000-8000-0000000000b5",
			name: "Old",
			color: "black",
			parentId: null,
			pinned: false,
			archivedAt: "2026-11-10T08:00:00.000Z",
			createdAt: "2026-10-01T08:00:00.000Z",
			openTasks: 0,
		},
		{
			id: WORK.id,
			name: "Work",
			color: "blue",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-01T08:00:00.000Z",
			openTasks: 9,
		},
		{
			id: PERSONAL.id,
			name: "Personal",
			color: "green",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-02T08:00:00.000Z",
			openTasks: 4,
		},
		{
			id: HOME.id,
			name: "Home",
			color: "red",
			parentId: null,
			pinned: true,
			archivedAt: null,
			createdAt: "2026-11-03T08:00:00.000Z",
			openTasks: 5,
		},
		{
			id: "00000000-0000-4000-8000-0000000000b1",
			name: "Bills",
			color: "amber",
			parentId: HOME.id,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-04T08:00:00.000Z",
			openTasks: 2,
		},
	],
	counts: { inbox: 3, today: 5 },
};

export const navLabels: LabelCountView[] = [
	{ ...MONEY, openTasks: 1 },
	{ ...CALLS, openTasks: 2 },
	{ ...WAITING, openTasks: 3 },
	{ ...ERRANDS, openTasks: 4 },
];

export const navSnapshot: NavSnapshot = {
	status: { host: NAV_HOST, state: "connected" },
	projects: navList,
	labels: navLabels,
};

export const inboxData: InboxView = {
	tasks: [
		fixtureTask({
			id: fixtureId(20),
			title: "Idea: a weekly review routine",
			dueDate: null,
			project: null,
		}),
		fixtureTask({
			id: fixtureId(21),
			title: "Return the parcel",
			dueDate: null,
			project: null,
		}),
		fixtureTask({
			id: fixtureId(22),
			title: "Ask about the gym membership",
			dueDate: "2026-11-24",
			project: null,
		}),
	],
	count: 3,
};

export function readySnapshot(
	data: TodayData,
	extra: {
		pending?: ReadonlySet<string>;
		toggleFailed?: boolean;
		justMoved?: string | null;
	} = {},
): ReadySnapshot {
	return {
		status: "ready",
		data,
		model: todayModel(data),
		pending: new Set(),
		toggleFailed: false,
		justMoved: null,
		...extra,
	};
}
