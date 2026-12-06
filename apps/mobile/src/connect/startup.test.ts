import { type ExpoFetchLike, mobileFetch } from "./reply-fetch";
import { createStartup } from "./startup";
import type { SecureStoreApi } from "./types";

// Every case passes its own fetch: the native module is never reached.
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

const KEY = "waw.connection.v1";
const SERVER = "https://tasks.example";
const SAVED_TOKEN = `waw_dev_${"S".repeat(43)}`;
const NEW_TOKEN = `waw_dev_${"N".repeat(43)}`;
const PAIRING_TOKEN = `waw_pair_${"P".repeat(43)}`;
const PAIRING_LINK = `${SERVER}/pair#token=${PAIRING_TOKEN}`;
const ID = "11111111-1111-4111-8111-111111111111";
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
const SAVED_ITEM = JSON.stringify({
	v: 1,
	serverUrl: SERVER,
	token: SAVED_TOKEN,
	limitedAck: null,
});

const pairing = { kind: "pairing", link: PAIRING_LINK } as const;

/** The Keychain boundary; a case says which operations it refuses. */
function fakeSecureStore(item?: string) {
	const items = new Map<string, string>();
	if (item !== undefined) items.set(KEY, item);
	const refused = { get: false, set: false, delete: false };
	const refuse = (operation: keyof typeof refused) => {
		if (refused[operation]) throw new Error(`${operation} refused`);
	};
	const api: SecureStoreApi = {
		async getItemAsync(key) {
			refuse("get");
			return items.get(key) ?? null;
		},
		async setItemAsync(key, value) {
			refuse("set");
			items.set(key, value);
		},
		async deleteItemAsync(key) {
			refuse("delete");
			items.delete(key);
		},
	};
	return { items, refused, api };
}

const raw = (status: number, body: string) => () =>
	new Response(body, { status });
const json = (status: number, body: unknown) =>
	raw(status, JSON.stringify(body));

/** The server boundary: raw replies by request line; a case replaces some. */
function fakeServer() {
	const requests: string[] = [];
	const routes: Record<string, () => Response> = {
		"GET /health": json(200, HEALTH),
		"GET /tokens/current": json(200, { id: ID }),
		"POST /tokens/pairing/redeem": json(201, { id: ID, token: NEW_TOKEN }),
		[`DELETE /tokens/${ID}`]: () => new Response(null, { status: 204 }),
	};
	const reply: ExpoFetchLike = async (url, init) => {
		const line = `${init.method} ${url.slice(SERVER.length)}`;
		requests.push(line);
		const route = routes[line];
		if (!route) throw new Error("no such route");
		return route();
	};
	return { requests, routes, fetch: mobileFetch(reply, "stream") };
}

function setup(item?: string) {
	const keychain = fakeSecureStore(item);
	const server = fakeServer();
	const start = () =>
		createStartup({ secureStore: keychain.api, fetch: server.fetch });
	return { keychain, server, start, startup: start() };
}

it("REQ-007 AC-28 an unreadable Keychain: load is signed out, storeUnreadable is true, the item is kept", async () => {
	const { keychain, server, startup } = setup(SAVED_ITEM);
	keychain.refused.get = true;
	expect(startup.storeUnreadable()).toBe(false);

	await expect(startup.connection.load()).resolves.toEqual(SIGNED_OUT);
	startup.endStartup();

	expect(startup.storeUnreadable()).toBe(true);
	expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);
	expect(server.requests).toEqual([]);
});

it("REQ-007 AC-28: a refused cleanup in the first read makes storeUnreadable true", async () => {
	const { keychain, startup } = setup("not a saved connection");
	keychain.refused.delete = true;

	await expect(startup.connection.load()).resolves.toEqual(SIGNED_OUT);

	expect(startup.storeUnreadable()).toBe(true);
});

it("REQ-007 AC-28: a refused removal after a write leaves storeUnreadable false", async () => {
	const { keychain, startup } = setup();
	keychain.refused.set = true;
	keychain.refused.delete = true;

	// The refused write makes the core remove the older record, also refused.
	await startup.connection.submit(pairing);

	expect(startup.storeUnreadable()).toBe(false);
});

it("REQ-007 AC-28: a refused removal after endStartup leaves storeUnreadable false", async () => {
	const { keychain, startup } = setup(SAVED_ITEM);
	await startup.connection.load();
	startup.endStartup();
	keychain.refused.delete = true;

	await expect(startup.connection.signOut()).resolves.toEqual({
		ok: false,
		error: "storage",
	});

	expect(startup.storeUnreadable()).toBe(false);
});

it("REQ-007 AC-28: a fresh startup after the Keychain recovers restores the connection", async () => {
	const { keychain, start, startup } = setup(SAVED_ITEM);
	keychain.refused.get = true;
	await startup.connection.load();
	keychain.refused.get = false;

	const fresh = start();

	await expect(fresh.connection.load()).resolves.toEqual({
		ok: true,
		value: VIEW,
	});
	expect(fresh.storeUnreadable()).toBe(false);
});

it("REQ-007 AC-28: a WAW 401 on /tokens/current clears the item", async () => {
	const { keychain, server, startup } = setup(SAVED_ITEM);
	server.routes["GET /tokens/current"] = json(401, { error: "unauthorized" });

	await expect(startup.connection.load()).resolves.toEqual(SIGNED_OUT);

	expect([...keychain.items]).toEqual([]);
	expect(startup.storeUnreadable()).toBe(false);
});

it("REQ-007 AC-28: a proxy 401 (non-WAW body) keeps the item and is an error", async () => {
	const { keychain, server, startup } = setup(SAVED_ITEM);
	server.routes["GET /tokens/current"] = raw(
		401,
		"<html>401 Authorization Required</html>",
	);

	await expect(startup.connection.load()).resolves.toEqual({
		ok: false,
		error: "invalid-response",
	});

	expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);
	expect(startup.storeUnreadable()).toBe(false);
});

it("REQ-007 AC-28: unreachable keeps the item", async () => {
	const { keychain, server, startup } = setup(SAVED_ITEM);
	server.routes["GET /tokens/current"] = () => {
		throw new Error("network down");
	};

	await expect(startup.connection.load()).resolves.toEqual({
		ok: false,
		error: "unreachable",
	});

	expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);
	expect(startup.storeUnreadable()).toBe(false);
});

it("REQ-010 AC-35: a v0 health on submit is invalid-response", async () => {
	const { keychain, server, startup } = setup();
	server.routes["GET /health"] = json(200, { ...HEALTH, apiVersion: 0 });

	// No health in the result: there is nothing for an update screen to show.
	await expect(startup.connection.submit(pairing)).resolves.toStrictEqual({
		ok: false,
		error: "invalid-response",
	});

	expect(server.requests).toEqual(["GET /health"]);
	expect([...keychain.items]).toEqual([]);
});

it("REQ-007 AC-28: a refused write gives persisted false", async () => {
	const { keychain, startup } = setup();
	keychain.refused.set = true;

	await expect(startup.connection.submit(pairing)).resolves.toEqual({
		ok: true,
		value: { ...VIEW, persisted: false },
	});

	expect([...keychain.items]).toEqual([]);
	expect(startup.storeUnreadable()).toBe(false);
});
