import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	hasControlCharacter,
	hasLoneSurrogate,
	PARSE_TEXT_MAX,
	ParseBodySchema,
	ParseResultSchema,
	SessionForbiddenSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	onRequestAsyncHookHandler,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import { parseQuickAdd } from "../quick-add/parse.ts";
import { parseCalendarDate } from "../tasks/local-day.ts";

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

const BODY_FIELDS = ["text", "date"];

// ajv drops extra keys and coerces types (123 → "123"); the raw body is checked first.
const strictBody: preValidationAsyncHookHandler = async (request, reply) => {
	const body: unknown = request.body;
	// the schema answers
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	const fields = body as Record<string, unknown>;
	if (Object.keys(fields).some((key) => !BODY_FIELDS.includes(key))) {
		return reply
			.code(400)
			.send(badRequest("body must NOT have additional properties"));
	}
	for (const name of BODY_FIELDS) {
		if (name in fields && typeof fields[name] !== "string") {
			return reply.code(400).send(badRequest(`body/${name} must be string`));
		}
	}
};

// The route's own checks of what the schema let through; the first failing one answers.
function refusal(text: string, date: string): string | null {
	if (hasControlCharacter(text)) {
		return "body/text must not contain control characters";
	}
	if (hasLoneSurrogate(text)) {
		return "body/text must be well-formed text";
	}
	// Code points, not UTF-16 units.
	if ([...text].length > PARSE_TEXT_MAX) {
		return `body/text must NOT have more than ${PARSE_TEXT_MAX} characters`;
	}
	if (parseCalendarDate(date) === null) {
		return "body/date must be a real calendar date";
	}
	return null;
}

const parseRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// Fastify parses text/plain by default; without that parser every non-JSON body is a 415.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

	server.post(
		"/parse",
		{
			onRequest: noStore,
			bodyLimit: 8192,
			preValidation: strictBody,
			// As POST /tasks: authentication after the body has arrived.
			preHandler: requireDevice(db, { mode: "either" }),
			schema: {
				body: ParseBodySchema,
				response: {
					200: ParseResultSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { text, date } = request.body;
			const message = refusal(text, date);
			if (message !== null) {
				return reply.code(400).send(badRequest(message));
			}
			return reply.code(200).send(parseQuickAdd(text, date));
		},
	);
};

export default parseRoutes;
