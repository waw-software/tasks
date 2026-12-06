import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectReply } from "../src/connect.js";
import {
	type ConnectSignal,
	type CredentialStore,
	createClientConnection,
	createTransport,
	type PlatformFetch,
	type StoredConnection,
} from "../src/connection.js";
import { decodePairingReply } from "../src/pairing-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OWNER_TOKEN = "waw_dev_ownerownerownerownerownerownerownerownerown";
const DEVICE_TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const HEALTH = {
	apiVersion: 1,
	capabilities: [
		"connect",
		"today",
		"quick-add",
		"task-detail",
		"projects",
		"upcoming",
		"filters",
	],
};
const SAVED: StoredConnection = {
	serverUrl: ORIGIN,
	token: DEVICE_TOKEN,
	limitedAck: null,
};
const NEW_TOKEN = `waw_dev_${"n".repeat(43)}`;
const PAIR_TOKEN = `waw_pair_${"p".repeat(43)}`;
const PAIRING_LINE = "POST /tokens/pairing";
const PAIRING_ISSUED = {
	pairingLink: `${ORIGIN}/pair#token=${PAIR_TOKEN}`,
	expiresAt: "2026-12-02T13:00:00.000Z",
	qrDataUrl: "data:image/png;base64,iVBORw0KGgo=",
};
const QUERY = { date: "2026-11-29", tz: "UTC" };
const EMPTY_GROUP = { tasks: [], count: 0 };
const TODAY = {
	date: "2026-11-29",
	overdue: EMPTY_GROUP,
	today: EMPTY_GROUP,
	completed: EMPTY_GROUP,
	tomorrow: EMPTY_GROUP,
	progress: { done: 0, total: 0, left: 0 },
};
const OPEN_TASK = {
	id: ID,
	title: "Water the plants",
	priority: 2,
	dueDate: "2026-11-29",
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: "2026-11-28T08:00:00.000Z",
};
const DONE_TASK = { ...OPEN_TASK, completedAt: "2026-11-29T09:30:00.000Z" };

/** The keys decodeTask fills for a task the server sent without the M7 or M8 keys. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};
const TODAY_LINE = "GET /today?date=2026-11-29&tz=UTC";
const UPCOMING_QUERY = { from: "2026-11-30", days: 7 };
const UPCOMING_LINE = "GET /upcoming?from=2026-11-30&days=7";
const UPCOMING = {
	from: "2026-11-30",
	days: [
		{
			date: "2026-11-30",
			tasks: [{ ...OPEN_TASK, dueDate: "2026-11-30" }],
			count: 1,
		},
		...["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((date) => ({
			date,
			tasks: [],
			count: 0,
		})),
		{ date: "2026-12-05", tasks: [], count: 0 },
		{ date: "2026-12-06", tasks: [], count: 0 },
	],
};
const COMPLETE_LINE = `POST /tasks/${ID}/complete`;
const UNCOMPLETE_LINE = `POST /tasks/${ID}/uncomplete`;
const UNREACHABLE = { ok: false, error: "unreachable" };
const UNAUTHORIZED = { ok: false, error: "unauthorized" };
const MANUAL = {
	kind: "manual",
	serverUrl: ORIGIN,
	token: OWNER_TOKEN,
} as const;

/** An abort controller with no platform types: only what ConnectSignal asks for. */
function fakeController() {
	const listeners = new Set<() => void>();
	let aborted = false;
	const signal: ConnectSignal = {
		get aborted() {
			return aborted;
		},
		throwIfAborted() {
			if (aborted) throw new Error("aborted");
		},
		addEventListener(_type, listener) {
			listeners.add(listener);
		},
		removeEventListener(_type, listener) {
			listeners.delete(listener);
		},
	};
	return {
		signal,
		/** The listener functions registered on the signal now. */
		listeners: () => [...listeners],
		abort() {
			if (aborted) return;
			aborted = true;
			for (const listener of [...listeners]) listener();
		},
	};
}

/** A reply without a stream: the limited reader takes text(). */
function reply(status: number, body?: unknown): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => (body === undefined ? "" : JSON.stringify(body)),
	};
}

/** The echo of a parse request: the text back, nothing recognised. */
function echoView(text: string) {
	return {
		text,
		title: text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
	};
}

/** A streamless reply whose text() counts as a read of the body. */
function countingTextReply(
	status: number,
	body: unknown,
	counter: { reads: number },
): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => {
			counter.reads += 1;
			return JSON.stringify(body);
		},
	};
}

/** A streamed reply: a reader's read() counts, cancel() and releaseLock() do not. */
function countingStreamReply(
	status: number,
	body: unknown,
	counter: { reads: number },
): ConnectReply {
	// The fixtures are ASCII: one byte per character.
	const bytes = Uint8Array.from(JSON.stringify(body), (character) =>
		character.charCodeAt(0),
	);
	return {
		status,
		headers: { get: () => null },
		body: {
			getReader: () => {
				let sent = false;
				return {
					read: async () => {
						counter.reads += 1;
						if (sent) return { done: true };
						sent = true;
						return { done: false, value: bytes };
					},
					cancel: async () => {},
					releaseLock: () => {},
				};
			},
		},
		text: async () => {
			counter.reads += 1;
			return JSON.stringify(body);
		},
	};
}

