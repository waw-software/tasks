import { type SQL, sql } from "drizzle-orm";
import { projects, tasks } from "../db/schema.ts";

/** T6: the task is live, and its project is null or live and not archived. */
export const visibleTask: SQL = sql`(${tasks.deletedAt} is null and (${tasks.projectId} is null or exists (select 1 from ${projects} as "visible_project" where "visible_project"."id" = ${tasks.projectId} and "visible_project"."deleted_at" is null and "visible_project"."archived_at" is null)))`;
