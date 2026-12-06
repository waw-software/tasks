import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	CreateFilterBodySchema,
	checkConditions,
	checkProjectName,
	FILTERS_MAX,
	FilterConflictSchema,
	FilterDateQuerySchema,
	FilterIdParamsSchema,
	FilterSchema,
	FilterSummarySchema,
	isEmptyConditions,
	SearchGroupSchema,
	SessionForbiddenSchema,
	TaskNotFoundSchema,
	UnauthorizedSchema,
	UpdateFilterBodySchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import { searchTasks } from "../tasks/filter-query.ts";
import {
	createFilter,
	type FilterRefusal,
	knownConditions,
	listFilters,
	readFilter,
	updateFilter,
} from "../tasks/filter-store.ts";
import { parseCalendarDate } from "../tasks/local-day.ts";
import {
	BadRequestSchema,
	badRequest,
	bodyErrors,
	NAME_MESSAGES,
	noStore,
	projectNameRule,
	strictTypes,
} from "../tasks/task-input.ts";

const BODY_KEYS = ["name", "conditions"];
const NAME_FIELDS = [["name", "string"]] as const;
const INVALID_CONDITIONS = { error: "invalid_conditions" } as const;
const EMPTY_CONDITIONS = { error: "empty_conditions" } as const;
const INVALID_QUERY = { error: "invalid_query" } as const;
const NOT_FOUND = { error: "not_found" } as const;
const NO_TASKS = { tasks: [], count: 0 };

// Write validation stays strict (the raw rules and checkConditions), but a reply carries the
// conditions as stored, so a stored unrecognised value or key is serialized, not a 500 (D1, D4).
const StoredConditionsSchema = Type.Object({}, { additionalProperties: true });
const StoredFilterSchema = Type.Object({
	...FilterSchema.properties,
	conditions: StoredConditionsSchema,
});
const StoredFilterListSchema = Type.Object({
	filters: Type.Array(
		Type.Object({
			...FilterSummarySchema.properties,
			conditions: StoredConditionsSchema,
		}),
		{ maxItems: FILTERS_MAX },
	),
});
const StoredFilterTasksSchema = Type.Object({
	filter: StoredFilterSchema,
	open: SearchGroupSchema,
	completed: SearchGroupSchema,
});

// Runs before ajv: the conditions schema keeps unknown keys, so ajv would not refuse them.
const bodyKeysRule: preValidationAsyncHookHandler = async (request, reply) => {
	const body: unknown = request.body;
	// A body that is not an object is left to the schema.
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	if (Object.keys(body).some((key) => !BODY_KEYS.includes(key))) {
		return reply
			.code(400)
			.send(badRequest("body must NOT have additional properties"));
	}
};

const conditionsRule: preValidationAsyncHookHandler = async (
	request,
	reply,
) => {
	const body: unknown = request.body;
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	const values = body as Record<string, unknown>;
	if (
		Object.hasOwn(values, "conditions") &&
		!checkConditions(values.conditions).ok
	) {
		return reply.code(400).send(INVALID_CONDITIONS);
	}
};

const bodyRules = [
	bodyKeysRule,
	strictTypes(NAME_FIELDS),
	conditionsRule,
	projectNameRule,
];

function refusalReply(refusal: FilterRefusal) {
	switch (refusal.refused) {
		case "not-found":
			return { status: 404, body: NOT_FOUND } as const;
		case "name-taken":
			return { status: 409, body: { error: "name_taken" } } as const;
		case "too-many":
			return { status: 409, body: { error: "too_many_filters" } } as const;
		case "conflict":
			return { status: 409, body: { error: "conflict" } } as const;
	}
}

const filtersRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });

	server.get(
		"/filters",
		{
			onRequest: [noStore, authenticate],
			schema: {
				querystring: FilterDateQuerySchema,
				response: {
					200: StoredFilterListSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { date } = request.query;
			if (parseCalendarDate(date) === null) {
				return reply.code(400).send(INVALID_QUERY);
			}
			return reply.code(200).send({ filters: await listFilters(db, date) });
		},
	);

	server.post(
		"/filters",
		{
			onRequest: noStore,
			bodyLimit: 8192,
			preValidation: bodyRules,
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateFilterBodySchema,
				response: {
					201: StoredFilterSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: FilterConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const body = request.body;
			const name = checkProjectName(body.name);
			if (!name.ok) {
				return reply.code(400).send(badRequest(NAME_MESSAGES[name.error]));
			}
			// The checked value: text trimmed, ids lower-cased.
			const conditions = checkConditions(body.conditions);
			if (!conditions.ok) return reply.code(400).send(INVALID_CONDITIONS);
			if (isEmptyConditions(conditions.value)) {
				return reply.code(400).send(EMPTY_CONDITIONS);
			}
			const result = await createFilter(db, {
				name: name.name,
				conditions: conditions.value,
			});
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(201).send(result);
		},
	);

	server.patch(
		"/filters/:id",
		{
			onRequest: noStore,
			bodyLimit: 8192,
			preValidation: bodyRules,
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				params: FilterIdParamsSchema,
				body: UpdateFilterBodySchema,
				response: {
					200: StoredFilterSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: FilterConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const body = request.body;
			const changes: Parameters<typeof updateFilter>[2] = {};
			if (body.name !== undefined) {
				const name = checkProjectName(body.name);
				if (!name.ok) {
					return reply.code(400).send(badRequest(NAME_MESSAGES[name.error]));
				}
				changes.name = name.name;
			}
			if (body.conditions !== undefined) {
				const conditions = checkConditions(body.conditions);
				if (!conditions.ok) return reply.code(400).send(INVALID_CONDITIONS);
				if (isEmptyConditions(conditions.value)) {
					return reply.code(400).send(EMPTY_CONDITIONS);
				}
				changes.conditions = conditions.value;
			}
			const result = await updateFilter(db, request.params.id, changes);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(200).send(result);
		},
	);

	server.get(
		"/filters/:id/tasks",
		{
			onRequest: [noStore, authenticate],
			schema: {
				params: FilterIdParamsSchema,
				querystring: FilterDateQuerySchema,
				response: {
					200: StoredFilterTasksSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
				},
			},
		},
		async (request, reply) => {
			const { date } = request.query;
			if (parseCalendarDate(date) === null) {
				return reply.code(400).send(INVALID_QUERY);
			}
			const filter = await readFilter(db, request.params.id);
			if (!filter) return reply.code(404).send(NOT_FOUND);
			const conditions = knownConditions(filter.conditions);
			if (conditions === null) {
				return reply
					.code(200)
					.send({ filter, open: NO_TASKS, completed: NO_TASKS });
			}
			const { open, completed } = await searchTasks(db, conditions, date, {
				preview: false,
			});
			if (completed === null) {
				throw new Error("searchTasks gave no completed list");
			}
			return reply.code(200).send({ filter, open, completed });
		},
	);
};

export default filtersRoutes;
