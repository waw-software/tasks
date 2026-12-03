import { type Static, Type } from "typebox";
import { CalendarDateSchema } from "./tasks.js";

/** Longest parse text, in code points; the route (P7) enforces it. */
export const PARSE_TEXT_MAX = 1000;

export const ParseBodySchema = Type.Object(
	{ text: Type.String({ minLength: 1 }), date: CalendarDateSchema },
	{ additionalProperties: false },
);

export const QuickAddTokenKindSchema = Type.Union([
	Type.Literal("date"),
	Type.Literal("time"),
	Type.Literal("recurrence"),
	Type.Literal("priority"),
	Type.Literal("project"),
	Type.Literal("label"),
]);

export const QuickAddTokenSchema = Type.Object({
	kind: QuickAddTokenKindSchema,
	start: Type.Integer({ minimum: 0 }),
	end: Type.Integer({ minimum: 0 }),
});

// Open objects (no additionalProperties): a reply with an added field still validates (AC-36).
export const ParseResultSchema = Type.Object({
	text: Type.String(),
	title: Type.String(),
	dueDate: Type.Union([CalendarDateSchema, Type.Null()]),
	dueTime: Type.Union([
		Type.String({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }),
		Type.Null(),
	]),
	recurrence: Type.Union([
		Type.Object({ rule: Type.String(), text: Type.String() }),
		Type.Null(),
	]),
	priority: Type.Union([
		Type.Literal(1),
		Type.Literal(2),
		Type.Literal(3),
		Type.Literal(4),
		Type.Null(),
	]),
	project: Type.Union([Type.String(), Type.Null()]),
	labels: Type.Array(Type.String()),
	tokens: Type.Array(QuickAddTokenSchema),
});

export type ParseBody = Static<typeof ParseBodySchema>;
export type QuickAddTokenKind = Static<typeof QuickAddTokenKindSchema>;
export type QuickAddToken = Static<typeof QuickAddTokenSchema>;
export type ParseResult = Static<typeof ParseResultSchema>;
