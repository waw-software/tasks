import { Type } from "@fastify/type-provider-typebox";
import {
	type Conflict,
	checkLabelName,
	checkProjectName,
	type DescriptionError,
	LABEL_HUES,
	type NameError,
	PROJECT_COLORS,
	type TitleError,
} from "@waw/api-contract";
import type {
	onRequestAsyncHookHandler,
	preHandlerAsyncHookHandler,
	preValidationAsyncHookHandler,
} from "fastify";
import type { LabelRefusal } from "./labels-store.ts";
import type { ProjectRefusal } from "./project-store.ts";
import type { SectionRefusal } from "./section-store.ts";
import type { StoreRefusal } from "./task-store.ts";

export const noStore: onRequestAsyncHookHandler = async (_request, reply) => {
	reply.header("cache-control", "no-store");
};

// The serializer writes a literal over whatever it is given, and Fastify's own 400 (a
// malformed body) goes through the same schema. So this one accepts both shapes.
export const BadRequestSchema = Type.Object({
	error: Type.String(),
	statusCode: Type.Optional(Type.Integer()),
	code: Type.Optional(Type.String()),
	message: Type.Optional(Type.String()),
});

export type BadRequest = {
	statusCode: 400;
	code: "FST_ERR_VALIDATION";
	error: "Bad Request";
	message: string;
};

// The shape of Fastify's own validation error.
export function badRequest(message: string): BadRequest {
	return {
		statusCode: 400,
		code: "FST_ERR_VALIDATION",
		error: "Bad Request",
		message,
	};
}

export const TITLE_MESSAGES: Record<TitleError, string> = {
	"control-character": "body/title must not contain control characters",
	malformed: "body/title must be well-formed text",
	blank: "body/title must not be blank",
	"too-long": "body/title must NOT have more than 500 characters",
};

export const DESCRIPTION_MESSAGES: Record<DescriptionError, string> = {
	"control-character": "body/description must not contain control characters",
	malformed: "body/description must be well-formed text",
	"too-long": "body/description must NOT have more than 10000 characters",
};

export const NAME_MESSAGES: Record<NameError, string> = {
	"control-character": "body/name must not contain control characters",
	malformed: "body/name must be well-formed text",
	blank: "body/name must not be blank",
	"too-long": "body/name must NOT have more than 120 characters",
};

// Runs before ajv, so a bad project or section name is answered with the name rule.
export const projectNameRule: preValidationAsyncHookHandler = async (
	request,
	reply,
) => {
	const body: unknown = request.body;
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		return;
	}
	const name = (body as Record<string, unknown>).name;
	if (typeof name === "string") {
		const checked = checkProjectName(name);
		if (!checked.ok) {
			return reply.code(400).send(badRequest(NAME_MESSAGES[checked.error]));
		}
	}
};

export function labelNameMessage(path: string): string {
	return `${path} must be 1 to 64 letters, digits, _ or -`;
}

// Answers what the schema refused, except an empty title: that one goes on, so that it
// is answered "must not be blank", and only after authentication.
export const bodyErrors: preHandlerAsyncHookHandler = async (
	request,
	reply,
) => {
	const error = request.validationError;
	if (!error) return;
	const [first, ...rest] = error.validation ?? [];
	const emptyTitle =
		rest.length === 0 &&
		first?.keyword === "minLength" &&
		first.instancePath === "/title" &&
		(request.body as { title?: unknown }).title === "";
	if (!emptyTitle) {
		return reply.code(400).send(badRequest(error.message));
	}
};

export type FieldType =
	| "string"
	| "number"
	| "boolean"
	| "string-or-null"
	| "nonempty-string-or-null"
	| "label-names"
	| "color-project"
	| "color-label";

// ajv coerces types (123 → "123", true → 1) and strips unknown keys; the raw JSON types
// are checked first. A body that is not an object is left to the schema.
export function strictTypes(
	fields: ReadonlyArray<readonly [name: string, type: FieldType]>,
	options: { closed?: boolean } = {},
): preValidationAsyncHookHandler {
	return async (request, reply) => {
		const body: unknown = request.body;
		if (typeof body !== "object" || body === null || Array.isArray(body)) {
			return;
		}
		const values = body as Record<string, unknown>;
		if (
			options.closed &&
			Object.keys(values).some((key) => !fields.some(([name]) => name === key))
		) {
			return reply
				.code(400)
				.send(badRequest("body must NOT have additional properties"));
		}
		for (const [name, type] of fields) {
			if (!(name in values)) continue;
			const value = values[name];
			const message = typeMessage(name, type, value);
			if (message !== null) {
				return reply.code(400).send(badRequest(message));
			}
		}
	};
}

