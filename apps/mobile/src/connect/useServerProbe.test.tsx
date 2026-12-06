import { act, renderHook } from "@testing-library/react-native";
import type { ClientConnection } from "@waw/api-contract/connection";
import { useServerProbe } from "./useServerProbe";

const PAIR = `waw_pair_${"p".repeat(43)}`;
const origin = "https://tasks.example.com";

type Probe = ClientConnection["probe"];
type ProbeReply = Awaited<ReturnType<Probe>>;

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
	const refusals: ((reason: Error) => void)[] = [];
	const probe: Probe = (target) => {
		calls.push(target);
		return new Promise<ProbeReply>((resolve, reject) => {
			answers.push(resolve);
			refusals.push(reject);
		});
	};
	return { calls, answers, refusals, probe };
}

/** Each render passes a new function, as an inline prop does. */
function renderProbe(text: string, probe: Probe, delayMs?: number) {
	return renderHook(
		(value: string) =>
			useServerProbe(value, (target) => probe(target), delayMs),
		{ initialProps: text },
	);
}

function pass(ms: number) {
	return act(async () => {
		await jest.advanceTimersByTimeAsync(ms);
	});
}

function settle(give: () => void) {
	return act(async () => {
		give();
	});
}

beforeEach(() => {
	jest.useFakeTimers();
});

afterEach(() => {
	jest.useRealTimers();
});

describe("useServerProbe", () => {
	it("REQ-007 AC-28 probes once after the pause with the origin only", async () => {
		const { calls, answers, probe } = fakeProbe();
		const link = `${origin}/pair#token=${PAIR}`;
		const { result, rerender } = await renderProbe("https://tasks.exa", probe);
		await pass(100);
		await rerender("https://tasks.example.co");
		await pass(100);
		await rerender(link);
		await pass(399);
		expect(calls).toEqual([]);
		expect(result.current).toEqual({ kind: "checking" });

		await pass(1);
		await settle(() => answers[0]?.(reachable));
		expect(result.current).toEqual({ kind: "reachable", apiVersion: 1 });
		await rerender(link);
		await pass(1000);

		expect(calls).toEqual([origin]);
		expect(calls.join()).not.toContain("waw_");
		expect(result.current).toEqual({ kind: "reachable", apiVersion: 1 });
	});

	it("REQ-007 AC-28 a given delay replaces the default pause", async () => {
		const { calls, probe } = fakeProbe();
		await renderProbe(origin, probe, 50);
		await pass(49);
		expect(calls).toEqual([]);
		await pass(1);
		expect(calls).toEqual([origin]);
	});

	it.each(["unreachable", "invalid-response"] as const)(
		"REQ-007 AC-28 a server failure shows unreachable: %s",
		async (error) => {
			const { answers, probe } = fakeProbe();
			const { result } = await renderProbe(origin, probe);
			await pass(400);
			await settle(() => answers[0]?.({ ok: false, error }));

			expect(result.current).toEqual({ kind: "unreachable" });
		},
	);

	it("REQ-007 AC-28 a probe that rejects shows failed", async () => {
		const { refusals, probe } = fakeProbe();
		const { result } = await renderProbe(origin, probe);
		await pass(400);
		await settle(() => refusals[0]?.(new Error("synthetic")));

		expect(result.current).toEqual({ kind: "failed" });
	});

	it("REQ-007 AC-28 a late answer for an older text is ignored", async () => {
		const { calls, answers, probe } = fakeProbe();
		const { result, rerender } = await renderProbe(
			"https://old.example.com",
			probe,
		);
		await pass(400);
		await rerender(origin);
		expect(result.current).toEqual({ kind: "checking" });
		await pass(400);
		await settle(() => answers[1]?.({ ok: false, error: "unreachable" }));
		expect(result.current).toEqual({ kind: "unreachable" });

		await settle(() => answers[0]?.(reachable));
		expect(result.current).toEqual({ kind: "unreachable" });
		expect(calls).toEqual(["https://old.example.com", origin]);

		// Back to the older text: its earlier answer is not shown.
		await rerender("https://old.example.com");
		expect(result.current).toEqual({ kind: "checking" });
	});

	it.each([
		"",
		"tasks",
		`${origin}/pair#token=x`,
		`https://${PAIR}.example.com/pair#token=${PAIR}`,
	])(
		"REQ-010 AC-35 text without a target stays idle and sends nothing: %j",
		async (text) => {
			const { calls, probe } = fakeProbe();
			const { result, rerender } = await renderProbe(origin, probe);
			expect(result.current).toEqual({ kind: "checking" });
			await rerender(text);
			await pass(1000);

			expect(result.current).toEqual({ kind: "idle" });
			expect(calls).toEqual([]);
		},
	);
});
