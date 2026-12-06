import type { Static } from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { PROJECT_COLORS } from "../src/project-fields.js";
import {
	CascadeCountsSchema,
	CompleteTaskBodySchema,
	CompleteTaskReplySchema,
	ConflictSchema,
	CreateLabelBodySchema,
	CreateProjectBodySchema,
	CreateSectionBodySchema,
	CreateTaskBodySchema,
	InboxListSchema,
	LabelIdParamsSchema,
	LabelListSchema,
	LabelWithCountSchema,
	ListTaskSchema,
	ProjectIdParamsSchema,
	ProjectListQuerySchema,
	ProjectListSchema,
	ProjectRefSchema,
	ProjectSchema,
	ProjectTasksSchema,
	SectionIdParamsSchema,
	SectionPageQuerySchema,
	SectionPageSchema,
	SectionSchema,
	TaskDetailQuerySchema,
	TaskDetailSchema,
	TaskSchema,
	TodayTaskSchema,
	UPCOMING_DAY_LIMIT,
	UPCOMING_DAYS_MAX,
	UpcomingDaySchema,
	UpcomingQuerySchema,
	UpcomingResponseSchema,
	UpdateLabelBodySchema,
	UpdateProjectBodySchema,
	UpdateSectionBodySchema,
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
	project: null,
	sectionId: null,
};

const project = {
	id,
	name: "Home",
	color: "red",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: "2026-11-29T10:00:00.000Z",
	openTasks: 3,
};

const section = {
	id: otherId,
	projectId: id,
	name: "Bills",
	createdAt: "2026-11-29T10:00:00.000Z",
};

const projectSection = { ...section, tasks: 2 };

const { description: _description, ...listTask } = task;

const many = <T>(item: T, count: number): T[] =>
	Array.from({ length: count }, () => item);

