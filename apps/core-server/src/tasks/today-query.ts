import { TODAY_GROUP_LIMITS, type TodayResponse } from "@waw/api-contract";
import {
	and,
	desc,
	eq,
	gte,
	isNotNull,
	isNull,
	lt,
	lte,
	or,
	sql,
} from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { tasks } from "../db/schema.ts";
import {
	addDays,
	isTimeZone,
	localDayBounds,
	parseCalendarDate,
} from "./local-day.ts";
import { toTask } from "./task-store.ts";

// Drizzle puts the query parameters into its error message.
// Only the driver's error code is kept, so none reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`today query failed${suffix}`);
}

/** The zone only gives the bounds of the local day; it is never part of a query. */
export async function queryToday(
	db: AppDb,
	date: string,
	tz: string,
): Promise<TodayResponse> {
	if (parseCalendarDate(date) === null) {
		throw new Error("invalid calendar date");
	}
	if (!isTimeZone(tz)) {
		throw new Error("invalid time zone");
	}
	const nextDate = addDays(date, 1);
	const { start, end } = localDayBounds(date, tz);

	const overdue = and(isNull(tasks.completedAt), lt(tasks.dueDate, date));
	const today = and(isNull(tasks.completedAt), eq(tasks.dueDate, date));
	const completed = and(
		isNotNull(tasks.completedAt),
		or(
			eq(tasks.dueDate, date),
			and(
				lt(tasks.dueDate, date),
				gte(tasks.completedAt, start),
				lt(tasks.completedAt, end),
			),
		),
	);
	const tomorrow = and(isNull(tasks.completedAt), eq(tasks.dueDate, nextDate));

	const [countRows, overdueRows, todayRows, completedRows, tomorrowRows] =
		await Promise.all([
			db
				.select({
					overdue: sql<number>`count(*) filter (where ${overdue})`.mapWith(
						Number,
					),
					today: sql<number>`count(*) filter (where ${today})`.mapWith(Number),
					completed: sql<number>`count(*) filter (where ${completed})`.mapWith(
						Number,
					),
					tomorrow: sql<number>`count(*) filter (where ${tomorrow})`.mapWith(
						Number,
					),
				})
				.from(tasks)
				.where(lte(tasks.dueDate, nextDate)),
			db
				.select()
				.from(tasks)
				.where(overdue)
				.orderBy(tasks.dueDate, tasks.priority, tasks.createdAt, tasks.id)
				.limit(TODAY_GROUP_LIMITS.overdue),
			db
				.select()
				.from(tasks)
				.where(today)
				.orderBy(tasks.priority, tasks.createdAt, tasks.id)
				.limit(TODAY_GROUP_LIMITS.today),
			db
				.select()
				.from(tasks)
				.where(completed)
				.orderBy(desc(tasks.completedAt), tasks.id)
				.limit(TODAY_GROUP_LIMITS.completed),
			db
				.select()
				.from(tasks)
				.where(tomorrow)
				.orderBy(tasks.priority, tasks.createdAt, tasks.id)
				.limit(TODAY_GROUP_LIMITS.tomorrow),
		]).catch(hideQuery);

	const [counts] = countRows;
	if (!counts) {
		throw new Error("today query failed");
	}
	return {
		date,
		overdue: {
			tasks: overdueRows.map((row) => toTask(row)),
			count: counts.overdue,
		},
		today: { tasks: todayRows.map((row) => toTask(row)), count: counts.today },
		completed: {
			tasks: completedRows.map((row) => toTask(row)),
			count: counts.completed,
		},
		tomorrow: {
			tasks: tomorrowRows.map((row) => toTask(row)),
			count: counts.tomorrow,
		},
		progress: {
			done: counts.completed,
			total: counts.completed + counts.overdue + counts.today,
			left: counts.overdue + counts.today,
		},
	};
}
