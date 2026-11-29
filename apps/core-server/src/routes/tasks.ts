import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	CreateTaskBodySchema,
	checkTaskTitle,
	SessionForbiddenSchema,
	TaskIdParamsSchema,
	TaskNotFoundSchema,
	TaskSchema,
	type TitleError,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	onRequestAsyncHookHandler,
	preHandlerAsyncHookHandler,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	createTask,
	type NewTask,
	setTaskCompleted,
} from "../tasks/task-store.ts";

const noStore: onRequestAsyncHookHandler = async (_request, reply) => {
	reply.header("cache-control", "no-store");
};

// The serializer writes a literal over whatever it is given, and Fastify's own 400 (a
// malformed body) goes through the same schema. So this one accepts both shapes.
const BadRequestSchema = Type.Object({
	error: Type.String(),
	statusCode: Type.Optional(Type.Integer()),
	code: Type.Optional(Type.String()),
	message: Type.Optional(Type.String()),
});

// The shape of Fastify's own validation error.
function badRequest(message: string) {
	return {
		statusCode: 400,
		code: "FST_ERR_VALIDATION",
		error: "Bad Request",
		message,
	};
}

const TITLE_MESSAGES: Record<TitleError, string> = {
	"control-character": "body/title must not contain control characters",
	malformed: "body/title must be well-formed text",
	blank: "body/title must not be blank",
	"too-long": "body/title must NOT have more than 500 characters",
};

// Answers what the schema refused, except an empty title: that one goes on, so that it
// is answered "must not be blank", and only after authentication.
const bodyErrors: preHandlerAsyncHookHandler = async (request, reply) => {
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

const BODY_FIELD_TYPES = [
	["title", "string"],
	["dueDate", "string"],
	["dueTime", "string"],
	["recurrence", "string"],
	["priority", "number"],
] as const;

// ajv coerces types (123 → "123", true → 1); the raw JSON types are checked first.
const strictTypes: preValidationAsyncHookHandler = async (request, reply) => {
	const body: unknown = request.body;
	if (typeof body !== "object" || body === null) return; // the schema answers
	const fields = body as Record<string, unknown>;
	for (const [name, type] of BODY_FIELD_TYPES) {
		if (name in fields && typeof fields[name] !== type) {
			return reply.code(400).send(badRequest(`body/${name} must be ${type}`));
		}
	}
};

// The schema checks only the shape, and Date rolls 2026-02-30 over into March, so the
// round trip refuses it.
function isCalendarDate(value: string): boolean {
	const date = new Date(`${value}T00:00:00Z`);
	return (
		!Number.isNaN(date.getTime()) &&
		value >= "0001-01-01" &&
		date.toISOString().slice(0, 10) === value
	);
}

const PRIORITIES = [1, 2, 3, 4] as const;

function toPriority(value: number): NewTask["priority"] {
	const priority = PRIORITIES.find((candidate) => candidate === value);
	if (priority === undefined) {
		throw new Error("priority out of range");
	}
	return priority;
}

const tasksRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });
	// A write authenticates after its body has arrived, so a slow request cannot
	// outlive the revocation of its token.
	const write = { onRequest: noStore, preHandler: authenticate };

	server.post(
		"/tasks",
		{
			...write,
			bodyLimit: 4096,
			preValidation: strictTypes,
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateTaskBodySchema,
				response: {
					201: TaskSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { title, dueDate, dueTime, recurrence, priority } = request.body;
			// The raw value is bounded by bodyLimit.
			const checked = checkTaskTitle(title);
			if (!checked.ok) {
				return reply.code(400).send(badRequest(TITLE_MESSAGES[checked.error]));
			}
			if (dueDate !== undefined && !isCalendarDate(dueDate)) {
				return reply
					.code(400)
					.send(badRequest("body/dueDate must be a real calendar date"));
			}
			if (dueTime !== undefined && dueDate === undefined) {
				return reply
					.code(400)
					.send(
						badRequest("body/dueTime must not be set without body/dueDate"),
					);
			}
			const task = await createTask(db, {
				title: checked.title,
				dueDate: dueDate ?? null,
				dueTime: dueTime ?? null,
				recurrence: recurrence ?? null,
				priority: toPriority(priority ?? 4),
			});
			return reply.code(201).send(task);
		},
	);

	for (const [action, completed] of [
		["complete", true],
		["uncomplete", false],
	] as const) {
		server.post(
			`/tasks/:id/${action}`,
			{
				...write,
				bodyLimit: 1024,
				schema: {
					params: TaskIdParamsSchema,
					response: {
						200: TaskSchema,
						400: BadRequestSchema,
						401: UnauthorizedSchema,
						403: SessionForbiddenSchema,
						404: TaskNotFoundSchema,
					},
				},
			},
			async (request, reply) => {
				const task = await setTaskCompleted(db, request.params.id, completed);
				if (!task) {
					return reply.code(404).send({ error: "not_found" as const });
				}
				return reply.code(200).send(task);
			},
		);
	}
};

export default tasksRoutes;
