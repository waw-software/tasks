import { randomUUID } from "node:crypto";
import {
	LABELS_PER_TASK_MAX,
	type Label,
	labelKey,
	mergeLabelNames,
	type ProjectColorName,
	type ProjectRef,
	SUBTASKS_MAX,
	type Task,
	type TaskDetail,
} from "@waw/api-contract";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { labels, projects, sections, taskLabels, tasks } from "../db/schema.ts";
import { firstOccurrence } from "../quick-add/recurrence.ts";
import { type AppTx, ensureLabels } from "./labels-store.ts";
import { nextOccurrence } from "./next-occurrence.ts";
import { lockProjectsShare } from "./project-store.ts";

export type { AppTx } from "./labels-store.ts";

export type TaskRow = typeof tasks.$inferSelect;
export type TaskExtras = {
	labels: Label[];
	subtasks: { done: number; total: number };
	project?: ProjectRef | null;
};

export type NewTask = {
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: 1 | 2 | 3 | 4;
};

export type NewTaskFull = NewTask & {
	description: string | null;
	labels: string[];
	parentId: string | null;
	projectId?: string | null;
	sectionId?: string | null;
};

export type TaskChanges = Partial<{
	title: string;
	description: string | null;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: 1 | 2 | 3 | 4;
	labels: string[];
	projectId: string | null;
	sectionId: string | null;
}>;

export type StoreRefusal = {
	refused:
		| "not-found"
		| "parent-missing"
		| "parent-is-subtask"
		| "subtask-field"
		| "too-many-subtasks"
		| "too-many-labels"
		| "time-needs-date"
		| "recurrence-needs-date"
		| "rule-has-no-date"
		| "project-missing"
		| "section-missing"
		| "section-needs-project"
		| "conflict";
	field?: string;
};

/** An error the store raises itself: its message holds no user data and passes hideQuery. */
class StoreError extends Error {}

class RuleHasNoDate extends Error {}

/** A refusal raised inside a transaction so that it rolls back; the caller turns it back into the return value. */
export class Refused extends Error {
	readonly refusal: StoreRefusal;
	constructor(refusal: StoreRefusal) {
		super(refusal.refused);
		this.refusal = refusal;
	}
}

/** The project of a task changed between the unlocked read and the lock; the transaction is retried once. */
export class ProjectChanged extends Error {}

export class TaskConflict extends StoreError {
	readonly statusCode = 409;
	constructor() {
		super("conflict");
	}
}

export async function retryOnProjectChange<T>(
	attempt: () => Promise<T>,
): Promise<T | { refused: "conflict" }> {
	try {
		return await attempt();
	} catch (error) {
		if (!(error instanceof ProjectChanged)) {
			throw error;
		}
	}
	try {
		return await attempt();
	} catch (error) {
		if (error instanceof ProjectChanged) {
			return { refused: "conflict" };
		}
		throw error;
	}
}

export function refusalOf(error: unknown): StoreRefusal {
	if (error instanceof Refused) {
		return error.refusal;
	}
	if (error instanceof RuleHasNoDate) {
		return { refused: "rule-has-no-date", field: "recurrence" };
	}
	return hideQuery(error);
}

// Drizzle puts the query parameters, the title among them, into its error message.
// Only the driver's error code is kept, so no title reaches a log or a response.
export function hideQuery(error: unknown): never {
	if (
		error instanceof StoreError ||
		(error instanceof Error && error.message === "invalid label name")
	) {
		throw error;
	}
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`task query failed${suffix}`);
}

export function toTask(row: TaskRow, extras?: TaskExtras): Task {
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
		description: row.description ?? null,
		parentId: row.parentId ?? null,
		labels: extras?.labels ?? [],
		subtasks: extras?.subtasks ?? { done: 0, total: 0 },
		project: extras?.project ?? null,
		sectionId: row.sectionId ?? null,
	};
}

