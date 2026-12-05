import { randomUUID } from "node:crypto";
import {
	type CascadeCounts,
	checkProjectName,
	nextProjectColor,
	PROJECTS_MAX,
	type Project,
	type ProjectColorName,
	type ProjectList,
} from "@waw/api-contract";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { projects, sections, tasks } from "../db/schema.ts";
import type { AppTx } from "./labels-store.ts";
import { visibleTask } from "./visible.ts";

// Serializes structural project writes: the cap, the colour and the tree depend on them.
export const PROJECTS_LOCK_KEY = 72_026_208;

export type ProjectRow = typeof projects.$inferSelect;

export type ProjectRefusal = {
	refused:
		| "not-found"
		| "name-taken"
		| "too-many-projects"
		| "parent-invalid"
		| "parent-has-children"
		| "parent-archived"
		| "archived-field";
	field?: string;
};

const key = (id: string): string => id.toLowerCase();

// Drizzle puts the query parameters, project names among them, into its error message.
// Only the driver's error code is kept, so no name reaches a log or a response.
function hideQuery(error: unknown): never {
	if (error instanceof Error && error.message === "invalid project name") {
		throw error;
	}
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`project query failed${suffix}`);
}

function nameTaken(error: unknown): boolean {
	const cause = (error as { cause?: { code?: unknown; constraint?: unknown } })
		.cause;
	return cause?.code === "23505" && cause.constraint === "projects_name_key";
}

// The routes refuse a bad name first, so this is a programming error.
function assertName(name: string): void {
	const checked = checkProjectName(name);
	if (!checked.ok || checked.name !== name) {
		throw new Error("invalid project name");
	}
}

function toProject(
	row: {
		id: string;
		name: string;
		color: string;
		parentId: string | null;
		pinned: boolean;
		archivedAt: Date | null;
		createdAt: Date;
	},
	openTasks: number,
): Project {
	return {
		id: row.id,
		name: row.name,
		// Cast until ProjectColorSchema is a tuple (P7): Project["color"] is inferred as never.
		color: row.color as ProjectColorName as Project["color"],
		parentId: row.parentId ?? null,
		pinned: row.pinned,
		archivedAt: row.archivedAt === null ? null : row.archivedAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
		openTasks,
	};
}

function selectProjects(q: AppDb | AppTx) {
	return q
		.select({
			id: projects.id,
			name: projects.name,
			color: projects.color,
			parentId: projects.parentId,
			pinned: projects.pinned,
			archivedAt: projects.archivedAt,
			createdAt: projects.createdAt,
			openTasks:
				sql<number>`count(${tasks.id}) filter (where ${tasks.parentId} is null and ${tasks.completedAt} is null and ${visibleTask})`.mapWith(
					Number,
				),
		})
		.from(projects)
		.leftJoin(tasks, eq(tasks.projectId, projects.id));
}

/** One live project, locked for update. */
export async function lockProjectUpdate(
	tx: AppTx,
	id: string,
): Promise<ProjectRow | null> {
	const [row] = await tx
		.select()
		.from(projects)
		.where(and(eq(projects.id, key(id)), isNull(projects.deletedAt)))
		.for("update");
	return row ?? null;
}

// The project and its live sub-projects in ONE statement, ascending id: the same order
// as lockProjectsShare, so the two cannot deadlock.
function lockTree(tx: AppTx, id: string): Promise<ProjectRow[]> {
	return tx
		.select()
		.from(projects)
		.where(
			and(
				sql`(${projects.id} = ${id} or ${projects.parentId} = ${id})`,
				isNull(projects.deletedAt),
			),
		)
		.orderBy(asc(projects.id))
		.for("update");
}

// No row lock: every structural project write holds PROJECTS_LOCK_KEY, so the parent
// cannot change meanwhile, and a second lock would break the ascending id order.
async function readLive(tx: AppTx, id: string): Promise<ProjectRow | null> {
	const [row] = await tx
		.select()
		.from(projects)
		.where(and(eq(projects.id, id), isNull(projects.deletedAt)));
	return row ?? null;
}

/** Locks the live projects `ids` for share, in ascending lowercase id order. */
export async function lockProjectsShare(
	tx: AppTx,
	ids: readonly string[],
): Promise<Map<string, ProjectRow>> {
	const unique = [...new Set(ids.map(key))].sort();
	if (unique.length === 0) return new Map();
	const rows = await tx
		.select()
		.from(projects)
		.where(and(inArray(projects.id, unique), isNull(projects.deletedAt)))
		.orderBy(asc(projects.id))
		.for("share");
	return new Map(rows.map((row) => [row.id, row]));
}

