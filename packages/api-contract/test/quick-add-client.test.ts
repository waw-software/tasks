import { Type } from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import type { ConnectReply } from "../src/reply.js";
import {
	createTask,
	createTaskBody,
	decodeParseResult,
	highlightSegments,
	manualDueDate,
	matchProject,
	type NewTaskInput,
	type ParseView,
	parseQuickAdd,
	type ProjectChoice,
	type QuickAddTokenKind,
	quickAddChips,
	quickAddHint,
	recurrenceText,
	scheduleTextOf,
	shownKinds,
	type TasksAuth,
	type TaskView,
	taskInputOf,
	usesDefaultDueDate,
} from "../src/today.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const TODAY = "2026-11-29"; // a Sunday
const CREATED_AT = "2026-11-28T09:00:00.000Z";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };

const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";

// The AC-21 result.
const VALID: ParseView = {
	text: "Pay rent every 1st at 9:00 p1 #Home @money",
	title: "Pay rent #Home @money",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: {
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		text: "Every month on the 1st",
	},
	priority: 1,
	project: "Home",
	labels: ["money"],
	tokens: [
		{ kind: "recurrence", start: 9, end: 18 },
		{ kind: "time", start: 19, end: 26 },
		{ kind: "priority", start: 27, end: 29 },
		{ kind: "project", start: 30, end: 35 },
		{ kind: "label", start: 36, end: 42 },
	],
};

// The live projects the quick add matches `#Name` against (an archived 'Old' is never in it).
const HOME: ProjectChoice = { id: "home-id", name: "Home", color: "red" };
const WORK: ProjectChoice = { id: "work-id", name: "Work", color: "blue" };
const CHOICES: ProjectChoice[] = [HOME, WORK];

const VALID_KEYS = [
	"text",
	"title",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
	"project",
	"labels",
	"tokens",
];

// Functions, not constants: a missing export fails the cases, not the file load.
const m6 = () => shownKinds((name) => name === "quick-add");
const all = () => shownKinds(() => true);
const none = () => shownKinds(() => false);
const taskDetail = () =>
	shownKinds((name) => name === "quick-add" || name === "task-detail");

/** A parse view with nothing recognized, but for `fields`. */
function view(fields: Partial<ParseView>): ParseView {
	return {
		text: "x",
		title: "x",
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
		...fields,
	};
}

function task(fields: Partial<TaskView>): TaskView {
	return {
		id: ID,
		title: "Pay rent",
		priority: 1,
		dueDate: TODAY,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: CREATED_AT,
		...fields,
	};
}

