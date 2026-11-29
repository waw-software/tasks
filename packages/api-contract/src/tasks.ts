import { type Static, Type } from "typebox";
import { DEVICE_TOKEN_ID_PATTERN } from "./credential-patterns.js";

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

export const TaskSchema = Type.Object({
	id: TaskIdSchema,
	title: Type.String(),
	priority: Type.Integer({ minimum: 1, maximum: 4 }),
	dueDate: Type.Union([CalendarDateSchema, Type.Null()]),
	dueTime: Type.Union([TaskTimeSchema, Type.Null()]),
	recurrence: Type.Union([Type.String(), Type.Null()]),
	completedAt: Type.Union([Type.String(), Type.Null()]),
	createdAt: Type.String(),
});

export const CreateTaskBodySchema = Type.Object(
	{
		dueDate: Type.Optional(CalendarDateSchema),
		dueTime: Type.Optional(TaskTimeSchema),
		recurrence: Type.Optional(
			Type.String({ maxLength: 200, pattern: RECURRENCE_RULE_PATTERN }),
		),
		priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
		// The rule is checkTaskTitle (trimmed, 1..500 code points). title is last so an
		// invalid other field is reported first and the route can answer an empty title
		// as blank.
		title: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false },
);

export const TaskIdParamsSchema = Type.Object({ id: TaskIdSchema });

export const TaskNotFoundSchema = Type.Object({
	error: Type.Literal("not_found"),
});

export const TodayQuerySchema = Type.Object({
	date: CalendarDateSchema,
	tz: Type.String({ minLength: 1, maxLength: 64 }),
});

export const TodayGroupSchema = Type.Object({
	tasks: Type.Array(TaskSchema),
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

export type Task = Static<typeof TaskSchema>;
export type CreateTaskBody = Static<typeof CreateTaskBodySchema>;
export type TodayQuery = Static<typeof TodayQuerySchema>;
export type TodayGroup = Static<typeof TodayGroupSchema>;
export type TodayResponse = Static<typeof TodayResponseSchema>;
