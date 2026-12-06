import {
	UPCOMING_DAY_LIMIT,
	UPCOMING_DAYS_MAX,
	type UpcomingResponse,
} from "@waw/api-contract";
import { and, asc, getTableColumns, gte, isNull, lte, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import type { AppDb } from "../auth/device-store.ts";
import { tasks } from "../db/schema.ts";
import { addDays, parseCalendarDate } from "./local-day.ts";
import { extrasOf } from "./task-lists.ts";
import { projectRefsOf } from "./task-store.ts";
import { visibleTask } from "./visible.ts";

// Drizzle puts the query parameters into its error message.
// Only the driver's error code is kept, so none reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`upcoming query failed${suffix}`);
}

/** `days` days from `from`, each with its first 200 open top-level tasks and its full count. */
export async function queryUpcoming(
	db: AppDb,
	from: string,
	days: number,
): Promise<UpcomingResponse> {
	if (parseCalendarDate(from) === null) {
		throw new Error("invalid calendar date");
	}
	if (!Number.isInteger(days) || days < 1 || days > UPCOMING_DAYS_MAX) {
		throw new Error("invalid range");
	}
	const last = addDays(from, days - 1);
	if (parseCalendarDate(last) === null) {
		throw new Error("invalid range");
	}

	const open = and(
		isNull(tasks.parentId),
		isNull(tasks.completedAt),
		visibleTask,
		gte(tasks.dueDate, from),
		lte(tasks.dueDate, last),
	);
	const ranked = new QueryBuilder()
		.select({
			...getTableColumns(tasks),
			dayRank:
				sql<number>`row_number() over (partition by ${tasks.dueDate} order by ${tasks.dueTime} asc nulls last, ${tasks.priority} asc, ${tasks.createdAt} asc, ${tasks.id} asc)`.as(
					"day_rank",
				),
		})
		.from(tasks)
		.where(open)
		.as("ranked");

	// One snapshot for the list and the counts.
	const [rows, countRows] = await db
		.transaction(
			async (tx) =>
				Promise.all([
					tx
						.select()
						.from(ranked)
						.where(lte(ranked.dayRank, UPCOMING_DAY_LIMIT))
						.orderBy(
							asc(ranked.dueDate),
							sql`${ranked.dueTime} asc nulls last`,
							asc(ranked.priority),
							asc(ranked.createdAt),
							asc(ranked.id),
						),
					tx
						.select({
							date: tasks.dueDate,
							count: sql<number>`count(*)`.mapWith(Number),
						})
						.from(tasks)
						.where(open)
						.groupBy(tasks.dueDate),
				]),
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		)
		.catch(hideQuery);

	const [toRow, projectMap] = await Promise.all([
		extrasOf(
			db,
			rows.map((row) => row.id),
		),
		projectRefsOf(
			db,
			rows.filter((row) => row.projectId).map((row) => row.id),
		),
	]).catch(hideQuery);
	const counted = new Map(
		countRows.flatMap((row) =>
			row.date === null ? [] : [[row.date, row.count]],
		),
	);
	return {
		from,
		days: Array.from({ length: days }, (_, index) => {
			const date = addDays(from, index);
			return {
				date,
				tasks: rows
					.filter((row) => row.dueDate === date)
					.map((row) => toRow(row, projectMap.get(row.id) ?? null)),
				count: counted.get(date) ?? 0,
			};
		}),
	};
}
