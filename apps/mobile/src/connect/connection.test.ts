import type { PlatformFetch } from "@waw/api-contract/connection";
import { fetch as expoFetch } from "expo/fetch";
import { createMobileConnection } from "./connection";
import type { ExpoFetchLike } from "./reply-fetch";
import type { SecureStoreApi } from "./types";

// Only the case without a fetch override reaches this module.
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

const KEY = "waw.connection.v1";
const SERVER = "https://tasks.example";
const OWNER_TOKEN = `waw_dev_${"O".repeat(43)}`;
const NEW_TOKEN = `waw_dev_${"N".repeat(43)}`;
const OLD_TOKEN = `waw_dev_${"L".repeat(43)}`;
const PAIRING_TOKEN = `waw_pair_${"P".repeat(43)}`;
const PAIRING_LINK = `${SERVER}/pair#token=${PAIRING_TOKEN}`;
const NEW_ID = "11111111-1111-4111-8111-111111111111";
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
const SIGNED_OUT = { ok: true, value: null };
const VIEW = {
	serverUrl: SERVER,
	health: HEALTH,
	persisted: true,
	limitedAccepted: false,
};

const itemOf = (token: string, serverUrl = SERVER) =>
	JSON.stringify({ v: 1, serverUrl, token, limitedAck: null });
const OLD_ITEM = itemOf(OLD_TOKEN, "https://old.example");

const manual = {
	kind: "manual",
	serverUrl: SERVER,
	token: OWNER_TOKEN,
} as const;
const pairing = { kind: "pairing", link: PAIRING_LINK } as const;

/** A platform error that quotes a secret, as a real one may. */
const leak = () => new Error(`refused ${NEW_TOKEN} ${OWNER_TOKEN}`);