const detail = {
	...task,
	section: null,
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
		expect(Object.keys(properties).sort()).toStrictEqual([
			"description",
			"dueDate",
			"dueTime",
			"labels",
			"parentId",
			"priority",
			"projectId",
			"recurrence",
			"sectionId",
			"title",
		]);
	});

	it("REQ-010 AC-36 an M7 create body still validates", () => {
		const m7 = {
			title: "Plan",
			dueDate: "2026-12-01",
			dueTime: "09:30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			priority: 2,
			description: "Notes",
			labels: ["money"],
			parentId: id,
		};

		expect(Value.Check(CreateTaskBodySchema, m7)).toBe(true);
		expect(
			Value.Check(CreateTaskBodySchema, {
				...m7,
				projectId: id,
				sectionId: otherId,
			}),
		).toBe(true);
		expect(Value.Check(CreateTaskBodySchema, { ...m7, projectId: "x" })).toBe(
			false,
		);
	});

	it("REQ-002 UpdateTaskBodySchema takes projectId and sectionId or null", () => {
		expect(Value.Check(UpdateTaskBodySchema, { projectId: null })).toBe(true);
		expect(Value.Check(UpdateTaskBodySchema, { sectionId: otherId })).toBe(
			true,
		);
		expect(Value.Check(UpdateTaskBodySchema, { projectId: 5 })).toBe(false);
	});

	it("REQ-002 UpdateProjectBodySchema refuses {} and an unknown key", () => {
		expect(Value.Check(UpdateProjectBodySchema, {})).toBe(false);
		expect(
			Value.Check(UpdateProjectBodySchema, { name: "Home", extra: 1 }),
		).toBe(false);
		expect(Value.Check(UpdateProjectBodySchema, { parentId: null })).toBe(true);
		expect(Value.Check(UpdateProjectBodySchema, { archived: true })).toBe(true);
		expect(Value.Check(UpdateProjectBodySchema, { color: "pink" })).toBe(false);
	});

	it("REQ-002 CreateProjectBodySchema", () => {
		expect(Value.Check(CreateProjectBodySchema, { name: "Home" })).toBe(true);
		expect(
			Value.Check(CreateProjectBodySchema, {
				name: "Home",
				color: "black",
				parentId: id,
				pinned: true,
			}),
		).toBe(true);
		expect(Value.Check(CreateProjectBodySchema, {})).toBe(false);
		expect(
			Value.Check(CreateProjectBodySchema, { name: "Home", extra: 1 }),
		).toBe(false);
		expect(
			Value.Check(CreateProjectBodySchema, { name: "x".repeat(1025) }),
		).toBe(false);
	});

	it("REQ-002 section and label edit bodies", () => {
		expect(
			Value.Check(CreateSectionBodySchema, { projectId: id, name: "Bills" }),
		).toBe(true);
		expect(Value.Check(CreateSectionBodySchema, { name: "Bills" })).toBe(false);
		expect(Value.Check(UpdateSectionBodySchema, { name: "Bills" })).toBe(true);
		expect(Value.Check(UpdateSectionBodySchema, {})).toBe(false);
		expect(
			Value.Check(UpdateSectionBodySchema, { name: "Bills", extra: 1 }),
		).toBe(false);
		expect(Value.Check(UpdateLabelBodySchema, {})).toBe(false);
		expect(Value.Check(UpdateLabelBodySchema, { color: "green" })).toBe(true);
		expect(Value.Check(UpdateLabelBodySchema, { color: "red" })).toBe(false);
		expect(Value.Check(UpdateLabelBodySchema, { name: "bad name" })).toBe(
			false,
		);
		expect(Value.Check(UpdateLabelBodySchema, { name: "ok", extra: 1 })).toBe(
			false,
		);
	});

	it("REQ-002 ProjectListSchema and SectionPageSchema accept a reply with an added key", () => {
		const list = { projects: [project], counts: { inbox: 1, today: 2 } };

		expect(Value.Check(ProjectListSchema, list)).toBe(true);
		expect(Value.Check(ProjectListSchema, { ...list, future: 1 })).toBe(true);
		expect(
			Value.Check(ProjectListSchema, {
				...list,
				projects: [{ ...project, future: 1 }],
			}),
		).toBe(true);
		expect(
			Value.Check(ProjectListSchema, {
				...list,
				projects: [{ ...project, color: "pink" }],
			}),
		).toBe(false);

		for (const next of [null, otherId]) {
			const page = { sections: [section], next };

			expect(Value.Check(SectionPageSchema, page)).toBe(true);
			expect(Value.Check(SectionPageSchema, { ...page, future: 1 })).toBe(true);
			expect(
				Value.Check(SectionPageSchema, {
					...page,
					sections: [{ ...section, future: 1 }],
				}),
			).toBe(true);
		}
	});

	it("ProjectTasksSchema requires tasks on sections; SectionPageSchema does not", () => {
		const projectTasks = {
			project,
			sections: [{ ...section, tasks: 0 }, projectSection],
			tasks: [],
			count: 0,
			completed: { tasks: [], count: 0 },
		};

		expect(Value.Check(ProjectTasksSchema, projectTasks)).toBe(true);
		expect(
			Value.Check(ProjectTasksSchema, { ...projectTasks, sections: [section] }),
		).toBe(false);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				sections: [{ ...section, tasks: -1 }],
			}),
		).toBe(false);
		expect(
			Value.Check(SectionPageSchema, { sections: [section], next: null }),
		).toBe(true);
	});

	it("REQ-002 SectionPageQuerySchema refuses limit 0 and 501", () => {
		expect(Value.Check(SectionPageQuerySchema, { limit: 0 })).toBe(false);
		expect(Value.Check(SectionPageQuerySchema, { limit: 501 })).toBe(false);
		expect(Value.Check(SectionPageQuerySchema, { limit: 1 })).toBe(true);
		expect(Value.Check(SectionPageQuerySchema, { limit: 500 })).toBe(true);
		expect(Value.Check(SectionPageQuerySchema, {})).toBe(true);
		expect(Value.Check(SectionPageQuerySchema, { after: "x" })).toBe(false);
	});

	it("REQ-002 list replies cap their arrays", () => {
		const projectTasks = {
			project,
			sections: [projectSection],
			tasks: [listTask],
			count: 1,
			completed: { tasks: [listTask], count: 1 },
		};

		expect(
			Value.Check(InboxListSchema, { tasks: many(listTask, 500), count: 500 }),
		).toBe(true);
		expect(
			Value.Check(InboxListSchema, { tasks: many(listTask, 501), count: 501 }),
		).toBe(false);
		expect(Value.Check(ProjectTasksSchema, projectTasks)).toBe(true);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				tasks: many(listTask, 500),
				count: 500,
			}),
		).toBe(true);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				completed: { tasks: many(listTask, 200), count: 200 },
			}),
		).toBe(true);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				sections: many(projectSection, 200),
			}),
		).toBe(true);
		expect(
			Value.Check(ProjectListSchema, {
				projects: many(project, 500),
				counts: { inbox: 0, today: 0 },
			}),
		).toBe(true);
		expect(
			Value.Check(SectionPageSchema, {
				sections: many(section, 500),
				next: otherId,
			}),
		).toBe(true);
		expect(
			Value.Check(SectionPageSchema, {
				sections: many(section, 501),
				next: otherId,
			}),
		).toBe(false);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				tasks: many(listTask, 501),
			}),
		).toBe(false);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				completed: { tasks: many(listTask, 201), count: 201 },
			}),
		).toBe(false);
		expect(
			Value.Check(ProjectTasksSchema, {
				...projectTasks,
				sections: many(projectSection, 201),
			}),
		).toBe(false);
		expect(
			Value.Check(ProjectListSchema, {
				projects: many(project, 501),
				counts: { inbox: 0, today: 0 },
			}),
		).toBe(false);
	});

	it("REQ-002 ProjectListQuerySchema takes an optional date", () => {
		expect(Value.Check(ProjectListQuerySchema, {})).toBe(true);
		expect(Value.Check(ProjectListQuerySchema, { date: "2026-12-05" })).toBe(
			true,
		);
		expect(Value.Check(ProjectListQuerySchema, { date: "2026-12-5" })).toBe(
			false,
		);
		expect(Value.Check(ProjectListQuerySchema, { date: 5 })).toBe(false);
	});

	it.each([
		"id",
		"name",
		"color",
		"parentId",
		"pinned",
		"archivedAt",
		"createdAt",
		"openTasks",
	])("REQ-002 ProjectSchema refuses a project without %s", (key) => {
		const { [key]: _removed, ...rest } = project as Record<string, unknown>;

		expect(Value.Check(ProjectSchema, project)).toBe(true);
		expect(Value.Check(ProjectSchema, rest)).toBe(false);
		expect(Value.Check(ProjectSchema, { ...project, openTasks: -1 })).toBe(
			false,
		);
		expect(Value.Check(ProjectSchema, { ...project, pinned: "yes" })).toBe(
			false,
		);
	});

	it("REQ-002 ProjectSchema colour is the six PROJECT_COLORS literals, in order", () => {
		const colors = (
			ProjectSchema.properties.color as unknown as {
				anyOf: { const: string }[];
			}
		).anyOf.map((literal) => literal.const);
		const color: Static<typeof ProjectSchema>["color"] = "red";

		expect(colors).toStrictEqual([
			"red",
			"blue",
			"green",
			"amber",
			"violet",
			"black",
		]);
		expect(colors).toStrictEqual([...PROJECT_COLORS]);
		expect(color).toBe("red");
		expect(Value.Check(ProjectSchema, { ...project, color: "black" })).toBe(
			true,
		);
		expect(Value.Check(ProjectSchema, { ...project, color: "pink" })).toBe(
			false,
		);
	});

	it.each(["id", "projectId", "name", "createdAt"])(
		"REQ-002 SectionSchema refuses a section without %s",
		(key) => {
			const { [key]: _removed, ...rest } = section as Record<string, unknown>;

			expect(Value.Check(SectionSchema, section)).toBe(true);
			expect(Value.Check(SectionSchema, rest)).toBe(false);
		},
	);

	it("REQ-002 ProjectRefSchema", () => {
		const ref = { id, name: "Home", color: "black" };

		expect(Value.Check(ProjectRefSchema, ref)).toBe(true);
		for (const key of ["id", "name", "color"]) {
			const { [key]: _removed, ...rest } = ref as Record<string, unknown>;

			expect(Value.Check(ProjectRefSchema, rest), key).toBe(false);
		}
		expect(Value.Check(ProjectRefSchema, { ...ref, color: "pink" })).toBe(
			false,
		);
		expect(
			Value.Check(TaskSchema, { ...task, project: { id, name: "Home" } }),
		).toBe(false);
	});

	it("REQ-002 list replies require their counts and cursors", () => {
		const projectTasks = {
			project,
			sections: [projectSection],
			tasks: [listTask],
			count: 1,
			completed: { tasks: [listTask], count: 1 },
		};
		const { counts: _counts, ...noCounts } = {
			projects: [project],
			counts: { inbox: 1, today: 2 },
		};
		const { completed: _completed, ...noCompleted } = projectTasks;
		const { count: _count, ...noCount } = projectTasks;

		expect(Value.Check(ProjectListSchema, noCounts)).toBe(false);
		expect(
			Value.Check(ProjectListSchema, {
				projects: [project],
				counts: { inbox: 1 },
			}),
		).toBe(false);
		expect(Value.Check(SectionPageSchema, { sections: [section] })).toBe(false);
		expect(Value.Check(ProjectTasksSchema, noCompleted)).toBe(false);
		expect(Value.Check(ProjectTasksSchema, noCount)).toBe(false);
		expect(Value.Check(InboxListSchema, { tasks: [listTask] })).toBe(false);
	});

	it("REQ-002 ListTaskSchema is the Today task shape", () => {
		expect(ListTaskSchema).toStrictEqual(TodayTaskSchema);
		expect(Value.Check(ListTaskSchema, listTask)).toBe(true);
	});

	it("REQ-002 CascadeCountsSchema", () => {
		expect(
			Value.Check(CascadeCountsSchema, {
				tasks: 5,
				sections: 2,
				subProjects: 1,
			}),
		).toBe(true);
		expect(
			Value.Check(CascadeCountsSchema, {
				tasks: -1,
				sections: 2,
				subProjects: 1,
			}),
		).toBe(false);
	});

	it.each([
		["ProjectIdParamsSchema", ProjectIdParamsSchema],
		["SectionIdParamsSchema", SectionIdParamsSchema],
		["LabelIdParamsSchema", LabelIdParamsSchema],
	])("REQ-002 id params: %s", (_name, schema) => {
		expect(Value.Check(schema, { id })).toBe(true);
		expect(Value.Check(schema, { id: `urn:uuid:${id}` })).toBe(false);
		expect(Value.Check(schema, { id: "x" })).toBe(false);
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

	it("REQ-002 TaskSchema accepts an M8 task and one with an added key", () => {
		expect(Value.Check(TaskSchema, task)).toBe(true);
		expect(Value.Check(TaskSchema, { ...task, future: 1 })).toBe(true);
		expect(
			Value.Check(TaskSchema, {
				...task,
				project: { id, name: "Home", color: "red" },
				sectionId: otherId,
			}),
		).toBe(true);
		expect(
			Value.Check(TaskSchema, {
				...task,
				labels: [{ id: otherId, name: "money", color: "red" }],
			}),
		).toBe(false);
	});

	it.each([
		"description",
		"parentId",
		"labels",
		"subtasks",
		"project",
		"sectionId",
	])("REQ-002 TaskSchema refuses a task without %s", (key) => {
		const { [key]: _removed, ...rest } = task as Record<string, unknown>;

		expect(Value.Check(TaskSchema, rest)).toBe(false);
	});

	it.each([
		["a negative done", { done: -1, total: 0 }],
		["a fractional done", { done: 0.5, total: 1 }],
	])("REQ-002 TaskSchema refuses subtasks with %s", (_name, subtasks) => {
		expect(Value.Check(TaskSchema, { ...task, subtasks })).toBe(false);
	});

	it.each(["subtaskItems", "nextDueDate", "section"])(
		"REQ-002 TaskDetailSchema refuses a detail without %s",
		(key) => {
			const { [key]: _removed, ...rest } = detail as Record<string, unknown>;

			expect(Value.Check(TaskDetailSchema, rest)).toBe(false);
		},
	);

	it("REQ-002 LabelWithCountSchema and LabelListSchema", () => {
		const label = { id: otherId, name: "money", color: "green" };

		expect(
			Value.Check(LabelWithCountSchema, { ...label, openTasks: 0, tasks: 0 }),
		).toBe(true);
		expect(Value.Check(LabelWithCountSchema, { ...label, openTasks: 0 })).toBe(
			false,
		);
		expect(
			Value.Check(LabelWithCountSchema, { ...label, openTasks: -1, tasks: 0 }),
		).toBe(false);
		expect(
			Value.Check(LabelWithCountSchema, { ...label, openTasks: 0, tasks: -1 }),
		).toBe(false);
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
		["too_many_projects", true],
		["too_many_sections", true],
		["name_taken", true],
		["parent_archived", true],
		["conflict", true],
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

	it("REQ-010 AC-36 UpcomingResponseSchema accepts a reply with an added key on the day and on the task", () => {
		const { description: _d, ...todayTask } = task;
		const reply = {
			from: "2026-11-23",
			added: true,
			days: [
				{
					date: "2026-11-23",
					count: 1,
					extra: 1,
					tasks: [{ ...todayTask, addedLater: "x" }],
				},
			],
		};

		expect(Value.Check(UpcomingResponseSchema, reply)).toBe(true);
	});

	it("UpcomingResponseSchema refuses zero days, eight days, a count of -1 or 1.5 and 201 tasks on a day", () => {
		const { description: _d, ...todayTask } = task;
		const day = (date: string, extra: object = {}) => ({
			date,
			tasks: [],
			count: 0,
			...extra,
		});
		const dates = [
			"2026-11-23",
			"2026-11-24",
			"2026-11-25",
			"2026-11-26",
			"2026-11-27",
			"2026-11-28",
			"2026-11-29",
			"2026-11-30",
		];
		const reply = (days: unknown[]) => ({ from: "2026-11-23", days });

		expect(
			Value.Check(
				UpcomingResponseSchema,
				reply(dates.slice(0, 7).map((d) => day(d))),
			),
		).toBe(true);
		expect(Value.Check(UpcomingResponseSchema, reply([]))).toBe(false);
		expect(
			Value.Check(UpcomingResponseSchema, reply(dates.map((d) => day(d)))),
		).toBe(false);
		for (const count of [-1, 1.5]) {
			expect(
				Value.Check(
					UpcomingResponseSchema,
					reply([day("2026-11-23", { count })]),
				),
				String(count),
			).toBe(false);
		}
		const tasks = many(todayTask, 201);
		expect(
			Value.Check(
				UpcomingDaySchema,
				day("2026-11-23", { tasks: tasks.slice(0, 200), count: 200 }),
			),
		).toBe(true);
		expect(
			Value.Check(UpcomingDaySchema, day("2026-11-23", { tasks, count: 201 })),
		).toBe(false);
	});

	it("UpcomingQuerySchema refuses days 0, 8 and 1.5 and a from of 2026-1-1", () => {
		expect(UPCOMING_DAYS_MAX).toBe(7);
		expect(
			Value.Check(UpcomingQuerySchema, { from: "2026-11-23", days: 7 }),
		).toBe(true);
		expect(
			Value.Check(UpcomingQuerySchema, { from: "2026-11-23", days: 1 }),
		).toBe(true);
		for (const query of [
			{ from: "2026-11-23", days: 0 },
			{ from: "2026-11-23", days: 8 },
			{ from: "2026-11-23", days: 1.5 },
			{ from: "2026-1-1", days: 7 },
		]) {
			expect(
				Value.Check(UpcomingQuerySchema, query),
				JSON.stringify(query),
			).toBe(false);
		}
	});

	it("UpcomingDaySchema's tasks are TodayTaskSchema", () => {
		expect(UpcomingDaySchema.properties.tasks.items).toStrictEqual(
			TodayTaskSchema,
		);
		expect(UpcomingDaySchema.properties.tasks).toMatchObject({ maxItems: 200 });
		expect(UPCOMING_DAY_LIMIT).toBe(200);
	});
});