/** A WAW server that accepts every token; `requests` lists what reached it. */
function scriptedServer() {
	const requests: { line: string; authorization: string | undefined }[] = [];
	/** The same requests with the signal and the body they carried. */
	const calls: {
		line: string;
		signal: ConnectSignal;
		body: string | undefined;
		/** Whether each earlier request's signal was aborted when this one arrived. */
		earlierAborted: boolean[];
	}[] = [];
	const replies = new Map<
		string,
		(request: { body: string | undefined }) => ConnectReply
	>([
		["GET /health", () => reply(200, HEALTH)],
		["GET /tokens/current", () => reply(200, { id: ID })],
		["POST /tokens", () => reply(201, { id: ID, token: DEVICE_TOKEN })],
		[`DELETE /tokens/${ID}`, () => reply(204)],
		[TODAY_LINE, () => reply(200, TODAY)],
		[UPCOMING_LINE, () => reply(200, UPCOMING)],
		[COMPLETE_LINE, () => reply(200, DONE_TASK)],
		[UNCOMPLETE_LINE, () => reply(200, OPEN_TASK)],
		[
			"POST /parse",
			({ body }) =>
				reply(200, echoView(JSON.parse(body ?? "{}").text as string)),
		],
		["POST /tasks", () => reply(201, OPEN_TASK)],
		[PAIRING_LINE, () => reply(201, PAIRING_ISSUED)],
	]);
	const held = new Map<string, Promise<void>>();
	const stalled = new Map<string, Promise<ConnectReply | undefined>>();
	const fetch: PlatformFetch<ConnectSignal> = async (url, init) => {
		const line = `${init.method} ${url.slice(ORIGIN.length)}`;
		requests.push({ line, authorization: init.headers.authorization });
		calls.push({
			line,
			signal: init.signal,
			body: init.body,
			earlierAborted: calls.map((call) => call.signal.aborted),
		});
		const stall = stalled.get(line);
		if (stall !== undefined) {
			stalled.delete(line);
			// Deaf to the abort: only release() settles it.
			const answer = await stall;
			if (answer !== undefined) return answer;
			return replies.get(line)?.({ body: init.body }) ?? reply(404);
		}
		const wait = held.get(line);
		if (wait !== undefined) {
			held.delete(line);
			await new Promise<void>((resolve, reject) => {
				init.signal.addEventListener("abort", () =>
					reject(new Error("aborted")),
				);
				void wait.then(resolve);
			});
		}
		return replies.get(line)?.({ body: init.body }) ?? reply(404);
	};
	/** The next request on `line` is deaf to its abort and settles only on `release()`. */
	const stall = (line: string) => {
		let release = (_answer?: ConnectReply) => {};
		stalled.set(
			line,
			new Promise<ConnectReply | undefined>((resolve) => {
				release = resolve;
			}),
		);
		return { release };
	};
	/** The next request on `line` waits for `release()` or for its abort. */
	const hold = (line: string) => {
		let release = () => {};
		held.set(
			line,
			new Promise<void>((resolve) => {
				release = resolve;
			}),
		);
		return { release };
	};
	return {
		fetch,
		requests,
		calls,
		replies,
		hold,
		stall,
		lines: () => requests.map(({ line }) => line),
	};
}

function memoryStore(initial: StoredConnection | null = null) {
	let record = initial;
	/** The objects write() was given, as given. */
	const writes: StoredConnection[] = [];
	const store: CredentialStore = {
		read: async () =>
			record === null
				? { kind: "none" }
				: { kind: "found", connection: record },
		write: async (connection) => {
			writes.push(connection);
			record = connection;
		},
		clear: async () => {
			record = null;
		},
	};
	return { store, writes, record: () => record };
}

function setup(initial: StoredConnection | null = null) {
	const server = scriptedServer();
	const memory = memoryStore(initial);
	/** The controllers the core made itself: the quit first, then one per credential. */
	const controllers: ReturnType<typeof fakeController>[] = [];
	const connection = createClientConnection({
		store: memory.store,
		transport: createTransport(server.fetch, fakeController),
		makeController: () => {
			const controller = fakeController();
			controllers.push(controller);
			return controller;
		},
		now: () => 0,
	});
	return { connection, server, memory, controllers };
}

/** Lets every promise already settled run its continuations; no timer moves. */
async function flush(): Promise<void> {
	for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
}

const VIEW = {
	serverUrl: ORIGIN,
	health: HEALTH,
	persisted: true,
	limitedAccepted: false,
};

