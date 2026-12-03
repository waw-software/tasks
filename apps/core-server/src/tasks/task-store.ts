import { randomUUID } from "node:crypto";
import type { Task } from "@waw/api-contract";
import { eq, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { tasks } from "../db/schema.ts";

export type NewTask = {
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: 1 | 2 | 3 | 4;
};

// Drizzle puts the query parameters, the title among them, into its error message.
// Only the driver's error code is kept, so no title reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`task query failed${suffix}`);
}

export function toTask(row: typeof tasks.$inferSelect): Task {
	return {
		id: row.id,
		title: row.title,
		priority: row.priority,
		dueDate: row.dueDate,
		// Postgres returns a time column as HH:MM:SS.
		dueTime: row.dueTime?.slice(0, 5) ?? null,
		recurrence: row.recurrence ?? null,
		completedAt: row.completedAt?.toISOString() ?? null,
		createdAt: row.createdAt.toISOString(),
		// P2/P3 fill these from the database.
		description: null,
		parentId: null,
		labels: [],
		subtasks: { done: 0, total: 0 },
	};
}

export async function createTask(db: AppDb, input: NewTask): Promise<Task> {
	const [row] = await db
		.insert(tasks)
		.values({
			id: randomUUID(),
			title: input.title,
			dueDate: input.dueDate,
			dueTime: input.dueTime,
			recurrence: input.recurrence,
			priority: input.priority,
		})
		.returning()
		.catch(hideQuery);
	if (!row) {
		throw new Error("task query failed");
	}
	return toTask(row);
}

/** Completing a completed task keeps its first completion time. Resolves null for an unknown id. */
export async function setTaskCompleted(
	db: AppDb,
	id: string,
	completed: boolean,
): Promise<Task | null> {
	const [row] = await db
		.update(tasks)
		.set({
			completedAt: completed
				? sql`coalesce(${tasks.completedAt}, now())`
				: null,
			updatedAt: sql`now()`,
		})
		.where(eq(tasks.id, id))
		.returning()
		.catch(hideQuery);
	return row ? toTask(row) : null;
}
