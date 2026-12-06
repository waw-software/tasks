import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProbeReply } from "./desktop.ts";
import { useServerProbe } from "./useServerProbe.ts";

const PAIR = `waw_pair_${"p".repeat(43)}`;
const origin = "https://tasks.example.com";

const reachable: ProbeReply = {
	ok: true,
	value: {
		serverUrl: origin,
		health: {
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
		},
	},
};

/** A probe whose answers the test gives, one for each call. */
function fakeProbe() {
	const calls: string[] = [];
	const answers: ((reply: ProbeReply) => void)[] = [];
	const probe = (target: string) => {
		calls.push(target);
		return new Promise<ProbeReply>((resolve) => answers.push(resolve));
	};
	return { calls, answers, probe };
}

/** Each render passes a new function, as an inline prop does. */
function render(text: string, probe: (target: string) => Promise<ProbeReply>) {
	return renderHook(
		(value: string) => useServerProbe(value, (target) => probe(target)),
		{ initialProps: text },
	);
}

function pass(ms: number) {
	return act(() => vi.advanceTimersByTimeAsync(ms));
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("useServerProbe", () => {
	it("REQ-007 AC-28 probes once after the pause with the origin only", async () => {
		const { calls, answers, probe } = fakeProbe();
		const link = `${origin}/pair#token=${PAIR}`;
		const { result, rerender } = render("https://tasks.exa", probe);
		await pass(100);
		rerender("https://tasks.example.co");
		await pass(100);
		rerender(link);
		await pass(399);
		expect(calls).toEqual([]);
		expect(result.current).toEqual({ kind: "checking" });

		await pass(1);
		await act(async () => answers[0]?.(reachable));
		expect(result.current).toEqual({ kind: "reachable", apiVersion: 1 });
		rerender(link);
		await pass(1000);

		expect(calls).toEqual([origin]);
		expect(calls.join()).not.toContain("waw_");
		expect(result.current).toEqual({ kind: "reachable", apiVersion: 1 });
	});

	it.each(["unreachable", "invalid-response"] as const)(
		"REQ-007 AC-28 a server failure shows unreachable: %s",
		async (error) => {
			const { answers, probe } = fakeProbe();
			const { result } = render(origin, probe);
			await pass(400);
			await act(async () => answers[0]?.({ ok: false, error }));

			expect(result.current).toEqual({ kind: "unreachable" });
		},
	);

	it("REQ-007 AC-28 a refused probe shows failed", async () => {
		const { answers, probe } = fakeProbe();
		const { result } = render(origin, probe);
		await pass(400);
		await act(async () => answers[0]?.({ ok: false, error: "refused" }));

		expect(result.current).toEqual({ kind: "failed" });
	});

	it("REQ-007 AC-28 a late answer for an older text is ignored", async () => {
		const { calls, answers, probe } = fakeProbe();
		const { result, rerender } = render("https://old.example.com", probe);
		await pass(400);
		rerender(origin);
		expect(result.current).toEqual({ kind: "checking" });
		await pass(400);
		await act(async () => answers[1]?.({ ok: false, error: "unreachable" }));
		expect(result.current).toEqual({ kind: "unreachable" });

		await act(async () => answers[0]?.(reachable));
		expect(result.current).toEqual({ kind: "unreachable" });
		expect(calls).toEqual(["https://old.example.com", origin]);

		// Back to the older text: its earlier answer is not shown.
		rerender("https://old.example.com");
		expect(result.current).toEqual({ kind: "checking" });
	});

	it.each([
		"",
		"tasks",
		`${origin}/pair#token=x`,
		`https://${PAIR}.example.com/pair#token=${PAIR}`,
	])(
		"REQ-007 AC-28 text without a target stays idle and sends nothing: %j",
		async (text) => {
			const { calls, probe } = fakeProbe();
			const { result, rerender } = render(origin, probe);
			rerender(text);
			await pass(1000);

			expect(result.current).toEqual({ kind: "idle" });
			expect(calls).toEqual([]);
		},
	);
});
