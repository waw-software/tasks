import type {
	TaskView,
	UpcomingDayView,
	UpcomingView,
} from "@waw/api-contract/today";

/** The local day of the tests: Sunday 2026-11-22, so the first page is 23 to 29 November. */
export const UPCOMING_NOW = "2026-11-22T12:00:00.000Z";

export const UPCOMING_FROM = "2026-11-23";

const WORK = {
	id: "00000000-0000-4000-8000-0000000000b2",
	name: "Work",
	color: "blue",
} as const;
const HOME = {
	id: "00000000-0000-4000-8000-0000000000b4",
	name: "Home",
	color: "red",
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

export const REPORT_ID = "00000000-0000-4000-8000-000000000108";
export const BILL_ID = "00000000-0000-4000-8000-000000000109";
export const SERVICE_ID = "00000000-0000-4000-8000-000000000110";
export const NOTES_ID = "00000000-0000-4000-8000-000000000111";
export const NEXT_WEEK_ID = "00000000-0000-4000-8000-000000000112";
export const INSURANCE_ID = "00000000-0000-4000-8000-000000000113";

export function upcomingTask(
	fields: Pick<TaskView, "id" | "title" | "dueDate"> & Partial<TaskView>,
): TaskView {
	return {
		priority: 4,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-01T08:00:00.000Z",
		description: null,
		parentId: null,
		labels: [],
		subtasks: { done: 0, total: 0 },
		project: null,
		sectionId: null,
		...fields,
	};
}

function dayOf(date: string, tasks: TaskView[] = []): UpcomingDayView {
	return { date, tasks, count: tasks.length };
}

const MONDAY = [
	upcomingTask({
		id: REPORT_ID,
		title: "Send the weekly report",
		dueDate: "2026-11-23",
		dueTime: "10:00",
		priority: 2,
		project: WORK,
	}),
	upcomingTask({
		id: BILL_ID,
		title: "Electricity bill",
		dueDate: "2026-11-23",
		labels: [MONEY],
		project: HOME,
	}),
];

const TUESDAY = [
	upcomingTask({
		id: SERVICE_ID,
		title: "Book the car service",
		dueDate: "2026-11-24",
		priority: 3,
		labels: [CALLS],
		project: PERSONAL,
	}),
];

const THURSDAY = [
	upcomingTask({
		id: NOTES_ID,
		title: "Prepare the release notes",
		dueDate: "2026-11-26",
		dueTime: "15:00",
		priority: 1,
		labels: [WAITING],
		project: WORK,
	}),
];

/**
 * A responder event the way React Native's touch system builds it. PanResponder adds up the
 * movement of touches that changed after its last read, so the grant, the move and the release
 * of one swipe carry rising time stamps `at`.
 */
export function touchEvent(
	startX: number,
	startY: number,
	x: number,
	y: number,
	active: boolean,
	at: number,
) {
	return {
		touchHistory: {
			indexOfSingleActiveTouch: 0,
			mostRecentTimeStamp: at,
			numberActiveTouches: active ? 1 : 0,
			touchBank: [
				{
					touchActive: active,
					startPageX: startX,
					startPageY: startY,
					startTimeStamp: 0,
					currentPageX: x,
					currentPageY: y,
					currentTimeStamp: at,
					previousPageX: startX,
					previousPageY: startY,
					previousTimeStamp: 0,
				},
			],
		},
		nativeEvent: { changedTouches: [], touches: [], pageX: x, pageY: y },
		persist: () => {},
	};
}

/** The first page: two tasks tomorrow, one on Tuesday, none on Wednesday, one on Thursday. */
export const upcomingWeek: UpcomingView = {
	from: UPCOMING_FROM,
	days: [
		dayOf("2026-11-23", MONDAY),
		dayOf("2026-11-24", TUESDAY),
		dayOf("2026-11-25"),
		dayOf("2026-11-26", THURSDAY),
		dayOf("2026-11-27"),
		dayOf("2026-11-28"),
		dayOf("2026-11-29"),
	],
};

/** 30 November to 6 December: a task on the Monday and one on the Thursday. */
export const nextUpcomingWeek: UpcomingView = {
	from: "2026-11-30",
	days: [
		dayOf("2026-11-30", [
			upcomingTask({
				id: NEXT_WEEK_ID,
				title: "Renew the passport",
				dueDate: "2026-11-30",
			}),
		]),
		dayOf("2026-12-01"),
		dayOf("2026-12-02"),
		dayOf("2026-12-03", [
			upcomingTask({
				id: INSURANCE_ID,
				title: "Pay the insurance",
				dueDate: "2026-12-03",
			}),
		]),
		dayOf("2026-12-04"),
		dayOf("2026-12-05"),
		dayOf("2026-12-06"),
	],
};
