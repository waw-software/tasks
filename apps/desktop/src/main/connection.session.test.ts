import * as realFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopConnection } from "./connection";
import {
	type FakeRoute,
	fakeServer,
	HEALTH_FULL,
	HEALTH_OLD,
	MINTED,
	memoryStore,
	ORIGIN,
	OWNER_TOKEN,
	REFUSED,
} from "./connection.fakes";
import { createCredentialStore } from "./credential-store";
import type { CredentialStore, Transport } from "./types";

const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const STORED = { serverUrl: ORIGIN, token: MINTED.token, limitedAck: null };
const MANUAL = {
	kind: "manual",
	serverUrl: ORIGIN,
	token: OWNER_TOKEN,
} as const;
const REVOKE_ROUTE = `DELETE /tokens/${DEVICE_ID}`;
const SIGNED_OUT = { ok: true, value: null };
const UNREACHABLE = { ok: false, error: "unreachable" };
const NO_CREDENTIAL = { ok: false, error: "unauthorized" };
const INVALID = { ok: false, error: "invalid-response" };
const NOT_REMOVED = { ok: false, error: "storage" };
const SAVED_VIEW = {
	serverUrl: ORIGIN,
	health: HEALTH_FULL,
	persisted: true,
	limitedAccepted: false,
};

function healthyRoutes(): Record<string, FakeRoute> {
	return {
		"GET /health": { status: 200, body: HEALTH_FULL },
		"GET /tokens/current": { status: 200, body: { id: DEVICE_ID } },
		"POST /tokens": { status: 201, body: MINTED },
		[REVOKE_ROUTE]: { status: 204 },
	};
}

function savedStore() {
	return memoryStore({ kind: "found", connection: STORED });
}

function setup(store = savedStore()) {
	const routes = healthyRoutes();
	const server = fakeServer(routes);
	const connect = (over: CredentialStore = store) =>
		createDesktopConnection({ store: over, transport: server.transport });
	return { connection: connect(), connect, routes, server, store };
}

/** A connection whose credential could not be saved; the request log starts empty. */
async function memoryOnly() {
	const store = memoryStore();
	store.failWrites = true;
	const context = setup(store);
	expect(await context.connection.submit(MANUAL)).toMatchObject({
		ok: true,
		value: { persisted: false },
	});
	context.server.requests.length = 0;
	return context;
}

/** How the promise stands now, for a test that drives the clock. */
function track(promise: Promise<unknown>): () => string {
	let outcome = "pending";
	promise.then(
		() => {
			outcome = "resolved";
		},
		() => {
			outcome = "rejected";
		},
	);
	return () => outcome;
}

/** A promise the test settles when it chooses. */
function gate() {
	let open: () => void = () => undefined;
	let fail: (error: Error) => void = () => undefined;
	const passed = new Promise<void>((resolve, reject) => {
		open = resolve;
		fail = reject;
	});
	return { passed, open, fail };
}

/** Each request with the secret it carried. */
function calls(
	requests: {
		method: string;
		url: string;
		headers: Record<string, string>;
	}[],
): string[] {
	return requests.map(
		({ method, url, headers }) => `${method} ${url} ${headers.authorization}`,
	);
}

