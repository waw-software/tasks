import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserPairing } from "./browser-pairing.ts";

const origin = "https://tasks.example.com";
const TOKEN = `waw_pair_${"A".repeat(43)}`;
const LINK = `https://tasks.example.com/pair#token=${TOKEN}`;
const QR = "data:image/png;base64,iVBORw0KGgo=";
const EXPIRES = "2026-12-02T13:00:00.000Z";
const ISSUED = {
	status: 201,
	body: { pairingLink: LINK, expiresAt: EXPIRES, qrDataUrl: QR },
};

type Answer = { status: number; body: unknown } | Error;

/** Answers the requests in order and records each one. */
function fakeFetcher(...answers: Answer[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		const answer = answers.shift();
		if (answer === undefined) throw new Error("unexpected request");
		if (answer instanceof Error) throw answer;
		return new Response(JSON.stringify(answer.body), { status: answer.status });
	};
	return { calls, fetcher };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("createBrowserPairing", () => {
	it("REQ-007 issue POSTs <origin>/tokens/pairing with credentials same-origin, cache no-store, redirect error, no body and only the accept header", async () => {
		const { calls, fetcher } = fakeFetcher(ISSUED);

		const result = await createBrowserPairing(origin, fetcher).issue();

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/tokens/pairing",
		]);
		const init = calls[0]?.init;
		expect(init?.method).toBe("POST");
		expect(init?.credentials).toBe("same-origin");
		expect(init?.cache).toBe("no-store");
		expect(init?.redirect).toBe("error");
		expect(init?.body).toBeUndefined();
		expect([...new Headers(init?.headers).keys()]).toEqual(["accept"]);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.value.linkHost).toBe("tasks.example.com");
			expect(result.value.pairingLink === LINK).toBe(true);
		}
	});

	it("REQ-007 429 maps to limited", async () => {
		const { fetcher } = fakeFetcher({
			status: 429,
			body: { error: "too_many_pairing_links" },
		});

		const result = await createBrowserPairing(origin, fetcher).issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({
			ok: false,
			error: "invalid-response",
			limited: true,
		});
	});

	it("REQ-007 a 403 csrf_forbidden maps to csrf-forbidden", async () => {
		const { fetcher } = fakeFetcher({
			status: 403,
			body: { error: "csrf_forbidden" },
		});

		const result = await createBrowserPairing(origin, fetcher).issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "csrf-forbidden" });
	});

	it("REQ-007 a network error is unreachable", async () => {
		const { fetcher } = fakeFetcher(new Error("network down"));

		const result = await createBrowserPairing(origin, fetcher).issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "unreachable" });
	});

	it("REQ-007 a reply after the timeout is unreachable", async () => {
		vi.useFakeTimers();
		const fetcher = (_url: string, init: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener(
					"abort",
					() => reject(new Error("aborted")),
					{ once: true },
				);
			});
		const pending = createBrowserPairing(origin, fetcher, {
			timeoutMs: 50,
		}).issue();

		await vi.advanceTimersByTimeAsync(50);

		const result = await pending;

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "unreachable" });
	});
});
