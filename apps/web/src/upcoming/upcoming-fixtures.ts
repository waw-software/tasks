import type {
	TaskView,
	UpcomingDayRows,
	UpcomingSnapshot,
	UpcomingView,
} from "@waw/api-contract/today";
import { firstMonday, weekPage } from "@waw/api-contract/today";
import { fixtureTask, PROJECT_IDS } from "../today/today-fixtures.ts";

export type ReadyUpcoming = Extract<UpcomingSnapshot, { status: "ready" }>;

/** Sunday: the first page is Monday 23 to Sunday 29 November, with no dimmed day. */
export const UPCOMING_TODAY = "2026-11-22";

export const UPCOMING_IDS = {
	invoice: "00000000-0000-4000-8000-0000000000e1",
	carService: "00000000-0000-4000-8000-0000000000e2",
	dentist: "00000000-0000-4000-8000-0000000000e3",
	report: "00000000-0000-4000-8000-0000000000e4",
	gift: "00000000-0000-4000-8000-0000000000e5",
	rent: "00000000-0000-4000-8000-0000000000e6",
};

const home = { id: PROJECT_IDS.home, name: "Home", color: "red" } as const;
const work = { id: PROJECT_IDS.work, name: "Work", color: "blue" } as const;

function due(
	fields: Pick<TaskView, "id" | "title" | "dueDate"> & Partial<TaskView>,
): TaskView {
	return fixtureTask({ project: null, ...fields });
}

/** Mon 23: two, Tue 24: one, Wed 25: none, Thu 26: one, Fri 27: one, Sat 28: one, Sun 29: none. */
export const weekTasks: Record<string, TaskView[]> = {
	"2026-11-23": [
		due({
			id: UPCOMING_IDS.invoice,
			title: "Send the invoice",
			dueDate: "2026-11-23",
			dueTime: "09:00",
			priority: 1,
			project: work,
		}),
		due({
			id: UPCOMING_IDS.report,
			title: "Weekly report",
			dueDate: "2026-11-23",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		}),
	],
	"2026-11-24": [
		due({
			id: UPCOMING_IDS.carService,
			title: "Book the car service",
			dueDate: "2026-11-24",
			dueTime: "10:30",
			project: home,
		}),
	],
	"2026-11-26": [
		due({
			id: UPCOMING_IDS.dentist,
			title: "Call the dentist",
			dueDate: "2026-11-26",
		}),
	],
	"2026-11-27": [
		due({ id: UPCOMING_IDS.gift, title: "Buy a gift", dueDate: "2026-11-27" }),
	],
	"2026-11-28": [
		due({ id: UPCOMING_IDS.rent, title: "Pay rent", dueDate: "2026-11-28" }),
	],
};

/** The first page as the store builds it; `over` replaces days by date. */
export function readyUpcoming(
	over: {
		today?: string;
		monday?: string;
		tasks?: Record<string, TaskView[]>;
		counts?: Record<string, number>;
		checked?: readonly string[];
		failure?: ReadyUpcoming["failure"];
		notice?: string | null;
	} = {},
): ReadyUpcoming {
	const today = over.today ?? UPCOMING_TODAY;
	const page = weekPage(over.monday ?? firstMonday(today), today);
	const tasks = over.tasks ?? weekTasks;
	let openCount = 0;
	const days = page.days.map((day): UpcomingDayRows => {
		if (day.state !== "open") return { day, rows: [], count: 0, more: 0 };
		const listed = tasks[day.date] ?? [];
		const count = over.counts?.[day.date] ?? listed.length;
		openCount += count;
		return {
			day,
			rows: listed.map((task) => ({
				task,
				checked: over.checked?.includes(task.id) ?? false,
				pending: false,
			})),
			count,
			more: Math.max(0, count - listed.length),
		};
	});
	return {
		status: "ready",
		page,
		days,
		openCount,
		failure: over.failure ?? null,
		notice: over.notice ?? null,
	};
}

/** The server's reply for a query, from `weekTasks`. */
export function weekReply(query: { from: string; days: number }): UpcomingView {
	const days: UpcomingView["days"] = [];
	const first = new Date(`${query.from}T00:00:00Z`);
	for (let offset = 0; offset < query.days; offset += 1) {
		const date = new Date(first.getTime() + offset * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const listed = weekTasks[date] ?? [];
		days.push({ date, tasks: listed, count: listed.length });
	}
	return { from: query.from, days };
}