describe("shared connection core", () => {
	it("REQ-007 AC-28 a manual token is exchanged for a device token of its own", async () => {
		const { connection, server, memory } = setup();

		await expect(
			connection.submit({
				kind: "manual",
				serverUrl: ORIGIN,
				token: OWNER_TOKEN,
			}),
		).resolves.toEqual({ ok: true, value: VIEW });

		expect(server.requests.at(-1)).toEqual({
			line: "POST /tokens",
			authorization: `Bearer ${OWNER_TOKEN}`,
		});
		expect(memory.record()).toStrictEqual(SAVED);
		expect(JSON.stringify(memory.writes)).not.toContain(OWNER_TOKEN);
	});

	it("REQ-007 AC-28 the store receives only the server, the token and the limited choice", async () => {
		const { connection, memory } = setup();

		await connection.submit({
			kind: "manual",
			serverUrl: ORIGIN,
			token: OWNER_TOKEN,
		});
		await connection.acknowledgeLimited();

		// Strict: no other field of the active credential reaches the store.
		expect(memory.writes).toStrictEqual([
			SAVED,
			{
				serverUrl: ORIGIN,
				token: DEVICE_TOKEN,
				limitedAck: { serverUrl: ORIGIN, capabilityKey: expect.any(String) },
			},
		]);
	});

	it("REQ-007 AC-28 a saved connection is restored and checked on load", async () => {
		const { connection, server } = setup(SAVED);

		await expect(connection.load()).resolves.toEqual({
			ok: true,
			value: VIEW,
		});

		expect(server.lines()).toEqual(["GET /tokens/current", "GET /health"]);
	});

	it("REQ-007 AC-28 discard sets the quit barrier before it returns", async () => {
		const { connection, server, memory } = setup(SAVED);
		await expect(connection.load()).resolves.toEqual({
			ok: true,
			value: VIEW,
		});
		const before = server.lines();

		const discarded = connection.discard(3000);
		const rechecked = await connection.recheck();

		expect(rechecked).toEqual({ ok: false, error: "unreachable" });
		await expect(discarded).resolves.toBeUndefined();
		// Nothing was sent after the call: the saved credential is not revoked.
		expect(server.lines()).toEqual(before);
		expect(memory.record()).toStrictEqual(SAVED);
	});

	it("REQ-007 AC-28 sign-out revokes the token and removes the record", async () => {
		const { connection, server, memory } = setup(SAVED);
		await connection.load();

		await expect(connection.signOut()).resolves.toEqual({
			ok: true,
			value: null,
		});

		expect(server.requests.at(-1)).toEqual({
			line: `DELETE /tokens/${ID}`,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(memory.record()).toBeNull();
	});
});

describe("task calls with the active credential", () => {
	it("tasks.today uses the active server and adds the Authorization header itself", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		const result = await connection.tasks.today(QUERY);

		expect(result).toEqual({ ok: true, value: TODAY });
		expect(server.requests.at(-1)).toEqual({
			line: TODAY_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
	});

	it("REQ-004 upcoming.week sends the request with the active credential", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		const result = await connection.upcoming.week(UPCOMING_QUERY);

		expect(result).toEqual({
			ok: true,
			value: {
				from: "2026-11-30",
				days: UPCOMING.days.map((day) => ({
					...day,
					tasks: day.tasks.map((item) => ({
						...item,
						...M7_DEFAULTS,
					})),
				})),
			},
		});
		expect(server.requests.at(-1)).toEqual({
			line: "GET /upcoming?from=2026-11-30&days=7",
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
	});

	it("REQ-004 filters.search sends the request with the active credential", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.replies.set("POST /search", () =>
			reply(200, {
				open: { tasks: [OPEN_TASK], count: 1 },
				completed: { tasks: [], count: 0 },
			}),
		);

		const result = await connection.filters.search({
			conditions: { text: "water" },
			date: "2026-11-29",
		});

		expect(result).toEqual({
			ok: true,
			value: {
				open: { tasks: [{ ...OPEN_TASK, ...M7_DEFAULTS }], count: 1 },
				completed: { tasks: [], count: 0 },
			},
		});
		expect(server.requests.at(-1)).toEqual({
			line: "POST /search",
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(server.calls.at(-1)?.body).toBe(
			'{"conditions":{"text":"water"},"date":"2026-11-29"}',
		);
		expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
	});

	it("setCompleted sends POST …/complete with the Bearer and returns the task", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		await expect(connection.tasks.setCompleted(ID, true)).resolves.toEqual({
			ok: true,
			value: { ...DONE_TASK, ...M7_DEFAULTS },
		});
		expect(server.requests.at(-1)).toEqual({
			line: COMPLETE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});

		await expect(connection.tasks.setCompleted(ID, false)).resolves.toEqual({
			ok: true,
			value: { ...OPEN_TASK, ...M7_DEFAULTS },
		});
		expect(server.requests.at(-1)).toEqual({
			line: UNCOMPLETE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
	});

	it("REQ-003 AC-13 setCompleted with a date sends {date}", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		await connection.tasks.setCompleted(ID, true, "2026-11-29");

		expect(server.requests.at(-1)?.line).toBe(COMPLETE_LINE);
		expect(server.calls.at(-1)?.body).toBe('{"date":"2026-11-29"}');

		await connection.tasks.setCompleted(ID, true);

		expect(server.requests.at(-1)?.line).toBe(COMPLETE_LINE);
		expect(server.calls.at(-1)?.body).toBeUndefined();

		await connection.tasks.setCompleted(ID, false);

		expect(server.requests.at(-1)?.line).toBe(UNCOMPLETE_LINE);
		expect(server.calls.at(-1)?.body).toBeUndefined();
	});

	it("a delayed today in flight when signOut is called is aborted and resolves unreachable, and the sign-out completes", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(TODAY_LINE);

		const today = connection.tasks.today(QUERY);
		const signOut = connection.signOut();

		await expect(today).resolves.toEqual(UNREACHABLE);
		await expect(signOut).resolves.toEqual({ ok: true, value: null });
		expect(server.lines()).toContain(TODAY_LINE);
		expect(server.lines()).toContain(`DELETE /tokens/${ID}`);
	});

	it("a delayed setCompleted in flight at discard is aborted", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(COMPLETE_LINE);

		const completed = connection.tasks.setCompleted(ID, true);
		const discarded = connection.discard(3000);

		await expect(completed).resolves.toEqual(UNREACHABLE);
		await expect(discarded).resolves.toBeUndefined();
		expect(server.lines()).toContain(COMPLETE_LINE);
	});

	it("after sign-out: unauthorized and no request", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		await connection.signOut();
		const before = server.lines();

		await expect(connection.tasks.today(QUERY)).resolves.toEqual(UNAUTHORIZED);

		expect(server.lines()).toEqual(before);
	});

	it("after discard: unreachable and no request", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		await connection.discard(3000);
		const before = server.lines();

		await expect(connection.tasks.today(QUERY)).resolves.toEqual(UNREACHABLE);

		expect(server.lines()).toEqual(before);
	});

	it("after a new submit, calls run again", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		await connection.signOut();
		server.replies.set("POST /tokens", () =>
			reply(201, { id: ID, token: NEW_TOKEN }),
		);
		await connection.submit(MANUAL);

		await expect(connection.tasks.today(QUERY)).resolves.toEqual({
			ok: true,
			value: TODAY,
		});

		expect(server.requests.at(-1)).toEqual({
			line: TODAY_LINE,
			authorization: `Bearer ${NEW_TOKEN}`,
		});
	});

	it("after a failed sign-out, calls run again", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.replies.set(`DELETE /tokens/${ID}`, () => reply(500));

		const signOut = connection.signOut();
		const during = connection.tasks.today(QUERY);

		await expect(during).resolves.toEqual(UNAUTHORIZED);
		await expect(signOut).resolves.toEqual({
			ok: false,
			error: "invalid-response",
		});
		expect(server.lines()).not.toContain(TODAY_LINE);
		await expect(connection.tasks.today(QUERY)).resolves.toEqual({
			ok: true,
			value: TODAY,
		});
	});

	it("a call made after signOut() while a load is still queued answers unauthorized with no request", async () => {
		const { connection, server } = setup(SAVED);

		const load = connection.load();
		const signOut = connection.signOut();
		// The load activates the credential while the sign-out is still pending.
		const early = connection.tasks.today(QUERY);
		const afterLoad = load.then(() => connection.tasks.today(QUERY));

		await expect(early).resolves.toEqual(UNAUTHORIZED);
		await expect(afterLoad).resolves.toEqual(UNAUTHORIZED);
		await signOut;
		expect(server.lines()).not.toContain(TODAY_LINE);
	});

	it("a call of the old credential in flight when submit replaces it resolves unreachable", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(TODAY_LINE);

		const today = connection.tasks.today(QUERY);
		const submit = connection.submit(MANUAL);

		await expect(today).resolves.toEqual(UNREACHABLE);
		await expect(submit).resolves.toEqual({ ok: true, value: VIEW });
		expect(server.lines()).toContain(TODAY_LINE);
	});
});

const DETAIL_DATE = "2026-11-29";
const DETAIL = {
	...OPEN_TASK,
	...M7_DEFAULTS,
	subtaskItems: [],
	nextDueDate: null,
	section: null,
};
const DETAIL_LINE = `GET /tasks/${ID}?date=${DETAIL_DATE}`;
const PATCH_LINE = `PATCH /tasks/${ID}?date=${DETAIL_DATE}`;
const DELETE_LINE = `DELETE /tasks/${ID}`;
const LABELS_LINE = "GET /labels";
const CREATE_LABEL_LINE = "POST /labels";
const LABEL = { id: ID, name: "money", color: "green" };
const LABEL_COUNT = { ...LABEL, openTasks: 3 };
const COMPLETION = { ...DONE_TASK, nextOccurrence: null };
const SUBTASK_CREATED = {
	...OPEN_TASK,
	...M7_DEFAULTS,
	parentId: "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60",
};

type DetailConnection = ReturnType<typeof setup>["connection"]["taskDetail"];

