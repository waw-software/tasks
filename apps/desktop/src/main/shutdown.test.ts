import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECT_CHANNELS, type ConnectMethod } from "../preload/channels";
import { createDesktopConnection } from "./connection";
import {
	type FakeRoute,
	fakeServer,
	HEALTH_FULL,
	MINTED,
	memoryStore,
	ORIGIN,
	OWNER_TOKEN,
} from "./connection.fakes";
import { type IpcEventLike, type IpcMainLike, isTrustedSender } from "./ipc";
import type { CredentialStore } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const MANUAL = {
	kind: "manual",
	serverUrl: ORIGIN,
	token: OWNER_TOKEN,
} as const;

const STORED = { serverUrl: ORIGIN, token: MINTED.token, limitedAck: null };

/** A store in which nothing can be saved. */
function readOnlyStore() {
	const store = memoryStore();
	store.failWrites = true;
	return store;
}

/** A saved record whose removal waits until the test releases it. */
function gatedRemovalStore() {
	const store = memoryStore({ kind: "found", connection: STORED });
	const clear = store.clear;
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let started: () => void = () => undefined;
	const clearCalled = new Promise<void>((resolve) => {
		started = resolve;
	});
	store.clear = async () => {
		started();
		await gate;
		await clear();
	};
	return { store, clearCalled, release };
}

/** A server that answers everything, with the given routes replaced. */
function healthyRoutes(
	replaced: Record<string, FakeRoute> = {},
): Record<string, FakeRoute> {
	return {
		"GET /health": { status: 200, body: HEALTH_FULL },
		"GET /tokens/current": { status: 200, body: { id: DEVICE_ID } },
		"POST /tokens": { status: 201, body: MINTED },
		[`DELETE /tokens/${DEVICE_ID}`]: { status: 204 },
		...replaced,
	};
}

