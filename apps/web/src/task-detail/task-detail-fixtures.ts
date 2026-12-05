import type {
	InboxView,
	LabelCountView,
	ProjectRefView,
	ProjectTasksView,
	SectionPageView,
	SectionView,
	TaskDetailView,
} from "@waw/api-contract/today";
import {
	fixtureTask,
	galleryProjectList,
	PROJECT_IDS,
} from "../today/today-fixtures.ts";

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

export const weeklyReportDetail: TaskDetailView = detailWith({
	id: "00000000-0000-4000-8000-000000000003",
	title: "Send the weekly report",
	priority: 2,
	dueDate: "2026-11-23",
	dueTime: "10:00",
	recurrence: "FREQ=WEEKLY;BYDAY=MO",
	description: null,
	labels: [
		{
			id: "00000000-0000-4000-8000-0000000000a3",
			name: "waiting",
			color: "amber",
		},
	],
	subtasks: { done: 0, total: 0 },
	subtaskItems: [],
	nextDueDate: "2026-11-30",
});

export const galleryLabels: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
		openTasks: 6,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a2",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a3",
		name: "waiting",
		color: "amber",
		openTasks: 2,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a4",
		name: "errands",
		color: "violet",
		openTasks: 4,
	},
];

/** `count` labels "label1".."labelN", green, 1 open task each. */
export function labelsNamed(count: number): LabelCountView[] {
	const labels: LabelCountView[] = [];
	for (let i = 1; i <= count; i += 1) {
		labels.push({
			id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
			name: `label${i}`,
			color: "green",
			openTasks: 1,
		});
	}
	return labels;
}

export const SECTION_IDS = {
	bills: "00000000-0000-4000-8000-0000000000d1",
	repairs: "00000000-0000-4000-8000-0000000000d2",
	beds: "00000000-0000-4000-8000-0000000000d3",
} as const;

export const homeRef: ProjectRefView = {
	id: PROJECT_IDS.home,
	name: "Home",
	color: "red",
};

export const billsSection: SectionView = {
	id: SECTION_IDS.bills,
	projectId: PROJECT_IDS.home,
	name: "Bills",
	createdAt: "2026-10-10T08:00:00.000Z",
};

export const repairsSection: SectionView = {
	id: SECTION_IDS.repairs,
	projectId: PROJECT_IDS.home,
	name: "Repairs",
	createdAt: "2026-10-11T08:00:00.000Z",
};

export const bedsSection: SectionView = {
	id: SECTION_IDS.beds,
	projectId: PROJECT_IDS.garden,
	name: "Beds",
	createdAt: "2026-10-12T08:00:00.000Z",
};

export const sectionPages: SectionPageView[] = [
	{ sections: [billsSection, repairsSection], next: SECTION_IDS.repairs },
	{ sections: [bedsSection], next: null },
];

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

export const inboxFixture: InboxView = {
	count: 3,
	tasks: [
		fixtureTask({
			id: taskId(1),
			title: "Idea: a weekly review routine",
			dueDate: null,
			project: null,
			sectionId: null,
		}),
		fixtureTask({
			id: taskId(2),
			title: "Return the parcel",
			dueDate: null,
			project: null,
			sectionId: null,
		}),
		fixtureTask({
			id: taskId(3),
			title: "Ask about the gym membership",
			dueDate: "2026-11-23",
			project: null,
			sectionId: null,
		}),
	],
};

const homeProject = galleryProjectList.projects.find(
	(project) => project.id === PROJECT_IDS.home,
);
const workProject = galleryProjectList.projects.find(
	(project) => project.id === PROJECT_IDS.work,
);
const oldProject = galleryProjectList.projects.find(
	(project) => project.id === PROJECT_IDS.old,
);
if (!homeProject || !workProject || !oldProject) {
	throw new Error("the gallery project list lost Home, Work or Old");
}

export const homeTasksFixture: ProjectTasksView = {
	project: homeProject,
	// Bills: 2 open, 1 loaded completed and 1 completed beyond the loaded list.
	sections: [
		{ ...billsSection, tasks: 4 },
		{ ...repairsSection, tasks: 2 },
	],
	count: 5,
	tasks: [
		fixtureTask({
			id: payRentDetail.id,
			title: "Pay rent",
			priority: 1,
			dueDate: "2026-11-22",
			dueTime: "09:00",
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

const workRef: ProjectRefView = {
	id: PROJECT_IDS.work,
	name: "Work",
	color: "blue",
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

const oldRef: ProjectRefView = {
	id: PROJECT_IDS.old,
	name: "Old",
	color: "black",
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

export const payRentInRepairs: TaskDetailView = detailWith({
	project: homeRef,
	sectionId: SECTION_IDS.repairs,
	section: { id: SECTION_IDS.repairs, name: "Repairs" },
});

const ideaTask = inboxFixture.tasks[0];
if (!ideaTask) throw new Error("inboxFixture lost its first task");

/** The detail of the first Inbox task, still in the Inbox. */
export const ideaInboxDetail: TaskDetailView = detailWith({
	id: ideaTask.id,
	title: ideaTask.title,
	priority: ideaTask.priority,
	dueDate: null,
	dueTime: null,
	recurrence: null,
	completedAt: null,
	description: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	subtaskItems: [],
	nextDueDate: null,
	project: null,
	sectionId: null,
	section: null,
});

/** The same task after it moved to Home / Bills. */
export const ideaInHomeBills: TaskDetailView = {
	...ideaInboxDetail,
	project: homeRef,
	sectionId: SECTION_IDS.bills,
	section: { id: SECTION_IDS.bills, name: "Bills" },
};

export const OLD_SECTION_ID = "00000000-0000-4000-8000-0000000000d5";

/** An archived project that still has a section with a task in it. */
export const archivedWithSectionFixture: ProjectTasksView = {
	...archivedTasksFixture,
	sections: [
		{
			id: OLD_SECTION_ID,
			projectId: PROJECT_IDS.old,
			name: "Paperwork",
			createdAt: "2026-10-14T08:00:00.000Z",
			tasks: 1,
		},
	],
	tasks: archivedTasksFixture.tasks.map((task, index) =>
		index === 0 ? { ...task, sectionId: OLD_SECTION_ID } : task,
	),
};
