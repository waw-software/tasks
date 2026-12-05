import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	ConflictSchema,
	CreateSectionBodySchema,
	checkSectionName,
	SECTIONS_PAGE_MAX,
	SectionIdParamsSchema,
	SectionPageQuerySchema,
	SectionPageSchema,
	SectionSchema,
	SessionForbiddenSchema,
	TaskNotFoundSchema,
	UnauthorizedSchema,
	UpdateSectionBodySchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync } from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	createSection,
	deleteSection,
	listSectionPage,
	renameSection,
} from "../tasks/section-store.ts";
import {
	BadRequestSchema,
	bodyErrors,
	noStore,
	projectNameRule,
	refusalReply,
	SECTION_FIELDS,
	strictTypes,
} from "../tasks/task-input.ts";

const sectionsRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });

	server.get(
		"/sections",
		{
			onRequest: [noStore, authenticate],
			schema: {
				querystring: SectionPageQuerySchema,
				response: {
					200: SectionPageSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (request, reply) => {
			const { after, limit } = request.query;
			return reply
				.code(200)
				.send(
					await listSectionPage(db, after ?? null, limit ?? SECTIONS_PAGE_MAX),
				);
		},
	);

	server.post(
		"/sections",
		{
			onRequest: noStore,
			bodyLimit: 4096,
			preValidation: [
				strictTypes(SECTION_FIELDS, { closed: true }),
				projectNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateSectionBodySchema,
				response: {
					201: SectionSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const { projectId, name } = request.body;
			const checked = checkSectionName(name);
			if (!checked.ok) throw new Error("unexpected section name");
			const result = await createSection(db, projectId, checked.name);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				if (refusal.status === 404) throw new Error("unexpected refusal");
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(201).send(result);
		},
	);

	server.patch(
		"/sections/:id",
		{
			onRequest: noStore,
			bodyLimit: 4096,
			preValidation: [
				strictTypes([["name", "string"]], { closed: true }),
				projectNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				params: SectionIdParamsSchema,
				body: UpdateSectionBodySchema,
				response: {
					200: SectionSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const checked = checkSectionName(request.body.name);
			if (!checked.ok) throw new Error("unexpected section name");
			const result = await renameSection(db, request.params.id, checked.name);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(200).send(result);
		},
	);

	server.delete(
		"/sections/:id",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preHandler: authenticate,
			schema: {
				params: SectionIdParamsSchema,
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
			if (!(await deleteSection(db, request.params.id))) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(204).send(null);
		},
	);
};

export default sectionsRoutes;