/** VALID without one of its keys. */
function without(key: string) {
	return Object.fromEntries(
		Object.entries(VALID).filter(([name]) => name !== key),
	);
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

function throwing() {
	const request = vi.fn<RequestFn<null>>();
	request.mockRejectedValue(new Error("connection refused"));
	return request;
}

describe("decodeParseResult", () => {
	it("REQ-005 AC-21 the sample decodes unchanged", () => {
		expect(decodeParseResult(VALID, SAMPLE)).toStrictEqual(VALID);
	});

	it.each([
		["at the top level", { ...VALID, reminder: null }],
		[
			"in a token",
			{
				...VALID,
				tokens: [
					{ kind: "recurrence", start: 9, end: 18, color: "x" },
					...VALID.tokens.slice(1),
				],
			},
		],
		[
			"in recurrence",
			{
				...VALID,
				recurrence: {
					rule: "FREQ=MONTHLY;BYMONTHDAY=1",
					text: "Every month on the 1st",
					until: null,
				},
			},
		],
	])("REQ-010 AC-36 an added field decodes: %s", (_name, value) => {
		const result = decodeParseResult(value, SAMPLE);

		expect(result).toStrictEqual(VALID);
		expect(Object.keys(result ?? {})).toEqual(VALID_KEYS);
	});

	it.each(["reminder", "__proto__", "toString"])(
		"REQ-010 AC-36 a token of an unknown kind is dropped: %s",
		(kind) => {
			const value = {
				...VALID,
				tokens: [...VALID.tokens, { kind, start: 0, end: 3 }],
			};

			expect(decodeParseResult(value, SAMPLE)).toStrictEqual(VALID);
		},
	);

	it.each([
		["a shorter text", "Pay rent"],
		["an added space", "Pay rent every 1st at 9:00 p1 #Home @money "],
	])("a stale echo is null: %s", (_name, text) => {
		expect(decodeParseResult(VALID, text)).toBeNull();
	});

	it.each([
		[
			"overlapping",
			[
				{ kind: "recurrence", start: 9, end: 18 },
				{ kind: "time", start: 17, end: 26 },
			],
		],
		[
			"unsorted",
			[
				{ kind: "time", start: 19, end: 26 },
				{ kind: "recurrence", start: 9, end: 18 },
			],
		],
		["a negative start", [{ kind: "date", start: -1, end: 3 }]],
		["a fractional start", [{ kind: "date", start: 1.5, end: 3 }]],
		["a string end", [{ kind: "date", start: 9, end: "18" }]],
		["an empty span", [{ kind: "date", start: 9, end: 9 }]],
		["a reversed span", [{ kind: "date", start: 18, end: 9 }]],
		["an end past the text", [{ kind: "date", start: 36, end: 43 }]],
	])("overlapping or out-of-range offsets are null: %s", (_name, tokens) => {
		expect(decodeParseResult({ ...VALID, tokens }, SAMPLE)).toBeNull();
	});

	it.each([
		["a start", 2, 4],
		["an end", 0, 2],
	])(
		"overlapping or out-of-range offsets are null: %s inside a surrogate pair",
		(_name, start, end) => {
			const value = view({
				text: "a🙂b",
				tokens: [{ kind: "date", start, end }],
			});

			expect(decodeParseResult(value, "a🙂b")).toBeNull();
		},
	);

	it("two label tokens with one label decode", () => {
		const text = "@𝒜 @𝒜";
		const value = view({
			text,
			title: "",
			labels: ["𝒜"],
			tokens: [
				{ kind: "label", start: 0, end: 3 },
				{ kind: "label", start: 4, end: 7 },
			],
		});

		expect(decodeParseResult(value, text)).toStrictEqual({
			text: "@𝒜 @𝒜",
			title: "",
			dueDate: null,
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: ["𝒜"],
			tokens: [
				{ kind: "label", start: 0, end: 3 },
				{ kind: "label", start: 4, end: 7 },
			],
		});
	});

	it("a token covering a whole surrogate pair decodes", () => {
		const value = view({
			text: "a🙂b",
			dueDate: "2026-12-01",
			tokens: [{ kind: "date", start: 1, end: 3 }],
		});

		expect(decodeParseResult(value, "a🙂b")).toStrictEqual({
			text: "a🙂b",
			title: "x",
			dueDate: "2026-12-01",
			dueTime: null,
			recurrence: null,
			priority: null,
			project: null,
			labels: [],
			tokens: [{ kind: "date", start: 1, end: 3 }],
		});
	});

	it.each<[string, unknown]>([
		["null", null],
		["an array", []],
		["a string", "x"],
		["text missing", without("text")],
		["title 1", { ...VALID, title: 1 }],
		["dueDate 30 February", { ...VALID, dueDate: "2026-02-30" }],
		["dueDate 2026-1-1", { ...VALID, dueDate: "2026-1-1" }],
		["dueDate 5", { ...VALID, dueDate: 5 }],
		["dueTime 9:00", { ...VALID, dueTime: "9:00" }],
		["dueTime 24:00", { ...VALID, dueTime: "24:00" }],
		["dueTime 09:60", { ...VALID, dueTime: "09:60" }],
		["dueTime 900", { ...VALID, dueTime: 900 }],
		["recurrence a string", { ...VALID, recurrence: "FREQ=DAILY" }],
		["recurrence rule 1", { ...VALID, recurrence: { rule: 1, text: "x" } }],
		["recurrence without text", { ...VALID, recurrence: { rule: "x" } }],
		["priority 0", { ...VALID, priority: 0 }],
		["priority 5", { ...VALID, priority: 5 }],
		["priority 1.5", { ...VALID, priority: 1.5 }],
		["priority a string", { ...VALID, priority: "1" }],
		["project 1", { ...VALID, project: 1 }],
		["labels a string", { ...VALID, labels: "money" }],
		["a label 1", { ...VALID, labels: [1] }],
		["a duplicate label", { ...VALID, labels: ["money", "money"] }],
		["labels missing", without("labels")],
		["tokens an object", { ...VALID, tokens: {} }],
		["a token null", { ...VALID, tokens: [null] }],
		["a token kind 1", { ...VALID, tokens: [{ kind: 1, start: 0, end: 1 }] }],
	])("a wrong field type is null: %s", (_name, value) => {
		expect(decodeParseResult(value, SAMPLE)).toBeNull();
	});

	it("an own __proto__ key is dropped", () => {
		const json = JSON.stringify(VALID)
			.replace("{", '{"__proto__":{"x":1},')
			.replace(
				'{"kind":"recurrence",',
				'{"__proto__":{"x":1},"kind":"recurrence",',
			);

		const result = decodeParseResult(JSON.parse(json), SAMPLE);

		expect(Object.keys(result ?? {})).toEqual(VALID_KEYS);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(result && "x" in result).toBe(false);
		const token = result?.tokens[0];
		expect(Object.keys(token ?? {})).toEqual(["kind", "start", "end"]);
		expect(Object.getPrototypeOf(token)).toBe(Object.prototype);
		expect(token && "x" in token).toBe(false);
	});
});

describe("quick-add requests", () => {
	const PARSE_BODY = { text: SAMPLE, date: "2026-11-22" };
	const INPUT: NewTaskInput = {
		title: "Pay rent",
		dueDate: "2026-12-01",
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		priority: 1,
	};
	const CREATED = task({
		dueDate: "2026-12-01",
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	});

	it("REQ-005 parseQuickAdd posts JSON with Bearer", async () => {
		const request = answering(reply(200, VALID));

		const result = await parseQuickAdd(
			request,
			null,
			ORIGIN,
			BEARER,
			PARSE_BODY,
		);

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe("https://tasks.example.com/parse");
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		expect(init?.redirect).toBe("error");
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
			"content-type": "application/json",
		});
		expect(init?.body).toBe(
			'{"text":"Pay rent every 1st at 9:00 p1 #Home @money","date":"2026-11-22"}',
		);
		expect(result).toStrictEqual({ ok: true, value: VALID });
	});

	it("parseQuickAdd posts JSON with the cookie", async () => {
		const request = answering(reply(200, VALID));

		await parseQuickAdd(request, null, ORIGIN, COOKIE, PARSE_BODY);

		expect(request.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
			"content-type": "application/json",
		});
	});

	it.each<[string, ConnectReply, TasksAuth, string]>([
		[
			"a stale reply",
			reply(200, { ...VALID, text: "Pay rent" }),
			BEARER,
			"invalid-response",
		],
		[
			"a valid echo with duplicate labels",
			reply(200, { ...VALID, labels: ["money", "money"] }),
			BEARER,
			"invalid-response",
		],
		["400", reply(400, { error: "bad_request" }), BEARER, "invalid-response"],
		["413", reply(413, { error: "too_large" }), BEARER, "invalid-response"],
		["415", reply(415, { error: "media_type" }), BEARER, "invalid-response"],
		[
			"the server's 401",
			reply(401, { error: "unauthorized" }),
			BEARER,
			"unauthorized",
		],
		[
			"a CSRF 403",
			reply(403, { error: "csrf_forbidden" }),
			COOKIE,
			"csrf-forbidden",
		],
		[
			"a 200 reply of 70 000 bytes",
			// Valid but for its size.
			streamedReply(
				200,
				split(
					ascii(JSON.stringify({ ...VALID, pad: "a".repeat(70_000) })),
					16_384,
				),
			),
			BEARER,
			"invalid-response",
		],
	])("parseQuickAdd failures: %s", async (_name, response, auth, error) => {
		await expect(
			parseQuickAdd(answering(response), null, ORIGIN, auth, PARSE_BODY),
		).resolves.toEqual({ ok: false, error });
	});

	it("parseQuickAdd failures: a thrown request", async () => {
		await expect(
			parseQuickAdd(throwing(), null, ORIGIN, BEARER, PARSE_BODY),
		).resolves.toEqual({ ok: false, error: "unreachable" });
	});

	it("REQ-005 createTask posts the body and returns the 201 task", async () => {
		const request = answering(reply(201, CREATED));

		const result = await createTask(request, null, ORIGIN, BEARER, INPUT);

		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0]?.[0]).toBe("https://tasks.example.com/tasks");
		const init = request.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		expect(init?.redirect).toBe("error");
		expect(init?.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${TOKEN}`,
			"content-type": "application/json",
		});
		expect(init?.body).toBe(
			'{"title":"Pay rent","dueDate":"2026-12-01","dueTime":"09:00","recurrence":"FREQ=MONTHLY;BYMONTHDAY=1","priority":1}',
		);
		expect(result).toStrictEqual({
			ok: true,
			value: {
				...CREATED,
				description: null,
				parentId: null,
				labels: [],
				subtasks: { done: 0, total: 0 },
				project: null,
				sectionId: null,
			},
		});

		const cookie = answering(reply(201, CREATED));
		await createTask(cookie, null, ORIGIN, COOKIE, INPUT);
		expect(cookie.mock.calls[0]?.[1].headers).toStrictEqual({
			accept: "application/json",
			"content-type": "application/json",
		});
	});

	it('REQ-010 AC-34 createTask of a plain title sends exactly {"title":"Buy milk"}', async () => {
		const request = answering(reply(201, CREATED));

		await createTask(request, null, ORIGIN, BEARER, { title: "Buy milk" });

		const body = request.mock.calls[0]?.[1].body;
		expect(body).toBe('{"title":"Buy milk"}');
		expect(Value.Check(M5_CREATE_BODY, JSON.parse(body ?? "null"))).toBe(true);
	});

	it("createTask: 201 only", async () => {
		for (const [name, response, auth, error] of [
			["200", reply(200, CREATED), BEARER, "invalid-response"],
			["400", reply(400, { error: "bad_request" }), BEARER, "invalid-response"],
			[
				"201 with priority 5",
				reply(201, { ...CREATED, priority: 5 }),
				BEARER,
				"invalid-response",
			],
			["401", reply(401, { error: "unauthorized" }), BEARER, "unauthorized"],
			[
				"403",
				reply(403, { error: "csrf_forbidden" }),
				COOKIE,
				"csrf-forbidden",
			],
		] as const) {
			await expect(
				createTask(answering(response), null, ORIGIN, auth, INPUT),
				name,
			).resolves.toEqual({ ok: false, error });
		}
		await expect(
			createTask(throwing(), null, ORIGIN, BEARER, INPUT),
		).resolves.toEqual({ ok: false, error: "unreachable" });
	});
});

// A literal copy of main's (M5) CreateTaskBodySchema.
const M5_CREATE_BODY = Type.Object(
	{
		title: Type.String({ minLength: 1, maxLength: 500 }),
		dueDate: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
		priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
	},
	{ additionalProperties: false },
);

describe("createTaskBody", () => {
	it('REQ-010 AC-34 createTaskBody of a plain title is exactly {"title":"Buy milk"}', () => {
		expect(createTaskBody({ title: "Buy milk" })).toBe('{"title":"Buy milk"}');
	});

	it("createTaskBody writes the set keys in order", () => {
		expect(
			createTaskBody({
				priority: 1,
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				dueTime: "09:00",
				dueDate: "2026-12-01",
				title: "Pay rent",
			}),
		).toBe(
			'{"title":"Pay rent","dueDate":"2026-12-01","dueTime":"09:00","recurrence":"FREQ=MONTHLY;BYMONTHDAY=1","priority":1}',
		);
	});

	it("REQ-010 AC-34 createTaskBody without labels is unchanged", () => {
		expect(createTaskBody({ title: "Buy milk", labels: [] })).toBe(
			'{"title":"Buy milk"}',
		);
		expect(
			createTaskBody({
				title: "Pay rent",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 1,
				labels: ["money"],
			}),
		).toBe(
			'{"title":"Pay rent","dueDate":"2026-12-01","dueTime":"09:00","recurrence":"FREQ=MONTHLY;BYMONTHDAY=1","priority":1,"labels":["money"]}',
		);
	});

	it("no key is null", () => {
		const input: NewTaskInput = JSON.parse(
			'{"title":"Buy milk","dueDate":null,"dueTime":null,"recurrence":null,"priority":null}',
		);

		expect(createTaskBody(input)).toBe('{"title":"Buy milk"}');
	});

	it("REQ-010 AC-34 it validates against the M5 create schema", () => {
		expect(
			Value.Check(
				M5_CREATE_BODY,
				JSON.parse(createTaskBody({ title: "Buy milk" })),
			),
			"a plain title",
		).toBe(true);
		expect(
			Value.Check(
				M5_CREATE_BODY,
				JSON.parse(
					createTaskBody({
						title: "Buy milk",
						dueDate: "2026-12-04",
						priority: 2,
					}),
				),
			),
			"a date and a priority",
		).toBe(true);
		expect(
			Value.Check(
				M5_CREATE_BODY,
				taskInputOf(
					VALID,
					SAMPLE,
					{ dueDate: "2026-12-04", dueTime: "18:30", priority: 2 },
					none(),
					false,
				),
			),
			"the input without quick-add",
		).toBe(true);
		// The negative control: the schema refuses an added key.
		expect(
			Value.Check(M5_CREATE_BODY, {
				title: "Buy milk",
				dueDate: "2026-12-04",
				dueTime: "09:00",
			}),
			"a dueTime",
		).toBe(false);
	});
});

describe("shownKinds", () => {
	it("REQ-010 AC-34 shownKinds by capability", () => {
		const kinds = (...capabilities: string[]) =>
			[...shownKinds((name) => capabilities.includes(name))].sort();

		expect(kinds("connect", "today")).toEqual([]);
		expect(kinds("connect", "today", "quick-add")).toEqual([
			"date",
			"priority",
			"recurrence",
			"time",
		]);
		expect(kinds("connect", "today", "quick-add", "projects")).toEqual([
			"date",
			"priority",
			"project",
			"recurrence",
			"time",
		]);
		expect(kinds("connect", "today", "quick-add", "task-detail")).toEqual([
			"date",
			"label",
			"priority",
			"recurrence",
			"time",
		]);
		expect(
			kinds("connect", "today", "quick-add", "projects", "task-detail"),
		).toEqual(["date", "label", "priority", "project", "recurrence", "time"]);
		expect(kinds("connect", "today", "projects", "task-detail")).toEqual([]);
	});
});

describe("highlightSegments", () => {
	type Segment = { text: string; kind: QuickAddTokenKind | null };

	it.each<
		[
			string,
			string,
			ParseView["tokens"],
			() => ReadonlySet<QuickAddTokenKind>,
			Segment[],
		]
	>([
		[
			"REQ-005 AC-22 the sample with M6 kinds",
			SAMPLE,
			VALID.tokens,
			m6,
			[
				{ text: "Pay rent ", kind: null },
				{ text: "every 1st", kind: "recurrence" },
				{ text: " ", kind: null },
				{ text: "at 9:00", kind: "time" },
				{ text: " ", kind: null },
				{ text: "p1", kind: "priority" },
				{ text: " #Home @money", kind: null },
			],
		],
		[
			"the sample with all kinds",
			SAMPLE,
			VALID.tokens,
			all,
			[
				{ text: "Pay rent ", kind: null },
				{ text: "every 1st", kind: "recurrence" },
				{ text: " ", kind: null },
				{ text: "at 9:00", kind: "time" },
				{ text: " ", kind: null },
				{ text: "p1", kind: "priority" },
				{ text: " ", kind: null },
				{ text: "#Home", kind: "project" },
				{ text: " ", kind: null },
				{ text: "@money", kind: "label" },
			],
		],
		[
			"no shown kinds",
			SAMPLE,
			VALID.tokens,
			none,
			[{ text: SAMPLE, kind: null }],
		],
		["no tokens", SAMPLE, [], all, [{ text: SAMPLE, kind: null }]],
		["an empty text", "", [], all, []],
		[
			"a token at the start",
			"tomorrow buy",
			[{ kind: "date", start: 0, end: 8 }],
			all,
			[
				{ text: "tomorrow", kind: "date" },
				{ text: " buy", kind: null },
			],
		],
		[
			"a token at the end",
			"buy tomorrow",
			[{ kind: "date", start: 4, end: 12 }],
			all,
			[
				{ text: "buy ", kind: null },
				{ text: "tomorrow", kind: "date" },
			],
		],
		[
			"an overlapping token is plain text",
			"tomorrow at 9",
			[
				{ kind: "date", start: 0, end: 8 },
				{ kind: "time", start: 5, end: 10 },
			],
			all,
			[
				{ text: "tomorrow", kind: "date" },
				{ text: " at 9", kind: null },
			],
		],
		[
			"a token past the end is plain text",
			"tomorrow at 9",
			[{ kind: "date", start: 0, end: 99 }],
			all,
			[{ text: "tomorrow at 9", kind: null }],
		],
	])("%s", (_name, text, tokens, shown, expected) => {
		const segments = highlightSegments(text, tokens, shown());

		expect(segments).toStrictEqual(expected);
		expect(segments.map((segment) => segment.text).join("")).toBe(text);
	});
});

describe("quickAddChips", () => {
	it.each([
		[
			"all kinds",
			all,
			[
				{ kind: "recurrence", text: "Every month on the 1st" },
				{ kind: "time", text: "09:00" },
				{ kind: "priority", text: "Priority 1", priority: 1 },
				{ kind: "project", text: "Home" },
				{ kind: "label", text: "@money" },
			],
		],
		[
			"M6 kinds",
			m6,
			[
				{ kind: "recurrence", text: "Every month on the 1st" },
				{ kind: "time", text: "09:00" },
				{ kind: "priority", text: "Priority 1", priority: 1 },
			],
		],
		["no kinds", none, []],
	])("REQ-005 AC-23 the sample chips: %s", (_name, shown, expected) => {
		expect(quickAddChips(VALID, TODAY, shown())).toStrictEqual(expected);
	});

	it.each([
		["2026-11-29", "Today"],
		["2026-11-30", "Tomorrow"],
		["2026-12-04", "Fri 4 Dec"],
		["2027-01-04", "Mon 4 Jan 2027"],
		["2026-11-20", "Fri 20 Nov"],
	])("date chips: %s is %s", (dueDate, text) => {
		const parsed = view({
			dueDate,
			tokens: [{ kind: "date", start: 0, end: 1 }],
		});

		expect(quickAddChips(parsed, TODAY, all())).toStrictEqual([
			{ kind: "date", text },
		]);
	});

	it("a derived date gives no date chip", () => {
		const parsed = view({
			dueDate: "2026-12-01",
			recurrence: {
				rule: "FREQ=MONTHLY;BYMONTHDAY=1",
				text: "Every month on the 1st",
			},
			tokens: [{ kind: "recurrence", start: 0, end: 1 }],
		});

		expect(quickAddChips(parsed, TODAY, all())).toStrictEqual([
			{ kind: "recurrence", text: "Every month on the 1st" },
		]);
	});

	it("one chip per label, in the labels' order", () => {
		const parsed = view({ labels: ["money", "home"] });

		expect(quickAddChips(parsed, TODAY, all())).toStrictEqual([
			{ kind: "label", text: "@money" },
			{ kind: "label", text: "@home" },
		]);
	});

	it("a priority chip carries its priority", () => {
		expect(quickAddChips(view({ priority: 4 }), TODAY, all())).toStrictEqual([
			{ kind: "priority", text: "Priority 4", priority: 4 },
		]);
	});
});

describe("taskInputOf", () => {
	/** 'Buy milk tomorrow at 9am', parsed. */
	const MILK = "Buy milk tomorrow at 9am";
	const MILK_VIEW = view({
		text: MILK,
		title: "Buy milk",
		dueDate: "2026-11-30",
		dueTime: "09:00",
		tokens: [
			{ kind: "date", start: 9, end: 17 },
			{ kind: "time", start: 18, end: 24 },
		],
	});

	it("REQ-005 AC-23 the parsed sample", () => {
		expect(taskInputOf(VALID, SAMPLE, {}, m6(), true)).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
		});
	});

	it("REQ-005 AC-24 manual overrides parsed", () => {
		expect(
			taskInputOf(
				VALID,
				SAMPLE,
				{ dueDate: "2026-12-04", dueTime: "18:30", priority: 3 },
				m6(),
				true,
			),
		).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-04",
			dueTime: "18:30",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 3,
		});
	});

	it("'none' removes a parsed date and its time", () => {
		expect(
			taskInputOf(MILK_VIEW, MILK, { dueDate: "none" }, m6(), true),
		).toStrictEqual({ title: "Buy milk" });
	});

	it("'none' removes a parsed date, time and recurrence", () => {
		expect(
			taskInputOf(VALID, SAMPLE, { dueDate: "none" }, m6(), true),
		).toStrictEqual({ title: "Pay rent #Home @money", priority: 1 });
	});

	it("REQ-005 AC-24 'none' removes a parsed time", () => {
		expect(
			taskInputOf(VALID, SAMPLE, { dueTime: "none" }, m6(), true),
		).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
		});
	});

	it.each<[string, Parameters<typeof taskInputOf>[2], NewTaskInput]>([
		[
			"manual fields",
			{ dueDate: "2026-12-04", dueTime: "18:30", priority: 2 },
			{ title: SAMPLE, dueDate: "2026-12-04", priority: 2 },
		],
		["no manual fields", {}, { title: SAMPLE }],
	])(
		"REQ-010 AC-34 without quick-add no dueTime or recurrence: %s",
		(_name, manual, expected) => {
			expect(taskInputOf(VALID, SAMPLE, manual, none(), false)).toStrictEqual(
				expected,
			);
		},
	);

	it.each<[string, () => ReadonlySet<QuickAddTokenKind>, NewTaskInput]>([
		[
			"all kinds",
			all,
			{
				title: "Pay rent",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 1,
				labels: ["money"],
			},
		],
		[
			"M6 kinds",
			m6,
			{
				title: "Pay rent #Home @money",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 1,
			},
		],
	])("title without shown tokens only: %s", (_name, shown, expected) => {
		expect(taskInputOf(VALID, SAMPLE, {}, shown(), true)).toStrictEqual(
			expected,
		);
	});

	it("title without shown tokens only: no kinds", () => {
		expect(taskInputOf(VALID, SAMPLE, {}, none(), true)).toStrictEqual({
			title: SAMPLE,
		});
	});

	it("without a view the title is the trimmed text", () => {
		expect(
			taskInputOf(
				null,
				"  Buy milk  ",
				{ dueDate: "2026-12-04", dueTime: "09:00" },
				m6(),
				true,
			),
		).toStrictEqual({
			title: "Buy milk",
			dueDate: "2026-12-04",
			dueTime: "09:00",
		});
	});

	it("a stale view is ignored", () => {
		expect(taskInputOf(VALID, `${SAMPLE}!`, {}, m6(), true)).toStrictEqual({
			title: "Pay rent every 1st at 9:00 p1 #Home @money!",
		});
	});

	it("spaces collapse", () => {
		const text = "Buy  milk tomorrow   now";
		const parsed = view({
			text,
			title: "Buy milk now",
			dueDate: "2026-11-30",
			tokens: [{ kind: "date", start: 10, end: 18 }],
		});

		expect(taskInputOf(parsed, text, {}, m6(), true)).toStrictEqual({
			title: "Buy milk now",
			dueDate: "2026-11-30",
		});
	});

	it("a manual time without a date is dropped", () => {
		expect(
			taskInputOf(null, "Buy milk", { dueTime: "09:00" }, m6(), true),
		).toStrictEqual({ title: "Buy milk" });
	});

	it.each<[string, string, ParseView | null]>([
		[
			"blank",
			"tomorrow",
			view({
				text: "tomorrow",
				title: "",
				dueDate: "2026-11-30",
				tokens: [{ kind: "date", start: 0, end: 8 }],
			}),
		],
		["control-character", "a\tb", null],
		["malformed", "\uD800x", null],
		["too-long", "a".repeat(501), null],
	])("title errors: %s", (error, text, parsed) => {
		expect(taskInputOf(parsed, text, {}, m6(), true)).toStrictEqual({ error });
	});

	it("title errors: the length is checked after the tokens are removed", () => {
		const text = `${"a".repeat(500)} p1`;
		const parsed = view({
			text,
			title: "a".repeat(500),
			priority: 1,
			tokens: [{ kind: "priority", start: 501, end: 503 }],
		});

		expect(taskInputOf(parsed, text, {}, m6(), true)).toStrictEqual({
			title: "a".repeat(500),
			priority: 1,
		});
	});

	it.each<[string, string, ParseView, NewTaskInput]>([
		[
			"a double space before a project",
			"Buy  milk #Home",
			view({
				text: "Buy  milk #Home",
				title: "Buy milk #Home",
				project: "Home",
				tokens: [{ kind: "project", start: 10, end: 15 }],
			}),
			{ title: "Buy milk #Home" },
		],
		[
			"a double space that makes the text 501 units",
			`${"a".repeat(250)}  ${"a".repeat(249)}`,
			view({
				text: `${"a".repeat(250)}  ${"a".repeat(249)}`,
				title: `${"a".repeat(250)} ${"a".repeat(249)}`,
			}),
			{ title: `${"a".repeat(250)} ${"a".repeat(249)}` },
		],
	])(
		"a current parse collapses spaces even with no token removed: %s",
		(_name, text, parsed, expected) => {
			expect(taskInputOf(parsed, text, {}, m6(), true)).toStrictEqual(expected);
		},
	);

	it.each<[string, Parameters<typeof taskInputOf>[2], NewTaskInput]>([
		["no manual fields", {}, { title: "Call the doctor at 9am" }],
		[
			"a manual time only",
			{ dueTime: "18:30" },
			{ title: "Call the doctor at 9am" },
		],
		["No time", { dueTime: "none" }, { title: "Call the doctor" }],
		["No date", { dueDate: "none" }, { title: "Call the doctor" }],
		[
			"a manual date",
			{ dueDate: "2026-12-04" },
			{ title: "Call the doctor", dueDate: "2026-12-04", dueTime: "09:00" },
		],
	])(
		"REQ-005 AC-23 a parsed time with no date stays in the title: %s",
		(_name, manual, expected) => {
			const text = "Call the doctor at 9am";
			const parsed = view({
				text,
				title: "Call the doctor",
				dueTime: "09:00",
				tokens: [{ kind: "time", start: 16, end: 22 }],
			});

			expect(taskInputOf(parsed, text, manual, m6(), true)).toStrictEqual(
				expected,
			);
		},
	);
});

describe("taskInputOf default day", () => {
	const DAY = "2026-12-03";

	it("REQ-005 AC-21 the default day is the due date when nothing is typed", () => {
		const text = "Call Anna";
		const parsed = view({ text, title: text });
		const expected = { title: "Call Anna", dueDate: DAY };

		expect(taskInputOf(parsed, text, {}, m6(), true, null, DAY)).toStrictEqual(
			expected,
		);
		expect(taskInputOf(null, text, {}, m6(), true, null, DAY)).toStrictEqual(
			expected,
		);
		expect(
			taskInputOf(parsed, text, {}, none(), false, null, DAY),
		).toStrictEqual(expected);
		expect(usesDefaultDueDate(parsed, text, {}, m6(), true)).toBe(true);
		expect(taskInputOf(parsed, text, {}, m6(), true, null, null)).toStrictEqual(
			{ title: "Call Anna" },
		);
		expect(taskInputOf(parsed, text, {}, m6(), true, null)).toStrictEqual({
			title: "Call Anna",
		});
	});

	it("REQ-005 AC-21 a typed tomorrow wins over the default day", () => {
		const text = "Call Anna tomorrow";
		const parsed = view({
			text,
			title: "Call Anna",
			dueDate: "2026-11-30",
			tokens: [{ kind: "date", start: 10, end: 18 }],
		});

		expect(taskInputOf(parsed, text, {}, m6(), true, null, DAY)).toStrictEqual({
			title: "Call Anna",
			dueDate: "2026-11-30",
		});
		expect(usesDefaultDueDate(parsed, text, {}, m6(), true)).toBe(false);
	});

	it("REQ-005 AC-24 a manual date wins over the default day", () => {
		const text = "Call Anna";
		const parsed = view({ text, title: text });

		expect(
			taskInputOf(
				parsed,
				text,
				{ dueDate: "2026-12-04" },
				m6(),
				true,
				null,
				DAY,
			),
		).toStrictEqual({ title: "Call Anna", dueDate: "2026-12-04" });
		expect(
			taskInputOf(parsed, text, { dueDate: "none" }, m6(), true, null, DAY),
		).toStrictEqual({ title: "Call Anna" });
		expect(
			usesDefaultDueDate(null, text, { dueDate: "2026-12-04" }, m6(), true),
		).toBe(false);
	});

	it("REQ-005 AC-21 a typed 9:00 with a default day keeps the day and the time and leaves the title", () => {
		const text = "Call Anna at 9:00";
		const parsed = view({
			text,
			title: "Call Anna",
			dueTime: "09:00",
			tokens: [{ kind: "time", start: 10, end: 17 }],
		});

		expect(taskInputOf(parsed, text, {}, m6(), true, null, DAY)).toStrictEqual({
			title: "Call Anna",
			dueDate: DAY,
			dueTime: "09:00",
		});
		expect(taskInputOf(parsed, text, {}, m6(), true, null)).toStrictEqual({
			title: "Call Anna at 9:00",
		});
		expect(usesDefaultDueDate(parsed, text, {}, m6(), true)).toBe(true);
	});

	it("REQ-005 usesDefaultDueDate is false with a date or recurrence token and with a manual date", () => {
		const text = "Call Anna tomorrow";
		const dateView = view({
			text,
			title: "Call Anna",
			dueDate: "2026-11-30",
			tokens: [{ kind: "date", start: 10, end: 18 }],
		});
		const timeText = "Call Anna at 9:00";
		const timeView = view({
			text: timeText,
			title: "Call Anna",
			dueTime: "09:00",
			tokens: [{ kind: "time", start: 10, end: 17 }],
		});

		expect(usesDefaultDueDate(dateView, text, {}, m6(), true)).toBe(false);
		expect(usesDefaultDueDate(VALID, SAMPLE, {}, m6(), true)).toBe(false);
		expect(
			usesDefaultDueDate(
				timeView,
				timeText,
				{ dueDate: "2026-12-04" },
				m6(),
				true,
			),
		).toBe(false);
		expect(
			usesDefaultDueDate(timeView, timeText, { dueDate: "none" }, m6(), true),
		).toBe(false);

		expect(usesDefaultDueDate(timeView, timeText, {}, m6(), true)).toBe(true);
		expect(usesDefaultDueDate(dateView, `${text}!`, {}, m6(), true)).toBe(true);
		expect(usesDefaultDueDate(dateView, text, {}, none(), true)).toBe(true);
		expect(usesDefaultDueDate(dateView, text, {}, m6(), false)).toBe(true);
	});
});

describe("taskInputOf labels and recurrence", () => {
	const labelsOf = (result: ReturnType<typeof taskInputOf>) =>
		"error" in result ? undefined : result.labels;

	it("REQ-005 AC-23 taskInputOf saves parsed labels when label is shown, not otherwise", () => {
		expect(taskInputOf(VALID, SAMPLE, {}, taskDetail(), true)).toStrictEqual({
			title: "Pay rent #Home",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
		});
		expect(taskInputOf(VALID, SAMPLE, {}, m6(), true)).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
		});
	});

	it("manual labels merge case-insensitively, first wins, at most 20", () => {
		expect(
			labelsOf(
				taskInputOf(
					VALID,
					SAMPLE,
					{ labels: ["Money", "home"] },
					taskDetail(),
					true,
				),
			),
		).toStrictEqual(["money", "home"]);

		const names = Array.from({ length: 25 }, (_, index) => `label${index}`);
		expect(
			labelsOf(
				taskInputOf(null, "Buy milk", { labels: names }, taskDetail(), true),
			),
		).toStrictEqual(names.slice(0, 20));

		expect(
			labelsOf(
				taskInputOf(
					null,
					"Buy milk",
					{ labels: ["a b", "home"] },
					taskDetail(),
					true,
				),
			),
		).toStrictEqual(["home"]);

		expect(
			taskInputOf(null, "Buy milk", { labels: ["home"] }, m6(), true),
		).toStrictEqual({ title: "Buy milk" });
	});

	it("manual recurrence overrides parsed; No date clears it", () => {
		expect(
			taskInputOf(VALID, SAMPLE, { recurrence: "FREQ=WEEKLY" }, m6(), true),
		).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=WEEKLY",
			priority: 1,
		});
		expect(
			taskInputOf(VALID, SAMPLE, { recurrence: "none" }, m6(), true),
		).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			priority: 1,
		});
		expect(
			taskInputOf(
				VALID,
				SAMPLE,
				{ recurrence: "FREQ=WEEKLY", dueDate: "none" },
				m6(),
				true,
			),
		).toStrictEqual({ title: "Pay rent #Home @money", priority: 1 });
	});
});

describe("quickAddHint", () => {
	it.each<[boolean, boolean, boolean, string]>([
		[false, false, false, "Type it the way you say it: dates, p1 to p4."],
		[
			false,
			false,
			true,
			"Type it the way you say it: dates, p1 to p4. The shortcut works from any app while WAW Tasks is running.",
		],
		[
			false,
			true,
			false,
			"Type it the way you say it: dates, p1 to p4, #project.",
		],
		[
			false,
			true,
			true,
			"Type it the way you say it: dates, p1 to p4, #project. The shortcut works from any app while WAW Tasks is running.",
		],
		[
			true,
			false,
			false,
			"Type it the way you say it: dates, p1 to p4, @label.",
		],
		[
			true,
			false,
			true,
			"Type it the way you say it: dates, p1 to p4, @label. The shortcut works from any app while WAW Tasks is running.",
		],
		[
			true,
			true,
			false,
			"Type it the way you say it: dates, p1 to p4, #project, @label.",
		],
		[
			true,
			true,
			true,
			"Type it the way you say it: dates, p1 to p4, #project, @label. The shortcut works from any app while WAW Tasks is running.",
		],
	])(
		"quickAddHint table: labels %s, projects %s, desktop %s",
		(labels, projects, desktop, expected) => {
			expect(quickAddHint({ labels, projects, desktop })).toBe(expected);
		},
	);
});

describe("scheduleTextOf", () => {
	const MONTHLY_RULE = "FREQ=MONTHLY;BYMONTHDAY=1";

	it.each<[string, Partial<TaskView>, string | undefined]>([
		["no date", { dueDate: null, dueTime: "09:00" }, undefined],
		["overdue", { dueDate: "2026-11-27", dueTime: "09:00" }, "Fri"],
		["overdue by a year", { dueDate: "2025-11-20" }, "20 Nov 2025"],
		["today with a time", { dueTime: "09:00" }, "09:00"],
		[
			"today with a recurrence",
			{ recurrence: MONTHLY_RULE },
			"Every month on the 1st",
		],
		[
			"today with both",
			{ dueTime: "09:00", recurrence: MONTHLY_RULE },
			"09:00 · Every month on the 1st",
		],
		["today with neither", {}, undefined],
		[
			"today with an unknown rule and a time",
			{ dueTime: "17:00", recurrence: "FREQ=HOURLY" },
			"17:00",
		],
		[
			"today with an unknown rule only",
			{ recurrence: "FREQ=HOURLY" },
			undefined,
		],
		["tomorrow", { dueDate: "2026-11-30", dueTime: "09:00" }, undefined],
	])("REQ-005 AC-23 scheduleTextOf: %s", (_name, fields, expected) => {
		expect(scheduleTextOf(task(fields), TODAY)).toBe(expected);
	});
});

describe("recurrenceText table", () => {
	it.each<[string, string | null]>([
		["FREQ=DAILY", "Every day"],
		["FREQ=WEEKLY", "Every week"],
		["FREQ=MONTHLY", "Every month"],
		["FREQ=YEARLY", "Every year"],
		["FREQ=DAILY;INTERVAL=2", "Every 2 days"],
		["FREQ=WEEKLY;INTERVAL=3", "Every 3 weeks"],
		["FREQ=MONTHLY;INTERVAL=999", "Every 999 months"],
		["FREQ=YEARLY;INTERVAL=10", "Every 10 years"],
		["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday"],
		["FREQ=WEEKLY;BYDAY=FR", "Every Friday"],
		["FREQ=WEEKLY;BYDAY=SU", "Every Sunday"],
		["FREQ=MONTHLY;BYMONTHDAY=1", "Every month on the 1st"],
		["FREQ=MONTHLY;BYMONTHDAY=2", "Every month on the 2nd"],
		["FREQ=MONTHLY;BYMONTHDAY=3", "Every month on the 3rd"],
		["FREQ=MONTHLY;BYMONTHDAY=11", "Every month on the 11th"],
		["FREQ=MONTHLY;BYMONTHDAY=12", "Every month on the 12th"],
		["FREQ=MONTHLY;BYMONTHDAY=13", "Every month on the 13th"],
		["FREQ=MONTHLY;BYMONTHDAY=21", "Every month on the 21st"],
		["FREQ=MONTHLY;BYMONTHDAY=22", "Every month on the 22nd"],
		["FREQ=MONTHLY;BYMONTHDAY=23", "Every month on the 23rd"],
		["FREQ=MONTHLY;BYMONTHDAY=31", "Every month on the 31st"],
		["FREQ=HOURLY", null],
		["FREQ=DAILY;INTERVAL=1", null],
		["FREQ=MONTHLY;BYMONTHDAY=32", null],
		["", null],
		["freq=daily", null],
	])("recurrenceText(%j) is %j", (rule, expected) => {
		expect(recurrenceText(rule)).toBe(expected);
	});
});

describe("manualDueDate", () => {
	it.each([
		["2026-11-29", "today", "2026-11-29"],
		["2026-11-29", "tomorrow", "2026-11-30"],
		["2026-11-29", "this-weekend", "2026-12-05"],
		["2026-11-29", "next-week", "2026-11-30"],
		["2026-11-28", "this-weekend", "2026-11-28"],
		["2026-11-28", "next-week", "2026-11-30"],
		["2026-11-27", "this-weekend", "2026-11-28"],
		["2026-11-30", "next-week", "2026-12-07"],
		["2026-12-31", "tomorrow", "2027-01-01"],
		["9999-12-31", "tomorrow", null],
	] as const)(
		"REQ-005 AC-24 manual date shortcuts: from %s, %s is %s",
		(today, choice, expected) => {
			expect(manualDueDate(choice, today)).toBe(expected);
		},
	);
});

describe("quick add projects (T13)", () => {
	const HOME_VIEW = view({
		text: "Pay rent #home",
		title: "Pay rent #home",
		project: "home",
		tokens: [{ kind: "project", start: 9, end: 14 }],
	});
	const NOWHERE_VIEW = view({
		text: "Call #Nowhere",
		title: "Call #Nowhere",
		project: "Nowhere",
		tokens: [{ kind: "project", start: 5, end: 13 }],
	});
	const OLD_VIEW = view({
		text: "Call #Old",
		title: "Call #Old",
		project: "Old",
		tokens: [{ kind: "project", start: 5, end: 9 }],
	});

	it.each<
		[
			string,
			ParseView,
			readonly ProjectChoice[],
			{ view: ParseView; project: ProjectChoice | null },
		]
	>([
		[
			"a live project keeps its token",
			VALID,
			CHOICES,
			{ view: VALID, project: HOME },
		],
		[
			"the case is ignored",
			HOME_VIEW,
			CHOICES,
			{ view: HOME_VIEW, project: HOME },
		],
		[
			"an unknown project is dropped",
			NOWHERE_VIEW,
			CHOICES,
			{ view: { ...NOWHERE_VIEW, project: null, tokens: [] }, project: null },
		],
		[
			"an archived project is dropped",
			OLD_VIEW,
			CHOICES,
			{ view: { ...OLD_VIEW, project: null, tokens: [] }, project: null },
		],
		[
			"no live projects drop the token only",
			VALID,
			[],
			{
				view: {
					...VALID,
					project: null,
					tokens: [
						{ kind: "recurrence", start: 9, end: 18 },
						{ kind: "time", start: 19, end: 26 },
						{ kind: "priority", start: 27, end: 29 },
						{ kind: "label", start: 36, end: 42 },
					],
				},
				project: null,
			},
		],
		[
			"a view without a project is unchanged",
			view({}),
			CHOICES,
			{ view: view({}), project: null },
		],
	])(
		"REQ-005 AC-22 matchProject keeps #Home for a live project (case ignored) and drops #Nowhere and an archived #Old: %s",
		(_name, input, choices, expected) => {
			const result = matchProject(input, choices);

			expect(result).toStrictEqual(expected);
			expect(VALID.project).toBe("Home");
			expect(VALID.tokens).toHaveLength(5);
		},
	);

	it("REQ-005 AC-22 a matched project segment carries its colour", () => {
		const plain = [
			{ text: "Pay rent ", kind: null },
			{ text: "every 1st", kind: "recurrence" },
			{ text: " ", kind: null },
			{ text: "at 9:00", kind: "time" },
			{ text: " ", kind: null },
			{ text: "p1", kind: "priority" },
			{ text: " ", kind: null },
			{ text: "#Home", kind: "project" },
			{ text: " ", kind: null },
			{ text: "@money", kind: "label" },
		];
		const coloured = plain.map((segment) =>
			segment.kind === "project" ? { ...segment, color: "red" } : segment,
		);

		expect(highlightSegments(SAMPLE, VALID.tokens, all(), HOME)).toStrictEqual(
			coloured,
		);
		expect(highlightSegments(SAMPLE, VALID.tokens, all(), null)).toStrictEqual(
			plain,
		);
		expect(highlightSegments(SAMPLE, VALID.tokens, all())).toStrictEqual(plain);
		expect(highlightSegments(SAMPLE, VALID.tokens, m6(), HOME)).toStrictEqual([
			{ text: "Pay rent ", kind: null },
			{ text: "every 1st", kind: "recurrence" },
			{ text: " ", kind: null },
			{ text: "at 9:00", kind: "time" },
			{ text: " ", kind: null },
			{ text: "p1", kind: "priority" },
			{ text: " #Home @money", kind: null },
		]);
	});

	it("AC-23 chips carry the project colour", () => {
		expect(quickAddChips(VALID, TODAY, all(), HOME)).toStrictEqual([
			{ kind: "recurrence", text: "Every month on the 1st" },
			{ kind: "time", text: "09:00" },
			{ kind: "priority", text: "Priority 1", priority: 1 },
			{ kind: "project", text: "Home", color: "red" },
			{ kind: "label", text: "@money" },
		]);
		expect(quickAddChips(HOME_VIEW, TODAY, all(), HOME)).toStrictEqual([
			{ kind: "project", text: "Home", color: "red" },
		]);
		expect(quickAddChips(VALID, TODAY, m6(), HOME)).toStrictEqual([
			{ kind: "recurrence", text: "Every month on the 1st" },
			{ kind: "time", text: "09:00" },
			{ kind: "priority", text: "Priority 1", priority: 1 },
		]);
		expect(quickAddChips(HOME_VIEW, TODAY, all(), null)).toStrictEqual([
			{ kind: "project", text: "home" },
		]);
	});

	it("AC-21 taskInputOf writes projectId and removes #Home from the title only when matched", () => {
		const matched = matchProject(VALID, CHOICES);

		expect(
			taskInputOf(
				matched.view,
				SAMPLE,
				{},
				all(),
				true,
				matched.project?.id ?? null,
			),
		).toStrictEqual({
			title: "Pay rent",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
			projectId: "home-id",
		});

		const milk = view({ text: "Buy milk", title: "Buy milk" });

		expect(
			taskInputOf(milk, "Buy milk", {}, all(), true, "work-id"),
		).toStrictEqual({ title: "Buy milk", projectId: "work-id" });
		expect(taskInputOf(milk, "Buy milk", {}, all(), true, null)).toStrictEqual({
			title: "Buy milk",
		});
		expect(
			taskInputOf(milk, "Buy milk", {}, all(), true, undefined),
		).toStrictEqual({ title: "Buy milk" });
	});

	it("an unmatched #Nowhere stays in the title", () => {
		const unmatched = matchProject(NOWHERE_VIEW, CHOICES);

		expect(
			taskInputOf(unmatched.view, "Call #Nowhere", {}, all(), true, null),
		).toStrictEqual({ title: "Call #Nowhere" });
		expect(
			taskInputOf(unmatched.view, "Call #Nowhere", {}, all(), true, "work-id"),
		).toStrictEqual({ title: "Call #Nowhere", projectId: "work-id" });
	});

	it("no projectId without projects shown (AC-34)", () => {
		expect(
			taskInputOf(VALID, SAMPLE, {}, all(), true, "home-id"),
		).toStrictEqual({
			title: "Pay rent",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
			projectId: "home-id",
		});
		expect(taskInputOf(VALID, SAMPLE, {}, m6(), true, "home-id")).toStrictEqual(
			{
				title: "Pay rent #Home @money",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 1,
			},
		);
		expect(
			taskInputOf(VALID, SAMPLE, {}, taskDetail(), true, "home-id"),
		).toStrictEqual({
			title: "Pay rent #Home",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
		});
		expect(
			taskInputOf(VALID, SAMPLE, {}, none(), false, "home-id"),
		).toStrictEqual({ title: SAMPLE });
	});
});
