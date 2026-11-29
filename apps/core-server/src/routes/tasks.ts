import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	CreateTaskBodySchema,
	SessionForbiddenSchema,
	TaskIdParamsSchema,
	TaskNotFoundSchema,
	TaskSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	onRequestAsyncHookHandler,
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

// C0, DEL and C1 controls, \t and \n among them, since a title is one line. A loop and
// not a regex because of Biome's noControlCharactersInRegex.
function hasControlCharacter(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

// The lib is ES2023, so no isWellFormed, and the Postgres driver would turn a lone
// surrogate into U+FFFD.
function hasLoneSurrogate(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code >= 0xdc00 && code <= 0xdfff) return true;
		if (code >= 0xd800 && code <= 0xdbff) {
			const next = text.charCodeAt(i + 1);
			// NaN past the end, so the negated range check refuses it too.
			if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
			// The pair is complete; its low half is not checked again.
			i += 1;
		}
	}
	return false;
}

// The shared schema caps the raw title; the rule is on the trimmed title (T4), so the
// route checks its length after trimming, and bodyLimit bounds the raw value.
const CreateBodySchema = Type.Object(
	{ ...CreateTaskBodySchema.properties, title: Type.String() },
	{ additionalProperties: false },
);

const BODY_FIELD_TYPES = [
	["title", "string"],
	["dueDate", "string"],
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
			schema: {
				body: CreateBodySchema,
				response: {
					201: TaskSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { title, dueDate, priority } = request.body;
			if (hasControlCharacter(title)) {
				return reply
					.code(400)
					.send(badRequest("body/title must not contain control characters"));
			}
			if (hasLoneSurrogate(title)) {
				return reply
					.code(400)
					.send(badRequest("body/title must be well-formed text"));
			}
			const trimmed = title.trim();
			if (trimmed.length === 0) {
				return reply.code(400).send(badRequest("body/title must not be blank"));
			}
			// The rule for the stored value, counted in code points like Postgres'
			// char_length. The raw value is bounded by bodyLimit.
			if ([...trimmed].length > 500) {
				return reply
					.code(400)
					.send(
						badRequest("body/title must NOT have more than 500 characters"),
					);
			}
			if (dueDate !== undefined && !isCalendarDate(dueDate)) {
				return reply
					.code(400)
					.send(badRequest("body/dueDate must be a real calendar date"));
			}
			const task = await createTask(db, {
				title: trimmed,
				dueDate: dueDate ?? null,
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
