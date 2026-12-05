import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import type { ConnectReply } from "../src/reply.js";
import { TaskDetailSchema } from "../src/tasks.js";
import {
	completeTask,
	createLabel,
	decodeTaskDetail,
	deleteTask,
	getTask,
	listLabels,
	type TaskPatch,
	updateTask,
} from "../src/task-detail-client.js";
import type { TasksAuth } from "../src/today-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OTHER_ID = "9c8b7a6f-5e1d-4a2c-8b7e-4d9a1e8c2b3f";
const LABEL_ID = "5a1c2d3e-4b5f-4a6b-9c7d-8e9f0a1b2c3d";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const DATE = "2026-11-22";
const CREATED_AT = "2026-11-20T09:00:00.000Z";
const COMPLETED_AT = "2026-11-22T08:30:00.000Z";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };

const INVALID = { ok: false, error: "invalid-response" };
const INVALID_INPUT = { ok: false, error: "invalid-input" };

const BEARER_HEADERS = {
	accept: "application/json",
	authorization: `Bearer ${TOKEN}`,
};
const BEARER_JSON_HEADERS = {
	...BEARER_HEADERS,
	"content-type": "application/json",
};

const LABEL = { id: LABEL_ID, name: "money", color: "blue" };

/** A subtask id that passes the task id pattern, told apart by `index`. */
function subtaskId(index: number): string {
	return `7d6e5f4a-3b2c-4d1e-8f0a-${index.toString(16).padStart(12, "0")}`;
}

function subtask(index: number) {
	return {
		id: subtaskId(index),
		title: `Step ${index}`,
		completedAt: index % 2 === 0 ? COMPLETED_AT : null,
		createdAt: CREATED_AT,
	};
}

const DETAIL = {
	id: ID,
	title: "Pay rent",
	priority: 2,
	dueDate: DATE,
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=22",
	completedAt: null,
	createdAt: CREATED_AT,
	description: "Transfer before noon",
	parentId: null,
	labels: [LABEL],
	subtasks: { done: 1, total: 2 },
	subtaskItems: [subtask(1), subtask(2)],
	nextDueDate: "2026-12-22",
};

/** The task part of DETAIL: the 12 keys of a TaskView. */
const TASK = {
	id: ID,
	title: DETAIL.title,
	priority: DETAIL.priority,
	dueDate: DETAIL.dueDate,
	dueTime: DETAIL.dueTime,
	recurrence: DETAIL.recurrence,
	completedAt: null,
	createdAt: CREATED_AT,
	description: DETAIL.description,
	parentId: null,
	labels: [LABEL],
	subtasks: { done: 1, total: 2 },
};

const DONE_TASK = { ...TASK, completedAt: COMPLETED_AT };

const NEXT_TASK = {
	...TASK,
	id: OTHER_ID,
	dueDate: "2026-12-22",
};

/** The keys the decoder adds to an M7 reply. */
const M8_DEFAULTS = { project: null, sectionId: null };

/** DETAIL, TASK, DONE_TASK and NEXT_TASK as the decoders return them. */
const DETAIL_VIEW = { ...DETAIL, ...M8_DEFAULTS, section: null };
const TASK_VIEW = { ...TASK, ...M8_DEFAULTS };
const DONE_VIEW = { ...DONE_TASK, ...M8_DEFAULTS };
const NEXT_VIEW = { ...NEXT_TASK, ...M8_DEFAULTS };

function reply(status: number, body?: unknown): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => (body === undefined ? "" : JSON.stringify(body)),
	};
}

function textReply(status: number, text: string): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => text,
	};
}

function answering(response: ConnectReply) {
	const request = vi.fn<RequestFn<null>>();
	request.mockResolvedValue(response);
	return request;
}

function throwing() {
	const request = vi.fn<RequestFn<null>>();
	request.mockRejectedValue(new Error("connection refused"));
	return request;
}

type Request = ReturnType<typeof answering>;

/** A detail call told apart by name; `id` replaces the task id where it has one. */
const CALLS: readonly [
	string,
	(request: Request, auth: TasksAuth, id?: string) => Promise<unknown>,
][] = [
	[
		"getTask",
		(request, auth, id = ID) => getTask(request, null, ORIGIN, auth, id, DATE),
	],
	[
		"updateTask",
		(request, auth, id = ID) =>
			updateTask(request, null, ORIGIN, auth, id, { title: "Pay" }, DATE),
	],
	[
		"deleteTask",
		(request, auth, id = ID) => deleteTask(request, null, ORIGIN, auth, id),
	],
	[
		"completeTask",
		(request, auth, id = ID) =>
			completeTask(request, null, ORIGIN, auth, id, true, DATE),
	],
	["listLabels", (request, auth) => listLabels(request, null, ORIGIN, auth)],
	[
		"createLabel",
		(request, auth) => createLabel(request, null, ORIGIN, auth, "errands"),
	],
];

