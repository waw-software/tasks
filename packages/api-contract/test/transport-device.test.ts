import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectReply } from "../src/connect.js";
import type { ConnectSignal, PlatformFetch } from "../src/connection-types.js";
import { currentDevice, mintDevice, revokeDevice } from "../src/device-api.js";
import { createTransport, DEFAULT_TIMEOUT_MS } from "../src/transport.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";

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

function transportOver(fetch: PlatformFetch<ConnectSignal>) {
	return createTransport(fetch, fakeController);
}

afterEach(() => {
	vi.useRealTimers();
});

describe("shared transport", () => {
	it("REQ-007 AC-28 every request refuses redirects and omits credentials and cache", async () => {
		const fetch = vi.fn<PlatformFetch<ConnectSignal>>(async () => reply(204));
		await transportOver(fetch).run(async (request, signal) => {
			await request(`${ORIGIN}/health`, {
				method: "GET",
				headers: {},
				redirect: "error",
				signal,
			});
			return { ok: true as const };
		});

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0]?.[1]).toMatchObject({
			method: "GET",
			redirect: "error",
			credentials: "omit",
			cache: "no-store",
		});
	});

	it("REQ-007 AC-28 a run past its timeout is unreachable at once", async () => {
		vi.useFakeTimers();
		const never = () => new Promise<ConnectReply>(() => {});
		let settled: unknown;
		void transportOver(never)
			.run((request, signal) => currentDevice(request, signal, ORIGIN, TOKEN))
			.then((result) => {
				settled = result;
			});

		await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1);
		expect(settled).toBeUndefined();
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toEqual({ ok: false, error: "unreachable" });
		expect(DEFAULT_TIMEOUT_MS).toBe(10_000);
	});

	it("REQ-007 AC-28 a cancelled run sends nothing", async () => {
		const fetch = vi.fn<PlatformFetch<ConnectSignal>>(async () => reply(204));
		const cancel = fakeController();
		cancel.abort();

		const result = await transportOver(fetch).run(
			(request, signal) => revokeDevice(request, signal, ORIGIN, TOKEN, ID),
			{ cancel: cancel.signal },
		);

		expect(result).toEqual({ ok: false, error: "unreachable" });
		expect(fetch).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 a settled run aborts its signal", async () => {
		let run: ConnectSignal | undefined;
		let abortedDuringRun: boolean | undefined;

		const result = await transportOver(async () => reply(204)).run(
			async (_request, signal) => {
				run = signal;
				abortedDuringRun = signal.aborted;
				return { ok: true as const };
			},
		);

		expect(result).toEqual({ ok: true });
		expect(abortedDuringRun).toBe(false);
		expect(run?.aborted).toBe(true);
	});

	it("REQ-007 AC-28 a thrown fetch error never reaches the caller", async () => {
		const transport = transportOver(async () => {
			throw new Error(`failed with Bearer ${TOKEN}`);
		});

		// Thrown through the exchange, and caught by a device call.
		const direct = transport.run(async (request, signal) => {
			await request(`${ORIGIN}/health`, {
				method: "GET",
				headers: { authorization: `Bearer ${TOKEN}` },
				redirect: "error",
				signal,
			});
			return { ok: true as const };
		});
		const device = transport.run((request, signal) =>
			currentDevice(request, signal, ORIGIN, TOKEN),
		);

		for (const pending of [direct, device]) {
			await expect(pending).resolves.toEqual({
				ok: false,
				error: "unreachable",
			});
			expect(JSON.stringify(await pending)).not.toContain(TOKEN);
		}
	});
});

describe("shared device calls", () => {
	const calls = {
		currentDevice: (status: number, body: unknown) =>
			transportOver(async () => reply(status, body)).run((request, signal) =>
				currentDevice(request, signal, ORIGIN, TOKEN),
			),
		mintDevice: (status: number, body: unknown) =>
			transportOver(async () => reply(status, body)).run((request, signal) =>
				mintDevice(request, signal, ORIGIN, TOKEN),
			),
		revokeDevice: (status: number, body: unknown) =>
			transportOver(async () => reply(status, body)).run((request, signal) =>
				revokeDevice(request, signal, ORIGIN, TOKEN, ID),
			),
	};

	it("REQ-007 AC-28 only the server's own 401 is a refusal", async () => {
		for (const call of Object.values(calls)) {
			await expect(call(401, { error: "unauthorized" })).resolves.toEqual({
				ok: false,
				error: "unauthorized",
			});
			await expect(call(401, {})).resolves.toEqual({
				ok: false,
				error: "invalid-response",
			});
		}
	});
});