/** One row per detail call: how to call it, what it sends and what its reply decodes to. */
const DETAIL_CALLS: {
	name: string;
	call: (detail: DetailConnection) => Promise<unknown>;
	line: string;
	body: string | undefined;
	status: number;
	reply?: unknown;
	value: unknown;
}[] = [
	{
		name: "get",
		call: (detail) => detail.get(ID, DETAIL_DATE),
		line: DETAIL_LINE,
		body: undefined,
		status: 200,
		reply: DETAIL,
		value: DETAIL,
	},
	{
		name: "update",
		call: (detail) =>
			detail.update(ID, { title: "Water", priority: 1 }, DETAIL_DATE),
		line: PATCH_LINE,
		body: '{"title":"Water","priority":1}',
		status: 200,
		reply: DETAIL,
		value: DETAIL,
	},
	{
		name: "remove",
		call: (detail) => detail.remove(ID),
		line: DELETE_LINE,
		body: undefined,
		status: 204,
		value: null,
	},
	{
		name: "complete",
		call: (detail) => detail.complete(ID, true, DETAIL_DATE),
		line: COMPLETE_LINE,
		body: '{"date":"2026-11-29"}',
		status: 200,
		reply: COMPLETION,
		value: { task: { ...DONE_TASK, ...M7_DEFAULTS }, next: null },
	},
	{
		name: "complete false",
		call: (detail) => detail.complete(ID, false, DETAIL_DATE),
		line: UNCOMPLETE_LINE,
		body: '{"date":"2026-11-29"}',
		status: 200,
		reply: { ...OPEN_TASK, nextOccurrence: null },
		value: { task: { ...OPEN_TASK, ...M7_DEFAULTS }, next: null },
	},
	{
		name: "addSubtask",
		call: (detail) =>
			detail.addSubtask("0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60", "Fold"),
		line: "POST /tasks",
		body: '{"title":"Fold","parentId":"0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60"}',
		status: 201,
		reply: SUBTASK_CREATED,
		value: SUBTASK_CREATED,
	},
	{
		name: "labels",
		call: (detail) => detail.labels(),
		line: LABELS_LINE,
		body: undefined,
		status: 200,
		reply: { labels: [LABEL_COUNT] },
		value: [{ ...LABEL_COUNT, tasks: 3 }],
	},
	{
		name: "createLabel",
		call: (detail) => detail.createLabel("money"),
		line: CREATE_LABEL_LINE,
		body: '{"name":"money"}',
		status: 201,
		reply: LABEL,
		value: LABEL,
	},
];

describe("task detail calls with the active credential", () => {
	function scripted(server: ReturnType<typeof setup>["server"]) {
		for (const row of DETAIL_CALLS) {
			server.replies.set(row.line, () => reply(row.status, row.reply));
		}
	}

	it.each(DETAIL_CALLS.map((row) => [row.name, row] as const))(
		"REQ-007 after sign-out a detail call sends nothing: %s",
		async (_name, row) => {
			const { connection, server } = setup(SAVED);
			scripted(server);
			await connection.load();
			await connection.signOut();
			const before = server.lines();

			await expect(row.call(connection.taskDetail)).resolves.toEqual(
				UNAUTHORIZED,
			);

			expect(server.lines()).toEqual(before);
		},
	);

	it("REQ-002 unauthorized from a detail call runs the session recheck like tasks", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.replies.set(DETAIL_LINE, () =>
			reply(401, { error: "unauthorized" }),
		);
		server.replies.set("GET /tokens/current", () =>
			reply(401, { error: "unauthorized" }),
		);

		await expect(connection.taskDetail.get(ID, DETAIL_DATE)).resolves.toEqual(
			UNAUTHORIZED,
		);
		await expect(connection.recheck()).resolves.toEqual(UNAUTHORIZED);
		const before = server.lines();

		await expect(connection.taskDetail.get(ID, DETAIL_DATE)).resolves.toEqual(
			UNAUTHORIZED,
		);

		expect(server.lines()).toEqual(before);
	});

	it("REQ-002 each detail call sends its request with the Bearer", async () => {
		for (const row of DETAIL_CALLS) {
			const { connection, server } = setup(SAVED);
			scripted(server);
			await connection.load();

			const result = await row.call(connection.taskDetail);

			expect(server.requests.at(-1), row.name).toEqual({
				line: row.line,
				authorization: `Bearer ${DEVICE_TOKEN}`,
			});
			expect(server.calls.at(-1)?.body, row.name).toBe(row.body);
			expect(result, row.name).toEqual({ ok: true, value: row.value });
		}
	});

	it("REQ-002 a detail reply that carries the device token is invalid-response", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.replies.set(DETAIL_LINE, () => reply(200, DETAIL));
		// Control: the reply decodes on its own, so only the token check can refuse it.
		await expect(connection.taskDetail.get(ID, DETAIL_DATE)).resolves.toEqual({
			ok: true,
			value: DETAIL,
		});
		server.replies.set(DETAIL_LINE, () =>
			reply(200, { ...DETAIL, title: `Water ${DEVICE_TOKEN}` }),
		);

		const result = await connection.taskDetail.get(ID, DETAIL_DATE);

		expect(result).toEqual({ ok: false, error: "invalid-response" });
		expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
	});
});

type ProjectsConnection = ReturnType<typeof setup>["connection"]["projects"];

/** The 14 projects calls, each with arguments that pass its input check. */
const PROJECTS_CALLS: [
	string,
	(projects: ProjectsConnection) => Promise<unknown>,
][] = [
	["list", (projects) => projects.list(DETAIL_DATE)],
	["sections", (projects) => projects.sections(null)],
	["tasks", (projects) => projects.tasks(ID)],
	["cascade", (projects) => projects.cascade(ID)],
	["inbox", (projects) => projects.inbox()],
	["create", (projects) => projects.create({ name: "Home" })],
	["update", (projects) => projects.update(ID, { pinned: true })],
	["remove", (projects) => projects.remove(ID)],
	["createSection", (projects) => projects.createSection(ID, "Bills")],
	["renameSection", (projects) => projects.renameSection(ID, "Rent")],
	["removeSection", (projects) => projects.removeSection(ID)],
	[
		"move",
		(projects) =>
			projects.move(ID, { projectId: null, sectionId: null }, DETAIL_DATE),
	],
	["updateLabel", (projects) => projects.updateLabel(ID, { color: "amber" })],
	["removeLabel", (projects) => projects.removeLabel(ID)],
];

