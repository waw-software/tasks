import {
	COMPLETED_LISTED_MAX,
	dueRange,
	FILTER_PREVIEW_ROWS,
	type FilterConditions,
	likePattern,
	OPEN_LISTED_MAX,
	type SearchResponse,
	searchWords,
} from "@waw/api-contract";
import {
	and,
	asc,
	between,
	desc,
	eq,
	isNotNull,
	isNull,
	lt,
	lte,
	type SQL,
	sql,
} from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { taskLabels, tasks } from "../db/schema.ts";
import { extrasOf, T7 } from "./task-lists.ts";
import { projectRefsOf, type TaskRow } from "./task-store.ts";
import { readSnapshot } from "./upcoming-query.ts";
import { visibleTask } from "./visible.ts";

// Drizzle puts the query parameters into its error message.
// Only the driver's error code is kept, so none reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`filter query failed${suffix}`);
}

// Accents and case are ignored. Lower runs last so a `C` ctype still folds "É" to "e".
function fold(value: unknown): SQL {
	return sql`lower(regexp_replace(normalize(${value}, NFD), '[\\u0300-\\u036f]', '', 'g'))`;
}

// Title, description and the titles of live subtasks, folded and joined by newlines.
const hay = sql`(${fold(tasks.title)} || chr(10) || ${fold(sql`coalesce(${tasks.description}, '')`)} || chr(10) || coalesce((select string_agg(${fold(sql.raw('"search_subtask"."title"'))}, chr(10)) from ${tasks} as "search_subtask" where "search_subtask"."parent_id" = ${tasks.id} and "search_subtask"."deleted_at" is null), ''))`;

const PRIORITY = {
	p1: (): SQL => eq(tasks.priority, 1),
	"p1-p2": (): SQL => lte(tasks.priority, 2),
	"p1-p3": (): SQL => lte(tasks.priority, 3),
	p4: (): SQL => eq(tasks.priority, 4),
};

export function conditionSql(c: FilterConditions, today: string): SQL {
	const parts: (SQL | undefined)[] = [];
	if (c.text !== undefined) {
		for (const word of searchWords(c.text)) {
			parts.push(
				sql`${hay} like ${fold(sql`${likePattern(word)}::text`)} escape '\\'`,
			);
		}
	}
	if (c.project !== undefined) {
		parts.push(
			c.project === "inbox"
				? isNull(tasks.projectId)
				: eq(tasks.projectId, c.project),
		);
	}
	if (c.label !== undefined) {
		parts.push(
			sql`exists (select 1 from ${taskLabels} where ${taskLabels.taskId} = ${tasks.id} and ${eq(taskLabels.labelId, c.label)})`,
		);
	}
	if (c.priority !== undefined) {
		parts.push(PRIORITY[c.priority]());
	}
	if (c.due !== undefined) {
		const range = dueRange(c.due, today);
		if (range.kind === "on") parts.push(eq(tasks.dueDate, range.date));
		else if (range.kind === "before") {
			parts.push(and(lt(tasks.dueDate, range.date), isNull(tasks.completedAt)));
		} else if (range.kind === "between") {
			parts.push(between(tasks.dueDate, range.from, range.to));
		} else parts.push(isNull(tasks.dueDate));
	}
	return and(...parts) ?? sql`true`;
}

// The open top-level tasks of every filter, counted by one statement; counts keep the list order.
export async function filterCounts(
	db: AppDb,
	list: readonly FilterConditions[],
	today: string,
): Promise<number[]> {
	if (list.length === 0) return [];
	const [row] = await db
		.select(
			Object.fromEntries(
				list.map((c, i) => [
					`c${i}`,
					sql<number>`count(*) filter (where ${conditionSql(c, today)})`.mapWith(
						Number,
					),
				]),
			),
		)
		.from(tasks)
		.where(and(isNull(tasks.parentId), visibleTask, isNull(tasks.completedAt)))
		.catch(hideQuery);
	return list.map((_, i) => Number(row?.[`c${i}`] ?? 0));
}

export async function searchTasks(
	db: AppDb,
	c: FilterConditions,
	today: string,
	o: { preview: boolean },
	snapshot: typeof readSnapshot = readSnapshot,
): Promise<SearchResponse> {
	const base = and(isNull(tasks.parentId), visibleTask);
	const cond = conditionSql(c, today);
	// One snapshot for the lists and the counts; the order is open, counts, completed.
	const [openRows, [counted], completedRows] = await snapshot(db, async (tx) =>
		Promise.all([
			tx
				.select()
				.from(tasks)
				.where(and(base, cond, isNull(tasks.completedAt)))
				.orderBy(...T7)
				.limit(o.preview ? FILTER_PREVIEW_ROWS : OPEN_LISTED_MAX),
			tx
				.select({
					open: sql<number>`count(*) filter (where ${tasks.completedAt} is null)`.mapWith(
						Number,
					),
					completed:
						sql<number>`count(*) filter (where ${tasks.completedAt} is not null)`.mapWith(
							Number,
						),
				})
				.from(tasks)
				.where(and(base, cond)),
			o.preview
				? Promise.resolve([] as TaskRow[])
				: tx
						.select()
						.from(tasks)
						.where(and(base, cond, isNotNull(tasks.completedAt)))
						.orderBy(desc(tasks.completedAt), asc(tasks.id))
						.limit(COMPLETED_LISTED_MAX),
		]),
	).catch(hideQuery);
	const rows = [...openRows, ...completedRows];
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
	const view = (row: TaskRow) => toRow(row, projectMap.get(row.id) ?? null);
	return {
		open: { tasks: openRows.map(view), count: counted?.open ?? 0 },
		completed: o.preview
			? null
			: { tasks: completedRows.map(view), count: counted?.completed ?? 0 },
	};
}
