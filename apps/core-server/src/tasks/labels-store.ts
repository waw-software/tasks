import { randomUUID } from "node:crypto";
import {
	checkLabelName,
	LABEL_HUES,
	LABELS_MAX,
	type Label,
	type LabelHue,
	type LabelWithCount,
	labelKey,
	mergeLabelNames,
} from "@waw/api-contract";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { labels, taskLabels, tasks } from "../db/schema.ts";
import { visibleTask } from "./visible.ts";

/** drizzle's transaction type for AppDb. task-store.ts imports and re-exports it. */
export type AppTx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

// Serializes the creation of labels: the cap and the colour depend on the label count.
export const LABELS_LOCK_KEY = 72_026_207;

type Refused = { refused: "too-many-labels" };

export type LabelRefusal = { refused: "not-found" | "name-taken" };

// Drizzle puts the query parameters, label names among them, into its error message.
// Only the driver's error code is kept, so no name reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`label query failed${suffix}`);
}

// The routes refuse a bad name first, so this is a programming error.
function assertNames(names: string[]): void {
	for (const name of names) {
		if (!checkLabelName(name).ok) throw new Error("invalid label name");
	}
}

async function ensureWithCreated(
	tx: AppTx,
	names: string[],
): Promise<{ labels: Label[]; created: boolean } | Refused> {
	const merged = mergeLabelNames(names);
	if (merged.length === 0) return { labels: [], created: false };

	await tx.execute(sql`select pg_advisory_xact_lock(${LABELS_LOCK_KEY})`);
	const keys = merged.map(labelKey);
	// Postgres lowercases both sides, as the unique index does: JS and Postgres can differ.
	const lowered = sql.join(
		merged.map((name) => sql`lower(${name})`),
		sql`, `,
	);
	const selectExisting = () =>
		tx
			.select({ id: labels.id, name: labels.name, color: labels.color })
			.from(labels)
			.where(sql`lower(${labels.name}) in (${lowered})`);
	const existing = await selectExisting();
	const known = new Set(existing.map((row) => labelKey(row.name)));
	const missing = merged.filter((name) => !known.has(labelKey(name)));

	let rows = existing;
	let created = false;
	if (missing.length > 0) {
		const [counted] = await tx
			.select({ count: sql<number>`count(*)`.mapWith(Number) })
			.from(labels);
		const count = counted?.count ?? 0;
		if (count + missing.length > LABELS_MAX) {
			return { refused: "too-many-labels" };
		}
		const values = missing.map(
			(name, i) =>
				sql`(${randomUUID()}, ${name}, ${LABEL_HUES[(count + i) % 4]})`,
		);
		const inserted = await tx.execute(
			sql`insert into ${labels} (id, name, color) values ${sql.join(values, sql`, `)} on conflict (lower(name)) do nothing`,
		);
		// A conflict inserts nothing: the name existed under another lowercasing.
		created = (inserted.rowCount ?? 0) > 0;
		rows = await selectExisting();
	}

	const order = new Map(keys.map((key, i) => [key, i]));
	const rank = (name: string) => order.get(labelKey(name)) ?? keys.length;
	const sorted = [...rows].sort((a, b) => rank(a.name) - rank(b.name));
	return { labels: sorted as Label[], created };
}

export function ensureLabels(
	tx: AppTx,
	names: string[],
): Promise<Label[] | Refused> {
	assertNames(names);
	return ensureWithCreated(tx, names)
		.then((result) => ("refused" in result ? result : result.labels))
		.catch(hideQuery);
}

export function createLabel(
	db: AppDb,
	name: string,
): Promise<{ label: Label; created: boolean } | Refused> {
	assertNames([name]);
	return db
		.transaction(async (tx) => {
			const result = await ensureWithCreated(tx, [name]);
			if ("refused" in result) return result;
			const label = result.labels[0];
			if (!label) throw new Error("label query failed");
			return { label, created: result.created };
		})
		.catch(hideQuery);
}

function isNameTaken(error: unknown): boolean {
	const candidates = [error, (error as { cause?: unknown }).cause];
	return candidates.some((candidate) => {
		const found = candidate as { code?: unknown; constraint?: unknown } | null;
		return found?.code === "23505" && found.constraint === "labels_name_key";
	});
}

// T11: a rename or a recolour changes the label row only; the label lock orders it with creation.
export async function updateLabel(
	db: AppDb,
	id: string,
	changes: { name?: string; color?: LabelHue },
): Promise<Label | LabelRefusal> {
	if (changes.name !== undefined) assertNames([changes.name]);
	if (
		changes.color !== undefined &&
		!(LABEL_HUES as readonly string[]).includes(changes.color)
	) {
		throw new Error("invalid label color");
	}
	const labelId = id.toLowerCase();
	return db
		.transaction(async (tx): Promise<Label | LabelRefusal> => {
			await tx.execute(sql`select pg_advisory_xact_lock(${LABELS_LOCK_KEY})`);
			const [current] = await tx
				.select({ id: labels.id, name: labels.name, color: labels.color })
				.from(labels)
				.where(eq(labels.id, labelId));
			if (!current) return { refused: "not-found" };
			if (changes.name !== undefined) {
				const [other] = await tx
					.select({ id: labels.id })
					.from(labels)
					.where(
						and(
							sql`lower(${labels.name}) = lower(${changes.name})`,
							ne(labels.id, labelId),
						),
					)
					.limit(1);
				if (other) return { refused: "name-taken" };
			}
			const set: { name?: string; color?: LabelHue } = {};
			if (changes.name !== undefined) set.name = changes.name;
			if (changes.color !== undefined) set.color = changes.color;
			if (Object.keys(set).length === 0) return current as Label;
			const [updated] = await tx
				.update(labels)
				.set(set)
				.where(eq(labels.id, labelId))
				.returning({ id: labels.id, name: labels.name, color: labels.color });
			if (!updated) throw new Error("label query failed");
			return updated as Label;
		})
		.catch((error: unknown): LabelRefusal => {
			if (isNameTaken(error)) return { refused: "name-taken" };
			return hideQuery(error);
		});
}

// D1: deleting a label deletes its row; task_labels cascades by foreign key, tasks are untouched.
export function deleteLabel(db: AppDb, id: string): Promise<boolean> {
	const labelId = id.toLowerCase();
	return db
		.transaction(async (tx) => {
			await tx.execute(sql`select pg_advisory_xact_lock(${LABELS_LOCK_KEY})`);
			const rows = await tx
				.delete(labels)
				.where(eq(labels.id, labelId))
				.returning({ id: labels.id });
			return rows.length > 0;
		})
		.catch(hideQuery);
}

export function listLabels(db: AppDb): Promise<LabelWithCount[]> {
	return db
		.select({
			id: labels.id,
			name: labels.name,
			color: labels.color,
			openTasks:
				sql<number>`count(${tasks.id}) filter (where ${tasks.completedAt} is null and ${tasks.parentId} is null and ${visibleTask})`.mapWith(
					Number,
				),
			tasks:
				sql<number>`count(distinct ${tasks.id}) filter (where ${tasks.deletedAt} is null)`.mapWith(
					Number,
				),
		})
		.from(labels)
		.leftJoin(taskLabels, eq(taskLabels.labelId, labels.id))
		.leftJoin(tasks, eq(tasks.id, taskLabels.taskId))
		.groupBy(labels.id)
		.orderBy(asc(sql`lower(${labels.name})`), asc(labels.id))
		.then((rows) => rows as LabelWithCount[])
		.catch(hideQuery);
}
