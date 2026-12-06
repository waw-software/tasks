import {
	COMPLETED_LISTED_MAX,
	type InboxList,
	OPEN_LISTED_MAX,
	type ProjectColorName,
	type ProjectRef,
	type ProjectTasks,
	SECTIONS_MAX,
	type TodayTask,
} from "@waw/api-contract";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { projects, sections, tasks } from "../db/schema.ts";
import { labelsOf, subtaskCounts, type TaskRow, toTask } from "./task-store.ts";
import { visibleTask } from "./visible.ts";

// Drizzle puts the query parameters into its error message.
// Only the driver's error code is kept, so none reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`task list query failed${suffix}`);
}

/** T7: due date, then time, then priority, then creation. */
export const T7 = [
	sql`${tasks.dueDate} asc nulls last`,
	sql`${tasks.dueTime} asc nulls first`,
	asc(tasks.priority),
	asc(tasks.createdAt),
	asc(tasks.id),
];

type Counts = Map<string, { done: number; total: number }>;

export async function extrasOf(db: AppDb, ids: string[]) {
	const [labelMap, subtaskMap]: [Awaited<ReturnType<typeof labelsOf>>, Counts] =
		await Promise.all([labelsOf(db, ids), subtaskCounts(db, ids)]);
	return (row: TaskRow, project: ProjectRef | null): TodayTask => {
		const { description: _description, ...task } = toTask(row, {
			labels: labelMap.get(row.id) ?? [],
			subtasks: subtaskMap.get(row.id) ?? { done: 0, total: 0 },
			project,
		});
		return task;
	};
}

export async function listInbox(db: AppDb): Promise<InboxList> {
	const inbox = and(
		isNull(tasks.parentId),
		isNull(tasks.completedAt),
		isNull(tasks.projectId),
		visibleTask,
	);
	try {
		const [rows, [counted]] = await Promise.all([
			db
				.select()
				.from(tasks)
				.where(inbox)
				.orderBy(...T7)
				.limit(OPEN_LISTED_MAX),
			db
				.select({ count: sql<number>`count(*)`.mapWith(Number) })
				.from(tasks)
				.where(inbox),
		]);
		const toRow = await extrasOf(
			db,
			rows.map((row) => row.id),
		);
		return {
			tasks: rows.map((row) => toRow(row, null)),
			count: counted?.count ?? 0,
		};
	} catch (error) {
		return hideQuery(error);
	}
}

export async function listProjectTasks(
	db: AppDb,
	id: string,
): Promise<ProjectTasks | null> {
	const pid = id.toLowerCase();
	try {
		const [row] = await db
			.select({
				id: projects.id,
				name: projects.name,
				color: projects.color,
				parentId: projects.parentId,
				pinned: projects.pinned,
				archivedAt: projects.archivedAt,
				createdAt: projects.createdAt,
			})
			.from(projects)
			.where(and(eq(projects.id, pid), isNull(projects.deletedAt)));
		if (!row) {
			return null;
		}
		const own = and(
			eq(tasks.projectId, pid),
			isNull(tasks.parentId),
			isNull(tasks.deletedAt),
		);
		// Nested in its own sql: Drizzle unqualifies the direct column chunks of a single-table select field.
		const sectionTasks = sql`(select count(*) from ${tasks} where ${tasks.projectId} = ${sections.projectId} and ${tasks.sectionId} = ${sections.id} and ${tasks.parentId} is null and ${tasks.deletedAt} is null)`;
		const [sectionRows, [counted], openRows, completedRows] = await Promise.all(
			[
				db
					.select({
						id: sections.id,
						projectId: sections.projectId,
						name: sections.name,
						createdAt: sections.createdAt,
						tasks: sql<number>`${sectionTasks}`.mapWith(Number),
					})
					.from(sections)
					.where(and(eq(sections.projectId, pid), isNull(sections.deletedAt)))
					.orderBy(
						asc(sections.position),
						asc(sections.createdAt),
						asc(sections.id),
					)
					.limit(SECTIONS_MAX),
				db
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
					.where(own),
				db
					.select()
					.from(tasks)
					.where(and(own, isNull(tasks.completedAt)))
					.orderBy(...T7)
					.limit(OPEN_LISTED_MAX),
				db
					.select()
					.from(tasks)
					.where(and(own, isNotNull(tasks.completedAt)))
					.orderBy(desc(tasks.completedAt), asc(tasks.id))
					.limit(COMPLETED_LISTED_MAX),
			],
		);
		const toRow = await extrasOf(
			db,
			[...openRows, ...completedRows].map((task) => task.id),
		);
		const ref: ProjectRef = {
			id: row.id,
			name: row.name,
			color: row.color as ProjectColorName,
		};
		const open = counted?.open ?? 0;
		return {
			project: {
				...ref,
				parentId: row.parentId ?? null,
				pinned: row.pinned,
				archivedAt: row.archivedAt?.toISOString() ?? null,
				createdAt: row.createdAt.toISOString(),
				openTasks: row.archivedAt ? 0 : open,
			},
			sections: sectionRows.map((section) => ({
				id: section.id,
				projectId: section.projectId,
				name: section.name,
				createdAt: section.createdAt.toISOString(),
				tasks: section.tasks,
			})),
			tasks: openRows.map((task) => toRow(task, ref)),
			count: open,
			completed: {
				tasks: completedRows.map((task) => toRow(task, ref)),
				count: counted?.completed ?? 0,
			},
		};
	} catch (error) {
		return hideQuery(error);
	}
}
