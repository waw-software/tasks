import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import type { ConnectReply } from "../src/reply.js";
import { TODAY_GROUP_LIMITS } from "../src/tasks.js";
import {
	decodeTask,
	decodeToday,
	fetchToday,
	setTaskCompleted,
	type TasksAuth,
	TODAY_LISTED_LIMITS,
	TODAY_MAX_REPLY_BYTES,
} from "../src/today-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OTHER_ID = "9c8b7a6f-5e1d-4a2c-8b7e-4d9a1e8c2b3f";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const DATE = "2026-11-29";
const CREATED_AT = "2026-11-28T09:00:00.000Z";
const COMPLETED_AT = "2026-11-29T08:30:00.000Z";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };
const QUERY = { date: DATE, tz: "Europe/Kyiv" };

const TASK = {
	id: ID,
	title: "Water the plants",
	priority: 2,
	dueDate: DATE,
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: CREATED_AT,
};

const DONE_TASK = { ...TASK, completedAt: COMPLETED_AT };

const TODAY = {
	date: DATE,
	overdue: {
		tasks: [{ ...TASK, priority: 1, dueDate: "2026-11-27" }],
		count: 1,
	},
	today: { tasks: [TASK], count: 1 },
	completed: { tasks: [DONE_TASK], count: 1 },
	tomorrow: {
		tasks: [{ ...TASK, priority: 4, dueDate: "2026-11-30" }],
		count: 1,
	},
	progress: { done: 1, total: 3, left: 2 },
};

/** A reply without a stream: the limited reader takes text(). */
function reply(status: number, body?: unknown): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => (body === undefined ? "" : JSON.stringify(body)),
	};
}

function textReply(
	status: number,
	text: string,
	headers: Record<string, string> = {},
): ConnectReply {
	return {
		status,
		headers: { get: (name) => headers[name.toLowerCase()] ?? null },
		text: async () => text,
	};
}

/** A reply with a stream and no Content-Length. */
function streamedReply(status: number, chunks: Uint8Array[]): ConnectReply {
	let next = 0;
	return {
		...reply(status),
		body: {
			getReader: () => ({
				read: async () => {
					const value = chunks[next];
					next += 1;
					return value === undefined ? { done: true } : { done: false, value };
				},
				cancel: async () => {},
				releaseLock: () => {},
			}),
		},
	};
}

