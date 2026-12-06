import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import {
	createFilter,
	decodeFilter,
	decodeFilterList,
	decodeFilterTasks,
	decodeSearch,
	getFilterTasks,
	listFilters,
	searchTasks,
	updateFilter,
} from "../src/filters-client.js";
import { LIST_MAX_REPLY_BYTES } from "../src/projects-client.js";
import type { ConnectReply } from "../src/reply.js";
import { type TasksAuth, TODAY_MAX_REPLY_BYTES } from "../src/today-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OTHER_ID = "9c8b7a6f-5e1d-4a2c-8b7e-4d9a1e8c2b3f";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const CREATED_AT = "2026-11-20T09:00:00.000Z";
const COMPLETED_AT = "2026-11-24T08:30:00.000Z";
const DATE = "2026-11-29";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };
const INVALID = { ok: false, error: "invalid-response" };
const INVALID_INPUT = { ok: false, error: "invalid-input" };

/** The keys decodeTask fills for a task that carries no M7 or M8 key. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};

function id(index: number): string {
	return `3f2b8c1e-9a4d-4e7b-8c2a-${index.toString(16).padStart(12, "0")}`;
}

function openTask(title: string, taskId: string = ID) {
	return {
		id: taskId,
		title,
		priority: 2,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: CREATED_AT,
	};
}

function doneTask(title: string, taskId: string = OTHER_ID) {
	return { ...openTask(title, taskId), completedAt: COMPLETED_AT };
}

/** A valid non-preview search reply: 2 open of 5, 1 completed of 1. */
function validSearch() {
	return {
		open: {
			tasks: [openTask("Rent"), openTask("Rent flat", OTHER_ID)],
			count: 5,
		},
		completed: { tasks: [doneTask("Rent paid", id(3))], count: 1 },
	};
}

const DECODED_SEARCH = {
	open: {
		tasks: [
			{ ...openTask("Rent"), ...M7_DEFAULTS },
			{ ...openTask("Rent flat", OTHER_ID), ...M7_DEFAULTS },
		],
		count: 5,
	},
	completed: {
		tasks: [{ ...doneTask("Rent paid", id(3)), ...M7_DEFAULTS }],
		count: 1,
	},
};

function tasksOf(count: number, make: (index: number) => unknown): unknown[] {
	return Array.from({ length: count }, (_, index) => make(index));
}

/** A valid filter reply that sets a project ref and a label ref. */
function filterReply(extra: Record<string, unknown> = {}) {
	return {
		id: ID,
		name: "Money",
		conditions: { label: ID },
		createdAt: CREATED_AT,
		project: null,
		label: { state: "live", id: ID, name: "money", color: "violet" },
		...extra,
	};
}

const DECODED_FILTER = {
	id: ID,
	name: "Money",
	conditions: { label: ID },
	unknownKeys: [],
	createdAt: CREATED_AT,
	project: null,
	label: { state: "live", id: ID, name: "money", color: "violet" },
};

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

const QUERY = { conditions: { text: "rent" }, date: DATE };