describe("projects calls with the active credential", () => {
	const LIST_LINE = `GET /projects?date=${DETAIL_DATE}`;

	it("projects calls end at sign-out like task calls", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(LIST_LINE);

		const list = connection.projects.list(DETAIL_DATE);
		const signOut = connection.signOut();

		await expect(list).resolves.toEqual(UNREACHABLE);
		await expect(signOut).resolves.toEqual({ ok: true, value: null });
		expect(server.lines()).toContain(LIST_LINE);
		expect(server.lines()).toContain(`DELETE /tokens/${ID}`);

		const before = server.lines();
		for (const [name, call] of PROJECTS_CALLS) {
			await expect(call(connection.projects), name).resolves.toEqual(
				UNAUTHORIZED,
			);
		}
		expect(server.lines()).toEqual(before);
	});

	const PROJECT_ROW = {
		id: ID,
		color: "blue",
		parentId: null,
		pinned: false,
		archivedAt: null,
		createdAt: "2026-11-20T09:00:00.000Z",
		openTasks: 3,
	};
	const SECTION_ROW = {
		id: ID,
		projectId: ID,
		createdAt: "2026-11-20T09:00:00.000Z",
	};
	const WITH_TOKEN = `Home ${DEVICE_TOKEN}`;

	// cascade and the three removes carry no string a server could fill: they are not listed.
	const TOKEN_CASES: {
		name: string;
		line: string;
		status: number;
		// The reply, with `text` in the string a server could fill.
		body: (text: string) => unknown;
		call: (projects: ProjectsConnection, text: string) => Promise<unknown>;
	}[] = [
		{
			name: "list",
			line: `GET /projects?date=${DETAIL_DATE}`,
			status: 200,
			body: (text) => ({
				projects: [{ ...PROJECT_ROW, name: text }],
				counts: { inbox: 0, today: 0 },
			}),
			call: (projects) => projects.list(DETAIL_DATE),
		},
		{
			name: "sections",
			line: "GET /sections",
			status: 200,
			body: (text) => ({
				sections: [{ ...SECTION_ROW, name: text }],
				next: null,
			}),
			call: (projects) => projects.sections(null),
		},
		{
			name: "tasks",
			line: `GET /projects/${ID}/tasks`,
			status: 200,
			body: (text) => ({
				project: { ...PROJECT_ROW, name: "Home" },
				sections: [],
				tasks: [{ ...OPEN_TASK, title: text }],
				count: 1,
				completed: { tasks: [], count: 0 },
			}),
			call: (projects) => projects.tasks(ID),
		},
		{
			name: "inbox",
			line: "GET /inbox",
			status: 200,
			body: (text) => ({ tasks: [{ ...OPEN_TASK, title: text }], count: 1 }),
			call: (projects) => projects.inbox(),
		},
		{
			// The input carries `text` too, so the reply's name matches it.
			name: "create",
			line: "POST /projects",
			status: 201,
			body: (text) => ({ ...PROJECT_ROW, name: text }),
			call: (projects, text) => projects.create({ name: text }),
		},
		{
			name: "update",
			line: `PATCH /projects/${ID}`,
			status: 200,
			body: (text) => ({ ...PROJECT_ROW, name: text }),
			call: (projects) => projects.update(ID, { pinned: true }),
		},
		{
			name: "createSection",
			line: "POST /sections",
			status: 201,
			body: (text) => ({ ...SECTION_ROW, name: text }),
			call: (projects, text) => projects.createSection(ID, text),
		},
		{
			name: "renameSection",
			line: `PATCH /sections/${ID}`,
			status: 200,
			body: (text) => ({ ...SECTION_ROW, name: text }),
			call: (projects, text) => projects.renameSection(ID, text),
		},
		{
			name: "move",
			line: PATCH_LINE,
			status: 200,
			body: (text) => ({ ...DETAIL, title: text }),
			call: (projects) =>
				projects.move(ID, { projectId: null, sectionId: null }, DETAIL_DATE),
		},
		{
			name: "updateLabel",
			line: `PATCH /labels/${ID}`,
			status: 200,
			body: (text) => ({ id: ID, name: text, color: "amber" }),
			call: (projects) => projects.updateLabel(ID, { color: "amber" }),
		},
	];

	it.each(TOKEN_CASES.map((row) => [row.name, row] as const))(
		"REQ-010 a projects reply that carries the device token is invalid-response: %s",
		async (_name, row) => {
			const { connection, server } = setup(SAVED);
			await connection.load();
			server.replies.set(row.line, () => reply(row.status, row.body("Home")));
			// Control: the reply decodes on its own, so only the token check can refuse it.
			await expect(
				row.call(connection.projects, "Home"),
			).resolves.toMatchObject({ ok: true });
			server.replies.set(row.line, () =>
				reply(row.status, row.body(WITH_TOKEN)),
			);

			const result = await row.call(connection.projects, WITH_TOKEN);

			expect(result).toEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
		},
	);

	const PROJECT_ID = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
	const SECTION_ID = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";

	const TODAY_TOKEN_CASES: {
		name: string;
		line: string;
		// The reply, with `text` in the string a server could fill.
		body: (text: string) => unknown;
		call: (
			connection: ReturnType<typeof setup>["connection"],
		) => Promise<unknown>;
	}[] = [
		{
			name: "a Today task title",
			line: TODAY_LINE,
			body: (text) => ({
				...TODAY,
				today: { tasks: [{ ...OPEN_TASK, title: `Water ${text}` }], count: 1 },
			}),
			call: (connection) => connection.tasks.today(QUERY),
		},
		{
			name: "a Today task's project name",
			line: TODAY_LINE,
			body: (text) => ({
				...TODAY,
				today: {
					tasks: [
						{
							...OPEN_TASK,
							project: { id: PROJECT_ID, name: `Home ${text}`, color: "blue" },
						},
					],
					count: 1,
				},
			}),
			call: (connection) => connection.tasks.today(QUERY),
		},
		{
			name: "a completed task title",
			line: COMPLETE_LINE,
			body: (text) => ({ ...DONE_TASK, title: `Water ${text}` }),
			call: (connection) =>
				connection.tasks.setCompleted(ID, true, "2026-11-29"),
		},
		{
			name: "an Upcoming task title",
			line: UPCOMING_LINE,
			body: (text) => ({
				...UPCOMING,
				days: [
					{
						date: "2026-11-30",
						tasks: [
							{
								...OPEN_TASK,
								dueDate: "2026-11-30",
								title: `Water ${text}`,
							},
						],
						count: 1,
					},
					...UPCOMING.days.slice(1),
				],
			}),
			call: (connection) => connection.upcoming.week(UPCOMING_QUERY),
		},
		{
			name: "a search task title",
			line: "POST /search",
			body: (text) => ({
				open: { tasks: [{ ...OPEN_TASK, title: `Water ${text}` }], count: 1 },
				completed: { tasks: [], count: 0 },
			}),
			call: (connection) =>
				connection.filters.search({
					conditions: { text: "water" },
					date: "2026-11-29",
				}),
		},
	];

	it.each(TODAY_TOKEN_CASES.map((row) => [row.name, row] as const))(
		"REQ-010 a Today or complete reply that carries the device token is invalid-response: %s",
		async (_name, row) => {
			const { connection, server } = setup(SAVED);
			await connection.load();
			server.replies.set(row.line, () => reply(200, row.body("")));
			// Control: the reply decodes on its own, so only the token check can refuse it.
			await expect(row.call(connection)).resolves.toMatchObject({ ok: true });
			server.replies.set(row.line, () => reply(200, row.body(DEVICE_TOKEN)));

			const result = await row.call(connection);

			expect(result).toEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
		},
	);

	it("projects.move sends one PATCH with the destination and the Bearer header", async () => {
		const moves = [
			{
				to: { projectId: PROJECT_ID, sectionId: SECTION_ID },
				body: `{"projectId":"${PROJECT_ID}","sectionId":"${SECTION_ID}"}`,
			},
			{
				to: { projectId: PROJECT_ID, sectionId: null },
				body: `{"projectId":"${PROJECT_ID}","sectionId":null}`,
			},
			{
				to: { projectId: null, sectionId: null },
				body: '{"projectId":null,"sectionId":null}',
			},
		];
		for (const { to, body } of moves) {
			const { connection, server } = setup(SAVED);
			server.replies.set(PATCH_LINE, () => reply(200, DETAIL));
			await connection.load();
			const before = server.requests.length;

			const result = await connection.projects.move(ID, to, DETAIL_DATE);

			expect(result, body).toMatchObject({ ok: true });
			expect(server.requests.slice(before), body).toEqual([
				{ line: PATCH_LINE, authorization: `Bearer ${DEVICE_TOKEN}` },
			]);
			expect(server.calls.at(-1)?.body, body).toBe(body);
		}
	});
});