/** The real connection behind the wired handlers; by default nothing can be saved. */
function wired(
	store: CredentialStore = readOnlyStore(),
	initialRoutes: Record<string, FakeRoute> = {},
) {
	const routes = healthyRoutes(initialRoutes);
	const server = fakeServer(routes);
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const mainFrame = { url: APP_URL };
	let quits = 0;
	const shutdown = wireConnection({
		ipc: {
			handle: (channel, listener) => {
				handlers.set(channel, listener);
			},
		},
		connection: createDesktopConnection({
			store,
			transport: server.transport,
		}),
		isTrustedSender: (event) =>
			isTrustedSender(event, {
				mainFrame: () => mainFrame,
				appUrl: APP_URL,
			}),
		quit: () => {
			quits += 1;
		},
	});
	const trusted: IpcEventLike = { senderFrame: mainFrame };
	function invoke(method: ConnectMethod, event: IpcEventLike, arg?: unknown) {
		const listener = handlers.get(CONNECT_CHANNELS[method]);
		if (!listener) throw new Error(`no handler for ${method}`);
		return listener(event, arg);
	}
	let prevented = 0;
	function requestQuit() {
		shutdown.onBeforeQuit({
			preventDefault: () => {
				prevented += 1;
			},
		});
	}
	return {
		routes,
		server,
		trusted,
		invoke,
		requestQuit,
		quits: () => quits,
		prevented: () => prevented,
	};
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

describe("wireConnection: shutdown", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("REQ-007 AC-28: a connect call after shutdown starts is refused and never reaches the server", async () => {
		const { server, trusted, invoke, requestQuit, quits, prevented } = wired();
		expect(await invoke("submit", trusted, MANUAL)).toMatchObject({
			ok: true,
			value: { persisted: false },
		});
		server.requests.length = 0;

		requestQuit();
		await expect(invoke("submit", trusted, MANUAL)).rejects.toThrow("refused");
		await vi.advanceTimersByTimeAsync(3000);

		expect(prevented()).toBe(1);
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`DELETE ${ORIGIN}/tokens/${DEVICE_ID} Bearer ${MINTED.token}`,
		]);
		expect(quits()).toBe(1);
	});

	it("REQ-007 AC-28 a call made just before the quit sends no request", async () => {
		const { server, trusted, invoke, requestQuit, quits } = wired();
		expect(await invoke("submit", trusted, MANUAL)).toMatchObject({
			ok: true,
			value: { persisted: false },
		});

		const rechecked = invoke("recheck", trusted);
		requestQuit();
		await vi.advanceTimersByTimeAsync(0);

		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/health undefined`,
			`GET ${ORIGIN}/tokens/current Bearer ${OWNER_TOKEN}`,
			`POST ${ORIGIN}/tokens Bearer ${OWNER_TOKEN}`,
			`GET ${ORIGIN}/tokens/current Bearer ${MINTED.token}`,
			`DELETE ${ORIGIN}/tokens/${DEVICE_ID} Bearer ${MINTED.token}`,
		]);
		expect(await rechecked).toMatchObject({ ok: false });
		expect(quits()).toBe(1);
	});

	it("REQ-007 AC-28 a submit whose mint is in flight at quit is cancelled at once", async () => {
		const { server, trusted, invoke, requestQuit, quits } = wired(undefined, {
			"POST /tokens": "hang",
		});
		const submitted = invoke("submit", trusted, MANUAL);
		const mint = await server.observed("POST /tokens");

		requestQuit();
		await vi.advanceTimersByTimeAsync(0);

		expect(mint.aborted).toBe(true);
		expect(quits()).toBe(1);
		expect(await submitted).toEqual({ ok: false, error: "unreachable" });
		expect(calls(server.requests)).toEqual([
			`GET ${ORIGIN}/health undefined`,
			`GET ${ORIGIN}/tokens/current Bearer ${OWNER_TOKEN}`,
			`POST ${ORIGIN}/tokens Bearer ${OWNER_TOKEN}`,
		]);
	});

	it("REQ-007 AC-28 a record removal in flight at quit gets the remaining budget and no more", async () => {
		/** Signs out, queues an unrelated submit, and quits during the removal. */
		async function quitDuringRemoval() {
			const removal = gatedRemovalStore();
			const app = wired(removal.store);
			expect(await app.invoke("load", app.trusted)).toMatchObject({ ok: true });
			const signedOut = app.invoke("signOut", app.trusted);
			await removal.clearCalled;
			app.routes["GET /health"] = "hang";
			const submitted = app.invoke("submit", app.trusted, MANUAL);
			app.requestQuit();
			return { ...app, ...removal, signedOut, submitted };
		}

		const finishing = await quitDuringRemoval();
		await vi.advanceTimersByTimeAsync(10);
		expect(finishing.quits()).toBe(0);
		finishing.release();
		await vi.advanceTimersByTimeAsync(0);

		expect(finishing.quits()).toBe(1);
		expect(await finishing.signedOut).toEqual({ ok: true, value: null });
		expect(finishing.store.file()).toBeNull();
		const server = fakeServer(healthyRoutes());
		const relaunched = createDesktopConnection({
			store: finishing.store,
			transport: server.transport,
		});
		expect(await relaunched.load()).toEqual({ ok: true, value: null });
		expect(server.requests).toEqual([]);
		expect(await finishing.submitted).toEqual({
			ok: false,
			error: "unreachable",
		});

		const stalled = await quitDuringRemoval();
		await vi.advanceTimersByTimeAsync(2999);
		expect(stalled.quits()).toBe(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(stalled.quits()).toBe(1);
	});

	it("REQ-007 AC-28: the sender check still applies while running", async () => {
		const { server, invoke } = wired();

		await expect(
			invoke("submit", { senderFrame: { url: APP_URL } }, MANUAL),
		).rejects.toThrow("refused");

		expect(server.requests).toEqual([]);
	});
});