describe("task detail decoder", () => {
	it("the DETAIL fixture with the M8 keys matches the server contract", () => {
		expect(
			Value.Check(TaskDetailSchema, {
				...DETAIL,
				project: null,
				sectionId: null,
				section: null,
			}),
		).toBe(true);
		expect(Value.Check(TaskDetailSchema, DETAIL)).toBe(false);
	});

	it("REQ-010 AC-36 a TaskDetail with an added key decodes", () => {
		const value = decodeTaskDetail({
			...DETAIL,
			added: true,
			labels: [{ ...LABEL, added: true }],
			subtaskItems: [{ ...subtask(1), added: true }, subtask(2)],
		});

		expect(value).toStrictEqual(DETAIL_VIEW);
	});

	it("detail decodes section", () => {
		const m8 = decodeTaskDetail({
			...DETAIL,
			project: { id: OTHER_ID, name: "Home", color: "red" },
			sectionId: LABEL_ID,
			section: { id: LABEL_ID, name: "Bills", added: 1 },
		});

		expect(m8?.section).toStrictEqual({ id: LABEL_ID, name: "Bills" });
		expect(m8?.project).toStrictEqual({
			id: OTHER_ID,
			name: "Home",
			color: "red",
		});
		expect(m8?.sectionId).toBe(LABEL_ID);
		expect(decodeTaskDetail(DETAIL)?.section).toBeNull();
		expect(
			decodeTaskDetail({ ...DETAIL, section: { id: "x", name: "Bills" } }),
		).toBeNull();
		expect(decodeTaskDetail({ ...DETAIL, section: "Bills" })).toBeNull();
	});

	it("a TaskDetail with 101 subtaskItems is refused", () => {
		const items = (length: number) =>
			Array.from({ length }, (_, index) => subtask(index + 1));

		expect(
			decodeTaskDetail({ ...DETAIL, subtaskItems: items(101) }),
		).toBeNull();
		expect(
			decodeTaskDetail({ ...DETAIL, subtaskItems: items(100) })?.subtaskItems,
		).toHaveLength(100);
	});

	const WITHOUT_NEXT_DUE_DATE = Object.fromEntries(
		Object.entries(DETAIL).filter(([key]) => key !== "nextDueDate"),
	);

	it.each([
		["a non-object", "task"],
		["a missing nextDueDate", WITHOUT_NEXT_DUE_DATE],
		["a nextDueDate of 2026-02-30", { ...DETAIL, nextDueDate: "2026-02-30" }],
		["subtaskItems that is not an array", { ...DETAIL, subtaskItems: {} }],
		[
			"a subtask with completedAt 5",
			{ ...DETAIL, subtaskItems: [{ ...subtask(1), completedAt: 5 }] },
		],
		[
			"a subtask with a non-uuid id",
			{ ...DETAIL, subtaskItems: [{ ...subtask(1), id: "x" }] },
		],
		["an ill-typed labels", { ...DETAIL, labels: {} }],
	])("decodeTaskDetail refuses %s", (_name, value) => {
		expect(decodeTaskDetail(value)).toBeNull();
	});
});

