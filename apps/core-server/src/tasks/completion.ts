import { randomUUID } from "node:crypto";
import type { CompleteTaskReply } from "@waw/api-contract";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { tasks } from "../db/schema.ts";
import { LABELS_LOCK_KEY } from "./labels-store.ts";
import { nextOccurrence } from "./next-occurrence.ts";
import { lockProjectsShare } from "./project-store.ts";
import {
	type AppTx,
	hideQuery,
	idKey,
	labelsOf,
	linkLabels,
	lockChildren,
	lockSubtask,
	lockTopLevel,
	ProjectChanged,
	projectRefsOf,
	readLiveTask,
	retryOnProjectChange,
	subtaskCounts,
	TaskConflict,
	type TaskRow,
	toTask,
	touchTopLevel,
} from "./task-store.ts";

async function liveRow(
	tx: AppTx,
	id: string,
	lock: boolean,
): Promise<TaskRow | null> {
	const query = tx
		.select()
		.from(tasks)
		.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
	const [row] = await (lock ? query.for("update") : query);
	return row ?? null;
}

async function replyOf(
	tx: AppTx,
	row: TaskRow,
	next: TaskRow | null,
): Promise<CompleteTaskReply> {
	const ids = next ? [row.id, next.id] : [row.id];
	const projected = [row, next].filter((r) => r?.projectId);
	const [labelMap, countMap, refs] = await Promise.all([
		labelsOf(tx, ids),
		subtaskCounts(tx, ids),
		projectRefsOf(
			tx,
			projected.map((r) => (r as TaskRow).id),
		),
	]);
	const extrasOf = (r: TaskRow) => ({
		labels: labelMap.get(r.id) ?? [],
		subtasks: countMap.get(r.id) ?? { done: 0, total: 0 },
		project: refs.get(r.id) ?? null,
	});
	return {
		...toTask(row, extrasOf(row)),
		nextOccurrence: next ? toTask(next, extrasOf(next)) : null,
	};
}

/** Inserts the next occurrence of `row` with its labels and unchecked subtasks and links it; null when the rule ends. */
async function createNext(
	tx: AppTx,
	row: TaskRow,
	today: string,
): Promise<TaskRow | null> {
	if (!row.recurrence || !row.dueDate) {
		return null;
	}
	const anchor = row.recurrenceAnchor ?? row.dueDate;
	const date = nextOccurrence(row.recurrence, anchor, row.dueDate, today);
	if (date === null) {
		return null;
	}
	const newId = randomUUID();
	const [next] = await tx
		.insert(tasks)
		.values({
			id: newId,
			title: row.title,
			description: row.description,
			priority: row.priority,
			dueDate: date,
			dueTime: row.dueTime,
			recurrence: row.recurrence,
			recurrenceAnchor: anchor,
			projectId: row.projectId,
			sectionId: row.sectionId,
		})
		.returning();
	if (!next) {
		throw new Error("task query failed");
	}
	await tx.execute(sql`select pg_advisory_xact_lock(${LABELS_LOCK_KEY})`);
	const labelMap = await labelsOf(tx, [row.id]);
	await linkLabels(tx, newId, labelMap.get(row.id) ?? []);
	const children = await tx
		.select()
		.from(tasks)
		.where(and(eq(tasks.parentId, row.id), isNull(tasks.deletedAt)))
		.orderBy(tasks.position, tasks.id);
	if (children.length > 0) {
		await tx.insert(tasks).values(
			children.map((child) => ({
				id: randomUUID(),
				title: child.title,
				position: child.position,
				parentId: newId,
				projectId: row.projectId,
				sectionId: row.sectionId,
			})),
		);
	}
	await tx
		.update(tasks)
		.set({ nextOccurrenceId: newId })
		.where(eq(tasks.id, row.id));
	return next;
}