describe("pairing with the active credential", () => {
	it("REQ-007 AC-28 pairing.issue posts /tokens/pairing with the active Bearer and returns the view", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		const result = await connection.pairing.issue();

		if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
		expect(result.value.linkHost).toBe("tasks.example.com");
		expect(result.value.expiresAt).toBe(PAIRING_ISSUED.expiresAt);
		expect(result.value.pairingLink === PAIRING_ISSUED.pairingLink).toBe(true);
		expect(server.requests.at(-1)).toEqual({
			line: PAIRING_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
	});

	it("REQ-007 429 keeps the limited flag through the core", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.replies.set(PAIRING_LINE, () =>
			reply(429, { error: "too_many_pairing_links" }),
		);

		const result = await connection.pairing.issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({
			ok: false,
			error: "invalid-response",
			limited: true,
		});
	});

	it("REQ-007 a pairing reply that carries the device token is refused", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		const body = {
			...PAIRING_ISSUED,
			pairingLink: `https://${DEVICE_TOKEN}.example.com/pair#token=${PAIR_TOKEN}`,
		};
		// Control: the reply decodes on its own, so only the token check can refuse it.
		expect(decodePairingReply(body) !== null).toBe(true);
		server.replies.set(PAIRING_LINE, () => reply(201, body));

		const result = await connection.pairing.issue();

		expect(result.ok).toBe(false);
		expect(result).toEqual({ ok: false, error: "invalid-response" });
	});

	it("REQ-007 an issue in flight when signOut is called resolves unreachable", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(PAIRING_LINE);

		const issue = connection.pairing.issue();
		const signOut = connection.signOut();

		const result = await issue;

		expect(result.ok).toBe(false);
		expect(result).toEqual(UNREACHABLE);
		await expect(signOut).resolves.toEqual({ ok: true, value: null });
		expect(server.lines()).toContain(PAIRING_LINE);
	});

	it("REQ-007 an issue in flight at discard resolves unreachable", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		server.hold(PAIRING_LINE);

		const issue = connection.pairing.issue();
		const discarded = connection.discard(3000);

		const result = await issue;

		expect(result.ok).toBe(false);
		expect(result).toEqual(UNREACHABLE);
		await expect(discarded).resolves.toBeUndefined();
		expect(server.lines()).toContain(PAIRING_LINE);
	});

	/** Like setup(SAVED), with a hook that runs once after the transport has decided a run. */
	function setupWithHook() {
		const server = scriptedServer();
		const inner = createTransport(server.fetch, fakeController);
		let hook: (() => void) | null = null;
		const transport: typeof inner = {
			run: async (exchange, options) => {
				const result = await inner.run(exchange, options);
				const next = hook;
				hook = null;
				next?.();
				return result;
			},
		};
		const connection = createClientConnection({
			store: memoryStore(SAVED).store,
			transport,
			makeController: fakeController,
			now: () => 0,
		});
		return {
			connection,
			server,
			onNextAnswer: (next: () => void) => {
				hook = next;
			},
		};
	}

	it("REQ-007 a sign-out that starts after the server answered and before issue settles gives unreachable", async () => {
		const { connection, server, onNextAnswer } = setupWithHook();
		await connection.load();
		let signOut: Promise<unknown> | undefined;
		onNextAnswer(() => {
			signOut = connection.signOut();
		});

		const result = await connection.pairing.issue();

		expect(server.lines()).toContain(PAIRING_LINE);
		expect(signOut).toBeDefined();
		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "unreachable" });
		await signOut;
	});

	it("REQ-007 a discard that starts after the server answered and before issue settles gives unreachable", async () => {
		const { connection, server, onNextAnswer } = setupWithHook();
		await connection.load();
		let discarded: Promise<unknown> | undefined;
		onNextAnswer(() => {
			discarded = connection.discard(3000);
		});

		const result = await connection.pairing.issue();

		expect(server.lines()).toContain(PAIRING_LINE);
		expect(discarded).toBeDefined();
		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "unreachable" });
		await discarded;
	});

	it("REQ-007 after sign-out issue is unauthorized and sends no request", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		await connection.signOut();
		const before = server.lines();

		const result = await connection.pairing.issue();

		expect(result.ok).toBe(false);
		expect(result).toEqual(UNAUTHORIZED);
		expect(server.lines()).toEqual(before);
	});

	it("REQ-007 after discard issue is unreachable and sends no request", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();
		await connection.discard(3000);
		const before = server.lines();

		const result = await connection.pairing.issue();

		expect(result.ok).toBe(false);
		expect(result).toEqual(UNREACHABLE);
		expect(server.lines()).toEqual(before);
	});
});

