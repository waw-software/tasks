import { randomUUID } from "node:crypto";
import {
	checkSectionName,
	SECTIONS_MAX,
	SECTIONS_PAGE_MAX,
	type Section,
	type SectionPage,
} from "@waw/api-contract";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { projects, sections, tasks } from "../db/schema.ts";
import type { AppTx } from "./labels-store.ts";
import { lockProjectUpdate } from "./project-store.ts";

export type SectionRefusal = {
	refused: "not-found" | "project-missing" | "name-taken" | "too-many-sections";
};

const key = (id: string): string => id.toLowerCase();

type DriverError = { code?: unknown; constraint?: unknown };

function driverError(error: unknown): DriverError {
	const cause = (error as { cause?: DriverError }).cause;
	return cause ?? (error as DriverError);
}

// Drizzle puts the query parameters, section names among them, into its error message.
// Only the driver's error code is kept, so no name reaches a log or a response.
function hideQuery(error: unknown): never {
	if (error instanceof Error && error.message === "invalid section name") {
		throw error;
	}
	const code = driverError(error).code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`section query failed${suffix}`);
}

function nameTaken(error: unknown): boolean {
	const driver = driverError(error);
	return driver.code === "23505" && driver.constraint === "sections_name_key";
}

// The routes refuse a bad name first, so this is a programming error.
function assertName(name: string): void {
	const checked = checkSectionName(name);
	if (!checked.ok || checked.name !== name) {
		throw new Error("invalid section name");
	}
}

function toSection(row: {
	id: string;
	projectId: string;
	name: string;
	createdAt: Date;
}): Section {
	return {
		id: row.id,
		projectId: row.projectId,
		name: row.name,
		createdAt: row.createdAt.toISOString(),
	};
}

async function readLiveProjectId(
	tx: AppTx,
	sectionId: string,
): Promise<string | null> {
	const [found] = await tx
		.select({ projectId: sections.projectId })
		.from(sections)
		.where(and(eq(sections.id, sectionId), isNull(sections.deletedAt)));
	return found?.projectId ?? null;
}

// Q8: at most SECTIONS_MAX live sections per project; only a live, non-archived project takes one.
export async function createSection(
	db: AppDb,
	projectId: string,
	name: string,
): Promise<Section | SectionRefusal> {
	assertName(name);
	try {
		return await db.transaction(
			async (tx): Promise<Section | SectionRefusal> => {
				const project = await lockProjectUpdate(tx, projectId);
				if (!project || project.archivedAt !== null) {
					return { refused: "project-missing" };
				}
				const [counted] = await tx
					.select({
						count:
							sql<number>`count(*) filter (where ${sections.deletedAt} is null)`.mapWith(
								Number,
							),
						nextPosition:
							sql<number>`coalesce(max(${sections.position}), -1) + 1`.mapWith(
								Number,
							),
					})
					.from(sections)
					.where(eq(sections.projectId, project.id));
				if ((counted?.count ?? 0) >= SECTIONS_MAX) {
					return { refused: "too-many-sections" };
				}
				const [row] = await tx
					.insert(sections)
					.values({
						id: randomUUID(),
						projectId: project.id,
						name,
						position: counted?.nextPosition ?? 0,
					})
					.returning();
				if (!row) throw new Error("section insert returned no row");
				return toSection(row);
			},
		);
	} catch (error) {
		if (nameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}

// T2: the project row is locked for update; an archived project's section can still be renamed.
export async function renameSection(
	db: AppDb,
	id: string,
	name: string,
): Promise<Section | SectionRefusal> {
	assertName(name);
	const sid = key(id);
	try {
		return await db.transaction(
			async (tx): Promise<Section | SectionRefusal> => {
				const projectId = await readLiveProjectId(tx, sid);
				if (projectId === null) return { refused: "not-found" };
				if (!(await lockProjectUpdate(tx, projectId))) {
					return { refused: "not-found" };
				}
				const [row] = await tx
					.update(sections)
					.set({ name, updatedAt: sql`now()` })
					.where(and(eq(sections.id, sid), isNull(sections.deletedAt)))
					.returning();
				if (!row) return { refused: "not-found" };
				return toSection(row);
			},
		);
	} catch (error) {
		if (nameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}

// T9: lock order project row, then the section's top-level tasks by ascending id, then the writes.
export async function deleteSection(db: AppDb, id: string): Promise<boolean> {
	const sid = key(id);
	try {
		return await db.transaction(async (tx) => {
			const projectId = await readLiveProjectId(tx, sid);
			if (projectId === null) return false;
			if (!(await lockProjectUpdate(tx, projectId))) return false;
			if ((await readLiveProjectId(tx, sid)) === null) return false;
			await tx
				.select({ id: tasks.id })
				.from(tasks)
				.where(
					and(
						isNull(tasks.parentId),
						isNull(tasks.deletedAt),
						eq(tasks.sectionId, sid),
					),
				)
				.orderBy(asc(tasks.id))
				.for("update");
			await tx
				.update(sections)
				.set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
				.where(eq(sections.id, sid));
			await tx
				.update(tasks)
				.set({ deletedAt: sql`now()` })
				.where(
					and(
						isNull(tasks.deletedAt),
						sql`(${tasks.sectionId} = ${sid} or ${tasks.parentId} in (select ${tasks.id} from ${tasks} where ${tasks.sectionId} = ${sid}))`,
					),
				);
			return true;
		});
	} catch (error) {
		return hideQuery(error);
	}
}

// Q8: live sections of live, non-archived projects, ordered by id; one extra row tells that a next page exists.
export async function listSectionPage(
	db: AppDb,
	after: string | null,
	limit: number,
): Promise<SectionPage> {
	if (!Number.isInteger(limit) || limit < 1 || limit > SECTIONS_PAGE_MAX) {
		throw new Error("invalid section page limit");
	}
	try {
		const rows = await db
			.select({
				id: sections.id,
				projectId: sections.projectId,
				name: sections.name,
				createdAt: sections.createdAt,
			})
			.from(sections)
			.innerJoin(projects, eq(projects.id, sections.projectId))
			.where(
				and(
					isNull(sections.deletedAt),
					isNull(projects.deletedAt),
					isNull(projects.archivedAt),
					after === null ? undefined : gt(sections.id, key(after)),
				),
			)
			.orderBy(asc(sections.id))
			.limit(limit + 1);
		const page = rows.slice(0, limit);
		return {
			sections: page.map(toSection),
			next: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
		};
	} catch (error) {
		return hideQuery(error);
	}
}