describe("search decoder", () => {
	it("REQ-004 AC-19 decodes a search reply with open and completed", async () => {
		expect(decodeSearch(validSearch(), false)).toStrictEqual(DECODED_SEARCH);
		const result = await searchTasks(
			answering(reply(200, validSearch())),
			null,
			ORIGIN,
			BEARER,
			QUERY,
		);
		expect(result).toEqual({ ok: true, value: DECODED_SEARCH });
		expect(
			decodeSearch(
				{ open: { tasks: [openTask("Rent")], count: 1 }, completed: null },
				true,
			),
		).toStrictEqual({
			open: { tasks: [{ ...openTask("Rent"), ...M7_DEFAULTS }], count: 1 },
			completed: null,
		});
	});

	it.each<[string, unknown, boolean]>([
		[
			"501 open tasks",
			{
				open: { tasks: tasksOf(501, (n) => openTask("T", id(n))), count: 501 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"201 completed tasks",
			{
				open: { tasks: [], count: 0 },
				completed: {
					tasks: tasksOf(201, (n) => doneTask("T", id(n))),
					count: 201,
				},
			},
			false,
		],
		[
			"4 preview tasks",
			{
				open: { tasks: tasksOf(4, (n) => openTask("T", id(n))), count: 4 },
				completed: null,
			},
			true,
		],
		[
			"a preview whose completed is an empty group",
			{
				open: { tasks: [openTask("Rent")], count: 1 },
				completed: { tasks: [], count: 0 },
			},
			true,
		],
		[
			"a non-preview with completed null",
			{ open: { tasks: [openTask("Rent")], count: 1 }, completed: null },
			false,
		],
		[
			"count 1 with 2 listed",
			{
				open: { tasks: [openTask("A"), openTask("B", OTHER_ID)], count: 1 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"a subtask in open",
			{
				open: { tasks: [{ ...openTask("A"), parentId: OTHER_ID }], count: 1 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"a completed task in open",
			{
				open: { tasks: [doneTask("A", ID)], count: 1 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"an open task in completed",
			{
				open: { tasks: [], count: 0 },
				completed: { tasks: [openTask("A")], count: 1 },
			},
			false,
		],
		[
			"a count of -1",
			{
				open: { tasks: [], count: -1 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"a count of 1.5",
			{
				open: { tasks: [], count: 1.5 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		[
			"tasks not an array",
			{
				open: { tasks: {}, count: 0 },
				completed: { tasks: [], count: 0 },
			},
			false,
		],
		["null", null, false],
		["an array", [validSearch()], false],
	])("refuses %s", (_name, value, preview) => {
		expect(decodeSearch(validSearch(), false)).not.toBeNull();
		expect(decodeSearch(value, preview)).toBeNull();
	});
});

describe("filter decoder", () => {
	it("REQ-010 AC-36 ignores added keys and puts an added condition key in unknownKeys", () => {
		const filter = {
			id: ID,
			name: "Money",
			conditions: { text: "rent", colour: "red" },
			createdAt: CREATED_AT,
			project: null,
			label: null,
			extra: true,
		};

		expect(decodeFilter(filter)).toStrictEqual({
			id: ID,
			name: "Money",
			conditions: { text: "rent" },
			unknownKeys: ["colour"],
			createdAt: CREATED_AT,
			project: null,
			label: null,
		});
		expect(decodeFilter({ ...filter, conditions: { priority: 9 } })).toBeNull();
		expect(decodeFilter({ ...filter, conditions: [] })).toBeNull();
	});

	it("REQ-010 AC-36 a filter list with a known condition key of a value this client does not know decodes and puts the key in unknownKeys", () => {
		const a = { ...filterReply({ id: id(1), name: "A" }), count: 2 };
		const b = {
			...filterReply({
				id: id(2),
				name: "B",
				conditions: { text: "rent", due: "next-7-days" },
				label: null,
			}),
			count: 0,
		};
		const c = { ...filterReply({ id: id(3), name: "C" }), count: 7 };

		const decoded = decodeFilterList({ filters: [a, b, c] });

		expect(decoded).toHaveLength(3);
		expect(decoded?.[0]).toStrictEqual({
			...DECODED_FILTER,
			id: id(1),
			name: "A",
			count: 2,
		});
		expect(decoded?.[1]).toStrictEqual({
			id: id(2),
			name: "B",
			conditions: { text: "rent" },
			unknownKeys: ["due"],
			createdAt: CREATED_AT,
			project: null,
			label: null,
			count: 0,
		});
		expect(decoded?.[2]).toStrictEqual({
			...DECODED_FILTER,
			id: id(3),
			name: "C",
			count: 7,
		});
	});

	it("REQ-010 AC-36 a filter tasks reply whose filter has a value this client does not know decodes", () => {
		expect(
			decodeFilterTasks({
				filter: filterReply({
					conditions: { priority: "p9" },
					project: null,
					label: null,
				}),
				open: validSearch().open,
				completed: validSearch().completed,
			}),
		).toStrictEqual({
			filter: {
				...DECODED_FILTER,
				conditions: {},
				unknownKeys: ["priority"],
				label: null,
			},
			open: DECODED_SEARCH.open,
			completed: DECODED_SEARCH.completed,
		});
	});

	it.each<[string, string]>([
		["text", "   "],
		["text", "a".repeat(201)],
		["project", "someday"],
		["label", "money"],
		["priority", "p2"],
		["due", "next-7-days"],
	])(
		"REQ-010 AC-36 an unknown string value of %s goes to unknownKeys",
		(key, value) => {
			expect(
				decodeFilter(
					filterReply({
						conditions: { [key]: value },
						project: null,
						label: null,
					}),
				),
			).toStrictEqual({
				id: ID,
				name: "Money",
				conditions: {},
				unknownKeys: [key],
				createdAt: CREATED_AT,
				project: null,
				label: null,
			});
		},
	);

	it.each<[string, string, unknown]>([
		["text 5", "text", 5],
		["project null", "project", null],
		["project an array", "project", ["inbox"]],
		["label 7", "label", 7],
		["priority 1", "priority", 1],
		["due true", "due", true],
	])(
		"REQ-010 AC-36 a known condition key of the wrong JSON type is refused: %s",
		(_name, key, value) => {
			const bad = filterReply({
				conditions: { [key]: value },
				project: null,
				label: null,
			});

			expect(decodeFilter(bad)).toBeNull();
			expect(
				decodeFilterList({
					filters: [
						{ ...filterReply(), count: 1 },
						{ ...bad, count: 2 },
					],
				}),
			).toBeNull();
		},
	);

	it("REQ-010 AC-36 unknownKeys keep the reply's key order", () => {
		const keysOf = (conditions: Record<string, unknown>) =>
			decodeFilter(filterReply({ conditions, project: null, label: null }))
				?.unknownKeys;

		expect(keysOf({ colour: "red", due: "next-7-days" })).toStrictEqual([
			"colour",
			"due",
		]);
		expect(keysOf({ due: "next-7-days", colour: "red" })).toStrictEqual([
			"due",
			"colour",
		]);
	});

	it("REQ-010 AC-36 an unknown project value keeps a well-formed ref and refuses a malformed one", () => {
		const live = { state: "live", id: ID, name: "Home", color: "red" };
		const withProject = (project: unknown) =>
			decodeFilter(
				filterReply({
					conditions: { project: "someday" },
					project,
					label: null,
				}),
			);

		expect(withProject(live)).toStrictEqual({
			...DECODED_FILTER,
			conditions: {},
			unknownKeys: ["project"],
			project: live,
			label: null,
		});
		expect(withProject({ state: "live", id: "x" })).toBeNull();

		const liveLabel = {
			state: "live",
			id: ID,
			name: "money",
			color: "violet",
		};
		const withLabel = (label: unknown) =>
			decodeFilter(
				filterReply({
					conditions: { label: "money" },
					project: null,
					label,
				}),
			);

		expect(withLabel(liveLabel)).toStrictEqual({
			...DECODED_FILTER,
			conditions: {},
			unknownKeys: ["label"],
			label: liveLabel,
		});
		expect(withLabel({ state: "live", id: "x" })).toBeNull();
	});

	it("decodes refs live, archived, deleted", () => {
		const withProject = (project: unknown, conditionProject: unknown = ID) =>
			decodeFilter(
				filterReply({
					conditions: { project: conditionProject },
					project,
					label: null,
				}),
			);
		const withLabel = (label: unknown, conditionLabel: unknown = OTHER_ID) =>
			decodeFilter(
				filterReply({
					conditions: { label: conditionLabel },
					project: null,
					label,
				}),
			);

		expect(
			withProject({ state: "live", id: ID, name: "Home", color: "red" })
				?.project,
		).toStrictEqual({ state: "live", id: ID, name: "Home", color: "red" });
		expect(
			withProject({ state: "archived", id: ID, name: "Old", color: "blue" })
				?.project,
		).toStrictEqual({ state: "archived", id: ID, name: "Old", color: "blue" });
		expect(withProject({ state: "deleted", id: ID })?.project).toStrictEqual({
			state: "deleted",
			id: ID,
		});
		expect(
			withLabel({
				state: "live",
				id: OTHER_ID,
				name: "money",
				color: "violet",
			})?.label,
		).toStrictEqual({
			state: "live",
			id: OTHER_ID,
			name: "money",
			color: "violet",
		});
		expect(withLabel({ state: "deleted", id: OTHER_ID })?.label).toStrictEqual({
			state: "deleted",
			id: OTHER_ID,
		});
		expect(
			withLabel({
				state: "live",
				id: OTHER_ID,
				name: "money",
				color: "pink",
			})?.label,
		).toStrictEqual({
			state: "live",
			id: OTHER_ID,
			name: "money",
			color: "green",
		});

		const liveProject = { state: "live", id: ID, name: "Home", color: "red" };
		const liveLabel = {
			state: "live",
			id: OTHER_ID,
			name: "money",
			color: "violet",
		};
		expect(withProject(liveProject)).not.toBeNull();
		expect(withLabel(liveLabel)).not.toBeNull();
		expect(withProject({ ...liveProject, state: "gone" })).toBeNull();
		expect(withProject({ ...liveProject, color: "pink" })).toBeNull();
		expect(withProject(liveProject, "inbox")).toBeNull();
		expect(
			decodeFilter(
				filterReply({ conditions: { text: "a" }, project: liveProject }),
			),
		).toBeNull();
		expect(withProject(null)).toBeNull();
		expect(withProject({ ...liveProject, id: OTHER_ID })).toBeNull();
		expect(withLabel({ ...liveLabel, state: "gone" })).toBeNull();
		expect(
			decodeFilter(
				filterReply({
					conditions: { text: "a" },
					project: null,
					label: liveLabel,
				}),
			),
		).toBeNull();
		expect(withLabel(null)).toBeNull();
		expect(withLabel({ ...liveLabel, id: ID })).toBeNull();
	});

	it("decodeFilterList refuses 201 filters and decodes 200", () => {
		const summary = (index: number) => ({
			...filterReply({ id: id(index) }),
			count: index,
		});
		const list = (length: number) => ({
			filters: tasksOf(length, summary),
		});

		const decoded = decodeFilterList(list(200));

		expect(decoded).toHaveLength(200);
		expect(decoded?.[0]).toStrictEqual({
			...DECODED_FILTER,
			id: id(0),
			count: 0,
		});
		expect(decoded?.[199]?.count).toBe(199);
		expect(decodeFilterList(list(201))).toBeNull();
		expect(
			decodeFilterList({ filters: [{ ...summary(1), count: -1 }] }),
		).toBeNull();
	});

	it("decodes a filter with open and completed tasks", () => {
		expect(
			decodeFilterTasks({
				filter: filterReply(),
				open: validSearch().open,
				completed: validSearch().completed,
			}),
		).toStrictEqual({
			filter: DECODED_FILTER,
			open: DECODED_SEARCH.open,
			completed: DECODED_SEARCH.completed,
		});
	});

	const validFilterTasks = () => ({
		filter: filterReply(),
		open: validSearch().open,
		completed: validSearch().completed,
	});

	it.each<[string, unknown]>([
		[
			"501 open tasks",
			{
				...validFilterTasks(),
				open: { tasks: tasksOf(501, (n) => openTask("T", id(n))), count: 501 },
			},
		],
		[
			"201 completed tasks",
			{
				...validFilterTasks(),
				completed: {
					tasks: tasksOf(201, (n) => doneTask("T", id(n))),
					count: 201,
				},
			},
		],
		[
			"a count below the listed open tasks",
			{
				...validFilterTasks(),
				open: { tasks: [openTask("A"), openTask("B", OTHER_ID)], count: 1 },
			},
		],
		[
			"a subtask in open",
			{
				...validFilterTasks(),
				open: { tasks: [{ ...openTask("A"), parentId: OTHER_ID }], count: 1 },
			},
		],
		[
			"a completed task in open",
			{
				...validFilterTasks(),
				open: { tasks: [doneTask("A", ID)], count: 1 },
			},
		],
		[
			"an open task in completed",
			{
				...validFilterTasks(),
				completed: { tasks: [openTask("A")], count: 1 },
			},
		],
		["completed null", { ...validFilterTasks(), completed: null }],
		[
			"a filter with a bad condition value",
			{
				...validFilterTasks(),
				filter: filterReply({ conditions: { priority: "p9" } }),
			},
		],
		[
			"a missing filter",
			{
				open: validSearch().open,
				completed: validSearch().completed,
			},
		],
	])("decodeFilterTasks refuses %s", (_name, value) => {
		expect(decodeFilterTasks(validFilterTasks())).not.toBeNull();
		expect(decodeFilterTasks(value)).toBeNull();
	});
});

describe("filters request", () => {
	it("REQ-006 AC-27 listFilters sends GET /filters?date= with the bearer header", async () => {
		const request = answering(
			reply(200, { filters: [{ ...filterReply(), count: 3 }] }),
		);

		const result = await listFilters(request, null, ORIGIN, BEARER, DATE);

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe(
			"https://tasks.example.com/filters?date=2026-11-29",
		);
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("GET");
		expect(init?.redirect).toBe("error");
		expect(init).not.toHaveProperty("body");
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(result).toEqual({
			ok: true,
			value: [{ ...DECODED_FILTER, count: 3 }],
		});
	});

	it("searchTasks sends POST /search with the body and maps 401 to unauthorized", async () => {
		const request = answering(reply(200, validSearch()));

		await searchTasks(request, null, ORIGIN, BEARER, QUERY);

		expect(request.mock.calls[0]?.[0]).toBe("https://tasks.example.com/search");
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		expect(init?.redirect).toBe("error");
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			"content-type": "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(init?.body).toBe(
			'{"conditions":{"text":"rent"},"date":"2026-11-29"}',
		);

		const preview = answering(
			reply(200, {
				open: { tasks: [], count: 0 },
				completed: null,
			}),
		);
		const previewResult = await searchTasks(preview, null, ORIGIN, BEARER, {
			conditions: {},
			date: DATE,
			preview: true,
		});
		expect(preview.mock.calls[0]?.[1].body).toBe(
			'{"conditions":{},"date":"2026-11-29","preview":true}',
		);
		expect(previewResult).toEqual({
			ok: true,
			value: { open: { tasks: [], count: 0 }, completed: null },
		});

		const call = (response: ConnectReply) =>
			searchTasks(answering(response), null, ORIGIN, BEARER, QUERY);
		await expect(call(reply(401, { error: "unauthorized" }))).resolves.toEqual({
			ok: false,
			error: "unauthorized",
		});
		await expect(
			call(reply(400, { error: "invalid_conditions" })),
		).resolves.toEqual(INVALID);
		const thrown = vi.fn<RequestFn<null>>();
		thrown.mockRejectedValue(new Error("connection refused"));
		await expect(
			searchTasks(thrown, null, ORIGIN, BEARER, QUERY),
		).resolves.toEqual({ ok: false, error: "unreachable" });
	});

	it("getFilterTasks sends GET /filters/<id>/tasks?date= and maps 404 to not-found", async () => {
		const request = answering(
			reply(200, {
				filter: filterReply(),
				open: validSearch().open,
				completed: validSearch().completed,
			}),
		);

		const result = await getFilterTasks(
			request,
			null,
			ORIGIN,
			BEARER,
			ID,
			DATE,
		);

		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/filters/${ID}/tasks?date=2026-11-29`,
		);
		expect(request.mock.calls[0]?.[1].method).toBe("GET");
		expect(request.mock.calls[0]?.[1]).not.toHaveProperty("body");
		expect(request.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(result).toEqual({
			ok: true,
			value: {
				filter: DECODED_FILTER,
				open: DECODED_SEARCH.open,
				completed: DECODED_SEARCH.completed,
			},
		});
		await expect(
			getFilterTasks(
				answering(reply(404, { error: "not_found" })),
				null,
				ORIGIN,
				BEARER,
				ID,
				DATE,
			),
		).resolves.toEqual({ ok: false, error: "not-found" });

		const unused = answering(reply(200, {}));
		await expect(
			getFilterTasks(unused, null, ORIGIN, BEARER, "not-an-id", DATE),
		).resolves.toEqual(INVALID_INPUT);
		expect(unused).not.toHaveBeenCalled();
	});

	it("createFilter maps 409 name_taken to name-taken and too_many_filters to limit-reached", async () => {
		const input = { name: "Money", conditions: { label: ID } };
		const request = answering(reply(201, filterReply()));

		const result = await createFilter(request, null, ORIGIN, BEARER, input);

		expect(request.mock.calls[0]?.[0]).toBe(
			"https://tasks.example.com/filters",
		);
		expect(request.mock.calls[0]?.[1].method).toBe("POST");
		expect(request.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
			"content-type": "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(request.mock.calls[0]?.[1].body).toBe(
			`{"name":"Money","conditions":{"label":"${ID}"}}`,
		);
		expect(result).toEqual({ ok: true, value: DECODED_FILTER });

		const call = (response: ConnectReply, auth: TasksAuth = BEARER) =>
			createFilter(answering(response), null, ORIGIN, auth, input);
		await expect(call(reply(409, { error: "name_taken" }))).resolves.toEqual({
			ok: false,
			error: "name-taken",
		});
		await expect(
			call(reply(409, { error: "too_many_filters" })),
		).resolves.toEqual({ ok: false, error: "limit-reached" });
		await expect(call(reply(409, { error: "other" }))).resolves.toEqual({
			ok: false,
			error: "conflict",
		});
		await expect(
			call(reply(400, { error: "empty_conditions" })),
		).resolves.toEqual(INVALID);
		await expect(
			call(reply(403, { error: "csrf_forbidden" }), COOKIE),
		).resolves.toEqual({ ok: false, error: "csrf-forbidden" });

		for (const bad of [
			{ name: "   ", conditions: { label: ID } },
			{ name: "Money", conditions: {} },
			{ name: "Money", conditions: { colour: "red" } },
		]) {
			const unused = answering(reply(201, filterReply()));
			await expect(
				createFilter(unused, null, ORIGIN, BEARER, bad),
			).resolves.toEqual(INVALID_INPUT);
			expect(unused).not.toHaveBeenCalled();
		}
	});

	it("updateFilter sends PATCH /filters/<id> with exactly the patch keys", async () => {
		const request = answering(reply(200, filterReply({ name: "Bills" })));

		const result = await updateFilter(request, null, ORIGIN, BEARER, ID, {
			name: "Bills",
		});

		expect(request.mock.calls[0]?.[0]).toBe(
			`https://tasks.example.com/filters/${ID}`,
		);
		expect(request.mock.calls[0]?.[1].method).toBe("PATCH");
		expect(request.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
			"content-type": "application/json",
			authorization: `Bearer ${TOKEN}`,
		});
		expect(request.mock.calls[0]?.[1].body).toBe('{"name":"Bills"}');
		expect(result).toEqual({
			ok: true,
			value: { ...DECODED_FILTER, name: "Bills" },
		});

		const conditionsRequest = answering(
			reply(200, filterReply({ conditions: { due: "today" }, label: null })),
		);
		const conditionsResult = await updateFilter(
			conditionsRequest,
			null,
			ORIGIN,
			BEARER,
			ID,
			{ conditions: { due: "today" } },
		);
		expect(conditionsRequest.mock.calls[0]?.[1].body).toBe(
			'{"conditions":{"due":"today"}}',
		);
		expect(conditionsResult).toEqual({
			ok: true,
			value: { ...DECODED_FILTER, conditions: { due: "today" }, label: null },
		});

		const bothRequest = answering(reply(200, filterReply()));
		await updateFilter(bothRequest, null, ORIGIN, BEARER, ID, {
			name: "Bills",
			conditions: { priority: "p1" },
		});
		expect(bothRequest.mock.calls[0]?.[1].body).toBe(
			'{"name":"Bills","conditions":{"priority":"p1"}}',
		);

		const call = (response: ConnectReply) =>
			updateFilter(answering(response), null, ORIGIN, BEARER, ID, {
				name: "Bills",
			});
		await expect(call(reply(404, { error: "not_found" }))).resolves.toEqual({
			ok: false,
			error: "not-found",
		});
		await expect(call(reply(409, { error: "name_taken" }))).resolves.toEqual({
			ok: false,
			error: "name-taken",
		});

		const unused = answering(reply(200, filterReply()));
		await expect(
			updateFilter(unused, null, ORIGIN, BEARER, ID, {}),
		).resolves.toEqual(INVALID_INPUT);
		expect(unused).not.toHaveBeenCalled();
	});
});

describe("filters worst case", () => {
	it("the worst-case search reply (500 + 200 tasks of 10,240 B) is under TODAY_MAX_REPLY_BYTES and decodes", async () => {
		const glyph = "\u{1D49C}";
		const bare = (index: number, completedAt: string | null) => ({
			id: id(index),
			title: glyph.repeat(500),
			priority: 4,
			dueDate: completedAt === null ? "2026-11-23" : null,
			dueTime: completedAt === null ? "23:59" : null,
			recurrence: completedAt === null ? "FREQ=MONTHLY;BYMONTHDAY=31" : null,
			completedAt,
			createdAt: CREATED_AT,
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
		// `,"pad":""` is 9 bytes, ids and dates are fixed-width, so one length fits a kind.
		const padded = (index: number, completedAt: string | null) => ({
			...bare(index, completedAt),
			pad: "x".repeat(
				10_240 - utf8Bytes(JSON.stringify(bare(0, completedAt))) - 9,
			),
		});
		const worst = {
			open: {
				tasks: Array.from({ length: 500 }, (_, index) => padded(index, null)),
				count: 500,
			},
			completed: {
				tasks: Array.from({ length: 200 }, (_, index) =>
					padded(1_000 + index, COMPLETED_AT),
				),
				count: 200,
			},
		};

		const json = JSON.stringify(worst);
		const size = utf8Bytes(json);

		expect(utf8Bytes(JSON.stringify(padded(499, null)))).toBe(10_240);
		expect(utf8Bytes(JSON.stringify(padded(1_199, COMPLETED_AT)))).toBe(10_240);
		expect(size).toBeGreaterThan(7_100_000);
		expect(size).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		const fetched = await searchTasks(
			answering(streamedReply(200, split(utf8Encode(json), 65_536))),
			null,
			ORIGIN,
			BEARER,
			QUERY,
		);
		expect(fetched.ok).toBe(true);
		if (fetched.ok) {
			expect(fetched.value.open.tasks).toHaveLength(500);
			expect(fetched.value.open.count).toBe(500);
			expect(fetched.value.completed?.tasks).toHaveLength(200);
			expect(fetched.value.completed?.count).toBe(200);
		}
	}, 30_000);

	it("the worst-case filter list (200 filters of 4-byte names) is under LIST_MAX_REPLY_BYTES and decodes", async () => {
		const glyph = "\u{1D49C}";
		const worst = {
			filters: Array.from({ length: 200 }, (_, index) => ({
				id: id(index),
				name: glyph.repeat(120),
				conditions: {
					text: glyph.repeat(200),
					project: id(500_000),
					label: id(600_000),
					priority: "p1-p3",
					due: "this-week",
				},
				createdAt: CREATED_AT,
				project: {
					state: "live",
					id: id(500_000),
					name: glyph.repeat(120),
					color: "violet",
				},
				label: {
					state: "live",
					id: id(600_000),
					name: glyph.repeat(64),
					color: "violet",
				},
				count: 999,
			})),
		};

		const json = JSON.stringify(worst);

		expect(utf8Bytes(json)).toBeLessThan(LIST_MAX_REPLY_BYTES);
		const fetched = await listFilters(
			answering(streamedReply(200, split(utf8Encode(json), 65_536))),
			null,
			ORIGIN,
			BEARER,
			DATE,
		);
		expect(fetched.ok).toBe(true);
		if (fetched.ok) {
			expect(fetched.value).toHaveLength(200);
			expect(fetched.value[199]?.id).toBe(id(199));
			expect(fetched.value[199]?.count).toBe(999);
		}
	}, 30_000);
});
