import { TODAY_MAX_REPLY_BYTES } from "@waw/api-contract/today";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserTodayPort } from "./browser-port.ts";
import { FIXTURE_DATE, fixtureTask, mixedData } from "./today-fixtures.ts";

const origin = "https://tasks.example.com";
const id = "3f2b8c1e-9a4d-4e6b-8c2a-1d5f7a9b0c3e";
const query = { date: FIXTURE_DATE, tz: "Europe/Kyiv" };

const done = fixtureTask({
	id,
	title: "Pay rent",
	completedAt: "2026-11-22T09:00:00.000Z",
});
const open = fixtureTask({ id, title: "Pay rent" });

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

function expectCookieRequest(init: RequestInit | undefined, method: string) {
	expect(init?.method).toBe(method);
	expect(init?.credentials).toBe("same-origin");
	expect(init?.cache).toBe("no-store");
	expect(init?.redirect).toBe("error");
	expect(new Headers(init?.headers).has("authorization")).toBe(false);
}

afterEach(() => {
	vi.useRealTimers();
});

describe("createBrowserTodayPort", () => {
	it("REQ-004 today sends GET <origin>/today?date=…&tz=… with credentials same-origin, cache no-store, redirect error and no Authorization header", async () => {
		const { calls, fetcher } = fakeFetcher({ status: 200, body: mixedData });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/today?date=2026-11-22&tz=Europe%2FKyiv",
		]);
		expectCookieRequest(calls[0]?.init, "GET");
		expect(result).toMatchObject({ ok: true, value: { date: "2026-11-22" } });
	});

	it("REQ-004 setCompleted(id, true) POSTs …/tasks/<id>/complete and (id, false) POSTs …/uncomplete, with the cookie and no Authorization", async () => {
		const { calls, fetcher } = fakeFetcher(
			{ status: 200, body: done },
			{ status: 200, body: open },
		);
		const port = createBrowserTodayPort(origin, fetcher);

		const completed = await port.setCompleted(id, true);
		const uncompleted = await port.setCompleted(id, false);

		expect(calls.map((call) => call.url)).toEqual([
			`https://tasks.example.com/tasks/${id}/complete`,
			`https://tasks.example.com/tasks/${id}/uncomplete`,
		]);
		expectCookieRequest(calls[0]?.init, "POST");
		expectCookieRequest(calls[1]?.init, "POST");
		expect(completed).toEqual({ ok: true, value: done });
		expect(uncompleted).toEqual({ ok: true, value: open });
	});

	it('REQ-004 a 401 {error:"unauthorized"} is unauthorized', async () => {
		const refusal = { status: 401, body: { error: "unauthorized" } };
		const { fetcher } = fakeFetcher(refusal, refusal);
		const port = createBrowserTodayPort(origin, fetcher);

		const expected = { ok: false, error: "unauthorized" };
		expect(await port.today(query)).toEqual(expected);
		expect(await port.setCompleted(id, true)).toEqual(expected);
	});

	it('a 403 {error:"csrf_forbidden"} on setCompleted is csrf-forbidden', async () => {
		const { fetcher } = fakeFetcher({
			status: 403,
			body: { error: "csrf_forbidden" },
		});

		const result = await createBrowserTodayPort(origin, fetcher).setCompleted(
			id,
			true,
		);

		expect(result).toEqual({ ok: false, error: "csrf-forbidden" });
	});

	it("a fetcher that rejects is unreachable", async () => {
		const { fetcher } = fakeFetcher(
			new TypeError("Failed to fetch"),
			new TypeError("Failed to fetch"),
		);
		const port = createBrowserTodayPort(origin, fetcher);

		const expected = { ok: false, error: "unreachable" };
		await expect(port.today(query)).resolves.toEqual(expected);
		await expect(port.setCompleted(id, true)).resolves.toEqual(expected);
	});

	it("REQ-004 a reply whose body stalls is unreachable after the timeout", async () => {
		vi.useFakeTimers();
		let signal: AbortSignal | undefined;
		const fetcher = async (_url: string, init: RequestInit) => {
			signal = init.signal ?? undefined;
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('{"date":"2026-'));
					signal?.addEventListener("abort", () => {
						controller.error(new DOMException("aborted", "AbortError"));
					});
				},
			});
			return new Response(body, { status: 200 });
		};

		let settled = false;
		const pending = createBrowserTodayPort(origin, fetcher)
			.today(query)
			.then((result) => {
				settled = true;
				return result;
			});
		await vi.advanceTimersByTimeAsync(9_999);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		expect(await pending).toEqual({ ok: false, error: "unreachable" });
		expect(signal?.aborted).toBe(true);
	});

	it("a Today reply over 3 MiB is invalid-response", async () => {
		// A valid Today reply: only its size is wrong.
		const unpadded = JSON.stringify({ ...mixedData, pad: "" }).length;
		const body = {
			...mixedData,
			pad: "x".repeat(TODAY_MAX_REPLY_BYTES + 1 - unpadded),
		};
		const { fetcher } = fakeFetcher({ status: 200, body });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(result).toEqual({ ok: false, error: "invalid-response" });
	});

	it("the signal is aborted once the exchange is over", async () => {
		const { calls, fetcher } = fakeFetcher({ status: 200, body: mixedData });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(result.ok).toBe(true);
		expect(calls[0]?.init.signal?.aborted).toBe(true);
	});
});