describe("task detail requests", () => {
	it("REQ-002 getTask GETs /tasks/<id>?date=<date> with Bearer and decodes the detail", async () => {
		const request = answering(reply(200, DETAIL));

		const result = await getTask(request, null, ORIGIN, BEARER, ID, DATE);

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}?date=2026-11-22`,
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("GET");
		expect(init).not.toHaveProperty("body");
		expect(init?.headers).toStrictEqual(BEARER_HEADERS);
		expect(result).toStrictEqual({ ok: true, value: DETAIL_VIEW });

		await expect(
			getTask(
				answering(reply(200, DETAIL)),
				null,
				ORIGIN,
				BEARER,
				ID.toUpperCase(),
				DATE,
			),
		).resolves.toStrictEqual({ ok: true, value: DETAIL_VIEW });
		await expect(
			getTask(
				answering(reply(200, { ...DETAIL, id: OTHER_ID })),
				null,
				ORIGIN,
				BEARER,
				ID,
				DATE,
			),
		).resolves.toStrictEqual(INVALID);
	});

	it("REQ-002 PATCH body holds exactly the patch keys, nulls kept", async () => {
		const request = answering(reply(200, DETAIL));
		const patch: TaskPatch = { dueDate: null, labels: ["money"], title: "Pay" };

		const result = await updateTask(
			request,
			null,
			ORIGIN,
			BEARER,
			ID,
			patch,
			DATE,
		);

		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}?date=2026-11-22`,
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("PATCH");
		expect(init?.headers).toStrictEqual(BEARER_JSON_HEADERS);
		expect(init?.body).toBe(
			'{"title":"Pay","dueDate":null,"labels":["money"]}',
		);
		expect(result).toStrictEqual({ ok: true, value: DETAIL_VIEW });

		const extra = answering(reply(200, DETAIL));
		await updateTask(
			extra,
			null,
			ORIGIN,
			BEARER,
			ID,
			Object.assign(patch, { bogus: 1 }),
			DATE,
		);
		expect(extra.mock.calls[0]?.[1].body).toBe(
			'{"title":"Pay","dueDate":null,"labels":["money"]}',
		);

		const full = answering(reply(200, DETAIL));
		await updateTask(
			full,
			null,
			ORIGIN,
			BEARER,
			ID,
			{
				labels: [],
				priority: 3,
				recurrence: null,
				dueTime: "10:30",
				description: null,
			},
			DATE,
		);
		expect(full.mock.calls[0]?.[1].body).toBe(
			'{"description":null,"dueTime":"10:30","recurrence":null,"priority":3,"labels":[]}',
		);
	});

	it("TaskPatch with projectId null is sent as null", async () => {
		const bodyOf = async (patch: TaskPatch) => {
			const request = answering(reply(200, DETAIL));
			await updateTask(request, null, ORIGIN, BEARER, ID, patch, DATE);
			return request.mock.calls[0]?.[1].body;
		};

		await expect(bodyOf({ projectId: null, sectionId: null })).resolves.toBe(
			'{"projectId":null,"sectionId":null}',
		);
		await expect(
			bodyOf({ projectId: OTHER_ID, sectionId: null }),
		).resolves.toBe(`{"projectId":"${OTHER_ID}","sectionId":null}`);
		await expect(bodyOf({ title: "Pay", projectId: null })).resolves.toBe(
			'{"title":"Pay","projectId":null}',
		);

		const unused = answering(reply(200, DETAIL));
		await expect(
			updateTask(unused, null, ORIGIN, BEARER, ID, { projectId: "x" }, DATE),
		).resolves.toStrictEqual(INVALID_INPUT);
		expect(unused).toHaveBeenCalledTimes(0);
	});

	it("REQ-002 deleteTask accepts 204 only", async () => {
		const request = answering(reply(204));

		await expect(
			deleteTask(request, null, ORIGIN, BEARER, ID),
		).resolves.toStrictEqual({ ok: true, value: null });

		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}`,
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("DELETE");
		expect(init).not.toHaveProperty("body");
		expect(init?.headers).toStrictEqual(BEARER_HEADERS);

		await expect(
			deleteTask(answering(reply(200, DETAIL)), null, ORIGIN, BEARER, ID),
		).resolves.toStrictEqual(INVALID);
	});

	it("REQ-003 AC-13 completeTask decodes nextOccurrence", async () => {
		const request = answering(
			reply(200, { ...DONE_TASK, nextOccurrence: NEXT_TASK }),
		);

		const result = await completeTask(
			request,
			null,
			ORIGIN,
			BEARER,
			ID,
			true,
			DATE,
		);

		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}/complete`,
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		expect(init?.headers).toStrictEqual(BEARER_JSON_HEADERS);
		expect(init?.body).toBe('{"date":"2026-11-22"}');
		expect(result).toStrictEqual({
			ok: true,
			value: { task: DONE_VIEW, next: NEXT_VIEW },
		});

		const run = (body: unknown, completed = true) =>
			completeTask(
				answering(reply(200, body)),
				null,
				ORIGIN,
				BEARER,
				ID,
				completed,
				DATE,
			);
		await expect(
			run({ ...DONE_TASK, nextOccurrence: null }),
		).resolves.toStrictEqual({
			ok: true,
			value: { task: DONE_VIEW, next: null },
		});
		await expect(run(DONE_TASK)).resolves.toStrictEqual(INVALID);
		await expect(
			run({ ...DONE_TASK, nextOccurrence: "next" }),
		).resolves.toStrictEqual(INVALID);
		await expect(run({ ...TASK, nextOccurrence: null })).resolves.toStrictEqual(
			INVALID,
		);
		await expect(
			run({ ...DONE_TASK, nextOccurrence: null }, false),
		).resolves.toStrictEqual(INVALID);

		const undo = answering(reply(200, { ...TASK, nextOccurrence: null }));
		await expect(
			completeTask(undo, null, ORIGIN, BEARER, ID, false, DATE),
		).resolves.toStrictEqual({
			ok: true,
			value: { task: TASK_VIEW, next: null },
		});
		expect(undo.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}/uncomplete`,
		);
	});

	it("REQ-002 the id is checked before the URL", async () => {
		for (const id of ["..", "x", `urn:uuid:${ID}`]) {
			for (const [name, call] of CALLS.slice(0, 4)) {
				const request = answering(reply(200, DETAIL));

				await expect(call(request, BEARER, id), name).resolves.toStrictEqual(
					INVALID_INPUT,
				);
				expect(request, name).toHaveBeenCalledTimes(0);
			}
		}
	});

	it("REQ-002 the date is checked before the URL", async () => {
		for (const date of ["2026-13-01", "2026-02-30"]) {
			const dated: readonly [string, (request: Request) => Promise<unknown>][] =
				[
					["getTask", (r) => getTask(r, null, ORIGIN, BEARER, ID, date)],
					[
						"updateTask",
						(r) =>
							updateTask(r, null, ORIGIN, BEARER, ID, { title: "Pay" }, date),
					],
					[
						"completeTask",
						(r) => completeTask(r, null, ORIGIN, BEARER, ID, true, date),
					],
				];
			for (const [name, call] of dated) {
				const request = answering(reply(200, DETAIL));

				await expect(call(request), `${name} ${date}`).resolves.toStrictEqual(
					INVALID_INPUT,
				);
				expect(request, `${name} ${date}`).toHaveBeenCalledTimes(0);
			}
		}
	});

	it("REQ-002 listLabels unwraps {labels:[…]}", async () => {
		const request = answering(
			reply(200, {
				labels: [
					{ ...LABEL, openTasks: 3 },
					{ id: OTHER_ID, name: "home", color: "teal", openTasks: 0 },
				],
			}),
		);

		const result = await listLabels(request, null, ORIGIN, BEARER);

		expect(request.mock.calls[0]?.[0]).toBe("https://tasks.example.com/labels");
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("GET");
		expect(init?.headers).toStrictEqual(BEARER_HEADERS);
		expect(result).toStrictEqual({
			ok: true,
			value: [
				{ ...LABEL, openTasks: 3, tasks: 3 },
				{ id: OTHER_ID, name: "home", color: "green", openTasks: 0, tasks: 0 },
			],
		});

		for (const body of [
			{ labels: {} },
			{ labels: [{ ...LABEL, openTasks: -1 }] },
		]) {
			await expect(
				listLabels(answering(reply(200, body)), null, ORIGIN, BEARER),
			).resolves.toStrictEqual(INVALID);
		}
	});

	it("an M7 label list without tasks decodes with tasks = openTasks", async () => {
		const labelsOf = (row: object) =>
			listLabels(
				answering(reply(200, { labels: [{ ...LABEL, openTasks: 3, ...row }] })),
				null,
				ORIGIN,
				BEARER,
			);

		await expect(labelsOf({})).resolves.toStrictEqual({
			ok: true,
			value: [{ ...LABEL, openTasks: 3, tasks: 3 }],
		});
		await expect(labelsOf({ tasks: 7 })).resolves.toStrictEqual({
			ok: true,
			value: [{ ...LABEL, openTasks: 3, tasks: 7 }],
		});
		await expect(labelsOf({ tasks: -1 })).resolves.toStrictEqual(INVALID);
	});

	it("REQ-002 createLabel accepts 200 and 201", async () => {
		const label = { id: LABEL_ID, name: "errands", color: "amber" };
		for (const status of [200, 201]) {
			const request = answering(reply(status, label));

			await expect(
				createLabel(request, null, ORIGIN, BEARER, "errands"),
			).resolves.toStrictEqual({ ok: true, value: label });

			expect(request.mock.calls[0]?.[0]).toBe(
				"https://tasks.example.com/labels",
			);
			const init = request.mock.calls[0]?.[1];
			expect(init?.method).toBe("POST");
			expect(init?.headers).toStrictEqual(BEARER_JSON_HEADERS);
			expect(init?.body).toBe('{"name":"errands"}');
		}

		const unused = answering(reply(201, label));
		await expect(
			createLabel(unused, null, ORIGIN, BEARER, "a b"),
		).resolves.toStrictEqual(INVALID_INPUT);
		expect(unused).toHaveBeenCalledTimes(0);

		await expect(
			createLabel(
				answering(reply(201, { ...label, name: "other" })),
				null,
				ORIGIN,
				BEARER,
				"errands",
			),
		).resolves.toStrictEqual(INVALID);
		await expect(
			createLabel(
				answering(reply(201, { ...label, name: "Errands" })),
				null,
				ORIGIN,
				BEARER,
				"errands",
			),
		).resolves.toStrictEqual({
			ok: true,
			value: { ...label, name: "Errands" },
		});
	});

	it.each(CALLS)(
		"REQ-002 %s maps statuses of a detail call",
		async (_name, call) => {
			const outcome = (
				status: number,
				body: unknown,
				auth: TasksAuth = COOKIE,
			) => call(answering(reply(status, body)), auth);

			await expect(
				outcome(400, {
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					error: "Bad Request",
					message: "body/title must NOT have fewer than 1 characters",
				}),
			).resolves.toStrictEqual(INVALID_INPUT);
			await expect(outcome(404, { error: "not_found" })).resolves.toStrictEqual(
				{
					ok: false,
					error: "not-found",
				},
			);
			await expect(
				outcome(409, { error: "too_many_labels" }),
			).resolves.toStrictEqual({ ok: false, error: "conflict" });
			await expect(
				outcome(401, { error: "unauthorized" }, BEARER),
			).resolves.toStrictEqual({ ok: false, error: "unauthorized" });
			await expect(
				outcome(403, { error: "csrf_forbidden" }),
			).resolves.toStrictEqual({ ok: false, error: "csrf-forbidden" });
			await expect(
				outcome(403, { error: "https_required" }),
			).resolves.toStrictEqual({ ok: false, error: "https-required" });
			await expect(outcome(500, undefined)).resolves.toStrictEqual(INVALID);
			await expect(call(throwing(), BEARER)).resolves.toStrictEqual({
				ok: false,
				error: "unreachable",
			});
		},
	);

	it("REQ-003 AC-13 a complete reply over 64 KiB with nextOccurrence decodes", async () => {
		// Two descriptions of 30,000 bytes each, a 500-"€" title and 20 labels of
		// 64 characters each carry the reply past 65,536 bytes.
		const labels = Array.from({ length: 20 }, (_, index) => ({
			id: subtaskId(1000 + index),
			name: `${index.toString().padStart(2, "0")}${"x".repeat(62)}`,
			color: "amber",
		}));
		const heavy = {
			...DONE_TASK,
			title: "€".repeat(500),
			description: "€".repeat(10_000),
			labels,
		};
		const next = {
			...NEXT_TASK,
			title: heavy.title,
			description: heavy.description,
			labels,
		};
		const text = JSON.stringify({ ...heavy, nextOccurrence: next });
		// "€" is 3 bytes in UTF-8: its length counts one, so two more each.
		const euros = text.split("€").length - 1;
		expect(text.length + 2 * euros).toBeGreaterThan(65_536);

		await expect(
			completeTask(
				answering(textReply(200, text)),
				null,
				ORIGIN,
				BEARER,
				ID,
				true,
				"2026-11-22",
			),
		).resolves.toStrictEqual({
			ok: true,
			value: {
				task: { ...heavy, ...M8_DEFAULTS },
				next: { ...next, ...M8_DEFAULTS },
			},
		});
	});

	it("REQ-002 a detail reply over 64 KiB decodes", async () => {
		const big = {
			...DETAIL,
			description: "€".repeat(10_000),
			subtaskItems: Array.from({ length: 100 }, (_, index) => ({
				...subtask(index + 1),
				title: "€".repeat(120),
			})),
			subtasks: { done: 0, total: 100 },
		};
		const text = JSON.stringify(big);
		// "€" is 3 bytes in UTF-8: its length counts one, so two more each.
		const euros = text.split("€").length - 1;
		expect(text.length + 2 * euros).toBeGreaterThan(65_536);

		await expect(
			getTask(answering(textReply(200, text)), null, ORIGIN, BEARER, ID, DATE),
		).resolves.toStrictEqual({
			ok: true,
			value: { ...big, ...M8_DEFAULTS, section: null },
		});
	});
});

describe("task detail client bundle", () => {
	it("the task detail client loads no TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(
				import("../src/task-detail-client.js"),
			).resolves.toMatchObject({
				decodeTaskDetail: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