export async function projectRefsOf(
	q: AppDb | AppTx,
	ids: string[],
): Promise<Map<string, ProjectRef>> {
	const result = new Map<string, ProjectRef>();
	if (ids.length === 0) {
		return result;
	}
	const rows = await q
		.select({
			taskId: tasks.id,
			id: projects.id,
			name: projects.name,
			color: projects.color,
		})
		.from(projects)
		.innerJoin(tasks, eq(tasks.projectId, projects.id))
		.where(and(inArray(tasks.id, ids), isNull(projects.deletedAt)));
	for (const { taskId, id, name, color } of rows) {
		result.set(taskId, { id, name, color: color as ProjectColorName });
	}
	return result;
}

export async function readLiveTask(
	q: AppDb | AppTx,
	id: string,
): Promise<TaskRow | null> {
	const [row] = await q
		.select()
		.from(tasks)
		.where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
	return row ?? null;
}

export async function liveSectionOf(
	tx: AppTx,
	sectionId: string,
	projectId: string,
): Promise<boolean> {
	const [found] = await tx
		.select({ id: sections.id })
		.from(sections)
		.where(
			and(
				eq(sections.id, idKey(sectionId)),
				eq(sections.projectId, projectId),
				isNull(sections.deletedAt),
			),
		);
	return found !== undefined;
}

// The routes accept upper-case UUIDs; Postgres returns them in lower case.
export const idKey = (id: string) => id.toLowerCase();

/** Locks the top-level task of `taskId` (the task itself, or the parent of a subtask) and returns its row. */
export async function lockTopLevel(
	tx: AppTx,
	taskId: string,
): Promise<TaskRow | null> {
	const [found] = await tx
		.select()
		.from(tasks)
		.where(and(eq(tasks.id, idKey(taskId)), isNull(tasks.deletedAt)));
	if (!found) {
		return null;
	}
	const [top] = await tx
		.select()
		.from(tasks)
		.where(
			and(eq(tasks.id, found.parentId ?? found.id), isNull(tasks.deletedAt)),
		)
		.for("update");
	return top ?? null;
}

export async function lockSubtask(
	tx: AppTx,
	id: string,
	parentId: string,
): Promise<TaskRow | null> {
	const [row] = await tx
		.select()
		.from(tasks)
		.where(
			and(
				eq(tasks.id, id),
				eq(tasks.parentId, parentId),
				isNull(tasks.deletedAt),
			),
		)
		.for("update");
	return row ?? null;
}

export async function lockChildren(
	tx: AppTx,
	parentId: string,
): Promise<TaskRow[]> {
	return tx
		.select()
		.from(tasks)
		.where(and(eq(tasks.parentId, parentId), isNull(tasks.deletedAt)))
		.orderBy(sql`${sql.identifier("id")}`)
		.for("update");
}

export async function touchTopLevel(tx: AppTx, topId: string): Promise<void> {
	await tx
		.update(tasks)
		.set({ updatedAt: sql`now()` })
		.where(eq(tasks.id, topId));
}

export async function labelsOf(
	q: AppDb | AppTx,
	taskIds: string[],
): Promise<Map<string, Label[]>> {
	const result = new Map<string, Label[]>();
	if (taskIds.length === 0) {
		return result;
	}
	const rows = await q
		.select({
			taskId: taskLabels.taskId,
			id: labels.id,
			name: labels.name,
			color: labels.color,
		})
		.from(taskLabels)
		.innerJoin(labels, eq(taskLabels.labelId, labels.id))
		.where(inArray(taskLabels.taskId, taskIds))
		.orderBy(sql`lower(${labels.name})`, labels.id);
	for (const { taskId, ...label } of rows) {
		const list = result.get(taskId) ?? [];
		list.push(label as Label);
		result.set(taskId, list);
	}
	return result;
}

