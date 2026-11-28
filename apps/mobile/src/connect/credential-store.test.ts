import type { LimitedAck } from "@waw/api-contract/connect";
import * as SecureStore from "expo-secure-store";
import {
	CONNECTION_KEY,
	createCredentialStore,
	STORE_OPTIONS,
} from "./credential-store";
import type { SecureStoreApi, StoredConnection } from "./types";

const TOKEN = `waw_dev_${"A".repeat(43)}`;
const SERVER = "https://x.example";
const KEY = "waw.connection.v1";

const connection: StoredConnection = {
	serverUrl: SERVER,
	token: TOKEN,
	limitedAck: null,
};

/** What a later write puts in place of `connection`. */
const replacement: StoredConnection = {
	serverUrl: "https://y.example",
	token: `waw_dev_${"B".repeat(43)}`,
	limitedAck: { serverUrl: "https://y.example", capabilityKey: "[]" },
};

/** A well-formed item as it lies in the Keychain; each case overrides one field. */
const record = (overrides: Record<string, unknown> = {}) =>
	JSON.stringify({
		v: 1,
		serverUrl: SERVER,
		token: TOKEN,
		limitedAck: null,
		...overrides,
	});

type Call = {
	op: "get" | "set" | "delete";
	key: string;
	options: SecureStore.SecureStoreOptions | undefined;
};

