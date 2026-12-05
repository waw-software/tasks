import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
	CompleteTaskBodySchema,
	CompleteTaskReplySchema,
	ConflictSchema,
	CreateTaskBodySchema,
	checkTaskDescription,
	checkTaskTitle,
	SessionForbiddenSchema,
	TaskIdParamsSchema,
	TaskNotFoundSchema,
	TaskSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type {
	FastifyPluginAsync,
	preValidationAsyncHookHandler,
} from "fastify";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import { completeTask, uncompleteTask } from "../tasks/completion.ts";
import {
	BadRequestSchema,
	badRequest,
	bodyErrors,
	DESCRIPTION_MESSAGES,
	isCalendarDate,
	noStore,
	POST_FIELDS,
	refusalReply,
	SUBTASK_KEYS,
	strictTypes,
	TITLE_MESSAGES,
	toPriority,
	utcToday,
} from "../tasks/task-input.ts";
import { createTaskFull, TaskConflict } from "../tasks/task-store.ts";

// The body of complete/uncomplete is optional. ajv drops extra keys and coerces types, so
// the raw body is checked first; a body that is not an object is left to the schema.
const completionBody: preValidationAsyncHookHandler = async (
	request,
	reply,
) => {
	const body: unknown = request.body;
	if (body === undefined) {
		request.body = {};
		return;
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	const fields = body as Record<string, unknown>;
	if (Object.keys(fields).some((key) => key !== "date")) {
		return reply
			.code(400)
			.send(badRequest("body must NOT have additional properties"));
	}
	if ("date" in fields && typeof fields.date !== "string") {
		return reply.code(400).send(badRequest("body/date must be string"));
	}
};

const tasksRoutes: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db },
): Promise<void> => {
	if (!db) return;

	// A text/plain body is 415, not a parse of it as text.
	fastify.removeContentTypeParser("text/plain");

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const authenticate = requireDevice(db, { mode: "either" });
	// A write authenticates after its body has arrived, so a slow request cannot
	// outlive the revocation of its token.
	const write = { onRequest: noStore, preHandler: authenticate };

	server.post(
		"/tasks",
		{
			...write,
			bodyLimit: 65_536,
			preValidation: strictTypes(POST_FIELDS),
			attachValidation: true,
			preHandler: [bodyErrors, authenticate],
			schema: {
				body: CreateTaskBodySchema,
				response: {
					201: TaskSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					404: TaskNotFoundSchema,
					409: ConflictSchema,
				},
			},
		},
		async (request, reply) => {
			const {
				title,
				dueDate,
				dueTime,
				recurrence,
				priority,
				labels,
				parentId,
				projectId,
				sectionId,
			} = request.body;
			// The raw value is bounded by bodyLimit.
			const checked = checkTaskTitle(title);
			if (!checked.ok) {
				return reply.code(400).send(badRequest(TITLE_MESSAGES[checked.error]));
			}
			if (parentId !== undefined) {
				const present = SUBTASK_KEYS.find((key) => key in request.body);
				if (present !== undefined) {
					return reply
						.code(400)
						.send(badRequest(`body/${present} is not allowed on a subtask`));
				}
			}
			if (dueDate !== undefined && !isCalendarDate(dueDate)) {
				return reply
					.code(400)
					.send(badRequest("body/dueDate must be a real calendar date"));
			}
			if (dueTime !== undefined && dueDate === undefined) {
				return reply
					.code(400)
					.send(
						badRequest("body/dueTime must not be set without body/dueDate"),
					);
			}
			if (recurrence !== undefined && dueDate === undefined) {
				return reply
					.code(400)
					.send(
						badRequest("body/recurrence must not be set without body/dueDate"),
					);
			}
			const description =
				request.body.description === undefined
					? null
					: checkTaskDescription(request.body.description);
			if (description !== null && !description.ok) {
				return reply
					.code(400)
					.send(badRequest(DESCRIPTION_MESSAGES[description.error]));
			}
			const result = await createTaskFull(db, {
				title: checked.title,
				dueDate: dueDate ?? null,
				dueTime: dueTime ?? null,
				recurrence: recurrence ?? null,
				priority: toPriority(priority ?? 4),
				description: description?.ok ? description.description : null,
				labels: labels ?? [],
				parentId: parentId ?? null,
				projectId: projectId ?? null,
				sectionId: sectionId ?? null,
			});
			if ("refused" in result) {
				const refusal = refusalReply(result);
				return reply.code(refusal.status).send(refusal.body);
			}
			return reply.code(201).send(result);
		},
	);

	for (const action of ["complete", "uncomplete"] as const) {
		server.post(
			`/tasks/:id/${action}`,
			{
				...write,
				bodyLimit: 1024,
				preValidation: completionBody,
				schema: {
					params: TaskIdParamsSchema,
					body: CompleteTaskBodySchema,
					response: {
						200: CompleteTaskReplySchema,
						400: BadRequestSchema,
						401: UnauthorizedSchema,
						403: SessionForbiddenSchema,
						404: TaskNotFoundSchema,
						409: ConflictSchema,
					},
				},
			},
			async (request, reply) => {
				const { date } = request.body;
				if (date !== undefined && !isCalendarDate(date)) {
					return reply
						.code(400)
						.send(badRequest("body/date must be a real calendar date"));
				}
				let task: Awaited<ReturnType<typeof completeTask>>;
				try {
					task =
						action === "complete"
							? await completeTask(db, request.params.id, date ?? utcToday())
							: await uncompleteTask(db, request.params.id);
				} catch (error) {
					if (error instanceof TaskConflict) {
						return reply.code(409).send({ error: "conflict" as const });
					}
					throw error;
				}
				if (!task) {
					return reply.code(404).send({ error: "not_found" as const });
				}
				return reply.code(200).send(task);
			},
		);
	}
};

export default tasksRoutes;
