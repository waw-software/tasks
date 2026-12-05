import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	ConflictSchema,
	checkTaskDescription,
	checkTaskTitle,
	SessionForbiddenSchema,
	TaskDetailQuerySchema,
	TaskDetailSchema,
	TaskIdParamsSchema,
	TaskNotFoundSchema,
	UnauthorizedSchema,
	UpdateTaskBodySchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync } from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	BadRequestSchema,
	badRequest,
	bodyErrors,
	DESCRIPTION_MESSAGES,
	isCalendarDate,
	noStore,
	PATCH_FIELDS,
	refusalReply,
	strictTypes,
	TITLE_MESSAGES,
	toPriority,
	utcToday,
} from "../tasks/task-input.ts";
import {
	deleteTask,
	getTaskDetail,
	type TaskChanges,
	updateTask,
} from "../tasks/task-store.ts";

const DATE_MESSAGE = "querystring/date must be a real calendar date";

const taskDetailRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });

	server.get(
		"/tasks/:id",
		{
			onRequest: [noStore, authenticate],
			schema: {
				params: TaskIdParamsSchema,
				querystring: TaskDetailQuerySchema,
				response: {
					200: TaskDetailSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
				},
			},
		},
		async (request, reply) => {
			const { date } = request.query;
			if (date !== undefined && !isCalendarDate(date)) {
				return reply.code(400).send(badRequest(DATE_MESSAGE));
			}
			const task = await getTaskDetail(
				db,
				request.params.id,
				date ?? utcToday(),
			);
			if (!task) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(200).send(task);
		},
	);

	server.patch(
		"/tasks/:id",
		{
			onRequest: noStore,
			bodyLimit: 65_536,
			preValidation: strictTypes(PATCH_FIELDS, { closed: true }),
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				params: TaskIdParamsSchema,
				querystring: TaskDetailQuerySchema,
				body: UpdateTaskBodySchema,
				response: {
					200: TaskDetailSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const { date } = request.query;
			if (date !== undefined && !isCalendarDate(date)) {
				return reply.code(400).send(badRequest(DATE_MESSAGE));
			}
			const body = request.body;
			const changes: TaskChanges = {};
			if (body.title !== undefined) {
				const checked = checkTaskTitle(body.title);
				if (!checked.ok) {
					return reply
						.code(400)
						.send(badRequest(TITLE_MESSAGES[checked.error]));
				}
				changes.title = checked.title;
			}
			if (typeof body.dueDate === "string" && !isCalendarDate(body.dueDate)) {
				return reply
					.code(400)
					.send(badRequest("body/dueDate must be a real calendar date"));
			}
			if (body.dueDate !== undefined) changes.dueDate = body.dueDate;
			if (typeof body.description === "string") {
				const checked = checkTaskDescription(body.description);
				if (!checked.ok) {
					return reply
						.code(400)
						.send(badRequest(DESCRIPTION_MESSAGES[checked.error]));
				}
				changes.description = checked.description;
			} else if (body.description === null) {
				changes.description = null;
			}
			if (body.dueTime !== undefined) changes.dueTime = body.dueTime;
			if (body.recurrence !== undefined) changes.recurrence = body.recurrence;
			if (body.priority !== undefined) {
				changes.priority = toPriority(body.priority);
			}
			if (body.labels !== undefined) changes.labels = body.labels;
			if (body.projectId !== undefined) changes.projectId = body.projectId;
			if (body.sectionId !== undefined) changes.sectionId = body.sectionId;
			const result = await updateTask(
				db,
				request.params.id,
				changes,
				date ?? utcToday(),
			);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(200).send(result);
		},
	);

	server.delete(
		"/tasks/:id",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preHandler: authenticate,
			schema: {
				params: TaskIdParamsSchema,
				response: {
					204: Type.Null(),
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
				},
			},
		},
		async (request, reply) => {
			const deleted = await deleteTask(db, request.params.id);
			if (!deleted) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(204).send(null);
		},
	);
};

export default taskDetailRoutes;