function deferred() {
	let resolve = () => {};
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function fakeSecureStore() {
	const items = new Map<string, string>();
	const calls: Call[] = [];
	const fake = {
		items,
		calls,
		getError: null as Error | null,
		setError: null as Error | null,
		deleteError: null as Error | null,
		/** When set, a removal reports that it was reached and waits to be released. */
		deletePause: null as {
			reached: () => void;
			release: Promise<void>;
		} | null,
		api: {
			async getItemAsync(key, options) {
				calls.push({ op: "get", key, options });
				if (fake.getError) throw fake.getError;
				return items.get(key) ?? null;
			},
			async setItemAsync(key, value, options) {
				calls.push({ op: "set", key, options });
				if (fake.setError) throw fake.setError;
				items.set(key, value);
			},
			async deleteItemAsync(key, options) {
				calls.push({ op: "delete", key, options });
				if (fake.deletePause) {
					fake.deletePause.reached();
					await fake.deletePause.release;
				}
				if (fake.deleteError) throw fake.deleteError;
				items.delete(key);
			},
		} satisfies SecureStoreApi,
	};
	return fake;
}

/** The error a promise rejects with; fails the test when it resolves. */
async function rejection(promise: Promise<unknown>): Promise<Error> {
	try {
		await promise;
	} catch (error) {
		return error as Error;
	}
	throw new Error("expected a rejection");
}

describe("credential store", () => {
	let fake: ReturnType<typeof fakeSecureStore>;
	let store: ReturnType<typeof createCredentialStore>;

	beforeEach(() => {
		fake = fakeSecureStore();
		store = createCredentialStore({ secureStore: fake.api });
	});

	it.each([
		["without a limited choice", connection],
		["with a limited choice", replacement],
	])("REQ-007 AC-28: reads back what it wrote %s", async (_name, saved) => {
		await store.write(saved);

		expect(await store.read()).toEqual({ kind: "found", connection: saved });
	});

	it("REQ-007 AC-28: keeps the record in one item", async () => {
		await store.write(replacement);

		expect(CONNECTION_KEY).toBe(KEY);
		expect([...fake.items.keys()]).toEqual([KEY]);
		expect(JSON.parse(fake.items.get(KEY) ?? "")).toEqual({
			v: 1,
			serverUrl: "https://y.example",
			token: `waw_dev_${"B".repeat(43)}`,
			limitedAck: { serverUrl: "https://y.example", capabilityKey: "[]" },
		});

		fake.items.clear();
		await createCredentialStore({
			secureStore: fake.api,
			key: "waw.other",
		}).write(connection);

		expect([...fake.items.keys()]).toEqual(["waw.other"]);
	});

	it("REQ-007 AC-28: passes this-device-only after-first-unlock on every call", async () => {
		await store.write(connection);
		await store.read();
		await store.clear();

		expect(SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY).toEqual(
			expect.any(Number),
		);
		expect(fake.calls.map((call) => call.op)).toEqual(["set", "get", "delete"]);
		for (const call of fake.calls) {
			expect(call.options?.keychainAccessible).toBe(
				SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
			);
			expect(call.options).toEqual(STORE_OPTIONS);
		}
	});

	it("REQ-007 AC-28: nothing saved reads as none", async () => {
		expect(await store.read()).toEqual({ kind: "none" });
	});

	it.each([
		["text that is not JSON", "not json"],
		["JSON null", "null"],
		["an empty object", "{}"],
		["another version", record({ v: 2 })],
		[
			"an address that is not canonical",
			record({ serverUrl: "https://x.example/" }),
		],
		["a plain-HTTP address", record({ serverUrl: "http://x.example" })],
		["a pairing token", record({ token: `waw_pair_${"A".repeat(43)}` })],
		["a broken limited choice", record({ limitedAck: { serverUrl: 1 } })],
		[
			"a limited choice with an extra field",
			record({
				limitedAck: { serverUrl: SERVER, capabilityKey: "[]", extra: "x" },
			}),
		],
		["a missing limited choice", record({ limitedAck: undefined })],
	])(
		"REQ-007 AC-28: removes a record that is not a connection (%s)",
		async (_name, stored) => {
			fake.items.set(KEY, stored);

			expect(await store.read()).toEqual({ kind: "none" });
			expect(fake.items.has(KEY)).toBe(false);
		},
	);

	it("REQ-007 AC-28: a refused cleanup of a malformed record rejects", async () => {
		const stored = record({ v: 2 });
		fake.items.set(KEY, stored);
		fake.deleteError = new Error(`cannot delete ${stored}`);

		const error = await rejection(store.read());

		expect(error.message).toBe("secure storage refused the removal");
		expect(String(error)).not.toContain(TOKEN);
		expect(error.cause).toBeUndefined();
		expect(fake.items.get(KEY)).toBe(stored);
	});

	it("REQ-007 AC-28: a Keychain that throws on read keeps the record", async () => {
		fake.items.set(KEY, record());
		fake.getError = new Error("interaction is not allowed");

		expect(await store.read()).toEqual({ kind: "unavailable" });
		expect(fake.items.get(KEY)).toBe(record());
	});

	it("REQ-007 AC-28: a refused write rejects and keeps the old record", async () => {
		fake.items.set(KEY, record());
		fake.setError = new Error("no space");

		await expect(store.write(replacement)).rejects.toThrow(
			"secure storage refused the write",
		);
		expect(fake.items.get(KEY)).toBe(record());

		// A refusal does not stop the operations that follow it.
		fake.setError = null;
		await store.write(replacement);
		expect(await store.read()).toEqual({
			kind: "found",
			connection: replacement,
		});
	});

	it("REQ-007 AC-28: clear removes the record and resolves when there is none", async () => {
		fake.items.set(KEY, record());

		await expect(store.clear()).resolves.toBeUndefined();
		await expect(store.clear()).resolves.toBeUndefined();

		expect(fake.items.has(KEY)).toBe(false);
	});

	it("REQ-007 AC-28: a refused removal rejects", async () => {
		fake.items.set(KEY, record());
		fake.deleteError = new Error("denied");

		await expect(store.clear()).rejects.toThrow(
			"secure storage refused the removal",
		);
		expect(fake.items.get(KEY)).toBe(record());
	});

	it("REQ-007 AC-28: no rejection names the token", async () => {
		fake.setError = new Error(`refused ${TOKEN}`);
		fake.deleteError = new Error(`refused ${TOKEN}`);

		const errors = [
			await rejection(store.write(connection)),
			await rejection(store.clear()),
		];

		for (const error of errors) {
			expect(error.message).not.toContain(TOKEN);
			expect(String(error)).not.toContain(TOKEN);
			expect(error.cause).toBeUndefined();
		}
	});

	it("REQ-007 AC-28: a write that overlaps a malformed cleanup is kept", async () => {
		fake.items.set(KEY, "not json");
		const reached = deferred();
		const release = deferred();
		fake.deletePause = { reached: reached.resolve, release: release.promise };

		const reading = store.read();
		await reached.promise;
		const writing = store.write(connection);
		// Lets a write that does not wait for the cleanup finish before it.
		await new Promise((done) => setTimeout(done, 0));
		release.resolve();
		await Promise.all([reading, writing]);

		expect(await store.read()).toEqual({ kind: "found", connection });
	});

	it("REQ-007 AC-28: two stores on the same key do not undo each other's write", async () => {
		const key = "waw.test.shared";
		const first = createCredentialStore({ secureStore: fake.api, key });
		const second = createCredentialStore({ secureStore: fake.api, key });
		fake.items.set(key, "not json");
		const reached = deferred();
		const release = deferred();
		fake.deletePause = { reached: reached.resolve, release: release.promise };

		const reading = first.read();
		await reached.promise;
		const writing = second.write(connection);
		// Lets a write that does not wait for the cleanup finish before it.
		await new Promise((done) => setTimeout(done, 0));
		release.resolve();
		await Promise.all([reading, writing]);

		expect(await first.read()).toEqual({ kind: "found", connection });
		expect(await second.read()).toEqual({ kind: "found", connection });
	});

	it("REQ-007 AC-28: a limited choice with extra fields is saved with its two fields", async () => {
		const limitedAck = { serverUrl: SERVER, capabilityKey: "[]", extra: 1 };

		await store.write({ ...connection, limitedAck: limitedAck as LimitedAck });

		expect(await store.read()).toStrictEqual({
			kind: "found",
			connection: {
				serverUrl: SERVER,
				token: TOKEN,
				limitedAck: { serverUrl: SERVER, capabilityKey: "[]" },
			},
		});
	});

	it.each([
		["an address that is not canonical", { serverUrl: "https://x.example/" }],
		["a plain-HTTP address", { serverUrl: "http://x.example" }],
		["a pairing token", { token: `waw_pair_${"C".repeat(43)}` }],
	])(
		"REQ-007 AC-28: a connection that read would refuse is not saved (%s)",
		async (_name, override) => {
			fake.items.set(KEY, record());
			const refused = { ...connection, ...override };

			const error = await rejection(store.write(refused));

			expect(error.message).toBe("not a connection to save");
			expect(String(error)).not.toContain(refused.token);
			expect(fake.calls.map((call) => call.op)).toEqual([]);
			expect(await store.read()).toEqual({ kind: "found", connection });
		},
	);
});
