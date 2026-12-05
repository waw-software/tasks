import { randomUUID } from "node:crypto";
import {
	checkLabelName,
	LABEL_HUES,
	LABELS_MAX,
	type Label,
	type LabelWithCount,
	labelKey,
	mergeLabelNames,
} from "@waw/api-contract";
import { asc, eq, sql } from "drizzle-orm";
import type { AppDb } from "../auth/device-store.ts";
import { labels, taskLabels, tasks } from "../db/schema.ts";

/** drizzle's transaction type for AppDb. task-store.ts imports and re-exports it. */
export type AppTx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

// Serializes the creation of labels: the cap and the colour depend on the label count.
export const LABELS_LOCK_KEY = 72_026_207;

type Refused = { refused: "too-many-labels" };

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

export function listLabels(db: AppDb): Promise<LabelWithCount[]> {
	return db
		.select({
			id: labels.id,
			name: labels.name,
			color: labels.color,
			openTasks:
				sql<number>`count(${tasks.id}) filter (where ${tasks.completedAt} is null and ${tasks.deletedAt} is null and ${tasks.parentId} is null)`.mapWith(
					Number,
				),
			tasks:
				sql<number>`count(${tasks.id}) filter (where ${tasks.completedAt} is null and ${tasks.deletedAt} is null and ${tasks.parentId} is null)`.mapWith(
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
