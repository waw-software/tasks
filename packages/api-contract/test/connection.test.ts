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
const HEALTH = { apiVersion: 1, capabilities: ["connect"] };
const SAVED: StoredConnection = {
	serverUrl: ORIGIN,
	token: DEVICE_TOKEN,
	limitedAck: null,
};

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
	]);
	const fetch: PlatformFetch<ConnectSignal> = async (url, init) => {
		const line = `${init.method} ${url.slice(ORIGIN.length)}`;
		requests.push({ line, authorization: init.headers.authorization });
		return replies.get(line)?.() ?? reply(404);
	};
	return { fetch, requests, lines: () => requests.map(({ line }) => line) };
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
