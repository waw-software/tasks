import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	checkConditions,
	SearchBodySchema,
	SearchResponseSchema,
	SessionForbiddenSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import { searchTasks } from "../tasks/filter-query.ts";
import { parseCalendarDate } from "../tasks/local-day.ts";
import {
	BadRequestSchema,
	bodyErrors,
	noStore,
	strictTypes,
} from "../tasks/task-input.ts";

const BODY_KEYS = ["conditions", "date", "preview"];
const SEARCH_FIELDS = [
	["date", "string"],
	["preview", "boolean"],
] as const;
const INVALID_CONDITIONS = { error: "invalid_conditions" } as const;

// Runs before ajv: the conditions schema keeps unknown keys, and ajv coerces types.
const searchBodyRule: preValidationAsyncHookHandler = async (
	request,
	reply,
) => {
	const body: unknown = request.body;
	// A body that is not an object is left to the schema.
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	const values = body as Record<string, unknown>;
	if (
		Object.keys(values).some((key) => !BODY_KEYS.includes(key)) ||
		(Object.hasOwn(values, "conditions") &&
			!checkConditions(values.conditions).ok)
	) {
		return reply.code(400).send(INVALID_CONDITIONS);
	}
};

const searchRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;
	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");
	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	server.post(
		"/search",
		{
			onRequest: noStore,
			bodyLimit: 8192,
			preValidation: [searchBodyRule, strictTypes(SEARCH_FIELDS)],
			attachValidation: true,
			preHandler: [bodyErrors, requireDevice(db, { mode: "either" })],
			schema: {
				body: SearchBodySchema,
				response: {
					200: SearchResponseSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { conditions, date, preview } = request.body;
			// The checked value: text trimmed, ids lower-cased.
			const checked = checkConditions(conditions);
			if (!checked.ok) return reply.code(400).send(INVALID_CONDITIONS);
			if (parseCalendarDate(date) === null)
				return reply.code(400).send({ error: "invalid_query" });
			return reply.code(200).send(
				await searchTasks(db, checked.value, date, {
					preview: preview === true,
				}),
			);
		},
	);
};

export default searchRoutes;