function ascii(text: string): Uint8Array {
	return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

function split(bytes: Uint8Array, size: number): Uint8Array[] {
	const chunks: Uint8Array[] = [];
	for (let at = 0; at < bytes.byteLength; at += size) {
		chunks.push(bytes.subarray(at, at + size));
	}
	return chunks;
}

function answering(response: ConnectReply) {
	const request = vi.fn<RequestFn<null>>();
	request.mockResolvedValue(response);
	return request;
}

function today(response: ConnectReply, auth: TasksAuth = BEARER) {
	return fetchToday(answering(response), null, ORIGIN, auth, QUERY);
}

function complete(response: ConnectReply, completed: boolean, id: string = ID) {
	return setTaskCompleted(
		answering(response),
		null,
		ORIGIN,
		BEARER,
		id,
		completed,
	);
}

/** TODAY with `task` as the first task of the today group. */
function withTodayTask(task: unknown) {
	return { ...TODAY, today: { tasks: [task], count: 1 } };
}

/** `length` valid tasks, told apart by their titles. */
function manyTasks(length: number) {
	return Array.from({ length }, (_, index) => ({
		...TASK,
		title: `Task ${index}`,
	}));
}

const INVALID = { ok: false, error: "invalid-response" };

describe("today decoders", () => {
	it("REQ-010 AC-36 a Today reply with an added top-level field, an added group field and an added task field decodes unchanged", () => {
		const extended = {
			...TODAY,
			serverTime: CREATED_AT,
			today: { tasks: [{ ...TASK, notes: "added" }], count: 1, more: false },
		};

		expect(decodeToday(extended)).toEqual(TODAY);
	});

	it.each<[string, unknown]>([
		["priority 5", { ...TASK, priority: 5 }],
		["priority 0", { ...TASK, priority: 0 }],
		["priority 1.5", { ...TASK, priority: 1.5 }],
		['priority "1"', { ...TASK, priority: "1" }],
		["no id", { ...TASK, id: undefined }],
		["a urn:uuid: id", { ...TASK, id: `urn:uuid:${ID}` }],
		["an id that is no uuid", { ...TASK, id: "not-a-uuid" }],
		["title 1", { ...TASK, title: 1 }],
		["dueDate 2026-02-30", { ...TASK, dueDate: "2026-02-30" }],
		["dueDate 2026-1-1", { ...TASK, dueDate: "2026-1-1" }],
		["dueDate in year 0000", { ...TASK, dueDate: "0000-01-01" }],
		["createdAt yesterday", { ...TASK, createdAt: "yesterday" }],
		["completedAt 5", { ...TASK, completedAt: 5 }],
		[
			"createdAt 2026-02-30T09:00:00.000Z",
			{ ...TASK, createdAt: "2026-02-30T09:00:00.000Z" },
		],
		[
			"completedAt 2026-02-30T09:00:00.000Z",
			{ ...TASK, completedAt: "2026-02-30T09:00:00.000Z" },
		],
		[
			"createdAt 2026-11-28T25:00:00.000Z",
			{ ...TASK, createdAt: "2026-11-28T25:00:00.000Z" },
		],
		["dueTime 9:00", { ...TASK, dueTime: "9:00" }],
		["dueTime 24:00", { ...TASK, dueTime: "24:00" }],
		["dueTime 900", { ...TASK, dueTime: 900 }],
		["recurrence 1", { ...TASK, recurrence: 1 }],
	])(
		"a task with priority 5 or no id rejects the reply (%s)",
		(_name, task) => {
			expect(decodeToday(withTodayTask(TASK))).not.toBeNull();
			expect(decodeToday(withTodayTask(task))).toBeNull();
		},
	);

	it.each<[string, unknown]>([
		["count -1", { ...TODAY, today: { tasks: [], count: -1 } }],
		["count 1e308", { ...TODAY, today: { tasks: [], count: 1e308 } }],
		[
			"count 2 ** 53 + 1",
			{ ...TODAY, today: { tasks: [], count: 2 ** 53 + 1 } },
		],
		["count 1.5", { ...TODAY, today: { tasks: [], count: 1.5 } }],
		['count "2"', { ...TODAY, today: { tasks: [], count: "2" } }],
		["tasks not an array", { ...TODAY, today: { tasks: {}, count: 0 } }],
		["no tomorrow group", { ...TODAY, tomorrow: undefined }],
		["date 2026-13-01", { ...TODAY, date: "2026-13-01" }],
		[
			"a total that is not done + left",
			{ ...TODAY, progress: { done: 1, total: 4, left: 2 } },
		],
		[
			'progress.done "2"',
			{ ...TODAY, progress: { done: "2", total: 4, left: 2 } },
		],
		["a top-level array", [TODAY]],
		["null", null],
	])("decodeToday rejects a wrong group or progress (%s)", (_name, value) => {
		expect(decodeToday(value)).toBeNull();
	});

	it("decodeToday accepts a count below the listed length and keeps -0 as 0", () => {
		const below = decodeToday({
			...TODAY,
			today: { tasks: [TASK], count: 0 },
		});
		expect(below?.today).toEqual({ tasks: [TASK], count: 0 });

		const negativeZero = decodeToday({
			...TODAY,
			today: { tasks: [], count: -0 },
		});
		expect(Object.is(negativeZero?.today.count, 0)).toBe(true);
	});

	it("decodeToday lists at most TODAY_LISTED_LIMITS per group and keeps the count", () => {
		const tasks = manyTasks(25);
		const decoded = decodeToday({
			...TODAY,
			tomorrow: { tasks, count: 25 },
		});
		expect(decoded?.tomorrow).toEqual({
			tasks: tasks.slice(0, 20),
			count: 25,
		});

		const unread = decodeToday({
			...TODAY,
			tomorrow: {
				tasks: tasks.map((task, index) =>
					index === 21 ? { ...task, priority: 5 } : task,
				),
				count: 25,
			},
		});
		expect(unread?.tomorrow).toEqual({
			tasks: tasks.slice(0, 20),
			count: 25,
		});
	});

	it("TODAY_LISTED_LIMITS equals the server's TODAY_GROUP_LIMITS", () => {
		expect(TODAY_LISTED_LIMITS).toEqual(TODAY_GROUP_LIMITS);
	});

	it("REQ-010 AC-36 an M5 task without dueTime or recurrence decodes with null", () => {
		const m5Task = {
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			completedAt: null,
			createdAt: CREATED_AT,
		};

		expect(decodeTask(m5Task)).toStrictEqual({
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: CREATED_AT,
		});
	});

	it("decodeTask keeps dueTime and recurrence", () => {
		const task = {
			...TASK,
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		};

		expect(decodeTask(task)).toStrictEqual({
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			completedAt: null,
			createdAt: CREATED_AT,
		});
	});

	it("decodeTask drops an own __proto__ key", () => {
		const result = decodeTask(
			JSON.parse(
				`{"id":"${ID}","title":"Water the plants","priority":2,"dueDate":null,"dueTime":null,"recurrence":null,"completedAt":null,"createdAt":"${CREATED_AT}","__proto__":{"x":1}}`,
			),
		);

		expect(Object.keys(result ?? {})).toEqual([
			"id",
			"title",
			"priority",
			"dueDate",
			"dueTime",
			"recurrence",
			"completedAt",
			"createdAt",
		]);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(result && "x" in result).toBe(false);
	});
});

describe("today requests", () => {
	it("fetchToday: the server's 401 → unauthorized; a 3.5 MiB reply → invalid-response; bearer sets Authorization, cookie does not", async () => {
		await expect(today(reply(401, { error: "unauthorized" }))).resolves.toEqual(
			{ ok: false, error: "unauthorized" },
		);
		await expect(today(reply(401, { error: "proxy" }))).resolves.toEqual(
			INVALID,
		);

		expect(TODAY_MAX_REPLY_BYTES).toBe(3_145_728);
		await expect(
			today(
				textReply(200, JSON.stringify(TODAY), { "content-length": "3670016" }),
			),
		).resolves.toEqual(INVALID);
		// Valid Today JSON: only its size can reject it.
		const large = JSON.stringify({ ...TODAY, pad: "a".repeat(3_670_016) });
		await expect(
			today(streamedReply(200, split(ascii(large), 65_536))),
		).resolves.toEqual(INVALID);
		// A valid reply past the default 64 KiB limit is read.
		const medium = JSON.stringify({ ...TODAY, pad: "a".repeat(100_000) });
		await expect(
			today(streamedReply(200, split(ascii(medium), 65_536))),
		).resolves.toEqual({ ok: true, value: TODAY });

		const bearer = answering(reply(200, TODAY));
		await fetchToday(bearer, null, ORIGIN, BEARER, QUERY);
		expect(bearer.mock.calls[0]?.[1].headers).toEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		const cookie = answering(reply(200, TODAY));
		await fetchToday(cookie, null, ORIGIN, COOKIE, QUERY);
		expect(cookie.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
		});
	});

	it("fetchToday requests GET /today with the encoded date and tz and decodes the reply", async () => {
		const request = answering(reply(200, { ...TODAY, added: true }));

		const result = await fetchToday(request, null, ORIGIN, BEARER, {
			date: DATE,
			tz: "Etc/GMT+3",
		});

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe(
			"https://tasks.example.com/today?date=2026-11-29&tz=Etc%2FGMT%2B3",
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("GET");
		expect(init?.redirect).toBe("error");
		expect(init).not.toHaveProperty("body");
		expect(result).toEqual({ ok: true, value: TODAY });
	});

	it("fetchToday: another day's reply, malformed JSON or a thrown request", async () => {
		await expect(
			today(reply(200, { ...TODAY, date: "2026-11-28" })),
		).resolves.toEqual(INVALID);
		await expect(today(textReply(200, "not json"))).resolves.toEqual(INVALID);

		const thrown = vi.fn<RequestFn<null>>();
		thrown.mockRejectedValue(new Error("connection refused"));
		await expect(
			fetchToday(thrown, null, ORIGIN, BEARER, QUERY),
		).resolves.toEqual({ ok: false, error: "unreachable" });

		await expect(
			today(reply(403, { error: "csrf_forbidden" }), COOKIE),
		).resolves.toEqual({ ok: false, error: "csrf-forbidden" });
		await expect(
			today(reply(403, { error: "https_required" }), COOKIE),
		).resolves.toEqual({ ok: false, error: "https-required" });
	});

	it("REQ-004 setTaskCompleted posts complete or uncomplete without a body and returns the task", async () => {
		for (const [completed, action, task] of [
			[true, "complete", DONE_TASK],
			[false, "uncomplete", TASK],
		] as const) {
			const request = answering(reply(200, task));

			const result = await setTaskCompleted(
				request,
				null,
				ORIGIN,
				BEARER,
				ID,
				completed,
			);

			expect(request).toHaveBeenCalledTimes(1);
			expect(request.mock.calls[0]?.[0]).toBe(
				`https://tasks.example.com/tasks/${ID}/${action}`,
			);
			const init = request.mock.calls[0]?.[1];
			expect(init?.method).toBe("POST");
			expect(init).not.toHaveProperty("body");
			expect(init?.headers).toStrictEqual({
				accept: "application/json",
				authorization: `Bearer ${TOKEN}`,
			});
			expect(result).toEqual({ ok: true, value: task });
		}
	});

	it("REQ-004 setTaskCompleted: 404, a mismatched task and a non-uuid id", async () => {
		await expect(
			complete(reply(404, { error: "not_found" }), true),
		).resolves.toEqual(INVALID);
		await expect(
			complete(reply(200, { ...DONE_TASK, id: OTHER_ID }), true),
		).resolves.toEqual(INVALID);
		await expect(complete(reply(200, TASK), true)).resolves.toEqual(INVALID);
		await expect(complete(reply(200, DONE_TASK), false)).resolves.toEqual(
			INVALID,
		);
		await expect(
			complete(reply(200, DONE_TASK), true, ID.toUpperCase()),
		).resolves.toEqual({ ok: true, value: DONE_TASK });

		const unused = answering(reply(200, DONE_TASK));
		await expect(
			setTaskCompleted(unused, null, ORIGIN, BEARER, "..", true),
		).resolves.toEqual(INVALID);
		expect(unused).toHaveBeenCalledTimes(0);

		await expect(
			complete(reply(401, { error: "unauthorized" }), true),
		).resolves.toEqual({ ok: false, error: "unauthorized" });

		// A cookie write is where the server answers 403.
		for (const [body, error] of [
			[{ error: "csrf_forbidden" }, "csrf-forbidden"],
			[{ error: "https_required" }, "https-required"],
			[undefined, "csrf-forbidden"],
		] as const) {
			await expect(
				setTaskCompleted(
					answering(reply(403, body)),
					null,
					ORIGIN,
					COOKIE,
					ID,
					true,
				),
			).resolves.toEqual({ ok: false, error });
		}
	});
});

describe("today client bundle", () => {
	it("the today client loads no TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(import("../src/today-client.js")).resolves.toMatchObject({
				decodeToday: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
