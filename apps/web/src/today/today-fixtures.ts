import type {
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

export const PROJECT_IDS = {
	home: "00000000-0000-4000-8000-0000000000c1",
	work: "00000000-0000-4000-8000-0000000000c2",
	personal: "00000000-0000-4000-8000-0000000000c3",
	garden: "00000000-0000-4000-8000-0000000000c4",
	old: "00000000-0000-4000-8000-0000000000c5",
};

const homeRef = { id: PROJECT_IDS.home, name: "Home", color: "red" } as const;
const workRef = { id: PROJECT_IDS.work, name: "Work", color: "blue" } as const;
const personalRef = {
	id: PROJECT_IDS.personal,
	name: "Personal",
	color: "green",
} as const;

// Personal is pinned, so the rows read Personal, Home, Garden (a sub-project of
// Home), Work; Old is archived.
export const galleryProjectList: ProjectListView = {
	counts: { inbox: 3, today: 5 },
	projects: [
		{
			id: PROJECT_IDS.home,
			name: "Home",
			color: "red",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-10-01T08:00:00.000Z",
			openTasks: 5,
		},
		{
			id: PROJECT_IDS.work,
			name: "Work",
			color: "blue",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-10-02T08:00:00.000Z",
			openTasks: 9,
		},
		{
			id: PROJECT_IDS.personal,
			name: "Personal",
			color: "green",
			parentId: null,
			pinned: true,
			archivedAt: null,
			createdAt: "2026-10-03T08:00:00.000Z",
			openTasks: 4,
		},
		{
			id: PROJECT_IDS.garden,
			name: "Garden",
			color: "amber",
			parentId: PROJECT_IDS.home,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-10-04T08:00:00.000Z",
			openTasks: 1,
		},
		{
			id: PROJECT_IDS.old,
			name: "Old",
			color: "black",
			parentId: null,
			pinned: false,
			archivedAt: "2026-11-01T08:00:00.000Z",
			createdAt: "2026-10-05T08:00:00.000Z",
			openTasks: 2,
		},
	],
};

const projectOfTask: Record<string, TaskView["project"]> = {
	[fixtureId(1)]: workRef,
	[fixtureId(2)]: homeRef,
	[fixtureId(3)]: workRef,
	[fixtureId(4)]: homeRef,
	[fixtureId(5)]: personalRef,
};

function withProjects(tasks: TaskView[]): TaskView[] {
	return tasks.map((task) => ({
		...task,
		project: projectOfTask[task.id] ?? null,
	}));
}

export const projectsData: TodayData = {
	...mixedData,
	overdue: groupOf(withProjects(mixedData.overdue.tasks)),
	today: groupOf(withProjects(mixedData.today.tasks)),
	completed: groupOf(withProjects(mixedData.completed.tasks)),
	tomorrow: groupOf(withProjects(mixedData.tomorrow.tasks)),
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
