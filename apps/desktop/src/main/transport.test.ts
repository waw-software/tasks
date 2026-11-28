import { readReplyJson } from "@waw/api-contract/connect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransport, DEFAULT_TIMEOUT_MS } from "./transport";
import type { DesktopFetch, HttpReply, RequestFn } from "./types";

type FetchInit = Parameters<DesktopFetch>[1];

const URL_UNDER_TEST = "https://tasks.example/health";
const UNREACHABLE = { ok: false, error: "unreachable" };

function fakeFetch(reply: (init: FetchInit) => Promise<HttpReply>) {
	const calls: { url: string; init: FetchInit }[] = [];
	const fetch: DesktopFetch = (url, init) => {
		calls.push({ url, init });
		return reply(init);
	};
	return { fetch, calls };
}

/** Settles only by rejecting, when the signal aborts. */
function pendingUntilAbort<T>(signal: AbortSignal): Promise<T> {
	return new Promise((_resolve, reject) => {
		const fail = () => reject(new Error("aborted"));
		if (signal.aborted) fail();
		else signal.addEventListener("abort", fail, { once: true });
	});
}

const get = (request: RequestFn, signal: AbortSignal) =>
	request(URL_UNDER_TEST, {
		method: "GET",
		headers: { accept: "application/json" },
		redirect: "error",
		signal,
	});

/** Records the result without waiting for it, so a test can see "not yet". */
function track<T>(promise: Promise<T>) {
	const state: { result: T | undefined } = { result: undefined };
	void promise.then((result) => {
		state.result = result;
	});
	return state;
}