/** Completes a task; a recurring one gets its next occurrence once. Resolves null for an unknown or deleted id. */
export async function completeTask(
	db: AppDb,
	id: string,
	today: string,
): Promise<CompleteTaskReply | null> {
	const key = idKey(id);
	const attempt = () =>
		db.transaction(async (tx) => {
			const seen = await readLiveTask(tx, key);
			if (!seen) {
				return null;
			}
			if (seen.parentId === null && seen.projectId) {
				await lockProjectsShare(tx, [seen.projectId]);
			}
			const top = await lockTopLevel(tx, key);
			if (!top) {
				return null;
			}
			if (
				top.id === key &&
				seen.parentId === null &&
				(top.projectId ?? null) !== (seen.projectId ?? null)
			) {
				throw new ProjectChanged();
			}
			if (top.id !== key) {
				const sub = await lockSubtask(tx, key, top.id);
				if (!sub) {
					return null;
				}
				if (sub.completedAt !== null) {
					return replyOf(tx, sub, null);
				}
				const [done] = await tx
					.update(tasks)
					.set({ completedAt: sql`now()`, updatedAt: sql`now()` })
					.where(eq(tasks.id, key))
					.returning();
				if (!done) {
					return null;
				}
				await touchTopLevel(tx, top.id);
				return replyOf(tx, done, null);
			}
			const linked = top.nextOccurrenceId
				? await liveRow(tx, top.nextOccurrenceId, true)
				: null;
			if (top.completedAt !== null) {
				return replyOf(tx, top, linked);
			}
			const [row] = await tx
				.update(tasks)
				.set({ completedAt: sql`now()`, updatedAt: sql`now()` })
				.where(eq(tasks.id, key))
				.returning();
			if (!row) {
				return null;
			}
			const next = linked ?? (await createNext(tx, row, today));
			return replyOf(tx, row, next);
		});
	const result = await retryOnProjectChange(attempt).catch(hideQuery);
	if (result !== null && "refused" in result) {
		throw new TaskConflict();
	}
	return result;
}

/** Reopens a task; an untouched next occurrence it created is removed. Resolves null for an unknown or deleted id. */
export async function uncompleteTask(
	db: AppDb,
	id: string,
): Promise<CompleteTaskReply | null> {
	const key = idKey(id);
	const attempt = () =>
		db.transaction(async (tx) => {
			const seen = await readLiveTask(tx, key);
			if (!seen) {
				return null;
			}
			let nextSeen: TaskRow | null = null;
			if (seen.parentId === null) {
				nextSeen = seen.nextOccurrenceId
					? await readLiveTask(tx, seen.nextOccurrenceId)
					: null;
				await lockProjectsShare(
					tx,
					[seen.projectId, nextSeen?.projectId ?? null].filter(
						(v): v is string => !!v,
					),
				);
			}
			const top = await lockTopLevel(tx, key);
			if (!top) {
				return null;
			}
			if (
				top.id === key &&
				(top.projectId ?? null) !== (seen.projectId ?? null)
			) {
				throw new ProjectChanged();
			}
			if (top.id !== key) {
				const sub = await lockSubtask(tx, key, top.id);
				if (!sub) {
					return null;
				}
				if (sub.completedAt === null) {
					return replyOf(tx, sub, null);
				}
				const [reopened] = await tx
					.update(tasks)
					.set({ completedAt: null, updatedAt: sql`now()` })
					.where(eq(tasks.id, key))
					.returning();
				if (!reopened) {
					return null;
				}
				await touchTopLevel(tx, top.id);
				return replyOf(tx, reopened, null);
			}
			if (top.completedAt === null) {
				const linked = top.nextOccurrenceId
					? await liveRow(tx, top.nextOccurrenceId, false)
					: null;
				return replyOf(tx, top, linked);
			}
			const [row] = await tx
				.update(tasks)
				.set({ completedAt: null, updatedAt: sql`now()` })
				.where(eq(tasks.id, key))
				.returning();
			if (!row) {
				return null;
			}
			let kept: TaskRow | null = null;
			if (row.nextOccurrenceId) {
				kept = await liveRow(tx, row.nextOccurrenceId, true);
			}
			if (kept && (kept.projectId ?? null) !== (nextSeen?.projectId ?? null)) {
				throw new ProjectChanged();
			}
			if (kept) {
				// "Untouched" is decided by the database: updated_at still equals created_at.
				const [removed] = await tx
					.update(tasks)
					.set({ deletedAt: sql`now()` })
					.where(
						and(
							eq(tasks.id, kept.id),
							sql`${tasks.updatedAt} = ${tasks.createdAt}`,
							isNull(tasks.completedAt),
							isNull(tasks.deletedAt),
						),
					)
					.returning();
				if (removed) {
					await lockChildren(tx, kept.id);
					await tx
						.update(tasks)
						.set({ deletedAt: sql`now()` })
						.where(and(eq(tasks.parentId, kept.id), isNull(tasks.deletedAt)));
					await tx
						.update(tasks)
						.set({ nextOccurrenceId: null })
						.where(eq(tasks.id, row.id));
					kept = null;
				}
			}
			return replyOf(tx, row, kept);
		});
	const result = await retryOnProjectChange(attempt).catch(hideQuery);
	if (result !== null && "refused" in result) {
		throw new TaskConflict();
	}
	return result;
}