function typeMessage(
	name: string,
	type: FieldType,
	value: unknown,
): string | null {
	switch (type) {
		case "string":
		case "number":
		case "boolean":
			return typeof value === type ? null : `body/${name} must be ${type}`;
		case "color-project":
			if (typeof value !== "string") return `body/${name} must be string`;
			return (PROJECT_COLORS as readonly string[]).includes(value)
				? null
				: `body/${name} must be one of ${PROJECT_COLORS.join(", ")}`;
		case "color-label":
			if (typeof value !== "string") return `body/${name} must be string`;
			return (LABEL_HUES as readonly string[]).includes(value)
				? null
				: `body/${name} must be one of ${LABEL_HUES.join(", ")}`;
		case "string-or-null":
			return typeof value === "string" || value === null
				? null
				: `body/${name} must be string or null`;
		case "nonempty-string-or-null":
			if (value === "") return `body/${name} must not be empty`;
			return typeof value === "string" || value === null
				? null
				: `body/${name} must be string or null`;
		case "label-names": {
			if (!Array.isArray(value)) return `body/${name} must be array`;
			for (const [index, item] of value.entries()) {
				if (typeof item !== "string") {
					return `body/${name}/${index} must be string`;
				}
				if (!checkLabelName(item).ok) {
					return labelNameMessage(`body/${name}/${index}`);
				}
			}
			return null;
		}
	}
}

export const POST_FIELDS = [
	["title", "string"],
	["dueDate", "string"],
	["dueTime", "string"],
	["recurrence", "string"],
	["priority", "number"],
	["description", "string"],
	["labels", "label-names"],
	["parentId", "string"],
	["projectId", "string"],
	["sectionId", "string"],
] as const;

export const PATCH_FIELDS = [
	["title", "string"],
	["description", "string-or-null"],
	["dueDate", "nonempty-string-or-null"],
	["dueTime", "nonempty-string-or-null"],
	["recurrence", "nonempty-string-or-null"],
	["priority", "number"],
	["labels", "label-names"],
	["projectId", "string-or-null"],
	["sectionId", "string-or-null"],
] as const;

export const SUBTASK_KEYS = [
	"description",
	"labels",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
	"projectId",
	"sectionId",
] as const;

export const PROJECT_POST_FIELDS = [
	["name", "string"],
	["color", "color-project"],
	["parentId", "string"],
	["pinned", "boolean"],
] as const;

export const PROJECT_PATCH_FIELDS = [
	["name", "string"],
	["color", "color-project"],
	["parentId", "string-or-null"],
	["pinned", "boolean"],
	["archived", "boolean"],
] as const;

export const SECTION_FIELDS = [
	["projectId", "string"],
	["name", "string"],
] as const;

export const LABEL_PATCH_FIELDS = [
	["name", "string"],
	["color", "color-label"],
] as const;

// The schema checks only the shape, and Date rolls 2026-02-30 over into March, so the
// round trip refuses it.
export function isCalendarDate(value: string): boolean {
	const date = new Date(`${value}T00:00:00Z`);
	return (
		!Number.isNaN(date.getTime()) &&
		value >= "0001-01-01" &&
		date.toISOString().slice(0, 10) === value
	);
}

const PRIORITIES = [1, 2, 3, 4] as const;

export function toPriority(value: number): 1 | 2 | 3 | 4 {
	const priority = PRIORITIES.find((candidate) => candidate === value);
	if (priority === undefined) {
		throw new Error("priority out of range");
	}
	return priority;
}

export function utcToday(): string {
	return new Date().toISOString().slice(0, 10);
}

export type RefusalReply =
	| { status: 400; body: BadRequest }
	| { status: 404; body: { error: "not_found" } }
	| { status: 409; body: { error: Conflict["error"] } };

export function refusalReply(
	refusal: StoreRefusal | ProjectRefusal | SectionRefusal | LabelRefusal,
): RefusalReply {
	switch (refusal.refused) {
		case "not-found":
			return { status: 404, body: { error: "not_found" } };
		case "name-taken":
			return { status: 409, body: { error: "name_taken" } };
		case "too-many-projects":
			return { status: 409, body: { error: "too_many_projects" } };
		case "too-many-sections":
			return { status: 409, body: { error: "too_many_sections" } };
		case "parent-archived":
			return { status: 409, body: { error: "parent_archived" } };
		case "parent-invalid":
			return bad("body/parentId must name a live top-level project");
		case "parent-has-children":
			return bad("body/parentId is not allowed on a project with sub-projects");
		case "archived-field":
			return bad(
				`body/${refusal.field ?? "field"} is not allowed on an archived project`,
			);
		case "too-many-subtasks":
			return { status: 409, body: { error: "too_many_subtasks" } };
		case "too-many-labels":
			return { status: 409, body: { error: "too_many_labels" } };
		case "parent-missing":
			return bad("body/parentId must name an existing task");
		case "parent-is-subtask":
			return bad("body/parentId must not name a subtask");
		case "subtask-field":
			return bad(`body/${refusal.field} is not allowed on a subtask`);
		case "time-needs-date":
			return bad("body/dueTime must not be set without body/dueDate");
		case "recurrence-needs-date":
			return bad("body/recurrence must not be set without body/dueDate");
		case "project-missing":
			return bad("body/projectId must name a live project");
		case "section-missing":
			return bad("body/sectionId must name a section of the project");
		case "section-needs-project":
			return bad("body/sectionId must not be set without body/projectId");
		case "conflict":
			return { status: 409, body: { error: "conflict" } };
		case "rule-has-no-date":
			return bad(
				"body/recurrence has no date between body/dueDate and 9999-12-31",
			);
	}
}

function bad(message: string): RefusalReply {
	return { status: 400, body: badRequest(message) };
}