export async function subtaskCounts(
	q: AppDb | AppTx,
	taskIds: string[],
): Promise<Map<string, { done: number; total: number }>> {
	const result = new Map<string, { done: number; total: number }>();
	if (taskIds.length === 0) {
		return result;
	}
	const rows = await q
		.select({
			parentId: tasks.parentId,
			done: sql<number>`count(*) filter (where ${tasks.completedAt} is not null)`.mapWith(
				Number,
			),
			total: sql<number>`count(*)`.mapWith(Number),
		})
		.from(tasks)
		.where(and(inArray(tasks.parentId, taskIds), isNull(tasks.deletedAt)))
		.groupBy(tasks.parentId);
	for (const { parentId, done, total } of rows) {
		if (parentId !== null) {
			result.set(parentId, { done, total });
		}
	}
	return result;
}

async function detailOf(
	q: AppDb | AppTx,
	row: TaskRow,
	today: string,
): Promise<TaskDetail> {
	const refs = row.projectId
		? await projectRefsOf(q, [row.id])
		: new Map<string, ProjectRef>();
	let section: { id: string; name: string } | null = null;
	if (row.sectionId) {
		const [found] = await q
			.select({ id: sections.id, name: sections.name })
			.from(sections)
			.where(and(eq(sections.id, row.sectionId), isNull(sections.deletedAt)));
		section = found ?? null;
	}
	const project = refs.get(row.id) ?? null;
	if (row.parentId !== null) {
		return {
			...toTask(row, {
				labels: [],
				subtasks: { done: 0, total: 0 },
				project,
			}),
			subtaskItems: [],
			nextDueDate: null,
			section,
		};
	}
	const [labelMap, countMap, items] = await Promise.all([
		labelsOf(q, [row.id]),
		subtaskCounts(q, [row.id]),
		q
			.select()
			.from(tasks)
			.where(and(eq(tasks.parentId, row.id), isNull(tasks.deletedAt)))
			.orderBy(tasks.position, tasks.id),
	]);
	let nextDueDate: string | null = null;
	if (row.completedAt === null && row.recurrence && row.dueDate) {
		// Completing re-links a kept next occurrence (T12), so its date is the next one.
		const [kept] = row.nextOccurrenceId
			? await q
					.select()
					.from(tasks)
					.where(
						and(eq(tasks.id, row.nextOccurrenceId), isNull(tasks.deletedAt)),
					)
			: [];
		nextDueDate = kept
			? kept.dueDate
			: nextOccurrence(
					row.recurrence,
					row.recurrenceAnchor ?? row.dueDate,
					row.dueDate,
					today,
				);
	}
	return {
		...toTask(row, {
			labels: labelMap.get(row.id) ?? [],
			subtasks: countMap.get(row.id) ?? { done: 0, total: 0 },
			project,
		}),
		subtaskItems: items.map((item) => ({
			id: item.id,
			title: item.title,
			completedAt: item.completedAt?.toISOString() ?? null,
			createdAt: item.createdAt.toISOString(),
		})),
		nextDueDate,
		section,
	};
}

export async function getTaskDetail(
	db: AppDb,
	id: string,
	today: string,
): Promise<TaskDetail | null> {
	try {
		const [row] = await db
			.select()
			.from(tasks)
			.where(and(eq(tasks.id, idKey(id)), isNull(tasks.deletedAt)));
		return row ? await detailOf(db, row, today) : null;
	} catch (error) {
		return hideQuery(error);
	}
}

const SUBTASK_FIELDS = [
	"description",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
	"labels",
] as const;

