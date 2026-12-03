import { sql } from "drizzle-orm";
import {
	check,
	date,
	index,
	pgTable,
	smallint,
	text,
	time,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

export const deviceTokens = pgTable("device_tokens", {
	id: uuid("id").primaryKey(),
	tokenHash: text("token_hash").notNull().unique(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const pairingTokens = pgTable("pairing_tokens", {
	tokenHash: text("token_hash").primaryKey(),
	expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	consumedAt: timestamp("consumed_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/** At most one row: its presence means that first-run setup is closed for good. */
export const setupClaim = pgTable(
	"setup_claim",
	{
		id: smallint("id").primaryKey(),
		claimedAt: timestamp("claimed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [check("setup_claim_single_row", sql`${table.id} = 1`)],
);

export const tasks = pgTable(
	"tasks",
	{
		id: uuid("id").primaryKey(),
		title: text("title").notNull(),
		priority: smallint("priority").notNull().default(4),
		dueDate: date("due_date"),
		dueTime: time("due_time"),
		recurrence: text("recurrence"),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check(
			"tasks_title_length",
			sql`char_length(${table.title}) between 1 and 500`,
		),
		check("tasks_priority_range", sql`${table.priority} between 1 and 4`),
		check(
			"tasks_recurrence_length",
			sql`char_length(${table.recurrence}) <= 200`,
		),
		check(
			"tasks_due_time_needs_date",
			sql`${table.dueTime} is null or ${table.dueDate} is not null`,
		),
		index("tasks_open_due")
			.on(table.dueDate)
			.where(sql`${table.completedAt} is null`),
		index("tasks_completed_at").on(table.completedAt),
	],
);
