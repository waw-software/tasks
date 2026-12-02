import { describe, expect, it } from "vitest";
import type { ConnectReply } from "../src/connect.js";
import {
	type ConnectSignal,
	type CredentialStore,
	createClientConnection,
	createTransport,
	type PlatformFetch,
	type StoredConnection,
} from "../src/connection.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const OWNER_TOKEN = "waw_dev_ownerownerownerownerownerownerownerownerown";
const DEVICE_TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const HEALTH = { apiVersion: 1, capabilities: ["connect", "today"] };
const SAVED: StoredConnection = {
	serverUrl: ORIGIN,
	token: DEVICE_TOKEN,
	limitedAck: null,
};
const NEW_TOKEN = `waw_dev_${"n".repeat(43)}`;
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
const TODAY_LINE = "GET /today?date=2026-11-29&tz=UTC";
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

/** A WAW server that accepts every token; `requests` lists what reached it. */
function scriptedServer() {
	const requests: { line: string; authorization: string | undefined }[] = [];
	const replies = new Map<string, () => ConnectReply>([
		["GET /health", () => reply(200, HEALTH)],
		["GET /tokens/current", () => reply(200, { id: ID })],
		["POST /tokens", () => reply(201, { id: ID, token: DEVICE_TOKEN })],
		[`DELETE /tokens/${ID}`, () => reply(204)],
		[TODAY_LINE, () => reply(200, TODAY)],
		[COMPLETE_LINE, () => reply(200, DONE_TASK)],
		[UNCOMPLETE_LINE, () => reply(200, OPEN_TASK)],
	]);
	const held = new Map<string, Promise<void>>();
	const fetch: PlatformFetch<ConnectSignal> = async (url, init) => {
		const line = `${init.method} ${url.slice(ORIGIN.length)}`;
		requests.push({ line, authorization: init.headers.authorization });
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
		return replies.get(line)?.() ?? reply(404);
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
		replies,
		hold,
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
	const connection = createClientConnection({
		store: memory.store,
		transport: createTransport(server.fetch, fakeController),
		makeController: fakeController,
		now: () => 0,
	});
	return { connection, server, memory };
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

	it("setCompleted sends POST …/complete with the Bearer and returns the task", async () => {
		const { connection, server } = setup(SAVED);
		await connection.load();

		await expect(connection.tasks.setCompleted(ID, true)).resolves.toEqual({
			ok: true,
			value: DONE_TASK,
		});
		expect(server.requests.at(-1)).toEqual({
			line: COMPLETE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});

		await expect(connection.tasks.setCompleted(ID, false)).resolves.toEqual({
			ok: true,
			value: OPEN_TASK,
		});
		expect(server.requests.at(-1)).toEqual({
			line: UNCOMPLETE_LINE,
			authorization: `Bearer ${DEVICE_TOKEN}`,
		});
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
