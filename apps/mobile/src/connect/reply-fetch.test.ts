import { type ConnectReply, probeHealth } from "@waw/api-contract/connect";
import {
	createTransport,
	DEFAULT_TIMEOUT_MS,
} from "@waw/api-contract/connection";
import { fetch as expoFetch, type FetchRequestInit } from "expo/fetch";
import { type ExpoFetchLike, mobileFetch, replyPath } from "./reply-fetch";

jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

const SERVER = "https://tasks.example";
const SMALL_HEALTH = '{"apiVersion":1,"capabilities":["x"]}';
const OVERSIZED_HEALTH = JSON.stringify({
	apiVersion: 1,
	capabilities: ["connect"],
	pad: "x".repeat(70_000),
});

/**
 * A reply with both a stream and text(), as expo/fetch gives; no Content-Length.
 * `readers` records which of the two is taken: both hold the same JSON.
 */
function replyOf(json: string, readers: string[] = []): ConnectReply {
	return {
		status: 200,
		headers: { get: () => null },
		body: {
			getReader: () => {
				readers.push("stream");
				const chunks = [new TextEncoder().encode(json)];
				return {
					read: async () => {
						const value = chunks.shift();
						return value === undefined
							? { done: true }
							: { done: false, value };
					},
					cancel: async () => {},
					releaseLock: () => {},
				};
			},
		},
		text: async () => {
			readers.push("text");
			return json;
		},
	};
}

function fakeFetch(json: string = SMALL_HEALTH, readers?: string[]) {
	return jest.fn<ReturnType<ExpoFetchLike>, Parameters<ExpoFetchLike>>(
		async () => replyOf(json, readers),
	);
}

const transportOver = (fetch: ExpoFetchLike) =>
	createTransport(mobileFetch(fetch), () => new AbortController());

const getHealth = (fetch: ExpoFetchLike) =>
	transportOver(fetch).run((request, signal) =>
		probeHealth(SERVER, request, signal),
	);

async function withoutTextDecoder<T>(run: () => T | Promise<T>): Promise<T> {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "TextDecoder");
	Reflect.deleteProperty(globalThis, "TextDecoder");
	try {
		return await run();
	} finally {
		if (descriptor) {
			Object.defineProperty(globalThis, "TextDecoder", descriptor);
		}
	}
}

afterEach(() => {
	jest.useRealTimers();
	jest.restoreAllMocks();
});

it("REQ-007 AC-28: the default fetch is the expo/fetch module, not the global fetch", async () => {
	const moduleFetch = jest.mocked(expoFetch as unknown as ExpoFetchLike);
	moduleFetch.mockResolvedValue(replyOf(SMALL_HEALTH));
	// jest-expo's global fetch is the mocked module's own function, so a spy on it
	// cannot tell the two apart: the global gets a stand-in of its own.
	const globalFetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	Object.defineProperty(globalThis, "fetch", {
		configurable: true,
		value: globalFetch,
	});

	try {
		await mobileFetch()(`${SERVER}/health`, {
			method: "GET",
			headers: {},
			redirect: "error",
			credentials: "omit",
			cache: "no-store",
			signal: new AbortController().signal,
		});
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "fetch", descriptor);
	}

	expect(moduleFetch).toHaveBeenCalledTimes(1);
	expect(moduleFetch.mock.calls[0]?.[0]).toBe(`${SERVER}/health`);
	expect(globalFetch).not.toHaveBeenCalled();
});

it("REQ-007 AC-28: requests omit credentials and refuse redirects", async () => {
	const fetch = fakeFetch();

	await getHealth(fetch);

	const init: FetchRequestInit | undefined = fetch.mock.calls[0]?.[1];
	expect(init).toMatchObject({
		method: "GET",
		headers: { accept: "application/json" },
		credentials: "omit",
		redirect: "error",
	});
	expect(init).not.toHaveProperty("body");
	expect(init).not.toHaveProperty("cache");
});

it("REQ-007 AC-28: a request body is passed on", async () => {
	const fetch = fakeFetch();

	await transportOver(fetch).run((request, signal) =>
		request(`${SERVER}/tokens`, {
			method: "POST",
			headers: {},
			body: '{"name":"phone"}',
			redirect: "error",
			signal,
		}),
	);

	expect(fetch.mock.calls[0]?.[1].body).toBe('{"name":"phone"}');
});

it("REQ-007 AC-28: a server that does not answer is unreachable after 10 s", async () => {
	jest.useFakeTimers();
	const fetch = jest.fn(() => new Promise<ConnectReply>(() => {}));
	let result: unknown = "pending";
	void getHealth(fetch).then((value) => {
		result = value;
	});

	await jest.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1);
	expect(result).toBe("pending");
	await jest.advanceTimersByTimeAsync(1);

	expect(DEFAULT_TIMEOUT_MS).toBe(10_000);
	expect(result).toEqual({ ok: false, error: "unreachable" });
	expect(fetch).toHaveBeenCalledTimes(1);
});

it("REQ-007 AC-28: a settled request has its signal aborted", async () => {
	const fetch = fakeFetch();

	await expect(getHealth(fetch)).resolves.toMatchObject({ ok: true });

	expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
});

it("REQ-007 AC-28: the stream path is chosen only with a TextDecoder", async () => {
	expect(typeof TextDecoder).toBe("function");
	expect(replyPath()).toBe("stream");

	await expect(withoutTextDecoder(() => replyPath())).resolves.toBe("text");
});

it("REQ-007 AC-28: the text path passes no body", async () => {
	const wrapped = await mobileFetch(fakeFetch(), "text")(`${SERVER}/health`, {
		method: "GET",
		headers: {},
		redirect: "error",
		credentials: "omit",
		cache: "no-store",
		signal: new AbortController().signal,
	});

	expect(wrapped).not.toHaveProperty("body");
	expect(wrapped.status).toBe(200);
	expect(wrapped.headers.get("content-length")).toBeNull();
	await expect(wrapped.text()).resolves.toBe(SMALL_HEALTH);
});

describe.each(["stream", "text"] as const)("the forced %s path", (path) => {
	// The text path exists for an engine without a TextDecoder, so it runs without one.
	const probe = (json: string, readers: string[]) => {
		const run = () => {
			const wrapped = mobileFetch(fakeFetch(json, readers), path);
			return createTransport(wrapped, () => new AbortController()).run(
				(request, signal) => probeHealth(SERVER, request, signal),
			);
		};
		return path === "text" ? withoutTextDecoder(run) : run();
	};

	it(`REQ-007 AC-28: a small valid reply parses on the ${path} path`, async () => {
		const readers: string[] = [];

		await expect(probe(SMALL_HEALTH, readers)).resolves.toEqual({
			ok: true,
			value: { apiVersion: 1, capabilities: ["x"] },
		});

		expect(readers).toEqual([path]);
	});

	it(`REQ-007 AC-28: valid oversized JSON without Content-Length is refused on the ${path} path`, async () => {
		const readers: string[] = [];

		await expect(probe(OVERSIZED_HEALTH, readers)).resolves.toEqual({
			ok: false,
			error: "invalid-response",
		});

		expect(readers).toEqual([path]);
	});
});
