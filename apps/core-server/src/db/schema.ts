import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	date,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	smallint,
	text,
	time,
	timestamp,
	uniqueIndex,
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

export const projects = pgTable(
	"projects",
	{
		id: uuid("id").primaryKey(),
		name: text("name").notNull(),
		color: text("color").notNull(),
		parentId: uuid("parent_id").references((): AnyPgColumn => projects.id),
		position: integer("position").notNull().default(0),
		pinned: boolean("pinned").notNull().default(false),
		archivedAt: timestamp("archived_at", { withTimezone: true }),
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check(
			"projects_name_length",
			sql`char_length(${table.name}) between 1 and 120`,
		),
		check(
			"projects_color",
			sql`${table.color} in ('red', 'blue', 'green', 'amber', 'violet', 'black')`,
		),
		check("projects_parent_not_self", sql`${table.parentId} <> ${table.id}`),
		uniqueIndex("projects_name_key")
			.on(sql`lower(${table.name})`)
			.where(sql`${table.deletedAt} is null`),
		index("projects_parent")
			.on(table.parentId)
			.where(sql`${table.deletedAt} is null`),
	],
);

export const sections = pgTable(
	"sections",
	{
		id: uuid("id").primaryKey(),
		projectId: uuid("project_id")
			.notNull()
			.references(() => projects.id),
		name: text("name").notNull(),
		position: integer("position").notNull().default(0),
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check(
			"sections_name_length",
			sql`char_length(${table.name}) between 1 and 120`,
		),
		uniqueIndex("sections_name_key")
			.on(table.projectId, sql`lower(${table.name})`)
			.where(sql`${table.deletedAt} is null`),
		uniqueIndex("sections_id_project").on(table.id, table.projectId),
		index("sections_project")
			.on(table.projectId, table.position)
			.where(sql`${table.deletedAt} is null`),
	],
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
		description: text("description"),
		parentId: uuid("parent_id").references((): AnyPgColumn => tasks.id),
		position: integer("position").notNull().default(0),
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		nextOccurrenceId: uuid("next_occurrence_id").references(
			(): AnyPgColumn => tasks.id,
			{ onDelete: "set null" },
		),
		recurrenceAnchor: date("recurrence_anchor"),
		projectId: uuid("project_id").references((): AnyPgColumn => projects.id),
		sectionId: uuid("section_id"),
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
		check(
			"tasks_description_length",
			sql`char_length(${table.description}) <= 10000`,
		),
		check("tasks_parent_not_self", sql`${table.parentId} <> ${table.id}`),
		check(
			"tasks_anchor_needs_recurrence",
			sql`${table.recurrenceAnchor} is null or ${table.recurrence} is not null`,
		),
		check(
			"tasks_section_needs_project",
			sql`${table.sectionId} is null or ${table.projectId} is not null`,
		),
		foreignKey({
			name: "tasks_section_project_fk",
			columns: [table.sectionId, table.projectId],
			foreignColumns: [sections.id, sections.projectId],
		}),
		index("tasks_open_due")
			.on(table.dueDate)
			.where(
				sql`${table.completedAt} is null and ${table.deletedAt} is null and ${table.parentId} is null`,
			),
		index("tasks_completed_at").on(table.completedAt),
		index("tasks_parent")
			.on(table.parentId, table.position)
			.where(sql`${table.deletedAt} is null`),
		index("tasks_project")
			.on(table.projectId, table.sectionId)
			.where(sql`${table.deletedAt} is null and ${table.parentId} is null`),
	],
);

export const labels = pgTable(
	"labels",
	{
		id: uuid("id").primaryKey(),
		name: text("name").notNull(),
		color: text("color").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check(
			"labels_name_length",
			sql`char_length(${table.name}) between 1 and 64`,
		),
		check(
			"labels_color",
			sql`${table.color} in ('green', 'blue', 'amber', 'violet')`,
		),
		uniqueIndex("labels_name_key").on(sql`lower(${table.name})`),
	],
);

export const taskLabels = pgTable(
	"task_labels",
	{
		taskId: uuid("task_id")
			.notNull()
			.references(() => tasks.id, { onDelete: "cascade" }),
		labelId: uuid("label_id")
			.notNull()
			.references(() => labels.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.taskId, table.labelId] }),
		index("task_labels_label").on(table.labelId),
	],
);

export const filters = pgTable(
	"filters",
	{
		id: uuid("id").primaryKey(),
		name: text("name").notNull(),
		conditions: jsonb("conditions").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check(
			"filters_name_length",
			sql`char_length(${table.name}) between 1 and 120`,
		),
		check(
			"filters_conditions_object",
			sql`jsonb_typeof(${table.conditions}) = 'object'`,
		),
		uniqueIndex("filters_name_key").on(sql`lower(${table.name})`),
	],
);
