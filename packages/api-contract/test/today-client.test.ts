import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import { DEVICE_TOKEN_ID_PATTERN } from "../src/credential-patterns.js";
import type { ConnectReply } from "../src/reply.js";
import { TODAY_GROUP_LIMITS } from "../src/tasks.js";
import {
	createTaskBody,
	decodeTask,
	decodeToday,
	fetchToday,
	setTaskCompleted,
	TASK_MAX_REPLY_BYTES,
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

/** The keys decodeTask fills for a task that carries no M7 or M8 key. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};

/** `task` as decodeTask returns it when the server sent no M7 key. */
function withM7<T extends object>(task: T) {
	return { ...task, ...M7_DEFAULTS };
}

const M7_TASK = {
	...TASK,
	description: "Bring the can",
	parentId: null,
	labels: [{ id: OTHER_ID, name: "money", color: "blue" }],
	subtasks: { done: 1, total: 2 },
};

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

/** TODAY as decodeToday returns it: every task carries the four M7 defaults. */
const TODAY_DECODED = {
	...TODAY,
	overdue: { tasks: TODAY.overdue.tasks.map(withM7), count: 1 },
	today: { tasks: TODAY.today.tasks.map(withM7), count: 1 },
	completed: { tasks: TODAY.completed.tasks.map(withM7), count: 1 },
	tomorrow: { tasks: TODAY.tomorrow.tasks.map(withM7), count: 1 },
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

/**
 * The chunks of `{...body, "pad": "aaa…"}` with `padLength` bytes of padding: the JSON's
 * prefix and suffix are encoded once and one 64 KiB chunk of "a" is reused for the padding.
 */
function paddedChunks(body: object, padLength: number): Uint8Array[] {
	const empty = ascii(JSON.stringify({ ...body, pad: "" }));
	// The empty padding ends the JSON with `"pad":""}`: the closing `"}` is the suffix.
	const prefix = empty.subarray(0, empty.byteLength - 2);
	const suffix = empty.subarray(empty.byteLength - 2);
	const full = new Uint8Array(65_536).fill(97);
	const chunks = [prefix];
	let left = padLength;
	for (; left >= full.byteLength; left -= full.byteLength) chunks.push(full);
	if (left > 0) chunks.push(full.subarray(0, left));
	chunks.push(suffix);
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

/** UTF-8 bytes of a string, by code point (independent of the code under test). */
function utf8Bytes(text: string): number {
	let bytes = 0;
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0;
		bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
	}
	return bytes;
}

describe("today decoders", () => {
	it("REQ-010 AC-36 a Today reply with an added top-level field, an added group field and an added task field decodes unchanged", () => {
		const extended = {
			...TODAY,
			serverTime: CREATED_AT,
			today: { tasks: [{ ...TASK, notes: "added" }], count: 1, more: false },
		};

		expect(decodeToday(extended)).toEqual(TODAY_DECODED);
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
		expect(below?.today).toEqual({ tasks: [withM7(TASK)], count: 0 });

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
			tasks: tasks.slice(0, 20).map(withM7),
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
			tasks: tasks.slice(0, 20).map(withM7),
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
			...M7_DEFAULTS,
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
			...M7_DEFAULTS,
		});
	});

	it("decodeTask drops an own __proto__ key", () => {
		const result = decodeTask(
			JSON.parse(
				`{"id":"${ID}","title":"Water the plants","priority":2,"dueDate":null,"dueTime":null,"recurrence":null,"completedAt":null,"createdAt":"${CREATED_AT}","__proto__":{"x":1}}`,
			),
		);

		expect(Object.keys(result ?? {}).sort()).toEqual([
			"completedAt",
			"createdAt",
			"description",
			"dueDate",
			"dueTime",
			"id",
			"labels",
			"parentId",
			"priority",
			"project",
			"recurrence",
			"sectionId",
			"subtasks",
			"title",
		]);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(result && "x" in result).toBe(false);
	});

	it("REQ-010 AC-36 an M7 task with an added key decodes", () => {
		const task = {
			...TASK,
			description: "x",
			parentId: null,
			labels: [{ id: OTHER_ID, name: "money", color: "blue", extra: 1 }],
			subtasks: { done: 1, total: 2, extra: 2 },
			addedLater: true,
		};

		expect(decodeTask(task)).toStrictEqual({
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: CREATED_AT,
			description: "x",
			parentId: null,
			labels: [{ id: OTHER_ID, name: "money", color: "blue" }],
			subtasks: { done: 1, total: 2 },
			project: null,
			sectionId: null,
		});
	});

	it("REQ-010 AC-36 an M6 task decodes with description null, labels [], subtasks {0,0}", () => {
		expect(decodeTask(TASK)).toStrictEqual({
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: CREATED_AT,
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
			project: null,
			sectionId: null,
		});
	});

	it("REQ-010 AC-36 a Today row without description decodes as null", () => {
		const row = {
			...TASK,
			labels: [{ id: OTHER_ID, name: "money", color: "amber" }],
			subtasks: { done: 0, total: 3 },
		};

		const data = decodeToday(withTodayTask(row));

		expect(data?.today.tasks).toStrictEqual([
			{
				...TASK,
				description: null,
				parentId: null,
				labels: [{ id: OTHER_ID, name: "money", color: "amber" }],
				subtasks: { done: 0, total: 3 },
				project: null,
				sectionId: null,
			},
		]);
	});

	it("REQ-010 AC-36 the M6 decodeTask (literal copy) decodes an M7 task", () => {
		// A literal copy of decodeTask as it was before M7: an M6 client keeps working.
		const taskId = new RegExp(DEVICE_TOKEN_ID_PATTERN);
		const calendarDate = /^(\d{4})-(\d{2})-(\d{2})$/;
		const timeOfDay = /^([01]\d|2[0-3]):[0-5]\d$/;
		const dateTime =
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
		const isObject = (value: unknown): value is Record<string, unknown> =>
			typeof value === "object" && value !== null && !Array.isArray(value);
		const isTaskId = (value: unknown): value is string =>
			typeof value === "string" && taskId.test(value);
		const isPriority = (value: unknown): value is 1 | 2 | 3 | 4 =>
			value === 1 || value === 2 || value === 3 || value === 4;
		const isCalendarDate = (value: unknown): value is string => {
			const parts = typeof value === "string" ? calendarDate.exec(value) : null;
			if (parts === null) return false;
			const year = Number(parts[1]);
			const month = Number(parts[2]) - 1;
			const day = Number(parts[3]);
			const date = new Date(0);
			date.setUTCFullYear(year, month, day);
			return (
				year > 0 &&
				date.getUTCFullYear() === year &&
				date.getUTCMonth() === month &&
				date.getUTCDate() === day
			);
		};
		const isDateTime = (value: unknown): value is string =>
			typeof value === "string" &&
			dateTime.test(value) &&
			isCalendarDate(value.slice(0, 10)) &&
			Number.isFinite(Date.parse(value));
		const isTime = (value: unknown): value is string =>
			typeof value === "string" && timeOfDay.test(value);
		function decodeTaskM6(value: unknown) {
			if (!isObject(value)) return null;
			const { id, title, priority, dueDate, completedAt, createdAt } = value;
			const dueTime = value.dueTime ?? null;
			const recurrence = value.recurrence ?? null;
			if (
				!isTaskId(id) ||
				typeof title !== "string" ||
				!isPriority(priority) ||
				!(dueDate === null || isCalendarDate(dueDate)) ||
				!(dueTime === null || isTime(dueTime)) ||
				!(recurrence === null || typeof recurrence === "string") ||
				!(completedAt === null || isDateTime(completedAt)) ||
				!isDateTime(createdAt)
			) {
				return null;
			}
			return {
				id,
				title,
				priority,
				dueDate,
				dueTime,
				recurrence,
				completedAt,
				createdAt,
			};
		}

		expect(decodeTaskM6(M7_TASK)).toStrictEqual({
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

	it("an unknown label colour decodes as green; each of the 4 hues is kept", () => {
		const colourOf = (color: unknown) =>
			decodeTask({ ...TASK, labels: [{ id: OTHER_ID, name: "money", color }] })
				?.labels?.[0]?.color;

		expect(colourOf("teal")).toBe("green");
		expect(colourOf("green")).toBe("green");
		expect(colourOf("blue")).toBe("blue");
		expect(colourOf("amber")).toBe("amber");
		expect(colourOf("violet")).toBe("violet");
	});

	it.each<[string, Record<string, unknown>]>([
		["description 1", { description: 1 }],
		["parentId x", { parentId: "x" }],
		["labels {}", { labels: {} }],
		["labels [1]", { labels: [1] }],
		["a label without id", { labels: [{ name: "money", color: "blue" }] }],
		[
			"a label colour 5",
			{ labels: [{ id: OTHER_ID, name: "money", color: 5 }] },
		],
		["subtasks done -1", { subtasks: { done: -1, total: 0 } }],
		["subtasks x", { subtasks: "x" }],
	])("an ill-typed M7 key refuses the task: %s", (_name, key) => {
		expect(decodeTask(M7_TASK)).not.toBeNull();
		expect(decodeTask({ ...M7_TASK, ...key })).toBeNull();
	});

	it("REQ-010 AC-36 an M7 task decodes with project null and sectionId null", () => {
		const expected = { ...M7_TASK, project: null, sectionId: null };

		expect(decodeTask(M7_TASK)).toStrictEqual(expected);
		expect(
			decodeTask({ ...M7_TASK, project: null, sectionId: null }),
		).toStrictEqual(expected);
	});

	it("an M8 task decodes project {id,name,color}", () => {
		const m8Task = {
			...M7_TASK,
			project: { id: OTHER_ID, name: "Home", color: "blue", added: 1 },
			sectionId: ID,
		};

		const decoded = decodeTask(m8Task);

		expect(decoded?.project).toStrictEqual({
			id: OTHER_ID,
			name: "Home",
			color: "blue",
		});
		expect(decoded?.sectionId).toBe(ID);
		for (const bad of [
			{ project: { id: OTHER_ID, name: "Home", color: "pink" } },
			{ project: { id: "x", name: "Home", color: "blue" } },
			{ project: "Home" },
			{ sectionId: "x" },
		]) {
			expect(decodeTask({ ...m8Task, ...bad })).toBeNull();
		}

		// A literal copy of decodeTask as it was in M7 (458c795): an M7 client keeps working on an M8 task.
		const taskId = new RegExp(DEVICE_TOKEN_ID_PATTERN);
		const calendarDate = /^(\d{4})-(\d{2})-(\d{2})$/;
		const timeOfDay = /^([01]\d|2[0-3]):[0-5]\d$/;
		const dateTime =
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
		const labelHues = ["green", "blue", "amber", "violet"];
		const isObject = (value: unknown): value is Record<string, unknown> =>
			typeof value === "object" && value !== null && !Array.isArray(value);
		const isTaskId = (value: unknown): value is string =>
			typeof value === "string" && taskId.test(value);
		const isPriority = (value: unknown): value is 1 | 2 | 3 | 4 =>
			value === 1 || value === 2 || value === 3 || value === 4;
		const isCalendarDate = (value: unknown): value is string => {
			const parts = typeof value === "string" ? calendarDate.exec(value) : null;
			if (parts === null) return false;
			const year = Number(parts[1]);
			const month = Number(parts[2]) - 1;
			const day = Number(parts[3]);
			const date = new Date(0);
			date.setUTCFullYear(year, month, day);
			return (
				year > 0 &&
				date.getUTCFullYear() === year &&
				date.getUTCMonth() === month &&
				date.getUTCDate() === day
			);
		};
		const isDateTime = (value: unknown): value is string =>
			typeof value === "string" &&
			dateTime.test(value) &&
			isCalendarDate(value.slice(0, 10)) &&
			Number.isFinite(Date.parse(value));
		const isTime = (value: unknown): value is string =>
			typeof value === "string" && timeOfDay.test(value);
		const decodeCountM7 = (value: unknown): number | null => {
			if (typeof value !== "number") return null;
			if (!Number.isSafeInteger(value) || value < 0) return null;
			return value === 0 ? 0 : value;
		};
		const decodeLabelM7 = (value: unknown) => {
			if (!isObject(value)) return null;
			const { id, name, color } = value;
			if (
				!isTaskId(id) ||
				typeof name !== "string" ||
				typeof color !== "string"
			) {
				return null;
			}
			return { id, name, color: labelHues.includes(color) ? color : "green" };
		};
		const decodeLabelsM7 = (value: unknown) => {
			if (!Array.isArray(value)) return null;
			const decoded: { id: string; name: string; color: string }[] = [];
			for (const item of value as unknown[]) {
				const label = decodeLabelM7(item);
				if (label === null) return null;
				decoded.push(label);
			}
			return decoded;
		};
		const decodeSubtaskCountM7 = (value: unknown) => {
			if (!isObject(value)) return null;
			const done = decodeCountM7(value.done);
			const total = decodeCountM7(value.total);
			return done === null || total === null ? null : { done, total };
		};
		function decodeTaskM7(value: unknown) {
			if (!isObject(value)) return null;
			const { id, title, priority, dueDate, completedAt, createdAt } = value;
			const dueTime = value.dueTime ?? null;
			const recurrence = value.recurrence ?? null;
			const description =
				value.description === undefined ? null : value.description;
			const parentId = value.parentId === undefined ? null : value.parentId;
			const labels =
				value.labels === undefined ? [] : decodeLabelsM7(value.labels);
			const subtasks =
				value.subtasks === undefined
					? { done: 0, total: 0 }
					: decodeSubtaskCountM7(value.subtasks);
			if (
				!isTaskId(id) ||
				typeof title !== "string" ||
				!isPriority(priority) ||
				!(dueDate === null || isCalendarDate(dueDate)) ||
				!(dueTime === null || isTime(dueTime)) ||
				!(recurrence === null || typeof recurrence === "string") ||
				!(completedAt === null || isDateTime(completedAt)) ||
				!isDateTime(createdAt) ||
				!(description === null || typeof description === "string") ||
				!(parentId === null || isTaskId(parentId)) ||
				labels === null ||
				subtasks === null
			) {
				return null;
			}
			return {
				id,
				title,
				priority,
				dueDate,
				dueTime,
				recurrence,
				completedAt,
				createdAt,
				description,
				parentId,
				labels,
				subtasks,
			};
		}

		expect(decodeTaskM7(m8Task)).toStrictEqual({
			id: ID,
			title: "Water the plants",
			priority: 2,
			dueDate: DATE,
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: CREATED_AT,
			description: "Bring the can",
			parentId: null,
			labels: [{ id: OTHER_ID, name: "money", color: "blue" }],
			subtasks: { done: 1, total: 2 },
		});
	});

	it("createTaskBody writes projectId only when set", () => {
		expect(createTaskBody({ title: "Pay" })).toBe('{"title":"Pay"}');
		expect(createTaskBody({ title: "Pay", projectId: OTHER_ID })).toBe(
			`{"title":"Pay","projectId":"${OTHER_ID}"}`,
		);
		expect(
			createTaskBody({ title: "Pay", parentId: ID, projectId: OTHER_ID }),
		).toBe(`{"title":"Pay","parentId":"${ID}","projectId":"${OTHER_ID}"}`);
	});

	it("worst-case Today (1,220 tasks as above) is under TODAY_MAX_REPLY_BYTES and decodes", () => {
		const glyph = "\u{1D49C}";
		const stamp = "2026-11-20T09:00:00.000Z";
		const id = (index: number) =>
			`3f2b8c1e-9a4d-4e7b-8c2a-${index.toString(16).padStart(12, "0")}`;
		const worstTask = (index: number) => ({
			id: id(index),
			title: glyph.repeat(500),
			priority: 4,
			dueDate: "2026-11-22",
			dueTime: "23:59",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=31",
			completedAt: stamp,
			createdAt: stamp,
			parentId: null,
			labels: Array.from({ length: 20 }, (_, label) => ({
				id: id(100_000 + label),
				name: glyph.repeat(64),
				color: "violet",
			})),
			subtasks: { done: 100, total: 100 },
			project: { id: id(1), name: glyph.repeat(120), color: "violet" },
			sectionId: id(9),
		});
		const group = (length: number, from: number) => ({
			tasks: Array.from({ length }, (_, index) => worstTask(from + index)),
			count: length,
		});
		const worst = {
			date: "2026-11-22",
			overdue: group(500, 0),
			today: group(500, 1_000),
			completed: group(200, 2_000),
			tomorrow: group(20, 3_000),
			progress: { done: 200, total: 1200, left: 1000 },
		};

		const size = utf8Bytes(JSON.stringify(worst));
		const decoded = decodeToday(worst);

		expect(size).toBeGreaterThan(11_500_000);
		expect(size).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		expect(decoded?.overdue.tasks).toHaveLength(500);
		expect(decoded?.today.tasks).toHaveLength(500);
		expect(decoded?.completed.tasks).toHaveLength(200);
		expect(decoded?.tomorrow.tasks).toHaveLength(20);
		expect(decoded?.today.tasks[0]?.project).toStrictEqual({
			id: id(1),
			name: glyph.repeat(120),
			color: "violet",
		});
	}, 30_000);
});

describe("today requests", () => {
	it("fetchToday: the server's 401 → unauthorized; a 17 MiB reply → invalid-response, a 4 MiB one decodes; bearer sets Authorization, cookie does not", async () => {
		await expect(today(reply(401, { error: "unauthorized" }))).resolves.toEqual(
			{ ok: false, error: "unauthorized" },
		);
		await expect(today(reply(401, { error: "proxy" }))).resolves.toEqual(
			INVALID,
		);

		expect(TODAY_MAX_REPLY_BYTES).toBe(16_777_216);
		await expect(
			today(
				textReply(200, JSON.stringify(TODAY), { "content-length": "17825792" }),
			),
		).resolves.toEqual(INVALID);
		// Valid Today JSON: only its size can reject it.
		await expect(
			today(streamedReply(200, paddedChunks(TODAY, 17_825_792))),
		).resolves.toEqual(INVALID);
		// A valid reply past the default 64 KiB limit is read.
		const medium = JSON.stringify({ ...TODAY, pad: "a".repeat(100_000) });
		await expect(
			today(streamedReply(200, split(ascii(medium), 65_536))),
		).resolves.toEqual({ ok: true, value: TODAY_DECODED });
		await expect(
			today(streamedReply(200, paddedChunks(TODAY, 4_194_304))),
		).resolves.toEqual({ ok: true, value: TODAY_DECODED });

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
		expect(result).toEqual({ ok: true, value: TODAY_DECODED });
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
			expect(result).toEqual({ ok: true, value: withM7(task) });
		}
	});

	it('setTaskCompleted without date sends no body; with date sends exactly {"date":"2026-11-22"}', async () => {
		const without = answering(reply(200, DONE_TASK));
		await setTaskCompleted(without, null, ORIGIN, BEARER, ID, true);
		const withoutInit = without.mock.calls[0]?.[1];
		expect(withoutInit).not.toHaveProperty("body");
		expect(withoutInit?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
		});

		const dated = answering(reply(200, TASK));
		const result = await setTaskCompleted(
			dated,
			null,
			ORIGIN,
			BEARER,
			ID,
			false,
			"2026-11-22",
		);
		expect(dated.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/tasks/${ID}/uncomplete`,
		);
		const init = dated.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		expect(init?.body).toBe('{"date":"2026-11-22"}');
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
			"content-type": "application/json",
		});
		expect(result).toEqual({ ok: true, value: withM7(TASK) });
	});

	it("REQ-003 a complete reply with nextOccurrence and 10,000-character descriptions (over 64 KiB) decodes", async () => {
		expect(TASK_MAX_REPLY_BYTES).toBe(524_288);
		const description = "😀".repeat(10_000);
		// Each emoji is written as the 12 ASCII bytes of its two \u escapes.
		const escaped = "\\ud83d\\ude00".repeat(10_000);
		const body = JSON.stringify({
			...DONE_TASK,
			description: "PLACEHOLDER",
			nextOccurrence: { ...TASK, id: OTHER_ID, description: "PLACEHOLDER" },
		}).replaceAll("PLACEHOLDER", escaped);
		const bytes = ascii(body);
		expect(bytes.byteLength).toBeGreaterThan(65_536);

		const result = await setTaskCompleted(
			answering(streamedReply(200, split(bytes, 65_536))),
			null,
			ORIGIN,
			BEARER,
			ID,
			true,
			DATE,
		);

		expect(result).toEqual({
			ok: true,
			value: { ...withM7(DONE_TASK), description },
		});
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
		).resolves.toEqual({ ok: true, value: withM7(DONE_TASK) });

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