function deferred() {
	let resolve = () => {};
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

/** The Keychain boundary; each case makes its own, so no item outlives a case. */
function fakeSecureStore(item?: string) {
	const items = new Map<string, string>();
	if (item !== undefined) items.set(KEY, item);
	const fake = {
		items,
		deletes: 0,
		getError: null as Error | null,
		setError: null as Error | null,
		/** How many of the next removals are refused. */
		refusedDeletes: 0,
		/** When set, a write reports that it was reached and waits to be released. */
		setPause: null as {
			reached: () => void;
			release: Promise<void>;
		} | null,
		api: {
			async getItemAsync(key) {
				if (fake.getError) throw fake.getError;
				return items.get(key) ?? null;
			},
			async setItemAsync(key, value) {
				if (fake.setPause) {
					fake.setPause.reached();
					await fake.setPause.release;
				}
				if (fake.setError) throw fake.setError;
				items.set(key, value);
			},
			async deleteItemAsync(key) {
				fake.deletes += 1;
				if (fake.refusedDeletes > 0) {
					fake.refusedDeletes -= 1;
					throw leak();
				}
				items.delete(key);
			},
		} satisfies SecureStoreApi,
	};
	return fake;
}

const json = (status: number, body: unknown) => () =>
	new Response(JSON.stringify(body), { status });

type Route =
	| "GET /health"
	| "GET /tokens/current"
	| "POST /tokens/pairing/redeem"
	| "POST /tokens"
	| `DELETE /tokens/${string}`;

/** The server boundary; a case replaces the routes it changes. */
function fakeServer() {
	const requests: { line: string; authorization: string | undefined }[] = [];
	const credential = { id: NEW_ID, token: NEW_TOKEN };
	const routes: Partial<Record<Route, () => Response>> = {
		"GET /health": json(200, HEALTH),
		"GET /tokens/current": json(200, { id: NEW_ID }),
		"POST /tokens/pairing/redeem": json(201, credential),
		"POST /tokens": json(201, credential),
		[`DELETE /tokens/${NEW_ID}`]: () => new Response(null, { status: 204 }),
	};
	const fetch: PlatformFetch<AbortSignal> = async (url, init) => {
		const line = `${init.method} ${url.slice(SERVER.length)}`;
		requests.push({ line, authorization: init.headers.authorization });
		const route = routes[line as Route];
		if (!url.startsWith(`${SERVER}/`) || !route) throw leak();
		return route();
	};
	return { requests, routes, fetch };
}

/** Every result and rejection of the case; none may name a token. */
let outcomes: unknown[] = [];

afterEach(() => {
	const seen = outcomes.map((outcome) =>
		outcome instanceof Error
			? `${outcome.message} ${outcome.stack} ${String(outcome.cause)}`
			: JSON.stringify(outcome),
	);
	outcomes = [];
	expect(seen.join("\n")).not.toMatch(/waw_(dev|pair)_/);
});

async function seen<T>(call: Promise<T>): Promise<T> {
	try {
		const result = await call;
		outcomes.push(result);
		return result;
	} catch (error) {
		outcomes.push(error);
		throw error;
	}
}

function setup(item?: string) {
	const keychain = fakeSecureStore(item);
	const server = fakeServer();
	const connect = () =>
		createMobileConnection({ fetch: server.fetch, secureStore: keychain.api });
	return { keychain, server, connect, connection: connect() };
}

it("REQ-007 AC-28: a pairing link connects and the phone's own token is saved in waw.connection.v1", async () => {
	const { keychain, server, connection } = setup();

	await expect(seen(connection.submit(pairing))).resolves.toEqual({
		ok: true,
		value: VIEW,
	});

	expect([...keychain.items]).toEqual([[KEY, itemOf(NEW_TOKEN)]]);
	expect(server.requests.map((request) => request.line)).toEqual([
		"GET /health",
		"POST /tokens/pairing/redeem",
	]);
});

it("REQ-007 AC-28: a manual owner token is exchanged and never saved", async () => {
	const { keychain, server, connection } = setup();
	const written: string[] = [];
	const write = keychain.api.setItemAsync;
	keychain.api.setItemAsync = async (key, value) => {
		written.push(value);
		await write(key, value);
	};

	await expect(seen(connection.submit(manual))).resolves.toEqual({
		ok: true,
		value: VIEW,
	});

	expect(written).toEqual([itemOf(NEW_TOKEN)]);
	expect(server.requests).toContainEqual({
		line: "POST /tokens",
		authorization: `Bearer ${OWNER_TOKEN}`,
	});
});

it("REQ-007 AC-28: a saved connection is restored on load", async () => {
	const { server, connect, connection } = setup();
	await seen(connection.submit(pairing));
	server.requests.length = 0;

	await expect(seen(connect().load())).resolves.toEqual({
		ok: true,
		value: VIEW,
	});

	expect(server.requests).toEqual([
		{ line: "GET /tokens/current", authorization: `Bearer ${NEW_TOKEN}` },
		{ line: "GET /health", authorization: undefined },
	]);
});

it("REQ-007 AC-28: an unreadable Keychain gives the signed-out result and keeps the item", async () => {
	const { keychain, server, connection } = setup(itemOf(NEW_TOKEN));
	keychain.getError = leak();

	await expect(seen(connection.load())).resolves.toEqual(SIGNED_OUT);

	expect(keychain.deletes).toBe(0);
	expect(keychain.items.get(KEY)).toBe(itemOf(NEW_TOKEN));
	expect(server.requests).toEqual([]);
});

it("REQ-007 AC-28: a failed replacement over an older item works in memory and is never restored", async () => {
	const { keychain, connect, connection } = setup(OLD_ITEM);
	keychain.setError = leak();

	await expect(seen(connection.submit(pairing))).resolves.toEqual({
		ok: true,
		value: { ...VIEW, persisted: false },
	});
	await expect(seen(connection.recheck())).resolves.toEqual({
		ok: true,
		value: { ...VIEW, persisted: false },
	});

	expect(keychain.deletes).toBe(1);
	await expect(seen(connect().load())).resolves.toEqual(SIGNED_OUT);
});

it("REQ-007 AC-28: a refused cleanup is retried at sign-out", async () => {
	const { keychain, server, connection } = setup(OLD_ITEM);
	keychain.setError = leak();
	keychain.refusedDeletes = 1;
	await seen(connection.submit(pairing));
	expect(keychain.items.get(KEY)).toBe(OLD_ITEM);

	await expect(seen(connection.signOut())).resolves.toEqual(SIGNED_OUT);

	expect(server.requests).toContainEqual({
		line: `DELETE /tokens/${NEW_ID}`,
		authorization: `Bearer ${NEW_TOKEN}`,
	});
	expect(keychain.deletes).toBe(2);
	expect(keychain.items.has(KEY)).toBe(false);
});

it("REQ-007 AC-28: a sign-out while the Keychain write is in flight revokes the new token and leaves no item", async () => {
	const { keychain, server, connection } = setup();
	const reached = deferred();
	const release = deferred();
	keychain.setPause = { reached: reached.resolve, release: release.promise };

	const submitted = seen(connection.submit(pairing));
	const signedOut = seen(connection.signOut());
	// Handled from the start; its result is asserted below.
	signedOut.catch(() => {});
	// A stub that rejects at once must fail the case, not hang it.
	await Promise.race([reached.promise, submitted]);
	expect(server.requests.map((request) => request.line)).toEqual([
		"GET /health",
		"POST /tokens/pairing/redeem",
	]);
	release.resolve();

	await expect(submitted).resolves.toEqual({ ok: true, value: VIEW });
	await expect(signedOut).resolves.toEqual(SIGNED_OUT);
	expect(server.requests.at(-1)).toEqual({
		line: `DELETE /tokens/${NEW_ID}`,
		authorization: `Bearer ${NEW_TOKEN}`,
	});
	expect(keychain.items.has(KEY)).toBe(false);
});

it("REQ-007 AC-28: only the server's own 401 forgets the saved token", async () => {
	const { keychain, server, connection } = setup(itemOf(NEW_TOKEN));
	server.routes["GET /tokens/current"] = json(401, {});

	await expect(seen(connection.load())).resolves.toEqual({
		ok: false,
		error: "invalid-response",
	});
	expect(keychain.items.get(KEY)).toBe(itemOf(NEW_TOKEN));

	server.routes["GET /tokens/current"] = json(401, { error: "unauthorized" });

	await expect(seen(connection.load())).resolves.toEqual(SIGNED_OUT);
	expect(keychain.items.has(KEY)).toBe(false);
});

it("REQ-007 AC-28: sign-out revokes the token and removes the item", async () => {
	const { keychain, server, connection } = setup(itemOf(NEW_TOKEN));
	await seen(connection.load());

	await expect(seen(connection.signOut())).resolves.toEqual(SIGNED_OUT);

	expect(server.requests.at(-1)).toEqual({
		line: `DELETE /tokens/${NEW_ID}`,
		authorization: `Bearer ${NEW_TOKEN}`,
	});
	expect(keychain.items.has(KEY)).toBe(false);
});

it("REQ-007 AC-28: a revoke that fails keeps the connection", async () => {
	const { keychain, server, connection } = setup(itemOf(NEW_TOKEN));
	await seen(connection.load());
	server.routes[`DELETE /tokens/${NEW_ID}`] = () => {
		throw leak();
	};

	await expect(seen(connection.signOut())).resolves.toEqual({
		ok: false,
		error: "unreachable",
	});

	expect(keychain.items.get(KEY)).toBe(itemOf(NEW_TOKEN));
	await expect(seen(connection.recheck())).resolves.toEqual({
		ok: true,
		value: VIEW,
	});
});

it("REQ-007 AC-28: without a fetch override every request goes through expo/fetch, omitting credentials and refusing redirects", async () => {
	const { keychain, server } = setup();
	const moduleFetch = jest.mocked(expoFetch as unknown as ExpoFetchLike);
	moduleFetch.mockImplementation((url, init) =>
		server.fetch(url, init as Parameters<PlatformFetch<AbortSignal>>[1]),
	);
	// jest-expo's global fetch is the mocked module's own function: the global
	// gets a stand-in of its own, so a default that used it would be seen.
	const globalFetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	Object.defineProperty(globalThis, "fetch", {
		configurable: true,
		value: globalFetch,
	});

	try {
		const connection = createMobileConnection({ secureStore: keychain.api });

		await expect(seen(connection.submit(pairing))).resolves.toEqual({
			ok: true,
			value: VIEW,
		});
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "fetch", descriptor);
	}

	expect(globalFetch).not.toHaveBeenCalled();
	expect(
		moduleFetch.mock.calls.map(([url, { credentials, redirect }]) => ({
			url,
			credentials,
			redirect,
		})),
	).toEqual(
		[`${SERVER}/health`, `${SERVER}/tokens/pairing/redeem`].map((url) => ({
			url,
			credentials: "omit",
			redirect: "error",
		})),
	);
});

// The afterEach above holds every other case of this file to the same rule.
it("REQ-007 AC-28: no result or rejection names the token", async () => {
	const { keychain, server, connection } = setup();
	server.routes["POST /tokens/pairing/redeem"] = () => {
		throw leak();
	};
	await seen(connection.submit(pairing));
	server.routes["POST /tokens/pairing/redeem"] = json(201, {
		id: NEW_ID,
		token: NEW_TOKEN,
	});
	server.routes["POST /tokens"] = json(201, { token: NEW_TOKEN });
	await seen(connection.submit(manual));
	keychain.setError = leak();
	keychain.refusedDeletes = 2;
	await seen(connection.submit(pairing));
	await seen(connection.signOut());
	await seen(connection.probe(PAIRING_LINK));

	expect(outcomes).toEqual([
		{ ok: false, error: "unreachable" },
		{ ok: false, error: "invalid-response" },
		{ ok: true, value: { ...VIEW, persisted: false } },
		{ ok: false, error: "storage" },
		{ ok: true, value: { serverUrl: SERVER, health: HEALTH } },
	]);
});
