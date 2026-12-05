import { Type, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	ConflictSchema,
	CreateLabelBodySchema,
	checkLabelName,
	type LabelHue,
	LabelIdParamsSchema,
	LabelListSchema,
	LabelSchema,
	SessionForbiddenSchema,
	TaskNotFoundSchema,
	UnauthorizedSchema,
	UpdateLabelBodySchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	createLabel,
	deleteLabel,
	listLabels,
	updateLabel,
} from "../tasks/labels-store.ts";
import {
	BadRequestSchema,
	badRequest,
	bodyErrors,
	LABEL_PATCH_FIELDS,
	labelNameMessage,
	noStore,
	refusalReply,
	strictTypes,
} from "../tasks/task-input.ts";

// Runs before ajv, so a bad name is answered with the name rule, not ajv's pattern message.
const labelNameRule: preValidationAsyncHookHandler = async (request, reply) => {
	const body: unknown = request.body;
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		return;
	}
	const name = (body as Record<string, unknown>).name;
	if (typeof name === "string" && !checkLabelName(name).ok) {
		return reply.code(400).send(badRequest(labelNameMessage("body/name")));
	}
};

const labelsRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });

	server.get(
		"/labels",
		{
			onRequest: [noStore, authenticate],
			schema: {
				response: {
					200: LabelListSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
				},
			},
		},
		async (_request, reply) => {
			return reply.code(200).send({ labels: await listLabels(db) });
		},
	);

	server.post(
		"/labels",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preValidation: [
				strictTypes([["name", "string"]], { closed: true }),
				labelNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateLabelBodySchema,
				response: {
					200: LabelSchema,
					201: LabelSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const result = await createLabel(db, request.body.name);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				// createLabel refuses only with too-many-labels, which is a 409.
				if (refusal.status !== 409) throw new Error("unexpected label refusal");
				return reply.code(409).send(refusal.body);
			}
			return reply.code(result.created ? 201 : 200).send(result.label);
		},
	);

	server.patch(
		"/labels/:id",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preValidation: [
				strictTypes(LABEL_PATCH_FIELDS, { closed: true }),
				labelNameRule,
			],
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				params: LabelIdParamsSchema,
				body: UpdateLabelBodySchema,
				response: {
					200: LabelSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const { name, color } = request.body;
			const changes: { name?: string; color?: LabelHue } = {};
			if (name !== undefined) changes.name = name;
			if (color !== undefined) changes.color = color;
			const result = await updateLabel(db, request.params.id, changes);
			if ("refused" in result) {
				const refusal = refusalReply(result);
				if (refusal.status === 400) throw new Error("unexpected label refusal");
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(200).send(result);
		},
	);

	server.delete(
		"/labels/:id",
		{
			onRequest: noStore,
			bodyLimit: 1024,
			preHandler: authenticate,
			schema: {
				params: LabelIdParamsSchema,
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
			if (!(await deleteLabel(db, request.params.id))) {
				return reply.code(404).send({ error: "not_found" as const });
			}
			return reply.code(204).send(null);
		},
	);
};

export default labelsRoutes;
