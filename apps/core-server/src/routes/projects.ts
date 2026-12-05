import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	CascadeCountsSchema,
	ConflictSchema,
	CreateProjectBodySchema,
	checkProjectName,
	InboxListSchema,
	ProjectIdParamsSchema,
	ProjectListQuerySchema,
	ProjectListSchema,
	ProjectSchema,
	ProjectTasksSchema,
	SessionForbiddenSchema,
	TaskNotFoundSchema,
	UnauthorizedSchema,
	UpdateProjectBodySchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync } from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	cascadeCounts,
	createProject,
	deleteProject,
	listProjects,
	updateProject,
} from "../tasks/project-store.ts";
import {
	BadRequestSchema,
	badRequest,
	bodyErrors,
	isCalendarDate,
	NAME_MESSAGES,
	noStore,
	PROJECT_PATCH_FIELDS,
	PROJECT_POST_FIELDS,
	projectNameRule,
	refusalReply,
	strictTypes,
	utcToday,
} from "../tasks/task-input.ts";
import { listInbox, listProjectTasks } from "../tasks/task-lists.ts";

const DATE_MESSAGE = "querystring/date must be a real calendar date";

const projectsRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });

	server.get(
		"/projects",
		{
			onRequest: [noStore, authenticate],
			schema: {
				querystring: ProjectListQuerySchema,
				response: {
					200: ProjectListSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { date } = request.query;
			if (date !== undefined && !isCalendarDate(date)) {
				return reply.code(400).send(badRequest(DATE_MESSAGE));
			}
			return reply.code(200).send(await listProjects(db, date ?? utcToday()));
		},
	);

	server.post(
		"/projects",
		{
			onRequest: noStore,
			bodyLimit: 4096,
			preValidation: [
				strictTypes(PROJECT_POST_FIELDS, { closed: true }),
				projectNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateProjectBodySchema,
				response: {
					201: ProjectSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const body = request.body;
			const checked = checkProjectName(body.name);
			if (!checked.ok) {
				return reply.code(400).send(badRequest(NAME_MESSAGES[checked.error]));
			}
			const result = await createProject(db, {
				name: checked.name,
				color: body.color ?? null,
				parentId: body.parentId ?? null,
				pinned: body.pinned ?? false,
			});
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(201).send(result);
		},
	);

	server.patch(
		"/projects/:id",
		{
			onRequest: noStore,
			bodyLimit: 4096,
			preValidation: [
				strictTypes(PROJECT_PATCH_FIELDS, { closed: true }),
				projectNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				params: ProjectIdParamsSchema,
				body: UpdateProjectBodySchema,
				response: {
					200: ProjectSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const body = request.body;
			const changes: Parameters<typeof updateProject>[2] = {};
			if (body.name !== undefined) {
				const checked = checkProjectName(body.name);
				if (!checked.ok) {
					return reply.code(400).send(badRequest(NAME_MESSAGES[checked.error]));
				}
				changes.name = checked.name;
			}
			if (body.color !== undefined) changes.color = body.color;
			if (body.parentId !== undefined) changes.parentId = body.parentId;
			if (body.pinned !== undefined) changes.pinned = body.pinned;
			if (body.archived !== undefined) changes.archived = body.archived;
			const result = await updateProject(db, request.params.id, changes);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(200).send(result);
		},
	);

	server.delete(
		"/projects/:id",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preHandler: authenticate,
			schema: {
				params: ProjectIdParamsSchema,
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
			const deleted = await deleteProject(db, request.params.id);
			if (!deleted) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(204).send(null);
		},
	);

	server.get(
		"/projects/:id/tasks",
		{
			onRequest: [noStore, authenticate],
			schema: {
				params: ProjectIdParamsSchema,
				response: {
					200: ProjectTasksSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
				},
			},
		},
		async (request, reply) => {
			const result = await listProjectTasks(db, request.params.id);
			if (!result) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(200).send(result);
		},
	);

	server.get(
		"/projects/:id/cascade",
		{
			onRequest: [noStore, authenticate],
			schema: {
				params: ProjectIdParamsSchema,
				response: {
					200: CascadeCountsSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
				},
			},
		},
		async (request, reply) => {
			const result = await cascadeCounts(db, request.params.id);
			if (!result) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(200).send(result);
		},
	);

	server.get(
		"/inbox",
		{
			onRequest: [noStore, authenticate],
			schema: {
				response: {
					200: InboxListSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (_request, reply) => {
			return reply.code(200).send(await listInbox(db));
		},
	);
};

export default projectsRoutes;
