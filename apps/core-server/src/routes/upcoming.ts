import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	SessionForbiddenSchema,
	UnauthorizedSchema,
	UpcomingQuerySchema,
	UpcomingResponseSchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync, onRequestAsyncHookHandler } from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import { addDays, parseCalendarDate } from "../tasks/local-day.ts";
import { queryUpcoming } from "../tasks/upcoming-query.ts";

const noStore: onRequestAsyncHookHandler = async (_request, reply) => {
	reply.header("cache-control", "no-store");
};

// The serializer writes a literal over whatever it is given, and Fastify's own 400 (a
// malformed query) goes through the same schema. So this one accepts both shapes.
const BadRequestSchema = Type.Object({
	error: Type.String(),
	statusCode: Type.Optional(Type.Integer()),
	code: Type.Optional(Type.String()),
	message: Type.Optional(Type.String()),
});

const upcomingRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

	server.get(
		"/upcoming",
		{
			onRequest: [noStore, requireDevice(db, { mode: "either" })],
			schema: {
				querystring: UpcomingQuerySchema,
				response: {
					200: UpcomingResponseSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { from, days } = request.query;
			if (
				parseCalendarDate(from) === null ||
				parseCalendarDate(addDays(from, days - 1)) === null
			) {
				return reply.code(400).send({ error: "invalid_query" });
			}
			return reply.code(200).send(await queryUpcoming(db, from, days));
		},
	);
};

export default upcomingRoutes;