const REVOKE_CALLS = [
	`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
	`DELETE ${ORIGIN}/tokens/${DEVICE_ID} Bearer ${MINTED.token}`,
];

describe("createDesktopConnection: session", () => {
	const tempDirs: string[] = [];

	afterEach(async () => {
		vi.useRealTimers();
		for (const dir of tempDirs.splice(0)) {
			await realFs.rm(dir, { recursive: true, force: true });
		}
	});

	it("REQ-007 AC-28: load restores a saved connection", async () => {
		const { connection, server, store } = setup();

		const result = await connection.load();

		expect(result).toEqual({ ok: true, value: SAVED_VIEW });
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`GET ${ORIGIN}/health undefined`,
		]);
		expect(store.file()).toEqual(STORED);
		expect(store.writes).toEqual([]);
		expect(store.clears).toBe(0);
	});

	it("REQ-007 AC-28: a revoked token is forgotten and load shows Connect", async () => {
		const { connection, routes, store } = setup();
		routes["GET /tokens/current"] = REFUSED;

		const result = await connection.load();

		expect(result).toEqual(SIGNED_OUT);
		expect(store.file()).toBeNull();
		expect(store.clears).toBe(1);
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
	});

	it("REQ-007 AC-28: an unreachable server keeps the connection", async () => {
		const { connection, routes, store } = setup();
		routes["GET /tokens/current"] = "throw";

		const result = await connection.load();

		expect(result).toEqual(UNREACHABLE);
		expect(store.file()).toEqual(STORED);
		expect(store.clears).toBe(0);
		Object.assign(routes, healthyRoutes());
		expect(await connection.recheck()).toEqual({
			ok: true,
			value: SAVED_VIEW,
		});
	});

	it("REQ-007 AC-28: a keyring that is unavailable now shows Connect and keeps the record", async () => {
		const { connection, server, store } = setup(
			memoryStore({ kind: "unavailable" }),
		);

		const result = await connection.load();

		expect(result).toEqual(SIGNED_OUT);
		expect(store.clears).toBe(0);
		expect(store.writes).toEqual([]);
		expect(await store.read()).toEqual({ kind: "unavailable" });
		expect(server.requests).toEqual([]);
	});

	it("REQ-007 AC-28: sign-out revokes the saved device and forgets it", async () => {
		const { connection, server, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		server.requests.length = 0;

		const result = await connection.signOut();

		expect(result).toEqual(SIGNED_OUT);
		expect(calls(server.requests)).toEqual(REVOKE_CALLS);
		expect(store.file()).toBeNull();
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
		expect(server.requests).toHaveLength(2);
	});

	it("REQ-007 AC-28: sign-out revokes a memory-only device too", async () => {
		const { connection, server, store } = await memoryOnly();
		const clearsAfterFailedSave = store.clears;

		const result = await connection.signOut();

		expect(result).toEqual(SIGNED_OUT);
		expect(calls(server.requests)).toEqual(REVOKE_CALLS);
		expect(store.clears).toBe(clearsAfterFailedSave);
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
		expect(server.requests).toHaveLength(2);
	});

	it("REQ-007 AC-28: sign-out while the server is unreachable keeps the connection", async () => {
		const { connection, routes, server, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });

		// The server drops before the device is read, then between that and the revoke.
		for (const route of ["GET /tokens/current", REVOKE_ROUTE]) {
			Object.assign(routes, healthyRoutes(), { [route]: "throw" });

			expect(await connection.signOut()).toEqual(UNREACHABLE);
			expect(store.file()).toEqual(STORED);
			expect(store.clears).toBe(0);
		}

		Object.assign(routes, healthyRoutes());
		server.requests.length = 0;
		expect(await connection.load()).toEqual({ ok: true, value: SAVED_VIEW });
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`GET ${ORIGIN}/health undefined`,
		]);
	});

	it("REQ-007 AC-28: recheck of a revoked token forgets it and is unauthorized", async () => {
		const { connection, routes, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		routes["GET /tokens/current"] = REFUSED;

		const result = await connection.recheck();

		expect(result).toEqual(NO_CREDENTIAL);
		expect(store.file()).toBeNull();
		expect(await connection.load()).toEqual(SIGNED_OUT);
	});

	it.each<{
		refused: string;
		routes: Record<string, FakeRoute>;
		requests: string[];
	}>([
		{
			refused: "when the device is read",
			routes: { "GET /tokens/current": REFUSED },
			requests: REVOKE_CALLS.slice(0, 1),
		},
		{
			refused: "on the revoke",
			routes: { [REVOKE_ROUTE]: REFUSED },
			requests: REVOKE_CALLS,
		},
	])(
		"REQ-007 AC-28: sign-out forgets a token the server already refused $refused",
		async (refusal) => {
			const { connection, routes, server, store } = setup();
			expect(await connection.load()).toMatchObject({ ok: true });
			Object.assign(routes, refusal.routes);
			server.requests.length = 0;

			const result = await connection.signOut();

			expect(result).toEqual(SIGNED_OUT);
			expect(calls(server.requests)).toEqual(refusal.requests);
			expect(store.file()).toBeNull();
			expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
		},
	);

	it("REQ-010 AC-35: a limited choice that cannot be saved keeps the saved connection", async () => {
		const { connection, connect, routes, store } = setup();
		routes["GET /health"] = { status: 200, body: HEALTH_OLD };
		const oldView = { ...SAVED_VIEW, health: HEALTH_OLD };
		const accepted = {
			ok: true,
			value: { ...oldView, limitedAccepted: true },
		};
		expect(await connection.load()).toMatchObject({ ok: true });
		store.failWrites = true;

		const result = await connection.acknowledgeLimited();

		expect(result).toEqual(accepted);
		expect(store.file()).toEqual(STORED);
		expect(await connection.recheck()).toEqual(accepted);
		// Only the limited choice was lost.
		expect(await connect().load()).toEqual({ ok: true, value: oldView });
	});

	it("REQ-010 AC-35: a stale limited choice that cannot be cleared keeps the saved connection", async () => {
		const record = {
			...STORED,
			limitedAck: { serverUrl: ORIGIN, capabilityKey: "[]" },
		};
		const { connection, store } = setup(
			memoryStore({ kind: "found", connection: record }),
		);
		store.failWrites = true;

		const result = await connection.load();

		expect(result).toEqual({ ok: true, value: SAVED_VIEW });
		expect(store.file()).toEqual(record);
	});

	it("REQ-007 AC-28: sign-out reports a record it could not remove", async () => {
		const { connection, server, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		store.failClears = true;

		const result = await connection.signOut();

		expect(result).toEqual(NOT_REMOVED);
		server.requests.length = 0;
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
		expect(server.requests).toEqual([]);
		store.failClears = false;
		expect(await connection.signOut()).toEqual(SIGNED_OUT);
		expect(store.file()).toBeNull();
	});

	it("REQ-007 AC-28: a removal that fails is reported once and the connection carries on", async () => {
		const store = savedStore();
		store.failWrites = true;
		store.failClears = true;
		const reports: unknown[][] = [];
		const connection = createDesktopConnection({
			store,
			transport: fakeServer(healthyRoutes()).transport,
			onStoreProblem: (...args) => {
				reports.push(args);
			},
		});
		const memoryView = { ok: true, value: { ...SAVED_VIEW, persisted: false } };

		const result = await connection.submit(MANUAL);

		expect(result).toEqual(memoryView);
		expect(await connection.recheck()).toEqual(memoryView);
		// The whole argument list: nothing else, so no token and no path.
		expect(reports).toStrictEqual([["clear-failed"]]);
	});

	it("REQ-007 AC-28: a 401 that is not the server's keeps the connection", async () => {
		const { connection, routes, store } = setup();
		routes["GET /tokens/current"] = { status: 401 };

		const result = await connection.load();

		expect(result).toEqual(INVALID);
		expect(store.file()).toEqual(STORED);
		expect(store.clears).toBe(0);
		Object.assign(routes, healthyRoutes());
		expect(await connection.recheck()).toEqual({
			ok: true,
			value: SAVED_VIEW,
		});
	});

	it("REQ-007 AC-28: sign-out behind a refusing proxy keeps the connection", async () => {
		const { connection, routes, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		routes[REVOKE_ROUTE] = { status: 401 };

		const result = await connection.signOut();

		expect(result).toEqual(INVALID);
		expect(store.file()).toEqual(STORED);
		expect(store.clears).toBe(0);
		expect(await connection.recheck()).toEqual({
			ok: true,
			value: SAVED_VIEW,
		});
	});

	it("REQ-007 AC-28: a removal that failed is retried at sign-out", async () => {
		const { connection, connect, store } = setup();
		store.failWrites = true;
		store.failClears = true;
		expect(await connection.submit(MANUAL)).toMatchObject({
			ok: true,
			value: { persisted: false },
		});
		// The older record is still on disk.
		expect(store.file()).toEqual(STORED);
		store.failClears = false;

		const result = await connection.signOut();

		expect(result).toEqual(SIGNED_OUT);
		expect(store.file()).toBeNull();
		expect(await connect().load()).toEqual(SIGNED_OUT);
	});

	it("REQ-007 AC-28: a retried removal that fails is reported again", async () => {
		const store = savedStore();
		store.failWrites = true;
		store.failClears = true;
		const reports: unknown[][] = [];
		const connection = createDesktopConnection({
			store,
			transport: fakeServer(healthyRoutes()).transport,
			onStoreProblem: (...args) => {
				reports.push(args);
			},
		});
		expect(await connection.submit(MANUAL)).toMatchObject({ ok: true });

		const result = await connection.signOut();

		expect(result).toEqual(NOT_REMOVED);
		expect(reports).toStrictEqual([["clear-failed"], ["clear-failed"]]);
	});

	it("REQ-010 AC-35: each fresh health decides the update; only the limited choice survives", async () => {
		const { connection, connect, routes, store } = setup();
		routes["GET /health"] = { status: 200, body: HEALTH_OLD };
		const oldView = { ...SAVED_VIEW, health: HEALTH_OLD };
		const accepted = {
			ok: true,
			value: { ...oldView, limitedAccepted: true },
		};

		expect(await connection.load()).toEqual({ ok: true, value: oldView });
		expect(await connection.acknowledgeLimited()).toEqual(accepted);
		expect(await connection.recheck()).toEqual(accepted);
		expect(store.file()).toEqual({
			...STORED,
			limitedAck: { serverUrl: ORIGIN, capabilityKey: "[]" },
		});

		const relaunched = connect();
		expect(await relaunched.load()).toEqual(accepted);

		routes["GET /health"] = { status: 200, body: HEALTH_FULL };
		expect(await relaunched.recheck()).toEqual({
			ok: true,
			value: SAVED_VIEW,
		});
		expect(store.file()).toEqual(STORED);

		// A dropped choice does not come back with the old capability set.
		routes["GET /health"] = { status: 200, body: HEALTH_OLD };
		expect(await connect().load()).toEqual({ ok: true, value: oldView });
	});

	it("REQ-010 AC-35: acknowledging without a checked server is refused", async () => {
		const { connection, routes, store } = setup();
		const refused = { ok: false, error: "invalid-response" };

		// Nothing loaded yet.
		expect(await connection.acknowledgeLimited()).toEqual(refused);

		// A saved credential whose server has not answered /health in this run.
		routes["GET /health"] = "throw";
		expect(await connection.load()).toEqual(UNREACHABLE);
		expect(await connection.acknowledgeLimited()).toEqual(refused);
		expect(store.writes).toEqual([]);
		expect(store.file()).toEqual(STORED);
	});

	it("REQ-007 AC-28: a write racing a sign-out ends signed out", async () => {
		const { connect, store } = setup();
		const events: string[] = [];
		const connection = connect({
			read: () => store.read(),
			write: async (record) => {
				events.push("write started");
				await store.write(record);
				events.push("write finished");
			},
			clear: async () => {
				events.push("clear");
				await store.clear();
			},
		});
		expect(await connection.load()).toMatchObject({ ok: true });

		const [acknowledged, signedOut] = await Promise.all([
			connection.acknowledgeLimited(),
			connection.signOut(),
		]);

		expect(acknowledged).toEqual({
			ok: true,
			value: { ...SAVED_VIEW, limitedAccepted: true },
		});
		expect(signedOut).toEqual(SIGNED_OUT);
		expect(events).toEqual(["write started", "write finished", "clear"]);
		expect(store.file()).toBeNull();
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
	});

	it("REQ-007 AC-28: a clean quit revokes a memory-only credential within the time limit", async () => {
		// A server that answers: the device is revoked.
		const answering = await memoryOnly();
		await answering.connection.discard(50);
		expect(calls(answering.server.requests)).toEqual(REVOKE_CALLS);
		expect(await answering.connection.recheck()).toEqual(NO_CREDENTIAL);

		// A slow server whose revoke never answers: both requests share one limit.
		const store = memoryStore();
		store.failWrites = true;
		const routes = { ...healthyRoutes(), [REVOKE_ROUTE]: "hang" as const };
		const server = fakeServer(routes);
		let delayMs = 0;
		const slow: Transport = {
			run: (exchange, options) =>
				server.transport.run(
					(request, signal) =>
						exchange(async (url, init) => {
							if (delayMs > 0 && url.endsWith("/tokens/current")) {
								await new Promise((resolve) => setTimeout(resolve, delayMs));
							}
							return request(url, init);
						}, signal),
					options,
				),
		};
		const stalled = createDesktopConnection({ store, transport: slow });
		expect(await stalled.submit(MANUAL)).toMatchObject({ ok: true });
		server.requests.length = 0;
		delayMs = 40;
		vi.useFakeTimers();
		const outcome = track(stalled.discard(50));
		await vi.advanceTimersByTimeAsync(49);
		expect(outcome()).toBe("pending");
		await vi.advanceTimersByTimeAsync(1);
		expect(outcome()).toBe("resolved");
		expect(calls(server.requests)).toEqual(REVOKE_CALLS);
		expect(await stalled.recheck()).toEqual(NO_CREDENTIAL);
		vi.useRealTimers();

		// A saved credential is left alone.
		const saved = setup();
		expect(await saved.connection.load()).toMatchObject({ ok: true });
		saved.server.requests.length = 0;
		await saved.connection.discard(50);
		expect(saved.server.requests).toEqual([]);
		expect(saved.store.file()).toEqual(STORED);
		expect(saved.store.clears).toBe(0);
	});

	it("REQ-007 AC-28: a clean quit settles in time while another step is still running", async () => {
		const { connection, routes, server } = await memoryOnly();
		routes["GET /tokens/current"] = "hang";
		vi.useFakeTimers();
		const rechecked = connection.recheck();

		const outcome = track(connection.discard(50));
		await vi.advanceTimersByTimeAsync(50);

		expect(outcome()).toBe("resolved");
		// Let the hanging step reach its own timeout.
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await rechecked).toEqual(UNREACHABLE);

		// The server answers again, but the quit ended the credential.
		Object.assign(routes, healthyRoutes());
		server.requests.length = 0;
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
		expect(server.requests).toEqual([]);
	});

	it("REQ-007 AC-28 a health check in flight at quit is cancelled, the step queued behind it sends nothing, and the unsaved token is revoked", async () => {
		const { connection, routes, server } = await memoryOnly();
		routes["GET /health"] = "hang";
		vi.useFakeTimers();
		const first = connection.recheck();
		// The submit made the first health request.
		const health = await server.observed("GET /health", 2);

		const second = connection.recheck();
		const outcome = track(connection.discard(3000));
		await vi.advanceTimersByTimeAsync(0);

		expect(health.aborted).toBe(true);
		expect(await first).toEqual(UNREACHABLE);
		expect(await second).toMatchObject({ ok: false });
		expect(outcome()).toBe("resolved");
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`GET ${ORIGIN}/health undefined`,
			...REVOKE_CALLS,
		]);
	});

	it("REQ-007 AC-28 a save that fails after the quit starts is revoked at once, and the quit waits for its cleanup up to the deadline", async () => {
		const { connect, server, store } = setup(memoryStore());
		const writing = gate();
		const written = gate();
		const clearing = gate();
		let clears = 0;
		const connection = connect({
			read: () => store.read(),
			write: () => {
				writing.open();
				return written.passed;
			},
			clear: () => {
				clears += 1;
				return clearing.passed;
			},
		});
		vi.useFakeTimers();
		const submitted = connection.submit(MANUAL);
		await writing.passed;

		const outcome = track(connection.discard(3000));
		written.fail(new Error("write failed"));
		await vi.advanceTimersByTimeAsync(10);

		expect(server.requests).toHaveLength(5);
		expect(calls(server.requests).slice(3)).toEqual(REVOKE_CALLS);
		expect(clears).toBe(1);
		expect(outcome()).toBe("pending");
		await vi.advanceTimersByTimeAsync(2990);
		expect(outcome()).toBe("resolved");

		clearing.open();
		expect(await submitted).toMatchObject({
			ok: true,
			value: { persisted: false },
		});
		expect(await connection.recheck()).toEqual(NO_CREDENTIAL);
	});

	it("REQ-007 AC-28 a save that commits after the quit starts is kept and nothing waits for later writes", async () => {
		const { connect, server, store } = setup(memoryStore());
		const writing = gate();
		const written = gate();
		let writes = 0;
		const connection = connect({
			read: () => store.read(),
			write: async (record) => {
				writes += 1;
				// A later write never settles.
				if (writes > 1) return new Promise<never>(() => {});
				writing.open();
				await written.passed;
				await store.write(record);
			},
			clear: () => store.clear(),
		});
		vi.useFakeTimers();
		void connection.submit(MANUAL);
		await writing.passed;
		void connection.acknowledgeLimited();

		const outcome = track(connection.discard(3000));
		written.open();
		await vi.advanceTimersByTimeAsync(10);

		expect(outcome()).toBe("resolved");
		expect(server.requests).toHaveLength(3);
		expect(store.file()).toEqual(STORED);
		expect(store.clears).toBe(0);
	});

	it("REQ-007 AC-28 a sign-out started before the quit still revokes and clears its record within the budget", async () => {
		const { server, store } = setup();
		const answered = gate();
		// The reply to the revoke is held back until the test releases it.
		const held: Transport = {
			run: (exchange, options) =>
				server.transport.run(
					(request, signal) =>
						exchange(async (url, init) => {
							const reply = await request(url, init);
							if (init.method === "DELETE") await answered.passed;
							return reply;
						}, signal),
					options,
				),
		};
		const connection = createDesktopConnection({ store, transport: held });
		expect(await connection.load()).toMatchObject({ ok: true });
		server.requests.length = 0;
		vi.useFakeTimers();
		const signingOut = connection.signOut();
		const revoke = await server.observed(REVOKE_ROUTE);

		const outcome = track(connection.discard(3000));
		await vi.advanceTimersByTimeAsync(10);

		expect(outcome()).toBe("pending");
		expect(revoke.aborted).toBe(false);
		answered.open();
		await vi.advanceTimersByTimeAsync(0);
		expect(outcome()).toBe("resolved");
		expect(await signingOut).toEqual(SIGNED_OUT);
		expect(store.file()).toBeNull();
		expect(calls(server.requests)).toEqual(REVOKE_CALLS);
	});

	it("REQ-007 AC-28 a sign-out that outlasts the quit budget does not hold the quit", async () => {
		const { connection, routes, server, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		server.requests.length = 0;
		routes[REVOKE_ROUTE] = "hang";
		vi.useFakeTimers();
		const signingOut = connection.signOut();
		await server.observed(REVOKE_ROUTE);

		const outcome = track(connection.discard(3000));
		await vi.advanceTimersByTimeAsync(2999);

		expect(outcome()).toBe("pending");
		await vi.advanceTimersByTimeAsync(1);
		expect(outcome()).toBe("resolved");
		// Let the hanging revoke reach its own timeout.
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await signingOut).toEqual(UNREACHABLE);
		expect(store.file()).toEqual(STORED);
	});

	it("REQ-007 AC-28 a sign-out queued behind a check at quit sends nothing", async () => {
		const { connection, routes, server, store } = setup();
		expect(await connection.load()).toMatchObject({ ok: true });
		server.requests.length = 0;
		routes["GET /health"] = "hang";
		vi.useFakeTimers();
		const rechecked = connection.recheck();
		// The load made the first health request.
		await server.observed("GET /health", 2);
		const signingOut = connection.signOut();

		const outcome = track(connection.discard(3000));
		await vi.advanceTimersByTimeAsync(0);

		expect(outcome()).toBe("resolved");
		expect(await rechecked).toEqual(UNREACHABLE);
		expect(await signingOut).toEqual(UNREACHABLE);
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`GET ${ORIGIN}/health undefined`,
		]);
		expect(store.file()).toEqual(STORED);
	});

	it("REQ-007 AC-28 with the real store, a failed replacement whose temp removal stalls is revoked within the budget", async () => {
		const dir = await realFs.mkdtemp(join(tmpdir(), "waw-session-"));
		tempDirs.push(dir);
		const renamed = gate();
		const store = createCredentialStore({
			dir,
			box: {
				isSecure: () => true,
				encryptString: (plain) => Buffer.from(plain),
				decryptString: (encrypted) => encrypted.toString(),
			},
			fs: {
				readFile: realFs.readFile,
				open: realFs.open,
				rename: () => {
					renamed.open();
					return Promise.reject(new Error("interrupted"));
				},
				rm: (path, options) =>
					String(path).endsWith(".tmp")
						? new Promise<never>(() => {})
						: realFs.rm(path, options),
			},
		});
		const { connect, server } = setup();
		const connection = connect(store);
		vi.useFakeTimers();
		void connection.submit(MANUAL);
		await renamed.passed;

		const outcome = track(connection.discard(3000));

		// The cleanup is real file work; the clock stays well short of the budget.
		await vi.waitFor(() => expect(outcome()).toBe("resolved"), {
			interval: 1,
			timeout: 1000,
		});
		expect(server.requests).toHaveLength(5);
		expect(calls(server.requests).slice(3)).toEqual(REVOKE_CALLS);
	});
});
