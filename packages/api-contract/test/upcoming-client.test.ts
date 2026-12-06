import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import type { ConnectReply } from "../src/reply.js";
import { type TasksAuth, TODAY_MAX_REPLY_BYTES } from "../src/today-client.js";
import {
	decodeUpcoming,
	fetchUpcoming,
	UPCOMING_LISTED_LIMIT,
} from "../src/upcoming-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OTHER_ID = "9c8b7a6f-5e1d-4a2c-8b7e-4d9a1e8c2b3f";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const CREATED_AT = "2026-11-20T09:00:00.000Z";
const COMPLETED_AT = "2026-11-24T08:30:00.000Z";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };
const QUERY = { from: "2026-11-23", days: 7 };
const INVALID = { ok: false, error: "invalid-response" };

const DATES = [
	"2026-11-23",
	"2026-11-24",
	"2026-11-25",
	"2026-11-26",
	"2026-11-27",
	"2026-11-28",
	"2026-11-29",
];

/** The keys decodeTask fills for a task that carries no M7 or M8 key. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};

function taskOn(date: string, title: string, id: string = ID) {
	return {
		id,
		title,
		priority: 2,
		dueDate: date,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: CREATED_AT,
	};
}

/** A valid 7-day reply from 2026-11-23: Mon 1 task, Tue 2 tasks, Thu empty, Sun 1 task. */
function validReply() {
	return {
		from: "2026-11-23",
		days: [
			{ date: "2026-11-23", tasks: [taskOn("2026-11-23", "Mon")], count: 1 },
			{
				date: "2026-11-24",
				tasks: [
					taskOn("2026-11-24", "Tue A"),
					taskOn("2026-11-24", "Tue B", OTHER_ID),
				],
				count: 2,
			},
			{ date: "2026-11-25", tasks: [], count: 0 },
			{ date: "2026-11-26", tasks: [], count: 0 },
			{ date: "2026-11-27", tasks: [], count: 0 },
			{ date: "2026-11-28", tasks: [], count: 0 },
			{ date: "2026-11-29", tasks: [taskOn("2026-11-29", "Sun")], count: 1 },
		],
	};
}

const DECODED = {
	from: "2026-11-23",
	days: [
		{
			date: "2026-11-23",
			tasks: [{ ...taskOn("2026-11-23", "Mon"), ...M7_DEFAULTS }],
			count: 1,
		},
		{
			date: "2026-11-24",
			tasks: [
				{ ...taskOn("2026-11-24", "Tue A"), ...M7_DEFAULTS },
				{ ...taskOn("2026-11-24", "Tue B", OTHER_ID), ...M7_DEFAULTS },
			],
			count: 2,
		},
		{ date: "2026-11-25", tasks: [], count: 0 },
		{ date: "2026-11-26", tasks: [], count: 0 },
		{ date: "2026-11-27", tasks: [], count: 0 },
		{ date: "2026-11-28", tasks: [], count: 0 },
		{
			date: "2026-11-29",
			tasks: [{ ...taskOn("2026-11-29", "Sun"), ...M7_DEFAULTS }],
			count: 1,
		},
	],
};

/** `reply` with the day at `index` replaced by `day`. */
function withDay(index: number, day: unknown) {
	const valid = validReply();
	return {
		...valid,
		days: valid.days.map((item, at) => (at === index ? day : item)),
	};
}

/** `reply` with `task` as the only task of the first day. */
function withFirstTask(task: unknown) {
	return withDay(0, { date: "2026-11-23", tasks: [task], count: 1 });
}

function id(index: number): string {
	return `3f2b8c1e-9a4d-4e7b-8c2a-${index.toString(16).padStart(12, "0")}`;
}

/** A reply without a stream: the limited reader takes text(). */
function reply(status: number, body?: unknown): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => (body === undefined ? "" : JSON.stringify(body)),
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

function utf8Encode(text: string): Uint8Array {
	const bytes = new Uint8Array(utf8Bytes(text));
	let at = 0;
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0;
		if (code < 0x80) {
			bytes[at++] = code;
		} else if (code < 0x800) {
			bytes[at++] = 0xc0 | (code >> 6);
			bytes[at++] = 0x80 | (code & 0x3f);
		} else if (code < 0x10000) {
			bytes[at++] = 0xe0 | (code >> 12);
			bytes[at++] = 0x80 | ((code >> 6) & 0x3f);
			bytes[at++] = 0x80 | (code & 0x3f);
		} else {
			bytes[at++] = 0xf0 | (code >> 18);
			bytes[at++] = 0x80 | ((code >> 12) & 0x3f);
			bytes[at++] = 0x80 | ((code >> 6) & 0x3f);
			bytes[at++] = 0x80 | (code & 0x3f);
		}
	}
	return bytes;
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

/** UTF-8 bytes of a string, by code point (independent of the code under test). */
function utf8Bytes(text: string): number {
	let bytes = 0;
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0;
		bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
	}
	return bytes;
}