export async function listProjects(
	db: AppDb,
	date: string,
): Promise<ProjectList> {
	try {
		const rows = await selectProjects(db)
			.where(isNull(projects.deletedAt))
			.groupBy(projects.id)
			.orderBy(
				asc(projects.position),
				asc(projects.createdAt),
				asc(projects.id),
			);
		const [counts] = await db
			.select({
				inbox:
					sql<number>`count(*) filter (where ${tasks.projectId} is null)`.mapWith(
						Number,
					),
				today:
					sql<number>`count(*) filter (where ${tasks.dueDate} <= ${date})`.mapWith(
						Number,
					),
			})
			.from(tasks)
			.where(
				and(isNull(tasks.parentId), isNull(tasks.completedAt), visibleTask),
			);
		return {
			projects: rows.map((row) => toProject(row, row.openTasks)),
			counts: { inbox: counts?.inbox ?? 0, today: counts?.today ?? 0 },
		};
	} catch (error) {
		return hideQuery(error);
	}
}

export async function createProject(
	db: AppDb,
	input: {
		name: string;
		color: ProjectColorName | null;
		parentId: string | null;
		pinned: boolean;
	},
): Promise<Project | ProjectRefusal> {
	assertName(input.name);
	try {
		return await db.transaction(
			async (tx): Promise<Project | ProjectRefusal> => {
				await tx.execute(
					sql`select pg_advisory_xact_lock(${PROJECTS_LOCK_KEY})`,
				);
				const [counted] = await tx
					.select({
						count:
							sql<number>`count(*) filter (where ${projects.deletedAt} is null)`.mapWith(
								Number,
							),
						nextPosition:
							sql<number>`coalesce(max(${projects.position}), -1) + 1`.mapWith(
								Number,
							),
					})
					.from(projects);
				const count = counted?.count ?? 0;
				const nextPosition = counted?.nextPosition ?? 0;
				if (count >= PROJECTS_MAX) return { refused: "too-many-projects" };

				let parent: ProjectRow | null = null;
				if (input.parentId !== null) {
					parent = await readLive(tx, key(input.parentId));
					if (
						parent === null ||
						parent.parentId !== null ||
						parent.archivedAt !== null
					) {
						return { refused: "parent-invalid" };
					}
				}

				const [row] = await tx
					.insert(projects)
					.values({
						id: randomUUID(),
						name: input.name,
						color: input.color ?? nextProjectColor(count),
						parentId: parent?.id ?? null,
						position: nextPosition,
						pinned: input.pinned,
					})
					.returning();
				if (!row) throw new Error("project insert returned no row");
				return toProject(row, 0);
			},
		);
	} catch (error) {
		if (nameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}

type ProjectChanges = Partial<{
	name: string;
	color: ProjectColorName;
	parentId: string | null;
	pinned: boolean;
	archived: boolean;
}>;

export async function updateProject(
	db: AppDb,
	rawId: string,
	changes: ProjectChanges,
): Promise<Project | ProjectRefusal> {
	if (changes.name !== undefined) assertName(changes.name);
	const id = key(rawId);
	try {
		return await db.transaction(
			async (tx): Promise<Project | ProjectRefusal> => {
				if (
					changes.name !== undefined ||
					changes.parentId !== undefined ||
					changes.archived !== undefined
				) {
					await tx.execute(
						sql`select pg_advisory_xact_lock(${PROJECTS_LOCK_KEY})`,
					);
				}

				let tree: ProjectRow[] = [];
				let project: ProjectRow | null | undefined;
				if (changes.archived !== undefined) {
					tree = await lockTree(tx, id);
					project = tree.find((row) => row.id === id);
				} else {
					project = await lockProjectUpdate(tx, id);
				}
				if (!project) return { refused: "not-found" };

				if (project.archivedAt !== null) {
					const present = (
						["name", "color", "parentId", "pinned"] as const
					).find((field) => changes[field] !== undefined);
					if (present !== undefined) {
						return { refused: "archived-field", field: present };
					}
				}

				let newParentId: string | null | undefined;
				if (changes.parentId !== undefined) {
					if (changes.parentId === null) {
						newParentId = null;
					} else {
						const pid = key(changes.parentId);
						if (pid === id) return { refused: "parent-invalid" };
						const parent = await readLive(tx, pid);
						if (
							parent === null ||
							parent.parentId !== null ||
							parent.archivedAt !== null
						) {
							return { refused: "parent-invalid" };
						}
						const children = await tx
							.select({ id: projects.id })
							.from(projects)
							.where(and(eq(projects.parentId, id), isNull(projects.deletedAt)))
							.limit(1);
						if (children.length > 0) return { refused: "parent-has-children" };
						newParentId = pid;
					}
				}

				if (changes.archived === false && project.parentId !== null) {
					const parent = await readLive(tx, project.parentId);
					if (parent !== null && parent.archivedAt !== null) {
						return { refused: "parent-archived" };
					}
				}

				if (
					changes.name !== undefined ||
					changes.color !== undefined ||
					newParentId !== undefined ||
					changes.pinned !== undefined
				) {
					await tx
						.update(projects)
						.set({
							...(changes.name !== undefined ? { name: changes.name } : {}),
							...(changes.color !== undefined ? { color: changes.color } : {}),
							...(newParentId !== undefined ? { parentId: newParentId } : {}),
							...(changes.pinned !== undefined
								? { pinned: changes.pinned }
								: {}),
							updatedAt: sql`now()`,
						})
						.where(eq(projects.id, id));
				}

				const treeIds = tree.map((row) => row.id);
				if (changes.archived === true) {
					await tx
						.update(projects)
						.set({ archivedAt: sql`now()`, updatedAt: sql`now()` })
						.where(
							and(inArray(projects.id, treeIds), isNull(projects.archivedAt)),
						);
				} else if (changes.archived === false) {
					await tx
						.update(projects)
						.set({ archivedAt: null, updatedAt: sql`now()` })
						.where(
							and(
								inArray(projects.id, treeIds),
								sql`${projects.archivedAt} is not null`,
							),
						);
				}

				const [row] = await selectProjects(tx)
					.where(and(isNull(projects.deletedAt), eq(projects.id, id)))
					.groupBy(projects.id);
				if (!row) return { refused: "not-found" };
				return toProject(row, row.openTasks);
			},
		);
	} catch (error) {
		if (nameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}

/** Marks the project, its live sub-projects, their sections and tasks deleted. */
export async function deleteProject(
	db: AppDb,
	rawId: string,
): Promise<boolean> {
	const id = key(rawId);
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`select pg_advisory_xact_lock(${PROJECTS_LOCK_KEY})`);
			const tree = await lockTree(tx, id);
			if (!tree.some((row) => row.id === id)) return false;
			const ids = tree.map((row) => row.id);
			// The top-level tasks are locked in ascending id (the M7 order: top-level before
			// subtasks), so a subtask create or a task edit either commits before the cascade's
			// updates (which then see it) or waits and finds the task deleted.
			await tx
				.select({ id: tasks.id })
				.from(tasks)
				.where(
					and(
						isNull(tasks.parentId),
						isNull(tasks.deletedAt),
						inArray(tasks.projectId, ids),
					),
				)
				.orderBy(asc(tasks.id))
				.for("update");
			const list = sql.join(
				ids.map((i) => sql`${i}`),
				sql`, `,
			);
			await tx
				.update(projects)
				.set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
				.where(inArray(projects.id, ids));
			await tx
				.update(sections)
				.set({ deletedAt: sql`now()` })
				.where(
					and(inArray(sections.projectId, ids), isNull(sections.deletedAt)),
				);
			await tx
				.update(tasks)
				.set({ deletedAt: sql`now()` })
				.where(
					and(
						isNull(tasks.deletedAt),
						sql`(${tasks.projectId} in (${list}) or ${tasks.parentId} in (select ${tasks.id} from ${tasks} where ${tasks.projectId} in (${list})))`,
					),
				);
			return true;
		});
	} catch (error) {
		return hideQuery(error);
	}
}

