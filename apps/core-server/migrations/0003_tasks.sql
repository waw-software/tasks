CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"priority" smallint DEFAULT 4 NOT NULL,
	"due_date" date,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_title_length" CHECK (char_length("tasks"."title") between 1 and 500),
	CONSTRAINT "tasks_priority_range" CHECK ("tasks"."priority" between 1 and 4)
);
--> statement-breakpoint
CREATE INDEX "tasks_open_due" ON "tasks" USING btree ("due_date") WHERE "tasks"."completed_at" is null;--> statement-breakpoint
CREATE INDEX "tasks_completed_at" ON "tasks" USING btree ("completed_at");