describe("upcoming decoder", () => {
	it("REQ-004 AC-17 decodes a 7-day reply with an empty day", () => {
		expect(UPCOMING_LISTED_LIMIT).toBe(200);
		expect(decodeUpcoming(validReply(), QUERY)).toStrictEqual(DECODED);
	});

	it("decodes a shorter range from a later day", () => {
		const range = { from: "2026-11-28", days: 2 };

		expect(
			decodeUpcoming(
				{
					from: "2026-11-28",
					days: [
						{ date: "2026-11-28", tasks: [], count: 0 },
						{ date: "2026-11-29", tasks: [], count: 0 },
					],
				},
				range,
			),
		).toStrictEqual({
			from: "2026-11-28",
			days: [
				{ date: "2026-11-28", tasks: [], count: 0 },
				{ date: "2026-11-29", tasks: [], count: 0 },
			],
		});
	});

	it("decodes a count above the listed tasks of a capped day", () => {
		const decoded = decodeUpcoming(
			withDay(2, {
				date: "2026-11-25",
				tasks: [taskOn("2026-11-25", "Wed")],
				count: 250,
			}),
			QUERY,
		);

		expect(decoded?.days[2]).toStrictEqual({
			date: "2026-11-25",
			tasks: [{ ...taskOn("2026-11-25", "Wed"), ...M7_DEFAULTS }],
			count: 250,
		});
	});

	it("REQ-010 AC-36 ignores an added key on the reply, the day and the task", () => {
		const valid = validReply();
		const extended = {
			...valid,
			serverTime: CREATED_AT,
			days: valid.days.map((day) => ({
				...day,
				more: false,
				tasks: day.tasks.map((task) => ({ ...task, addedLater: true })),
			})),
		};

		expect(decodeUpcoming(extended, QUERY)).toStrictEqual(DECODED);
	});

	it.each<[string, unknown]>([
		["a from that differs", { ...validReply(), from: "2026-11-24" }],
		["a missing day", { ...validReply(), days: validReply().days.slice(0, 6) }],
		[
			"an extra day",
			{
				...validReply(),
				days: [
					...validReply().days,
					{ date: "2026-11-30", tasks: [], count: 0 },
				],
			},
		],
		["no days", { ...validReply(), days: [] }],
		[
			"a day out of order",
			{
				...validReply(),
				days: [
					...validReply().days.slice(0, 2),
					validReply().days[3],
					validReply().days[2],
					...validReply().days.slice(4),
				],
			},
		],
		["a repeated day", withDay(3, { date: "2026-11-25", tasks: [], count: 0 })],
		[
			"a day that skips a date",
			withDay(6, { date: "2026-11-30", tasks: [], count: 0 }),
		],
		[
			"201 tasks on a day",
			withDay(2, {
				date: "2026-11-25",
				tasks: Array.from({ length: 201 }, (_, index) =>
					taskOn("2026-11-25", `Task ${index}`, id(index)),
				),
				count: 201,
			}),
		],
		[
			"a count below the listed tasks",
			withDay(1, {
				date: "2026-11-24",
				tasks: validReply().days[1]?.tasks,
				count: 1,
			}),
		],
		[
			"a negative count",
			withDay(2, { date: "2026-11-25", tasks: [], count: -1 }),
		],
		[
			"a fractional count",
			withDay(2, { date: "2026-11-25", tasks: [], count: 1.5 }),
		],
		[
			"tasks not an array",
			withDay(2, { date: "2026-11-25", tasks: {}, count: 0 }),
		],
		["a task due on another day", withFirstTask(taskOn("2026-11-24", "Mon"))],
		[
			"a task without a due date",
			withFirstTask({ ...taskOn("2026-11-23", "Mon"), dueDate: null }),
		],
		[
			"a subtask",
			withFirstTask({ ...taskOn("2026-11-23", "Mon"), parentId: OTHER_ID }),
		],
		[
			"a completed task",
			withFirstTask({
				...taskOn("2026-11-23", "Mon"),
				completedAt: COMPLETED_AT,
			}),
		],
		[
			"a task with priority 5",
			withFirstTask({ ...taskOn("2026-11-23", "Mon"), priority: 5 }),
		],
		[
			"a task with no id",
			withFirstTask({ ...taskOn("2026-11-23", "Mon"), id: undefined }),
		],
		[
			"a day date that is no date",
			withDay(0, { date: "2026-13-01", tasks: [], count: 0 }),
		],
		["a top-level array", [validReply()]],
		["null", null],
	])("refuses %s", (_name, value) => {
		expect(decodeUpcoming(validReply(), QUERY)).not.toBeNull();
		expect(decodeUpcoming(value, QUERY)).toBeNull();
	});

	it("refuses a reply for another query than the one asked", () => {
		expect(
			decodeUpcoming(validReply(), { from: "2026-11-23", days: 6 }),
		).toBeNull();
		expect(
			decodeUpcoming(validReply(), { from: "2026-11-30", days: 7 }),
		).toBeNull();
	});

	it("REQ-004 the worst-case reply (7 × 200 tasks of 10,240 B built from 4-byte names) is under TODAY_MAX_REPLY_BYTES and decodes", async () => {
		const glyph = "\u{1D49C}";
		const stamp = "2026-11-20T09:00:00.000Z";
		const bareTask = (index: number, date: string) => ({
			id: id(index),
			title: glyph.repeat(500),
			priority: 4,
			dueDate: date,
			dueTime: "23:59",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=31",
			completedAt: null,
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
		// Pad every task to exactly 10,240 B with an added key the decoder ignores:
		// `,"pad":""` is 9 bytes, ids and dates are fixed-width, so one length fits all.
		const padLength =
			10_240 - utf8Bytes(JSON.stringify(bareTask(0, "2026-11-23"))) - 9;
		const worstTask = (index: number, date: string) => ({
			...bareTask(index, date),
			pad: "x".repeat(padLength),
		});
		const worst = {
			from: "2026-11-23",
			days: DATES.map((date, day) => ({
				date,
				tasks: Array.from({ length: 200 }, (_, index) =>
					worstTask(day * 1_000 + index, date),
				),
				count: 200,
			})),
		};

		const json = JSON.stringify(worst);
		const size = utf8Bytes(json);
		const decoded = decodeUpcoming(worst, QUERY);

		expect(utf8Bytes(JSON.stringify(worstTask(0, "2026-11-23")))).toBe(10_240);
		expect(utf8Bytes(JSON.stringify(worstTask(6_199, "2026-11-29")))).toBe(
			10_240,
		);
		expect(size).toBeGreaterThan(14_300_000);
		expect(size).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		const fetched = await fetchUpcoming(
			answering(streamedReply(200, split(utf8Encode(json), 65_536))),
			null,
			ORIGIN,
			BEARER,
			QUERY,
		);
		expect(fetched.ok).toBe(true);
		if (fetched.ok) {
			expect(fetched.value.days).toHaveLength(7);
			for (const day of fetched.value.days) {
				expect(day.tasks).toHaveLength(200);
			}
		}
		expect(decoded?.days).toHaveLength(7);
		for (const day of decoded?.days ?? []) {
			expect(day.tasks).toHaveLength(200);
			expect(day.count).toBe(200);
		}
		expect(decoded?.days[6]?.tasks[199]?.id).toBe(id(6_199));
		expect(decoded?.days[6]?.tasks[199]?.dueDate).toBe("2026-11-29");
		expect(decoded?.days[0]?.tasks[0]?.project).toStrictEqual({
			id: id(1),
			name: glyph.repeat(120),
			color: "violet",
		});
	}, 30_000);
});

describe("upcoming request", () => {
	it("fetchUpcoming sends GET /upcoming?from=…&days=… with the bearer header and decodes the reply", async () => {
		const request = answering(reply(200, validReply()));

		const result = await fetchUpcoming(request, null, ORIGIN, BEARER, QUERY);

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe(
			"https://tasks.example.com/upcoming?from=2026-11-23&days=7",
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("GET");
		expect(init?.redirect).toBe("error");
		expect(init).not.toHaveProperty("body");
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(result).toEqual({ ok: true, value: DECODED });
	});

	it("fetchUpcoming with a cookie sends no authorization header and the query given", async () => {
		const request = answering(
			reply(200, {
				from: "2026-11-26",
				days: [{ date: "2026-11-26", tasks: [], count: 0 }],
			}),
		);

		const result = await fetchUpcoming(request, null, ORIGIN, COOKIE, {
			from: "2026-11-26",
			days: 1,
		});

		expect(request.mock.calls[0]?.[0]).toBe(
			"https://tasks.example.com/upcoming?from=2026-11-26&days=1",
		);
		expect(request.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
		});
		expect(result).toEqual({
			ok: true,
			value: {
				from: "2026-11-26",
				days: [{ date: "2026-11-26", tasks: [], count: 0 }],
			},
		});
	});

	it("fetchUpcoming maps 401 to unauthorized, 400 and an undecodable 200 to invalid-response, no reply to unreachable", async () => {
		const call = (response: ConnectReply) =>
			fetchUpcoming(answering(response), null, ORIGIN, BEARER, QUERY);

		await expect(call(reply(401, { error: "unauthorized" }))).resolves.toEqual({
			ok: false,
			error: "unauthorized",
		});
		await expect(call(reply(400, { error: "invalid_query" }))).resolves.toEqual(
			INVALID,
		);
		await expect(
			call(reply(200, { ...validReply(), from: "2026-11-24" })),
		).resolves.toEqual(INVALID);
		await expect(
			call({ ...reply(200), text: async () => "not json" }),
		).resolves.toEqual(INVALID);

		const thrown = vi.fn<RequestFn<null>>();
		thrown.mockRejectedValue(new Error("connection refused"));
		await expect(
			fetchUpcoming(thrown, null, ORIGIN, BEARER, QUERY),
		).resolves.toEqual({ ok: false, error: "unreachable" });
	});
});
