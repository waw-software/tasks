import { type Static, Type } from "typebox";
import { DEVICE_TOKEN_ID_PATTERN } from "./credential-patterns.js";
import { LABEL_NAME_PATTERN } from "./task-fields.js";

// format "uuid" alone accepts urn:uuid:, which Postgres refuses (see credential-patterns.ts).
const TaskIdSchema = Type.String({
	format: "uuid",
	pattern: DEVICE_TOKEN_ID_PATTERN,
});

export const CalendarDateSchema = Type.String({
	pattern: "^\\d{4}-\\d{2}-\\d{2}$",
});

export const TaskTimeSchema = Type.String({
	pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
});

// Copied literally from RECURRENCE_RULE_PATTERN in apps/core-server/src/quick-add/recurrence.ts
// (P4, #64). P7 asserts that the two agree.
const RECURRENCE_RULE_PATTERN =
	"^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])|FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA|MO,TU,WE,TH,FR)|FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))$";

// The rule is checkLabelName; the schema carries the same pattern.
const LabelNameSchema = Type.String({ pattern: LABEL_NAME_PATTERN });

export const LabelSchema = Type.Object({
	id: TaskIdSchema,
	name: Type.String(),
	color: Type.Union([
		Type.Literal("green"),
		Type.Literal("blue"),
		Type.Literal("amber"),
		Type.Literal("violet"),
	]),
});

export const LabelWithCountSchema = Type.Object({
	...LabelSchema.properties,
	openTasks: Type.Integer({ minimum: 0 }),
});

export const LabelListSchema = Type.Object({
	labels: Type.Array(LabelWithCountSchema),
});

export const CreateLabelBodySchema = Type.Object(
	{ name: LabelNameSchema },
	{ additionalProperties: false },
);

export const SubtaskSchema = Type.Object({
	id: TaskIdSchema,
	title: Type.String(),
	completedAt: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
});

export const TaskSchema = Type.Object({
	id: TaskIdSchema,
	title: Type.String(),
	priority: Type.Integer({ minimum: 1, maximum: 4 }),
	dueDate: Type.Union([CalendarDateSchema, Type.Null()]),
	dueTime: Type.Union([TaskTimeSchema, Type.Null()]),
	recurrence: Type.Union([Type.String(), Type.Null()]),
	completedAt: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
	description: Type.Union([Type.String(), Type.Null()]),
	parentId: Type.Union([TaskIdSchema, Type.Null()]),
	labels: Type.Array(LabelSchema),
	subtasks: Type.Object({
		done: Type.Integer({ minimum: 0 }),
		total: Type.Integer({ minimum: 0 }),
	}),
});

export const TodayTaskSchema = Type.Omit(TaskSchema, ["description"]);

export const TaskDetailSchema = Type.Object({
	...TaskSchema.properties,
	subtaskItems: Type.Array(SubtaskSchema),
	nextDueDate: Type.Union([CalendarDateSchema, Type.Null()]),
});

export const CreateTaskBodySchema = Type.Object(
	{
		dueDate: Type.Optional(CalendarDateSchema),
		dueTime: Type.Optional(TaskTimeSchema),
		recurrence: Type.Optional(
			Type.String({ maxLength: 200, pattern: RECURRENCE_RULE_PATTERN }),
		),
		priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
		description: Type.Optional(Type.String()),
		labels: Type.Optional(
			Type.Array(LabelNameSchema, { minItems: 1, maxItems: 20 }),
		),
		parentId: Type.Optional(TaskIdSchema),
		// The rule is checkTaskTitle (trimmed, 1..500 code points). title is last so an
		// invalid other field is reported first and the route can answer an empty title
		// as blank.
		title: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false },
);

export const UpdateTaskBodySchema = Type.Object(
	{
		description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
		dueDate: Type.Optional(Type.Union([CalendarDateSchema, Type.Null()])),
		dueTime: Type.Optional(Type.Union([TaskTimeSchema, Type.Null()])),
		recurrence: Type.Optional(
			Type.Union([
				Type.String({ maxLength: 200, pattern: RECURRENCE_RULE_PATTERN }),
				Type.Null(),
			]),
		),
		priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
		labels: Type.Optional(Type.Array(LabelNameSchema, { maxItems: 20 })),
		title: Type.Optional(Type.String({ minLength: 1 })),
	},
	{ minProperties: 1, additionalProperties: false },
);

export const CompleteTaskBodySchema = Type.Object(
	{ date: Type.Optional(CalendarDateSchema) },
	{ additionalProperties: false },
);

export const CompleteTaskReplySchema = Type.Object({
	...TaskSchema.properties,
	nextOccurrence: Type.Union([TaskSchema, Type.Null()]),
});

export const TaskDetailQuerySchema = Type.Object({
	date: Type.Optional(CalendarDateSchema),
});

export const ConflictSchema = Type.Object({
	error: Type.Union([
		Type.Literal("too_many_subtasks"),
		Type.Literal("too_many_labels"),
	]),
});

export const TaskIdParamsSchema = Type.Object({ id: TaskIdSchema });

export const TaskNotFoundSchema = Type.Object({
	error: Type.Literal("not_found"),
});

export const TodayQuerySchema = Type.Object({
	date: CalendarDateSchema,
	tz: Type.String({ minLength: 1, maxLength: 64 }),
});

export const TodayGroupSchema = Type.Object({
	tasks: Type.Array(TodayTaskSchema),
	count: Type.Integer({ minimum: 0 }),
});

export const TodayResponseSchema = Type.Object({
	date: CalendarDateSchema,
	overdue: TodayGroupSchema,
	today: TodayGroupSchema,
	completed: TodayGroupSchema,
	tomorrow: TodayGroupSchema,
	progress: Type.Object({
		done: Type.Integer(),
		total: Type.Integer(),
		left: Type.Integer(),
	}),
});

export const TODAY_GROUP_LIMITS = {
	overdue: 500,
	today: 500,
	completed: 200,
	tomorrow: 20,
} as const;

export type Label = Static<typeof LabelSchema>;
export type LabelWithCount = Static<typeof LabelWithCountSchema>;
export type LabelList = Static<typeof LabelListSchema>;
export type CreateLabelBody = Static<typeof CreateLabelBodySchema>;
export type Subtask = Static<typeof SubtaskSchema>;
export type Task = Static<typeof TaskSchema>;
export type TodayTask = Static<typeof TodayTaskSchema>;
export type TaskDetail = Static<typeof TaskDetailSchema>;
export type UpdateTaskBody = Static<typeof UpdateTaskBodySchema>;
export type CompleteTaskBody = Static<typeof CompleteTaskBodySchema>;
export type CompleteTaskReply = Static<typeof CompleteTaskReplySchema>;
export type TaskDetailQuery = Static<typeof TaskDetailQuerySchema>;
export type Conflict = Static<typeof ConflictSchema>;
export type CreateTaskBody = Static<typeof CreateTaskBodySchema>;
export type TodayQuery = Static<typeof TodayQuerySchema>;
export type TodayGroup = Static<typeof TodayGroupSchema>;
export type TodayResponse = Static<typeof TodayResponseSchema>;
