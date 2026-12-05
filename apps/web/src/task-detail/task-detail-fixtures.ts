import type { LabelCountView, TaskDetailView } from "@waw/api-contract/today";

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
