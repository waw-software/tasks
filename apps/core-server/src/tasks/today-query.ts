import {
	TODAY_GROUP_LIMITS,
	type TodayResponse,
	type TodayTask,
} from "@waw/api-contract";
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
import {
	labelsOf,
	projectRefsOf,
	subtaskCounts,
	type TaskRow,
	toTask,
} from "./task-store.ts";
import { visibleTask } from "./visible.ts";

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

	const topLevel = isNull(tasks.parentId);
	const live = visibleTask;
	const overdue = and(
		isNull(tasks.completedAt),
		lt(tasks.dueDate, date),
		topLevel,
		live,
	);
	const today = and(
		isNull(tasks.completedAt),
		eq(tasks.dueDate, date),
		topLevel,
		live,
	);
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
		topLevel,
		live,
	);
	const tomorrow = and(
		isNull(tasks.completedAt),
		eq(tasks.dueDate, nextDate),
		topLevel,
		live,
	);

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
	const rows = [
		...overdueRows,
		...todayRows,
		...completedRows,
		...tomorrowRows,
	];
	const ids = rows.map((row) => row.id);
	const [labelMap, subtaskMap, projectMap] = await Promise.all([
		labelsOf(db, ids),
		subtaskCounts(db, ids),
		projectRefsOf(
			db,
			rows.filter((row) => row.projectId).map((row) => row.id),
		),
	]).catch(hideQuery);
	const toRow = (row: TaskRow): TodayTask => {
		const { description: _description, ...task } = toTask(row, {
			labels: labelMap.get(row.id) ?? [],
			subtasks: subtaskMap.get(row.id) ?? { done: 0, total: 0 },
			project: projectMap.get(row.id) ?? null,
		});
		return task;
	};
	return {
		date,
		overdue: { tasks: overdueRows.map(toRow), count: counts.overdue },
		today: { tasks: todayRows.map(toRow), count: counts.today },
		completed: { tasks: completedRows.map(toRow), count: counts.completed },
		tomorrow: { tasks: tomorrowRows.map(toRow), count: counts.tomorrow },
		progress: {
			done: counts.completed,
			total: counts.completed + counts.overdue + counts.today,
			left: counts.overdue + counts.today,
		},
	};
}
