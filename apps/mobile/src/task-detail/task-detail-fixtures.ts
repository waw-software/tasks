import type {
	ProjectListView,
	ProjectRefView,
	ProjectTasksView,
	SectionPageView,
	SectionView,
	TaskDetailView,
} from "@waw/api-contract/today";
import { fixtureTask } from "../today/today-fixtures";

export const DETAIL_TODAY = "2026-11-22"; // a Sunday

export const payRentDetail: TaskDetailView = {
	id: "00000000-0000-4000-8000-000000000002",
	title: "Pay rent",
	priority: 1,
	dueDate: "2026-11-22",
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	completedAt: null,
	createdAt: "2026-11-01T08:00:00.000Z",
	description: "Transfer to the landlord's account and keep the confirmation.",
	parentId: null,
	labels: [
		{
			id: "00000000-0000-4000-8000-0000000000a1",
			name: "money",
			color: "green",
		},
	],
	subtasks: { done: 1, total: 3 },
	project: null,
	sectionId: null,
	section: null,
	subtaskItems: [
		{
			id: "00000000-0000-4000-8000-0000000000b1",
			title: "Check the amount",
			completedAt: "2026-11-21T10:00:00.000Z",
			createdAt: "2026-11-01T08:01:00.000Z",
		},
		{
			id: "00000000-0000-4000-8000-0000000000b2",
			title: "Make the transfer",
			completedAt: null,
			createdAt: "2026-11-01T08:02:00.000Z",
		},
		{
			id: "00000000-0000-4000-8000-0000000000b3",
			title: "Save the confirmation",
			completedAt: null,
			createdAt: "2026-11-01T08:03:00.000Z",
		},
	],
	nextDueDate: "2026-12-01", // a Tuesday
};

export function detailWith(fields: Partial<TaskDetailView>): TaskDetailView {
	return { ...payRentDetail, ...fields };
}

/** A section as the server lists it once part P17 adds the task count. */
export type SectionWithCount = SectionView & { tasks: number };

const HOME_ID = "00000000-0000-4000-8000-0000000000b4";
const WORK_ID = "00000000-0000-4000-8000-0000000000b2";
const OLD_ID = "00000000-0000-4000-8000-0000000000b5";
const GARDEN_ID = "00000000-0000-4000-8000-0000000000c1";
const SHED_ID = "00000000-0000-4000-8000-0000000000c2";

export const SECTION_IDS = {
	bills: "00000000-0000-4000-8000-0000000000d1",
	repairs: "00000000-0000-4000-8000-0000000000d2",
	beds: "00000000-0000-4000-8000-0000000000d3",
} as const;

export const homeRef: ProjectRefView = {
	id: HOME_ID,
	name: "Home",
	color: "red",
};

const workRef: ProjectRefView = {
	id: WORK_ID,
	name: "Work",
	color: "blue",
};

const oldRef: ProjectRefView = {
	id: OLD_ID,
	name: "Old",
	color: "black",
};

export const billsSection: SectionWithCount = {
	id: SECTION_IDS.bills,
	projectId: HOME_ID,
	name: "Bills",
	createdAt: "2026-10-10T08:00:00.000Z",
	tasks: 4,
};

export const repairsSection: SectionWithCount = {
	id: SECTION_IDS.repairs,
	projectId: HOME_ID,
	name: "Repairs",
	createdAt: "2026-10-11T08:00:00.000Z",
	tasks: 2,
};

export const bedsSection: SectionWithCount = {
	id: SECTION_IDS.beds,
	projectId: GARDEN_ID,
	name: "Beds",
	createdAt: "2026-10-12T08:00:00.000Z",
	tasks: 0,
};

export const sectionPages: SectionPageView[] = [
	{
		sections: [
			{
				id: billsSection.id,
				projectId: billsSection.projectId,
				name: billsSection.name,
				createdAt: billsSection.createdAt,
			},
			{
				id: repairsSection.id,
				projectId: repairsSection.projectId,
				name: repairsSection.name,
				createdAt: repairsSection.createdAt,
			},
		],
		next: SECTION_IDS.repairs,
	},
	{
		sections: [
			{
				id: bedsSection.id,
				projectId: bedsSection.projectId,
				name: bedsSection.name,
				createdAt: bedsSection.createdAt,
			},
		],
		next: null,
	},
];

