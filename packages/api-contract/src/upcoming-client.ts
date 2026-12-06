// The Upcoming reply of the server: decoded for every app, with the limits of the contract.
import type { Failure, RequestFn } from "./connection-types.js";
import {
	decodeCount,
	decodeTask,
	failureOf,
	isCalendarDate,
	sendTaskRequest,
	type TaskView,
	type TasksAuth,
	TODAY_MAX_REPLY_BYTES,
	taskHeaders,
} from "./today-client.js";

export type UpcomingDayView = {
	date: string;
	tasks: TaskView[];
	count: number;
};

export type UpcomingView = { from: string; days: UpcomingDayView[] };

/** The tasks a day lists at most; its count can be higher. */
export const UPCOMING_LISTED_LIMIT = 200;

const DAY_MS = 86_400_000;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The date `offset` days after `date`, as YYYY-MM-DD; date is a valid calendar date. */
function addDays(date: string, offset: number): string {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	// Not Date.UTC: it reads the years 0 to 99 as 1900 to 1999.
	const start = new Date(0);
	start.setUTCFullYear(year, month - 1, day);
	const moved = new Date(start.getTime() + offset * DAY_MS);
	const text = moved.toISOString();
	// A year above 9999 has a sign and six digits, and never matches a day.
	return text.slice(0, 10);
}

function decodeDay(value: unknown, date: string): UpcomingDayView | null {
	if (!isObject(value) || value.date !== date) return null;
	const { tasks } = value;
	const count = decodeCount(value.count);
	if (
		!Array.isArray(tasks) ||
		count === null ||
		tasks.length > UPCOMING_LISTED_LIMIT ||
		count < tasks.length
	) {
		return null;
	}
	const listed: TaskView[] = [];
	for (const item of tasks as unknown[]) {
		const task = decodeTask(item);
		if (
			task === null ||
			task.dueDate !== date ||
			task.parentId !== null ||
			task.completedAt !== null
		) {
			return null;
		}
		listed.push(task);
	}
	return { date, tasks: listed, count };
}

/** The reply to the query asked, or null when it is not exactly that. */
export function decodeUpcoming(
	value: unknown,
	query: { from: string; days: number },
): UpcomingView | null {
	if (!isObject(value) || value.from !== query.from) return null;
	if (!isCalendarDate(query.from)) return null;
	const { days } = value;
	if (!Array.isArray(days) || days.length !== query.days) return null;
	const decoded: UpcomingDayView[] = [];
	for (let index = 0; index < query.days; index += 1) {
		const date = addDays(query.from, index);
		if (!isCalendarDate(date)) return null;
		const day = decodeDay((days as unknown[])[index], date);
		if (day === null) return null;
		decoded.push(day);
	}
	return { from: query.from, days: decoded };
}

export async function fetchUpcoming<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	query: { from: string; days: number },
): Promise<{ ok: true; value: UpcomingView } | Failure> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/upcoming?from=${encodeURIComponent(query.from)}&days=${query.days}`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TODAY_MAX_REPLY_BYTES,
	);
	// The body is undefined on every other status, which no decoder accepts.
	const view = decodeUpcoming(reply?.body, query);
	return view === null ? failureOf(reply) : { ok: true, value: view };
}