const PARSE_LINE = "POST /parse";
const CREATE_LINE = "POST /tasks";
const PARSE_BODY = { text: "Buy milk tomorrow", date: "2026-11-29" };
const NEW_TASK = { title: "Buy milk", dueDate: "2026-11-30" };

describe("quick add calls with the active credential", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	async function loaded() {
		vi.useFakeTimers();
		const ready = setup(SAVED);
		await ready.connection.load();
		return ready;
	}

	it("REQ-005 a second parse aborts the first: the fake transport sees the first signal aborted and the first call resolves unreachable", async () => {
		const { connection, server } = await loaded();
		server.stall(PARSE_LINE);
		server.hold(PARSE_LINE);

		const first = connection.tasks.parse(PARSE_BODY);
		await flush();
		const second = connection.tasks.parse(PARSE_BODY);
		await flush();

		const parses = server.calls.filter((call) => call.line === PARSE_LINE);
		expect(parses).toHaveLength(2);
		// Already aborted when the second request reached the server.
		expect(parses[1]?.earlierAborted.at(-1)).toBe(true);
		expect(parses[0]?.signal.aborted).toBe(true);
		await expect(first).resolves.toEqual(UNREACHABLE);
		expect(parses[1]?.signal.aborted).toBe(false);

		await expect(connection.tasks.cancelParse()).resolves.toBeUndefined();

		expect(parses[1]?.signal.aborted).toBe(true);
		await expect(second).resolves.toEqual(UNREACHABLE);
	});

	it.each([
		["a streamless reply (text)", countingTextReply],
		["a streamed reply (reader.read)", countingStreamReply],
	])(
		"REQ-005 a late reply of a superseded parse is not delivered and its body is not read: %s",
		async (_name, lateReply) => {
			const { connection, server } = await loaded();
			const stalled = server.stall(PARSE_LINE);
			const counter = { reads: 0 };

			const first = connection.tasks.parse(PARSE_BODY);
			await flush();
			const second = connection.tasks.parse(PARSE_BODY);
			await expect(second).resolves.toEqual({
				ok: true,
				value: echoView(PARSE_BODY.text),
			});
			stalled.release(lateReply(200, echoView(PARSE_BODY.text), counter));
			await flush();

			await expect(first).resolves.toEqual(UNREACHABLE);
			expect(counter.reads).toBe(0);
		},
	);

	it("REQ-005 cancelParse aborts the in-flight parse", async () => {
		const { connection, server } = await loaded();
		server.hold(PARSE_LINE);

		const parse = connection.tasks.parse(PARSE_BODY);
		await flush();
		await expect(connection.tasks.cancelParse()).resolves.toBeUndefined();

		await expect(parse).resolves.toEqual(UNREACHABLE);
		expect(server.calls.at(-1)?.signal.aborted).toBe(true);
	});

	it("REQ-005 cancelParse with nothing in flight resolves and a later parse runs", async () => {
		const { connection, server } = await loaded();

		await expect(connection.tasks.cancelParse()).resolves.toBeUndefined();
		await expect(connection.tasks.parse(PARSE_BODY)).resolves.toEqual({
			ok: true,
			value: echoView(PARSE_BODY.text),
		});

		expect(server.lines().filter((line) => line === PARSE_LINE)).toHaveLength(
			1,
		);
	});

	it("REQ-005 sign-out aborts a parse", async () => {
		const { connection, server } = await loaded();
		server.hold(PARSE_LINE);

		const parse = connection.tasks.parse(PARSE_BODY);
		await flush();
		const signOut = connection.signOut();

		await expect(parse).resolves.toEqual(UNREACHABLE);
		await expect(signOut).resolves.toEqual({ ok: true, value: null });
		const request = server.calls.find((call) => call.line === PARSE_LINE);
		expect(request?.signal.aborted).toBe(true);
	});

	it("REQ-005 discard aborts a parse", async () => {
		const { connection, server } = await loaded();
		server.hold(PARSE_LINE);

		const parse = connection.tasks.parse(PARSE_BODY);
		await flush();
		const discarded = connection.discard(3000);

		await expect(parse).resolves.toEqual(UNREACHABLE);
		await expect(discarded).resolves.toBeUndefined();
		const request = server.calls.find((call) => call.line === PARSE_LINE);
		expect(request?.signal.aborted).toBe(true);
	});

	it("REQ-005 a parse listens on the session signal only while it runs", async () => {
		const { connection, server, controllers } = await loaded();
		// The session's controller is the one a held today call registers on.
		const before = controllers.map((controller) => controller.listeners());
		const heldToday = server.hold(TODAY_LINE);
		const today = connection.tasks.today(QUERY);
		await flush();
		const sessions = controllers.filter(
			(controller, index) =>
				controller.listeners().length > (before[index]?.length ?? 0),
		);
		expect(sessions).toHaveLength(1);
		const session = sessions[0];
		if (session === undefined) throw new Error("no session controller");
		heldToday.release();
		await expect(today).resolves.toMatchObject({ ok: true });
		await flush();
		const baseline = new Set(session.listeners());
		const added = () =>
			session.listeners().filter((listener) => !baseline.has(listener));
		expect(session.listeners()).toHaveLength(baseline.size);

		const held = server.hold(PARSE_LINE);
		const parse = connection.tasks.parse(PARSE_BODY);
		await flush();
		expect(added()).toHaveLength(1);
		held.release();
		await expect(parse).resolves.toMatchObject({ ok: true });
		await flush();
		expect(session.listeners()).toEqual([...baseline]);

		const stalled = server.stall(PARSE_LINE);
		const current = server.hold(PARSE_LINE);
		const first = connection.tasks.parse(PARSE_BODY);
		await flush();
		const [firstListener] = added();
		const second = connection.tasks.parse(PARSE_BODY);
		await expect(first).resolves.toEqual(UNREACHABLE);
		await flush();
		// The superseded parse's listener is gone; exactly the second one's is registered.
		expect(firstListener).toBeDefined();
		expect(added()).toHaveLength(1);
		expect(added()).not.toContain(firstListener);
		current.release();
		await expect(second).resolves.toMatchObject({ ok: true });
		stalled.release();
		await flush();
		expect(session.listeners()).toEqual([...baseline]);
	});

	it.each([
		["sign-out", (c: ReturnType<typeof setup>["connection"]) => c.signOut()],
		["discard", (c: ReturnType<typeof setup>["connection"]) => c.discard(3000)],
	] as const)(
		"REQ-005 sign-out or discard after the reply is decided but before parse settles still ends the parse: %s",
		async (name, end) => {
			const { connection, server, controllers } = await loaded();
			// The session's controller is the one a held today call registers on.
			const before = controllers.map((controller) => controller.listeners());
			const heldToday = server.hold(TODAY_LINE);
			const today = connection.tasks.today(QUERY);
			await flush();
			const session = controllers.find(
				(controller, index) =>
					controller.listeners().length > (before[index]?.length ?? 0),
			);
			if (session === undefined) throw new Error("no session controller");
			heldToday.release();
			await expect(today).resolves.toMatchObject({ ok: true });
			await flush();

			// The parse's listener leaves the session signal in bound()'s finally, after the
			// reply is decided and before the public parse promise settles: end the
			// connection right there, once.
			let ending: Promise<unknown> | undefined;
			const remove = session.signal.removeEventListener;
			session.signal.removeEventListener = (type, listener) => {
				remove(type, listener);
				ending ??= end(connection);
			};

			const result = await connection.tasks.parse(PARSE_BODY);

			expect(ending, `${name} ran in the gap`).toBeDefined();
			expect(result).toEqual(UNREACHABLE);
			const outcome = await ending;
			expect(outcome).toEqual(
				name === "sign-out" ? { ok: true, value: null } : undefined,
			);
		},
	);

	it("REQ-005 parse and create send the Bearer and return the decoded reply", async () => {
		const { connection, server } = await loaded();

		const parsed = await connection.tasks.parse(PARSE_BODY);

		expect(server.requests.at(-1)).toEqual({
			line: PARSE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(server.calls.at(-1)?.body).toBe(
			'{"text":"Buy milk tomorrow","date":"2026-11-29"}',
		);
		expect(parsed).toEqual({ ok: true, value: echoView(PARSE_BODY.text) });

		const created = await connection.tasks.create(NEW_TASK);

		expect(server.requests.at(-1)).toEqual({
			line: CREATE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
		expect(server.calls.at(-1)?.body).toBe(
			'{"title":"Buy milk","dueDate":"2026-11-30"}',
		);
		expect(created).toEqual({
			ok: true,
			value: { ...OPEN_TASK, ...M7_DEFAULTS },
		});
		for (const result of [parsed, created]) {
			expect(JSON.stringify(result)).not.toContain(DEVICE_TOKEN);
			expect(JSON.stringify(result)).not.toContain(OWNER_TOKEN);
		}
	});

	it("REQ-005 a parse or create reply that carries the device token is invalid-response", async () => {
		const { connection, server } = await loaded();
		const invalid = { ok: false, error: "invalid-response" };
		const echo = echoView(PARSE_BODY.text);
		// Each reply is otherwise valid: with a plain word in place of the token it decodes.
		const parseReplies: [string, (word: string) => unknown][] = [
			["title", (word) => ({ ...echo, title: `Buy milk ${word}` })],
			["a label", (word) => ({ ...echo, labels: [word] })],
			["the project", (word) => ({ ...echo, project: word })],
			[
				"the recurrence text",
				(word) => ({
					...echo,
					recurrence: { rule: "FREQ=DAILY", text: `every ${word}` },
				}),
			],
		];
		for (const [place, make] of parseReplies) {
			server.replies.set(PARSE_LINE, () => reply(200, make("plain")));
			expect(
				await connection.tasks.parse(PARSE_BODY),
				`parse control: ${place}`,
			).toMatchObject({ ok: true });
			server.replies.set(PARSE_LINE, () => reply(200, make(DEVICE_TOKEN)));
			expect(
				await connection.tasks.parse(PARSE_BODY),
				`parse with the token in ${place}`,
			).toEqual(invalid);
		}

		const createReplies: [string, (word: string) => unknown][] = [
			["title", (word) => ({ ...OPEN_TASK, title: `Water ${word}` })],
			[
				"the recurrence",
				(word) => ({ ...OPEN_TASK, recurrence: `FREQ=DAILY;X=${word}` }),
			],
		];
		for (const [place, make] of createReplies) {
			server.replies.set(CREATE_LINE, () => reply(201, make("plain")));
			expect(
				await connection.tasks.create(NEW_TASK),
				`create control: ${place}`,
			).toMatchObject({ ok: true });
			server.replies.set(CREATE_LINE, () => reply(201, make(DEVICE_TOKEN)));
			expect(
				await connection.tasks.create(NEW_TASK),
				`create with the token in ${place}`,
			).toEqual(invalid);
		}
	});

	it("REQ-005 parse after sign-out is unauthorized and sends nothing", async () => {
		const { connection, server } = await loaded();
		await connection.signOut();
		const before = server.lines();

		await expect(connection.tasks.parse(PARSE_BODY)).resolves.toEqual(
			UNAUTHORIZED,
		);

		expect(server.lines()).toEqual(before);
	});

	it("REQ-005 create after sign-out sends nothing", async () => {
		const { connection, server } = await loaded();
		await connection.signOut();
		const before = server.lines();

		await expect(connection.tasks.create(NEW_TASK)).resolves.toEqual(
			UNAUTHORIZED,
		);

		expect(server.lines()).toEqual(before);
	});

	it("REQ-005 a later parse or cancelParse does not abort a create", async () => {
		const { connection, server } = await loaded();
		const held = server.hold(CREATE_LINE);
		server.hold(PARSE_LINE);

		const created = connection.tasks.create(NEW_TASK);
		await flush();
		const first = connection.tasks.parse(PARSE_BODY);
		await flush();
		// A second parse supersedes the held one while the create is held.
		await connection.tasks.parse(PARSE_BODY);
		await connection.tasks.cancelParse();

		await expect(first).resolves.toEqual(UNREACHABLE);
		const create = server.calls.find((call) => call.line === CREATE_LINE);
		expect(create?.signal.aborted).toBe(false);
		held.release();
		await expect(created).resolves.toEqual({
			ok: true,
			value: { ...OPEN_TASK, ...M7_DEFAULTS },
		});
	});

	it("REQ-005 cancelParse while a create and a parse are both in flight aborts only the parse", async () => {
		const { connection, server } = await loaded();
		const held = server.hold(CREATE_LINE);
		server.hold(PARSE_LINE);

		const created = connection.tasks.create(NEW_TASK);
		await flush();
		const parse = connection.tasks.parse(PARSE_BODY);
		await flush();
		await connection.tasks.cancelParse();

		await expect(parse).resolves.toEqual(UNREACHABLE);
		const parseCall = server.calls.find((call) => call.line === PARSE_LINE);
		const createCall = server.calls.find((call) => call.line === CREATE_LINE);
		expect(parseCall?.signal.aborted).toBe(true);
		expect(createCall?.signal.aborted).toBe(false);
		held.release();
		await expect(created).resolves.toEqual({
			ok: true,
			value: { ...OPEN_TASK, ...M7_DEFAULTS },
		});
	});
});
