import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	SessionForbiddenSchema,
	TodayQuerySchema,
	TodayResponseSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync, onRequestAsyncHookHandler } from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	addDays,
	isTimeZone,
	localDayBounds,
	parseCalendarDate,
} from "../tasks/local-day.ts";
import { queryToday } from "../tasks/today-query.ts";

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

// Postgres reads only the years 0001 to 9999 from the ISO strings the driver sends;
// outside them the query would fail with a 500.
function storableDay(date: string, tz: string): boolean {
	const { start, end } = localDayBounds(date, tz);
	return (
		[start, end].every((bound) => {
			const year = bound.getUTCFullYear();
			return year >= 1 && year <= 9999;
		}) &&
		// The day after 9999-12-31 has a five-digit year, which is not a calendar date.
		parseCalendarDate(addDays(date, 1)) !== null
	);
}

const todayRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

	server.get(
		"/today",
		{
			onRequest: [noStore, requireDevice(db, { mode: "either" })],
			schema: {
				querystring: TodayQuerySchema,
				response: {
					200: TodayResponseSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { date, tz } = request.query;
			// storableDay comes last: it throws on a date or zone the first two refuse.
			if (
				parseCalendarDate(date) === null ||
				!isTimeZone(tz) ||
				!storableDay(date, tz)
			) {
				return reply.code(400).send({ error: "invalid_query" });
			}
			return reply.code(200).send(await queryToday(db, date, tz));
		},
	);
};

export default todayRoutes;