/** What deleting the project removes. Unknown or deleted: null. No lock, no visibility filter. */
export async function cascadeCounts(
	db: AppDb,
	rawId: string,
): Promise<CascadeCounts | null> {
	const id = key(rawId);
	const scope = sql`select ${projects.id} from ${projects} where ${projects.deletedAt} is null and (${projects.id} = ${id} or ${projects.parentId} = ${id})`;
	try {
		const result = await db.execute(
			sql`select (select count(*) from ${projects} where ${projects.id} = ${id} and ${projects.deletedAt} is null) as found, (select count(*) from ${tasks} where ${tasks.parentId} is null and ${tasks.deletedAt} is null and ${tasks.projectId} in (${scope})) as tasks, (select count(*) from ${sections} where ${sections.deletedAt} is null and ${sections.projectId} in (${scope})) as sections, (select count(*) from ${projects} where ${projects.parentId} = ${id} and ${projects.deletedAt} is null) as sub_projects`,
		);
		const row = result.rows[0] as
			| {
					found: string | number;
					tasks: string | number;
					sections: string | number;
					sub_projects: string | number;
			  }
			| undefined;
		if (!row || Number(row.found) === 0) return null;
		return {
			tasks: Number(row.tasks),
			sections: Number(row.sections),
			subProjects: Number(row.sub_projects),
		};
	} catch (error) {
		return hideQuery(error);
	}
}