function byLabelKey(a: Label, b: Label): number {
	const ka = labelKey(a.name);
	const kb = labelKey(b.name);
	if (ka !== kb) {
		return ka < kb ? -1 : 1;
	}
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function linkLabels(
	tx: AppTx,
	taskId: string,
	linked: Label[],
): Promise<void> {
	if (linked.length > 0) {
		await tx
			.insert(taskLabels)
			.values(linked.map((label) => ({ taskId, labelId: label.id })));
	}
}

export async function createTaskFull(
	db: AppDb,
	input: NewTaskFull,
): Promise<Task | StoreRefusal> {
	if (input.dueTime !== null && input.dueDate === null) {
		return { refused: "time-needs-date", field: "dueTime" };
	}
	if (input.recurrence !== null && input.dueDate === null) {
		return { refused: "recurrence-needs-date", field: "recurrence" };
	}
	if (input.parentId !== null) {
		const field = (
			[
				["description", input.description !== null],
				["labels", input.labels.length > 0],
				["dueDate", input.dueDate !== null],
				["dueTime", input.dueTime !== null],
				["recurrence", input.recurrence !== null],
				["priority", input.priority !== 4],
				[
					"projectId",
					input.projectId !== undefined && input.projectId !== null,
				],
				[
					"sectionId",
					input.sectionId !== undefined && input.sectionId !== null,
				],
			] as const
		).find(([, set]) => set)?.[0];
		if (field !== undefined) {
			return { refused: "subtask-field", field };
		}
	} else if (
		input.sectionId !== undefined &&
		input.sectionId !== null &&
		(input.projectId === undefined || input.projectId === null)
	) {
		return { refused: "section-needs-project" };
	}
	if (mergeLabelNames(input.labels).length > LABELS_PER_TASK_MAX) {
		return { refused: "too-many-labels", field: "labels" };
	}
	const parentId = input.parentId === null ? null : idKey(input.parentId);
	return retryOnProjectChange(() =>
		db.transaction(async (tx): Promise<Task> => {
			let position: number | undefined;
			let parent: TaskRow | null = null;
			let projectId: string | null = null;
			let sectionId: string | null = null;
			let project: ProjectRef | null = null;
			if (parentId !== null) {
				const seen = await readLiveTask(tx, parentId);
				if (!seen) {
					throw new Refused({ refused: "parent-missing" });
				}
				if (seen.parentId !== null) {
					throw new Refused({ refused: "parent-is-subtask" });
				}
				const locked = seen.projectId
					? await lockProjectsShare(tx, [seen.projectId])
					: new Map<string, typeof projects.$inferSelect>();
				parent = await lockTopLevel(tx, parentId);
				if (!parent) {
					throw new Refused({ refused: "parent-missing" });
				}
				if (parent.id !== parentId) {
					throw new Refused({ refused: "parent-is-subtask" });
				}
				if ((parent.projectId ?? null) !== (seen.projectId ?? null)) {
					throw new ProjectChanged();
				}
				projectId = parent.projectId ?? null;
				sectionId = parent.sectionId ?? null;
				const lockedProject = projectId ? locked.get(idKey(projectId)) : null;
				project = lockedProject
					? {
							id: lockedProject.id,
							name: lockedProject.name,
							color: lockedProject.color as ProjectColorName,
						}
					: null;
				const [slots] = await tx
					.select({
						live: sql<number>`count(*) filter (where ${tasks.deletedAt} is null)`.mapWith(
							Number,
						),
						last: sql<number>`coalesce(max(${tasks.position}), 0)`.mapWith(
							Number,
						),
					})
					.from(tasks)
					.where(eq(tasks.parentId, parent.id));
				if ((slots?.live ?? 0) >= SUBTASKS_MAX) {
					throw new Refused({ refused: "too-many-subtasks" });
				}
				position = (slots?.last ?? 0) + 1;
			} else if (input.projectId !== undefined && input.projectId !== null) {
				const locked = await lockProjectsShare(tx, [input.projectId]);
				const found = locked.get(idKey(input.projectId));
				if (!found || found.archivedAt !== null) {
					throw new Refused({ refused: "project-missing" });
				}
				if (
					input.sectionId !== undefined &&
					input.sectionId !== null &&
					!(await liveSectionOf(tx, input.sectionId, found.id))
				) {
					throw new Refused({ refused: "section-missing" });
				}
				projectId = found.id;
				sectionId =
					input.sectionId !== undefined && input.sectionId !== null
						? idKey(input.sectionId)
						: null;
				project = {
					id: found.id,
					name: found.name,
					color: found.color as ProjectColorName,
				};
			}
			const ensured = await ensureLabels(tx, input.labels);
			if ("refused" in ensured) {
				throw new Refused({ refused: "too-many-labels", field: "labels" });
			}
			const newId = randomUUID();
			const [row] = await tx
				.insert(tasks)
				.values({
					id: newId,
					title: input.title,
					priority: input.priority,
					dueDate: input.dueDate,
					dueTime: input.dueTime,
					recurrence: input.recurrence,
					description: input.description,
					parentId,
					...(projectId !== null && { projectId }),
					...(sectionId !== null && { sectionId }),
					...(position !== undefined && { position }),
					recurrenceAnchor: input.recurrence ? input.dueDate : null,
				})
				.returning();
			if (!row) {
				throw new StoreError("task query failed");
			}
			await linkLabels(tx, newId, ensured);
			if (parent) {
				await touchTopLevel(tx, parent.id);
			}
			return toTask(row, {
				labels: [...ensured].sort(byLabelKey),
				subtasks: { done: 0, total: 0 },
				project,
			});
		}),
	)
		.then((result) => result)
		.catch(refusalOf);
}

export async function updateTask(
	db: AppDb,
	taskId: string,
	changes: TaskChanges,
	today: string,
): Promise<TaskDetail | StoreRefusal> {
	const id = idKey(taskId);
	const moving =
		changes.projectId !== undefined || changes.sectionId !== undefined;
	const attempt = async (tx: AppTx): Promise<TaskDetail> => {
		let current: string | null = null;
		let target: string | null = null;
		let locked = new Map<string, typeof projects.$inferSelect>();
		if (moving) {
			const seen = await readLiveTask(tx, id);
			if (!seen) {
				throw new Refused({ refused: "not-found" });
			}
			if (seen.parentId !== null) {
				throw new Refused({
					refused: "subtask-field",
					field: changes.projectId !== undefined ? "projectId" : "sectionId",
				});
			}
			current = seen.projectId ?? null;
			target =
				changes.projectId === undefined
					? current
					: changes.projectId === null
						? null
						: idKey(changes.projectId);
			locked = await lockProjectsShare(
				tx,
				[current, target].filter((v): v is string => v !== null),
			);
		}
		const top = await lockTopLevel(tx, id);
		if (!top) {
			throw new Refused({ refused: "not-found" });
		}
		if (top.id !== id) {
			const sub = await lockSubtask(tx, id, top.id);
			if (!sub) {
				throw new Refused({ refused: "not-found" });
			}
			const field = SUBTASK_FIELDS.find((key) => changes[key] !== undefined);
			if (field !== undefined) {
				throw new Refused({ refused: "subtask-field", field });
			}
			const [updated] = await tx
				.update(tasks)
				.set({
					updatedAt: sql`now()`,
					...(changes.title !== undefined && { title: changes.title }),
				})
				.where(eq(tasks.id, id))
				.returning();
			if (!updated) {
				throw new Refused({ refused: "not-found" });
			}
			await touchTopLevel(tx, top.id);
			return detailOf(tx, updated, today);
		}

		if (moving) {
			await lockChildren(tx, id);
			if ((top.projectId ?? null) !== current) {
				throw new ProjectChanged();
			}
		}
		const datesChanged =
			changes.dueDate !== undefined ||
			changes.dueTime !== undefined ||
			changes.recurrence !== undefined;
		let dueDate = changes.dueDate !== undefined ? changes.dueDate : top.dueDate;
		if (dueDate === null && changes.dueTime) {
			throw new Refused({ refused: "time-needs-date", field: "dueTime" });
		}
		if (dueDate === null && changes.recurrence) {
			throw new Refused({
				refused: "recurrence-needs-date",
				field: "recurrence",
			});
		}
		const dueTime =
			dueDate === null
				? null
				: changes.dueTime !== undefined
					? changes.dueTime
					: top.dueTime;
		// An undated task keeps its stored rule unless the PATCH clears the date or the rule.
		const recurrence =
			changes.recurrence !== undefined
				? changes.recurrence
				: changes.dueDate === null
					? null
					: top.recurrence;
		const ruleChanged =
			changes.dueDate !== undefined || changes.recurrence !== undefined;
		if (
			ruleChanged &&
			dueDate !== null &&
			recurrence !== null &&
			(recurrence.startsWith("FREQ=WEEKLY;BYDAY=") ||
				recurrence.startsWith("FREQ=MONTHLY;BYMONTHDAY="))
		) {
			const moved = firstOccurrence(recurrence, dueDate);
			if (moved === null) {
				// Thrown to roll the transaction back; updateTask turns it into the refusal.
				throw new RuleHasNoDate();
			}
			dueDate = moved;
		}
		const anchor = recurrence
			? ruleChanged && dueDate !== null
				? dueDate
				: top.recurrenceAnchor
			: null;

		if (
			changes.labels !== undefined &&
			mergeLabelNames(changes.labels).length > LABELS_PER_TASK_MAX
		) {
			throw new Refused({ refused: "too-many-labels", field: "labels" });
		}

		let newSection: string | null = null;
		if (moving) {
			if (changes.projectId !== undefined && changes.projectId !== null) {
				const row = target === null ? undefined : locked.get(target);
				if (!row || row.archivedAt !== null) {
					throw new Refused({ refused: "project-missing" });
				}
			}
			if (changes.sectionId === undefined) {
				newSection = changes.projectId !== undefined ? null : top.sectionId;
			} else if (changes.sectionId !== null) {
				if (target === null) {
					throw new Refused({
						refused:
							changes.projectId === null
								? "section-missing"
								: "section-needs-project",
					});
				}
				if (!(await liveSectionOf(tx, changes.sectionId, target))) {
					throw new Refused({ refused: "section-missing" });
				}
				newSection = idKey(changes.sectionId);
			}
		}

		let linked: Label[] | undefined;
		if (changes.labels !== undefined) {
			const ensured = await ensureLabels(tx, changes.labels);
			if ("refused" in ensured) {
				throw new Refused({ refused: "too-many-labels", field: "labels" });
			}
			linked = ensured;
		}

		const [updated] = await tx
			.update(tasks)
			.set({
				updatedAt: sql`now()`,
				...(changes.title !== undefined && { title: changes.title }),
				...(changes.description !== undefined && {
					description: changes.description,
				}),
				...(changes.priority !== undefined && { priority: changes.priority }),
				...(datesChanged && {
					dueDate,
					dueTime,
					recurrence,
					recurrenceAnchor: anchor,
				}),
				...(moving && { projectId: target, sectionId: newSection }),
			})
			.where(eq(tasks.id, id))
			.returning();
		if (!updated) {
			throw new Refused({ refused: "not-found" });
		}
		if (moving) {
			await tx
				.update(tasks)
				.set({
					updatedAt: sql`now()`,
					projectId: target,
					sectionId: newSection,
				})
				.where(and(eq(tasks.parentId, id), isNull(tasks.deletedAt)));
		}
		if (linked !== undefined) {
			await tx.delete(taskLabels).where(eq(taskLabels.taskId, id));
			await linkLabels(tx, id, linked);
		}
		return detailOf(tx, updated, today);
	};
	return retryOnProjectChange(() => db.transaction((tx) => attempt(tx))).catch(
		refusalOf,
	);
}

export async function deleteTask(db: AppDb, taskId: string): Promise<boolean> {
	const id = idKey(taskId);
	return db
		.transaction(async (tx) => {
			const top = await lockTopLevel(tx, id);
			if (!top) {
				return false;
			}
			if (top.id !== id) {
				if (!(await lockSubtask(tx, id, top.id))) {
					return false;
				}
				await tx
					.update(tasks)
					.set({ deletedAt: sql`now()` })
					.where(eq(tasks.id, id));
				await touchTopLevel(tx, top.id);
				return true;
			}
			await lockChildren(tx, id);
			await tx
				.update(tasks)
				.set({ deletedAt: sql`now()` })
				.where(
					and(
						or(eq(tasks.id, id), eq(tasks.parentId, id)),
						isNull(tasks.deletedAt),
					),
				);
			return true;
		})
		.catch(hideQuery);
}
