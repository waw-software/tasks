import {
	engineName,
	runStoreCheck,
	runUrlCheck,
	URL_CASES,
} from "./runtime-check";
import type { CredentialStore, StoredConnection } from "./types";

// A Map-backed store: the boundary the round trip runs against.
function fakeStore(overrides: Partial<CredentialStore> = {}) {
	const records = new Map<string, StoredConnection>();
	const store: CredentialStore = {
		read: async () => {
			const connection = records.get("record");
			return connection ? { kind: "found", connection } : { kind: "none" };
		},
		write: async (connection) => {
			records.set("record", { ...connection });
		},
		clear: async () => {
			records.delete("record");
		},
		...overrides,
	};
	return { records, store };
}

it("REQ-007 AC-28: the shared client's URL cases pass under the app's URL", () => {
	expect(
		(URL as unknown as Record<symbol, unknown>)[Symbol.for("expo.builtin")],
	).toBe(true);

	expect(runUrlCheck()).toEqual({
		passed: URL_CASES.length,
		total: URL_CASES.length,
		failed: [],
	});
	expect(URL_CASES.length).toBeGreaterThanOrEqual(12);
});

it("REQ-007 AC-28: a wrong expectation is reported by name", () => {
	expect(
		runUrlCheck([
			{ name: "bad", run: () => "x", expected: "y" },
			{
				name: "throws",
				run: () => {
					throw new Error("x");
				},
				expected: 1,
			},
		]),
	).toEqual({ passed: 0, total: 2, failed: ["bad", "throws"] });
});

it("REQ-007 AC-28: the store round trip writes, reads back and clears a disposable record", async () => {
	const written: StoredConnection[] = [];
	const { records, store } = fakeStore();
	const write = store.write;
	store.write = async (connection) => {
		written.push(connection);
		await write(connection);
	};

	await expect(runStoreCheck(store)).resolves.toEqual({ ok: true });

	expect(written).toEqual([
		{
			serverUrl: "https://check.example",
			token: `waw_dev_${"A".repeat(43)}`,
			limitedAck: null,
		},
	]);
	expect(records.size).toBe(0);
});

it("REQ-007 AC-28: a store round trip that reads back something else names the step", async () => {
	const unread = fakeStore({ read: async () => ({ kind: "none" }) });
	await expect(runStoreCheck(unread.store)).resolves.toEqual({
		ok: false,
		step: "read",
	});
	expect(unread.records.size).toBe(0);

	const changed = fakeStore({
		read: async () => ({
			kind: "found",
			connection: {
				serverUrl: "https://other.example",
				token: `waw_dev_${"A".repeat(43)}`,
				limitedAck: null,
			},
		}),
	});
	await expect(runStoreCheck(changed.store)).resolves.toEqual({
		ok: false,
		step: "read",
	});

	const refused = fakeStore({
		write: async () => {
			throw new Error("refused");
		},
		clear: async () => {
			throw new Error("refused");
		},
	});
	await expect(runStoreCheck(refused.store)).resolves.toEqual({
		ok: false,
		step: "write",
	});

	const kept = fakeStore({ clear: async () => {} });
	await expect(runStoreCheck(kept.store)).resolves.toEqual({
		ok: false,
		step: "clear",
	});
});

it("REQ-007 AC-28: the engine is Hermes only when HermesInternal is an object", () => {
	const globals = globalThis as { HermesInternal?: unknown };
	expect(engineName()).toBe("other");
	globals.HermesInternal = {};
	try {
		expect(engineName()).toBe("Hermes");
	} finally {
		delete globals.HermesInternal;
	}
});
