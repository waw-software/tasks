import { randomUUID } from "node:crypto";
import {
	checkConditions,
	checkProjectName,
	DEVICE_TOKEN_ID_PATTERN,
	FILTERS_MAX,
	type Filter,
	type FilterConditions,
	type FilterSummary,
	type LabelHue,
	type ProjectColorName,
} from "@waw/api-contract";
import { asc, eq, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { filters, labels, projects } from "../db/schema.ts";
import { filterCounts } from "./filter-query.ts";
import type { AppTx } from "./labels-store.ts";

// Serializes the creation and the update of filters: the cap and the conflict check depend on it.
export const FILTERS_LOCK_KEY = 72_026_209;

const UUID = new RegExp(DEVICE_TOKEN_ID_PATTERN);

export type FilterRefusal = {
	refused: "not-found" | "name-taken" | "too-many" | "conflict";
};

// Drizzle puts the query parameters, filter names among them, into its error message.
// Only the driver's error code is kept, so no name reaches a log or a response.
function hideQuery(error: unknown): never {
	if (
		error instanceof Error &&
		(error.message === "invalid filter name" ||
			error.message === "invalid filter conditions")
	) {
		throw error;
	}
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`filter query failed${suffix}`);
}

function isNameTaken(error: unknown): boolean {
	const candidates = [error, (error as { cause?: unknown }).cause];
	return candidates.some((candidate) => {
		const found = candidate as { code?: unknown; constraint?: unknown } | null;
		return found?.code === "23505" && found.constraint === "filters_name_key";
	});
}

// The routes refuse a bad name first, so this is a programming error.
function assertName(name: string): void {
	const checked = checkProjectName(name);
	if (!checked.ok || checked.name !== name) {
		throw new Error("invalid filter name");
	}
}

/** The stored conditions when this server knows every key, else null (the filter matches nothing). */
export function knownConditions(stored: unknown): FilterConditions | null {
	const checked = checkConditions(stored);
	return checked.ok ? checked.value : null;
}

function selectFilters(q: AppDb | AppTx) {
	return q
		.select({
			id: filters.id,
			name: filters.name,
			conditions: filters.conditions,
			createdAt: filters.createdAt,
			projectId: projects.id,
			projectName: projects.name,
			projectColor: projects.color,
			projectArchivedAt: projects.archivedAt,
			projectDeletedAt: projects.deletedAt,
			labelId: labels.id,
			labelName: labels.name,
			labelColor: labels.color,
		})
		.from(filters)
		.leftJoin(
			projects,
			sql`${projects.id}::text = ${filters.conditions}->>'project'`,
		)
		.leftJoin(
			labels,
			sql`${labels.id}::text = ${filters.conditions}->>'label'`,
		);
}

type FilterRow = Awaited<ReturnType<typeof selectFilters>>[number];

function toFilter(row: FilterRow): Filter {
	const stored = row.conditions as Record<string, unknown>;
	const projectKey = stored.project;
	const labelKey = stored.label;

	let project: Filter["project"] = null;
	if (typeof projectKey === "string" && UUID.test(projectKey)) {
		if (row.projectId === null || row.projectDeletedAt !== null) {
			project = { state: "deleted", id: projectKey };
		} else {
			project = {
				state: row.projectArchivedAt !== null ? "archived" : "live",
				id: row.projectId,
				name: row.projectName ?? "",
				color: (row.projectColor ?? "") as ProjectColorName,
			};
		}
	}

	let label: Filter["label"] = null;
	if (typeof labelKey === "string" && UUID.test(labelKey)) {
		label =
			row.labelId === null
				? { state: "deleted", id: labelKey }
				: {
						state: "live",
						id: row.labelId,
						name: row.labelName ?? "",
						color: (row.labelColor ?? "") as LabelHue,
					};
	}

	return {
		id: row.id,
		name: row.name,
		conditions: stored as Filter["conditions"],
		createdAt: row.createdAt.toISOString(),
		project,
		label,
	};
}

async function readOne(q: AppDb | AppTx, id: string): Promise<Filter | null> {
	const [row] = await selectFilters(q).where(eq(filters.id, id));
	return row ? toFilter(row) : null;
}

export async function listFilters(
	db: AppDb,
	today: string,
): Promise<FilterSummary[]> {
	try {
		const rows = await selectFilters(db).orderBy(
			asc(filters.createdAt),
			asc(filters.id),
		);
		const items = rows.map(toFilter);
		const known = items.map((item) => knownConditions(item.conditions));
		const countable = known.filter(
			(conditions): conditions is FilterConditions => conditions !== null,
		);
		const counts = await filterCounts(db, countable, today);
		let next = 0;
		return items.map((item, i) => ({
			...item,
			count: known[i] === null ? 0 : (counts[next++] ?? 0),
		}));
	} catch (error) {
		return hideQuery(error);
	}
}

export async function readFilter(
	db: AppDb,
	id: string,
): Promise<Filter | null> {
	try {
		return await readOne(db, id.toLowerCase());
	} catch (error) {
		return hideQuery(error);
	}
}

export async function createFilter(
	db: AppDb,
	input: { name: string; conditions: FilterConditions },
): Promise<Filter | FilterRefusal> {
	assertName(input.name);
	if (Object.keys(input.conditions).length === 0) {
		throw new Error("invalid filter conditions");
	}
	try {
		return await db.transaction(async (tx): Promise<Filter | FilterRefusal> => {
			await tx.execute(sql`select pg_advisory_xact_lock(${FILTERS_LOCK_KEY})`);
			const [counted] = await tx
				.select({ count: sql<number>`count(*)`.mapWith(Number) })
				.from(filters);
			if ((counted?.count ?? 0) >= FILTERS_MAX) return { refused: "too-many" };
			const [inserted] = await tx
				.insert(filters)
				.values({
					id: randomUUID(),
					name: input.name,
					conditions: input.conditions,
				})
				.returning({ id: filters.id });
			if (!inserted) throw new Error("filter query failed");
			const created = await readOne(tx, inserted.id);
			if (!created) throw new Error("filter query failed");
			return created;
		});
	} catch (error) {
		if (isNameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}

export async function updateFilter(
	db: AppDb,
	id: string,
	patch: { name?: string; conditions?: FilterConditions },
): Promise<Filter | FilterRefusal> {
	if (patch.name !== undefined) assertName(patch.name);
	const filterId = id.toLowerCase();
	try {
		return await db.transaction(async (tx): Promise<Filter | FilterRefusal> => {
			await tx.execute(sql`select pg_advisory_xact_lock(${FILTERS_LOCK_KEY})`);
			if (patch.conditions !== undefined) {
				const [current] = await tx
					.select({ conditions: filters.conditions })
					.from(filters)
					.where(eq(filters.id, filterId));
				if (current && knownConditions(current.conditions) === null) {
					return { refused: "conflict" };
				}
			}
			const set: {
				name?: string;
				conditions?: FilterConditions;
				updatedAt: ReturnType<typeof sql>;
			} = { updatedAt: sql`now()` };
			if (patch.name !== undefined) set.name = patch.name;
			if (patch.conditions !== undefined) set.conditions = patch.conditions;
			const [updated] = await tx
				.update(filters)
				.set(set)
				.where(eq(filters.id, filterId))
				.returning({ id: filters.id });
			if (!updated) return { refused: "not-found" };
			const read = await readOne(tx, updated.id);
			if (!read) throw new Error("filter query failed");
			return read;
		});
	} catch (error) {
		if (isNameTaken(error)) return { refused: "name-taken" };
		return hideQuery(error);
	}
}
