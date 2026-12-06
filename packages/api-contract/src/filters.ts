import { type Static, Type } from "typebox";
import { FILTERS_MAX } from "./filter-conditions.js";
import { OPEN_LISTED_MAX } from "./project-fields.js";
import {
	CalendarDateSchema,
	LabelSchema,
	ListTaskSchema,
	ProjectRefSchema,
	TaskIdParamsSchema,
} from "./tasks.js";

const Uuid = TaskIdParamsSchema.properties.id;

// Known keys typed; added keys are allowed and kept by the reply serializer (a newer server may add one).
// The raw write checks (checkConditions) still refuse unknown keys.
export const FilterConditionsSchema = Type.Object(
	{
		text: Type.Optional(Type.String()),
		project: Type.Optional(Type.Union([Type.Literal("inbox"), Uuid])),
		label: Type.Optional(Uuid),
		priority: Type.Optional(
			Type.Union([
				Type.Literal("p1"),
				Type.Literal("p1-p2"),
				Type.Literal("p1-p3"),
				Type.Literal("p4"),
			]),
		),
		due: Type.Optional(
			Type.Union([
				Type.Literal("today"),
				Type.Literal("overdue"),
				Type.Literal("this-week"),
				Type.Literal("no-date"),
			]),
		),
	},
	{ additionalProperties: true },
);

export const FilterConflictSchema = Type.Object({
	error: Type.Union([
		Type.Literal("name_taken"),
		Type.Literal("too_many_filters"),
		Type.Literal("conflict"),
	]),
});

export const FilterRefSchema = Type.Union([
	Type.Object({
		state: Type.Union([Type.Literal("live"), Type.Literal("archived")]),
		...ProjectRefSchema.properties,
	}),
	Type.Object({ state: Type.Literal("deleted"), id: Uuid }),
]);

export const FilterLabelRefSchema = Type.Union([
	Type.Object({ state: Type.Literal("live"), ...LabelSchema.properties }),
	Type.Object({ state: Type.Literal("deleted"), id: Uuid }),
]);

// TypeBox counts maxLength in code points, so 120 is the same bound as checkProjectName.
export const FilterSchema = Type.Object({
	id: Uuid,
	name: Type.String({ minLength: 1, maxLength: 120 }),
	conditions: FilterConditionsSchema,
	createdAt: Type.String(),
	project: Type.Union([FilterRefSchema, Type.Null()]),
	label: Type.Union([FilterLabelRefSchema, Type.Null()]),
});

export const FilterSummarySchema = Type.Object({
	...FilterSchema.properties,
	count: Type.Integer({ minimum: 0 }),
});

export const FilterListSchema = Type.Object({
	filters: Type.Array(FilterSummarySchema, { maxItems: FILTERS_MAX }),
});

export const SearchGroupSchema = Type.Object({
	tasks: Type.Array(ListTaskSchema, { maxItems: OPEN_LISTED_MAX }),
	count: Type.Integer({ minimum: 0 }),
});

export const SearchBodySchema = Type.Object({
	conditions: FilterConditionsSchema,
	date: CalendarDateSchema,
	preview: Type.Optional(Type.Boolean()),
});

export const SearchResponseSchema = Type.Object({
	open: SearchGroupSchema,
	completed: Type.Union([SearchGroupSchema, Type.Null()]),
});

export const FilterTasksResponseSchema = Type.Object({
	filter: FilterSchema,
	open: SearchGroupSchema,
	completed: SearchGroupSchema,
});

export const CreateFilterBodySchema = Type.Object({
	name: Type.String(),
	conditions: FilterConditionsSchema,
});

export const UpdateFilterBodySchema = Type.Object(
	{
		name: Type.Optional(Type.String()),
		conditions: Type.Optional(FilterConditionsSchema),
	},
	{ minProperties: 1 },
);

export const FilterIdParamsSchema = Type.Object({ id: Uuid });

export const FilterDateQuerySchema = Type.Object({ date: CalendarDateSchema });

export type Filter = Static<typeof FilterSchema>;
export type FilterSummary = Static<typeof FilterSummarySchema>;
export type FilterConflict = Static<typeof FilterConflictSchema>;
export type FilterList = Static<typeof FilterListSchema>;
export type SearchGroup = Static<typeof SearchGroupSchema>;
export type SearchBody = Static<typeof SearchBodySchema>;
export type SearchResponse = Static<typeof SearchResponseSchema>;
export type FilterTasksResponse = Static<typeof FilterTasksResponseSchema>;
export type CreateFilterBody = Static<typeof CreateFilterBodySchema>;
export type UpdateFilterBody = Static<typeof UpdateFilterBodySchema>;