describe("createTransport", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("REQ-007 AC-28: every request omits credentials, refuses redirects and skips the cache", async () => {
		const { fetch, calls } = fakeFetch(
			async () => new Response(null, { status: 204 }),
		);
		let exchangeSignal: AbortSignal | undefined;
		let abortedInExchange: boolean | undefined;

		const result = await createTransport(fetch).run(async (request, signal) => {
			exchangeSignal = signal;
			const reply = await get(request, signal);
			abortedInExchange = signal.aborted;
			return { ok: true as const, status: reply.status };
		});

		expect(result).toEqual({ ok: true, status: 204 });
		expect(calls).toEqual([
			{
				url: URL_UNDER_TEST,
				init: {
					method: "GET",
					headers: { accept: "application/json" },
					redirect: "error",
					credentials: "omit",
					cache: "no-store",
					signal: exchangeSignal,
				},
			},
		]);
		expect(calls[0]?.init.signal).toBe(exchangeSignal);
		expect(abortedInExchange).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("REQ-007 AC-28: a server that does not answer in time is unreachable", async () => {
		const { fetch } = fakeFetch((init) => pendingUntilAbort(init.signal));

		const state = track(createTransport(fetch, 10).run(get));

		await vi.advanceTimersByTimeAsync(9);
		expect(state.result).toBeUndefined();
		await vi.advanceTimersByTimeAsync(1);
		expect(state.result).toEqual(UNREACHABLE);
	});

	it("REQ-007 AC-28: a body that stalls past the timeout is unreachable, not invalid-response", async () => {
		const { fetch } = fakeFetch(
			async (init) =>
				new Response(
					new ReadableStream({
						start(controller) {
							init.signal.addEventListener(
								"abort",
								() => controller.error(new Error("aborted")),
								{ once: true },
							);
						},
					}),
					{ status: 200 },
				),
		);
		let exchangeOutcome: unknown;

		const state = track(
			createTransport(fetch, 10).run(async (request, signal) => {
				const reply = await get(request, signal);
				try {
					await readReplyJson(reply);
					return { ok: true as const };
				} catch {
					exchangeOutcome = "invalid-response";
					return { ok: false as const, error: "invalid-response" as const };
				}
			}),
		);

		await vi.advanceTimersByTimeAsync(10);
		expect(exchangeOutcome).toBe("invalid-response");
		expect(state.result).toEqual(UNREACHABLE);
	});

	it("REQ-007 AC-28 after a cancel, a further request never reaches fetch", async () => {
		const { fetch, calls } = fakeFetch((init) =>
			pendingUntilAbort(init.signal),
		);
		const cancel = new AbortController();
		let reachedSecond = false;

		const state = track(
			createTransport(fetch).run(
				async (request, signal) => {
					await get(request, signal).catch(() => "caught");
					reachedSecond = true;
					await get(request, signal);
					return { ok: true as const };
				},
				{ cancel: cancel.signal },
			),
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(calls).toHaveLength(1);

		cancel.abort();
		await vi.advanceTimersByTimeAsync(0);

		expect(state.result).toEqual(UNREACHABLE);
		expect(reachedSecond).toBe(true);
		expect(calls).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("REQ-007 AC-28 a reply that arrives after the cancel is disposed and refused", async () => {
		let answer: (reply: HttpReply) => void = () => undefined;
		const { fetch } = fakeFetch(
			() =>
				new Promise<HttpReply>((resolve) => {
					answer = resolve;
				}),
		);
		let disposed = false;
		const late = new Response(
			new ReadableStream({
				cancel() {
					disposed = true;
				},
			}),
			{ status: 200 },
		);
		const cancel = new AbortController();
		let requestOutcome = "pending";

		const state = track(
			createTransport(fetch).run(
				async (request, signal) => {
					await get(request, signal).then(
						() => {
							requestOutcome = "resolved";
						},
						() => {
							requestOutcome = "rejected";
						},
					);
					return { ok: true as const };
				},
				{ cancel: cancel.signal },
			),
		);
		await vi.advanceTimersByTimeAsync(0);

		cancel.abort();
		await vi.advanceTimersByTimeAsync(0);
		expect(state.result).toEqual(UNREACHABLE);
		expect(requestOutcome).toBe("pending");

		answer(late);
		await vi.advanceTimersByTimeAsync(0);
		expect(requestOutcome).toBe("rejected");
		expect(disposed).toBe(true);
		expect(state.result).toEqual(UNREACHABLE);
	});

	it("REQ-007 AC-28 an exchange that ignores the abort still ends at the timeout", async () => {
		const { fetch } = fakeFetch((init) => pendingUntilAbort(init.signal));

		const state = track(
			createTransport(fetch, 10).run(() => new Promise<never>(() => {})),
		);

		await vi.advanceTimersByTimeAsync(9);
		expect(state.result).toBeUndefined();
		await vi.advanceTimersByTimeAsync(1);
		expect(state.result).toEqual(UNREACHABLE);
	});

	it("REQ-007 AC-28 a run with an already cancelled signal sends nothing", async () => {
		const { fetch, calls } = fakeFetch(
			async () => new Response(null, { status: 204 }),
		);

		const result = await createTransport(fetch).run(
			async (request, signal) => {
				await get(request, signal);
				return { ok: true as const };
			},
			{ cancel: AbortSignal.abort() },
		);

		expect(result).toEqual(UNREACHABLE);
		expect(calls).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("REQ-007 AC-28 a settled run aborts its signal, so the platform ends every request", async () => {
		const { fetch, calls } = fakeFetch(
			async () => new Response("{}", { status: 200 }),
		);
		const transport = createTransport(fetch);
		const abortedDuringExchange: boolean[] = [];
		const exchange = async (request: RequestFn, signal: AbortSignal) => {
			await get(request, signal);
			abortedDuringExchange.push(signal.aborted);
			return { ok: true as const };
		};

		expect(await transport.run(exchange)).toEqual({ ok: true });
		expect(calls[0]?.init.signal.aborted).toBe(true);

		const failed = await transport.run(async (request, signal) => {
			await exchange(request, signal);
			throw new Error("exchange failed");
		});
		expect(failed).toEqual(UNREACHABLE);
		expect(calls[1]?.init.signal.aborted).toBe(true);

		expect(abortedDuringExchange).toEqual([false, false]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("REQ-007 AC-28: a thrown error leaves no text in the result", async () => {
		const { fetch } = fakeFetch(async () => {
			throw new Error(`waw_dev_${"A".repeat(43)}`);
		});

		const result = await createTransport(fetch).run(get);

		expect(result).toStrictEqual(UNREACHABLE);
		expect(JSON.stringify(result)).not.toContain("waw_dev_");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("REQ-007 AC-28: a per-call timeout overrides the default", async () => {
		const { fetch } = fakeFetch((init) => pendingUntilAbort(init.signal));
		const transport = createTransport(fetch);

		const overridden = track(transport.run(get, { timeoutMs: 10 }));
		const byDefault = track(transport.run(get));

		await vi.advanceTimersByTimeAsync(10);
		expect(overridden.result).toEqual(UNREACHABLE);
		expect(byDefault.result).toBeUndefined();

		expect(DEFAULT_TIMEOUT_MS).toBe(10_000);
		await vi.advanceTimersByTimeAsync(9_989);
		expect(byDefault.result).toBeUndefined();
		await vi.advanceTimersByTimeAsync(1);
		expect(byDefault.result).toEqual(UNREACHABLE);
	});
});
