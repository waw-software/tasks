import type { ConnectReply } from "@waw/api-contract/connect";
import { type ExpoFetchLike, mobileFetch } from "./reply-fetch";
import {
	engineName,
	runFetchCheck,
	runReplyCheck,
	runStoreCheck,
	runUrlCheck,
	URL_CASES,
} from "./runtime-check";
import type { CredentialStore, StoredConnection } from "./types";

// The production wrapper, replaceable for the case that proves the check can fail.
jest.mock("./reply-fetch", () => {
	const actual = jest.requireActual("./reply-fetch");
	return { ...actual, mobileFetch: jest.fn(actual.mobileFetch) };
});

/** A Metro status reply whose stream gives these chunks, then ends. */
function statusReply(
	status: number,
	chunks: Uint8Array[] | null = [new Uint8Array([1])],
): ConnectReply {
	const left = [...(chunks ?? [])];
	return {
		status,
		headers: { get: () => null },
		body:
			chunks === null
				? null
				: {
						getReader: () => ({
							read: async () => {
								const value = left.shift();
								return value === undefined
									? { done: true }
									: { done: false, value };
							},
							cancel: async () => {},
							releaseLock: () => {},
						}),
					},
		text: async () => "",
	};
}

function fetchGiving(answer: () => Promise<ConnectReply>) {
	return jest.fn<ReturnType<ExpoFetchLike>, Parameters<ExpoFetchLike>>(answer);
}

const signalOf = (fetch: ReturnType<typeof fetchGiving>) =>
	fetch.mock.calls[0]?.[1].signal;

it("REQ-007 AC-28: the fetch check calls only the loopback Metro status URL", async () => {
	const fetch = fetchGiving(async () => statusReply(200));

	await expect(runFetchCheck(fetch)).resolves.toEqual({ ok: true });

	expect(fetch.mock.calls.map(([url]) => url)).toEqual([
		"http://127.0.0.1:8081/status",
	]);
	expect(signalOf(fetch)?.aborted).toBe(true);
});

it("REQ-007 AC-28: the fetch check omits credentials and refuses redirects", async () => {
	const fetch = fetchGiving(async () => statusReply(200));

	await runFetchCheck(fetch);

	expect(fetch.mock.calls[0]?.[1]).toMatchObject({
		method: "GET",
		credentials: "omit",
		redirect: "error",
	});
	expect(signalOf(fetch)?.aborted).toBe(true);
});

it("REQ-007 AC-28: the fetch check fails at status on a non-2xx reply", async () => {
	const fetch = fetchGiving(async () => statusReply(404));

	await expect(runFetchCheck(fetch)).resolves.toEqual({
		ok: false,
		step: "status",
	});
	expect(signalOf(fetch)?.aborted).toBe(true);
});

it.each([
	["no body", null],
	["an ended stream", []],
	["an empty chunk", [new Uint8Array(0)]],
])(
	"REQ-007 AC-28: the fetch check fails at body on no body or an empty read: %s",
	async (_name, chunks) => {
		const fetch = fetchGiving(async () => statusReply(200, chunks));

		await expect(runFetchCheck(fetch)).resolves.toEqual({
			ok: false,
			step: "body",
		});
		expect(signalOf(fetch)?.aborted).toBe(true);
	},
);

const stalledBody = (): ConnectReply => ({
	...statusReply(200),
	body: {
		getReader: () => ({
			read: () => new Promise<never>(() => {}),
			cancel: async () => {},
			releaseLock: () => {},
		}),
	},
});

// Neither fake listens to the signal: the deadline must hold without its help.
it.each([
	["no reply", () => new Promise<ConnectReply>(() => {})],
	["a stalled body", async () => stalledBody()],
])(
	"REQ-007 AC-28: the fetch check fails at timeout when the server does not answer: %s",
	async (_name, answer) => {
		jest.useFakeTimers();
		try {
			const fetch = fetchGiving(answer);
			let result: unknown = "pending";
			void runFetchCheck(fetch).then((value) => {
				result = value;
			});

			await jest.advanceTimersByTimeAsync(4_999);
			expect(result).toBe("pending");
			expect(signalOf(fetch)?.aborted).toBe(false);
			await jest.advanceTimersByTimeAsync(1);

			expect(result).toEqual({ ok: false, step: "timeout" });
			expect(signalOf(fetch)?.aborted).toBe(true);
			expect(jest.getTimerCount()).toBe(0);
		} finally {
			jest.useRealTimers();
		}
	},
);

it.each([
	["a passed check", async () => statusReply(200), { ok: true }],
	[
		"a thrown fetch",
		async (): Promise<ConnectReply> => {
			throw new Error("refused");
		},
		{ ok: false, step: "fetch" },
	],
])(
	"REQ-007 AC-28: the fetch check aborts its signal on every outcome: %s",
	async (_name, answer, expected) => {
		jest.useFakeTimers();
		try {
			const fetch = fetchGiving(answer);

			await expect(runFetchCheck(fetch)).resolves.toEqual(expected);

			expect(signalOf(fetch)?.aborted).toBe(true);
			expect(jest.getTimerCount()).toBe(0);
		} finally {
			jest.useRealTimers();
		}
	},
);

it("REQ-007 AC-28: the reply check passes on the path the production selector picks", async () => {
	await expect(runReplyCheck()).resolves.toEqual({ ok: true, path: "stream" });
});

it("REQ-007 AC-28: without a TextDecoder the reply check passes on the text path", async () => {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "TextDecoder");
	Reflect.deleteProperty(globalThis, "TextDecoder");
	try {
		await expect(runReplyCheck()).resolves.toEqual({ ok: true, path: "text" });
	} finally {
		if (descriptor) {
			Object.defineProperty(globalThis, "TextDecoder", descriptor);
		}
	}
});

it("REQ-007 AC-28: the reply check does not pass as stream when the wrapper reads with text()", async () => {
	// The production wrapper forced onto the text path while the selector says stream.
	const actual = jest.requireActual("./reply-fetch");
	jest
		.mocked(mobileFetch)
		.mockImplementationOnce((fetch) => actual.mobileFetch(fetch, "text"));

	await expect(runReplyCheck()).resolves.toEqual({
		ok: false,
		path: "text",
		step: "reader",
	});
});

it("REQ-007 AC-28: the reply check reports a wrapper that lets oversized JSON through", async () => {
	// Whatever the body holds, text() is a small valid reply and no body is passed on.
	jest
		.mocked(mobileFetch)
		.mockImplementationOnce((fetch) => async (url, init) => {
			const reply = await (fetch as ExpoFetchLike)(url, init);
			return {
				status: reply.status,
				headers: reply.headers,
				text: async () => '{"apiVersion":1,"capabilities":["connect"]}',
			};
		});

	await expect(runReplyCheck()).resolves.toEqual({
		ok: false,
		path: "stream",
		step: "oversized",
	});
});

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
