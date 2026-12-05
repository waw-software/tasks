import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
	CompleteTaskBodySchema,
	CompleteTaskReplySchema,
	ConflictSchema,
	CreateLabelBodySchema,
	CreateTaskBodySchema,
	LabelListSchema,
	LabelWithCountSchema,
	TaskDetailQuerySchema,
	TaskDetailSchema,
	TaskSchema,
	UpdateTaskBodySchema,
} from "../src/tasks.js";

const id = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const otherId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";

const task = {
	id,
	title: "Plan",
	priority: 2,
	dueDate: "2026-12-01",
	dueTime: "09:30",
	recurrence: "FREQ=WEEKLY;BYDAY=MO",
	completedAt: null,
	createdAt: "2026-11-29T10:00:00.000Z",
	description: "Write it down",
	parentId: null,
	labels: [{ id: otherId, name: "money", color: "green" }],
	subtasks: { done: 0, total: 2 },
};

const detail = {
	...task,
	subtaskItems: [
		{
			id: otherId,
			title: "Step",
			completedAt: null,
			createdAt: "2026-11-29T10:05:00.000Z",
		},
	],
	nextDueDate: "2027-01-01",
};

describe("task schemas", () => {
	it("REQ-010 AC-36 an M6 create body still validates", () => {
		expect(Value.Check(CreateTaskBodySchema, { title: "Buy milk" })).toBe(true);
		expect(
			Value.Check(CreateTaskBodySchema, {
				title: "Plan",
				dueDate: "2026-12-01",
				dueTime: "09:30",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
				priority: 2,
			}),
		).toBe(true);

		const properties = CreateTaskBodySchema.properties;
		const json = (schema: unknown) => JSON.parse(JSON.stringify(schema));
		expect(json(properties.dueDate)).toStrictEqual({
			type: "string",
			pattern: "^\\d{4}-\\d{2}-\\d{2}$",
		});
		expect(json(properties.dueTime)).toStrictEqual({
			type: "string",
			pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
		});
		expect(json(properties.recurrence)).toStrictEqual({
			type: "string",
			maxLength: 200,
			pattern:
				"^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);INTERVAL=([2-9]|[1-9][0-9]|[1-9][0-9][0-9])|FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA|MO,TU,WE,TH,FR)|FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))$",
		});
		expect(json(properties.priority)).toStrictEqual({
			type: "integer",
			minimum: 1,
			maximum: 4,
		});
		expect(json(properties.title)).toStrictEqual({
			type: "string",
			minLength: 1,
		});
		expect(Object.keys(properties).at(-1)).toBe("title");
		expect(Object.keys(properties)).toStrictEqual([
			"dueDate",
			"dueTime",
			"recurrence",
			"priority",
			"description",
			"labels",
			"parentId",
			"title",
		]);
	});

	it("REQ-002 CreateTaskBodySchema accepts description, labels and parentId", () => {
		const base = { title: "Plan" };

		expect(
			Value.Check(CreateTaskBodySchema, {
				...base,
				description: "Notes",
				labels: ["money"],
				parentId: id,
			}),
		).toBe(true);
		expect(Value.Check(CreateTaskBodySchema, { ...base, labels: [] })).toBe(
			false,
		);
		expect(
			Value.Check(CreateTaskBodySchema, {
				...base,
				labels: Array.from({ length: 21 }, (_, i) => `l${i}`),
			}),
		).toBe(false);
		expect(
			Value.Check(CreateTaskBodySchema, {
				...base,
				labels: Array.from({ length: 20 }, (_, i) => `l${i}`),
			}),
		).toBe(true);
		expect(Value.Check(CreateTaskBodySchema, { ...base, extra: 1 })).toBe(
			false,
		);
		expect(
			Value.Check(CreateTaskBodySchema, { ...base, parentId: "not-a-uuid" }),
		).toBe(false);
	});

	it("REQ-002 UpdateTaskBodySchema takes at most 20 labels", () => {
		const labels = (count: number) =>
			Array.from({ length: count }, (_, i) => `l${i}`);

		expect(Value.Check(UpdateTaskBodySchema, { labels: labels(20) })).toBe(
			true,
		);
		expect(Value.Check(UpdateTaskBodySchema, { labels: labels(21) })).toBe(
			false,
		);
	});

	it("REQ-002 UpdateTaskBodySchema refuses {}", () => {
		expect(Value.Check(UpdateTaskBodySchema, {})).toBe(false);
	});

	it("REQ-002 UpdateTaskBodySchema refuses an unknown key", () => {
		expect(Value.Check(UpdateTaskBodySchema, { extra: 1 })).toBe(false);
		expect(Value.Check(UpdateTaskBodySchema, { priority: 1, extra: 1 })).toBe(
			false,
		);
	});

	it.each([
		["dueDate null", { dueDate: null }, true],
		["description null", { description: null }, true],
		["recurrence null", { recurrence: null }, true],
		["dueTime null", { dueTime: null }, true],
		["labels []", { labels: [] }, true],
		["title null", { title: null }, false],
		["priority null", { priority: null }, false],
	])("REQ-002 UpdateTaskBodySchema takes nulls: %s", (_name, body, valid) => {
		expect(Value.Check(UpdateTaskBodySchema, body)).toBe(valid);
	});

	it.each([
		["{}", {}, true],
		["a date", { date: "2026-12-03" }, true],
		["a word instead of a date", { date: "tomorrow" }, false],
		["an unknown key", { extra: 1 }, false],
	])("REQ-002 CompleteTaskBodySchema: %s", (_name, body, valid) => {
		expect(Value.Check(CompleteTaskBodySchema, body)).toBe(valid);
	});

	it("REQ-002 TaskSchema accepts an M7 task and a task with an added key", () => {
		expect(Value.Check(TaskSchema, task)).toBe(true);
		expect(Value.Check(TaskSchema, { ...task, future: 1 })).toBe(true);
		expect(
			Value.Check(TaskSchema, {
				...task,
				labels: [{ id: otherId, name: "money", color: "red" }],
			}),
		).toBe(false);
	});

	it.each(["description", "parentId", "labels", "subtasks"])(
		"REQ-002 TaskSchema refuses a task without %s",
		(key) => {
			const { [key]: _removed, ...rest } = task as Record<string, unknown>;

			expect(Value.Check(TaskSchema, rest)).toBe(false);
		},
	);

	it.each([
		["a negative done", { done: -1, total: 0 }],
		["a fractional done", { done: 0.5, total: 1 }],
	])("REQ-002 TaskSchema refuses subtasks with %s", (_name, subtasks) => {
		expect(Value.Check(TaskSchema, { ...task, subtasks })).toBe(false);
	});

	it.each(["subtaskItems", "nextDueDate"])(
		"REQ-002 TaskDetailSchema refuses a detail without %s",
		(key) => {
			const { [key]: _removed, ...rest } = detail as Record<string, unknown>;

			expect(Value.Check(TaskDetailSchema, rest)).toBe(false);
		},
	);

	it("REQ-002 LabelWithCountSchema and LabelListSchema", () => {
		const label = { id: otherId, name: "money", color: "green" };

		expect(Value.Check(LabelWithCountSchema, { ...label, openTasks: 0 })).toBe(
			true,
		);
		expect(Value.Check(LabelWithCountSchema, { ...label, openTasks: -1 })).toBe(
			false,
		);
		expect(Value.Check(LabelListSchema, { labels: [] })).toBe(true);
	});

	it.each([
		["{}", {}, true],
		["a date", { date: "2026-12-03" }, true],
		["a word instead of a date", { date: "tomorrow" }, false],
	])("REQ-002 TaskDetailQuerySchema: %s", (_name, query, valid) => {
		expect(Value.Check(TaskDetailQuerySchema, query)).toBe(valid);
	});

	it.each([
		["too_many_subtasks", true],
		["too_many_labels", true],
		["not_found", false],
	])("REQ-002 ConflictSchema: %s", (error, valid) => {
		expect(Value.Check(ConflictSchema, { error })).toBe(valid);
	});

	it("REQ-002 TaskDetailSchema and CompleteTaskReplySchema", () => {
		expect(Value.Check(TaskDetailSchema, detail)).toBe(true);
		expect(Value.Check(TaskDetailSchema, task)).toBe(false);
		expect(
			Value.Check(CompleteTaskReplySchema, { ...task, nextOccurrence: null }),
		).toBe(true);
		expect(
			Value.Check(CompleteTaskReplySchema, { ...task, nextOccurrence: task }),
		).toBe(true);
		expect(Value.Check(CompleteTaskReplySchema, task)).toBe(false);
	});

	it("REQ-002 label names in the schemas follow the name rule", () => {
		expect(Value.Check(CreateLabelBodySchema, { name: "Ünïcode_1-x" })).toBe(
			true,
		);
		for (const name of ["has space", "", "a".repeat(65)]) {
			expect(Value.Check(CreateLabelBodySchema, { name }), name).toBe(false);
		}
		expect(Value.Check(CreateLabelBodySchema, { name: "x", extra: 1 })).toBe(
			false,
		);
		expect(
			Value.Check(CreateTaskBodySchema, {
				title: "Plan",
				labels: ["has space"],
			}),
		).toBe(false);
		expect(Value.Check(UpdateTaskBodySchema, { labels: ["@money"] })).toBe(
			false,
		);
	});
});
