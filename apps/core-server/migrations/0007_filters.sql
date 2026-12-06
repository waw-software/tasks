CREATE TABLE "filters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"conditions" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "filters_name_length" CHECK (char_length("filters"."name") between 1 and 120),
	CONSTRAINT "filters_conditions_object" CHECK (jsonb_typeof("filters"."conditions") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "filters_name_key" ON "filters" USING btree (lower("name"));