export const moveList: ProjectListView = {
	projects: [
		{
			id: OLD_ID,
			name: "Old",
			color: "black",
			parentId: null,
			pinned: false,
			archivedAt: "2026-11-10T08:00:00.000Z",
			createdAt: "2026-10-01T08:00:00.000Z",
			openTasks: 0,
		},
		{
			id: WORK_ID,
			name: "Work",
			color: "blue",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-01T08:00:00.000Z",
			openTasks: 9,
		},
		{
			id: GARDEN_ID,
			name: "Garden",
			color: "green",
			parentId: null,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-02T08:00:00.000Z",
			openTasks: 4,
		},
		{
			id: HOME_ID,
			name: "Home",
			color: "red",
			parentId: null,
			pinned: true,
			archivedAt: null,
			createdAt: "2026-11-03T08:00:00.000Z",
			openTasks: 5,
		},
		{
			id: SHED_ID,
			name: "Shed",
			color: "amber",
			parentId: GARDEN_ID,
			pinned: false,
			archivedAt: null,
			createdAt: "2026-11-04T08:00:00.000Z",
			openTasks: 1,
		},
	],
	counts: { inbox: 3, today: 5 },
};

const moneyLabel = {
	id: "00000000-0000-4000-8000-0000000000a1",
	name: "money",
	color: "green",
} as const;
const callsLabel = {
	id: "00000000-0000-4000-8000-0000000000a2",
	name: "calls",
	color: "blue",
} as const;
const errandsLabel = {
	id: "00000000-0000-4000-8000-0000000000a4",
	name: "errands",
	color: "violet",
} as const;

function taskId(number: number): string {
	return `00000000-0000-4000-8000-0000000001${String(number).padStart(2, "0")}`;
}

const homeProject = moveList.projects.find((p) => p.id === HOME_ID);
const workProject = moveList.projects.find((p) => p.id === WORK_ID);
const oldProject = moveList.projects.find((p) => p.id === OLD_ID);
if (!homeProject || !workProject || !oldProject) {
	throw new Error("moveList lost Home, Work or Old");
}

export const homeTasksFixture: ProjectTasksView = {
	project: homeProject,
	sections: [billsSection, repairsSection],
	count: 5,
	tasks: [
		fixtureTask({
			id: payRentDetail.id,
			title: "Pay rent",
			priority: 1,
			dueDate: "2026-11-22",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			labels: [moneyLabel],
			project: homeRef,
			sectionId: SECTION_IDS.bills,
		}),
		fixtureTask({
			id: taskId(11),
			title: "Electricity bill",
			dueDate: "2026-11-23",
			labels: [moneyLabel],
			project: homeRef,
			sectionId: SECTION_IDS.bills,
		}),
		fixtureTask({
			id: taskId(12),
			title: "Fix the kitchen tap",
			priority: 2,
			dueDate: null,
			labels: [callsLabel],
			project: homeRef,
			sectionId: SECTION_IDS.repairs,
		}),
		fixtureTask({
			id: taskId(13),
			title: "Order a new lamp",
			dueDate: null,
			labels: [errandsLabel],
			project: homeRef,
			sectionId: SECTION_IDS.repairs,
		}),
		fixtureTask({
			id: taskId(14),
			title: "Buy milk",
			dueDate: "2026-11-22",
			dueTime: "17:00",
			labels: [errandsLabel],
			project: homeRef,
			sectionId: null,
		}),
	],
	completed: {
		count: 1,
		tasks: [
			fixtureTask({
				id: taskId(15),
				title: "Call the plumber",
				dueDate: "2026-11-19",
				completedAt: "2026-11-20T09:00:00.000Z",
				project: homeRef,
				sectionId: SECTION_IDS.bills,
			}),
		],
	},
};

export const plainTasksFixture: ProjectTasksView = {
	project: workProject,
	sections: [],
	count: 2,
	tasks: [
		fixtureTask({
			id: taskId(21),
			title: "Review the pull request",
			priority: 2,
			project: workRef,
			sectionId: null,
		}),
		fixtureTask({
			id: taskId(22),
			title: "Send the invoice to the client",
			dueDate: "2026-11-20",
			project: workRef,
			sectionId: null,
		}),
	],
	completed: { tasks: [], count: 0 },
};

export const archivedTasksFixture: ProjectTasksView = {
	project: oldProject,
	sections: [],
	count: 2,
	tasks: [
		fixtureTask({
			id: taskId(31),
			title: "Close the old account",
			project: oldRef,
			sectionId: null,
		}),
		fixtureTask({
			id: taskId(32),
			title: "Archive the paper files",
			dueDate: null,
			project: oldRef,
			sectionId: null,
		}),
	],
	completed: { tasks: [], count: 0 },
};

export const payRentInHome: TaskDetailView = detailWith({
	project: homeRef,
	sectionId: SECTION_IDS.bills,
	section: { id: SECTION_IDS.bills, name: "Bills" },
});
