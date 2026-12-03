import { act, cleanup, renderHook } from "@testing-library/react";
import type {
	ConnectError,
	PairingBridge,
	PairingResult,
	PairingView,
} from "@waw/api-contract/connect";
import type { TodayClock } from "@waw/api-contract/today";
import { afterEach, describe, expect, it, vi } from "vitest";
import { untilTime, usePairing } from "./usePairing.ts";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

type Timer = { ms: number; run(): void; cancelled: boolean };
type Deferred = { resolve(result: PairingResult): void };

const NOW = "2026-12-02T12:00:00.000Z";

const V1: PairingView = {
	pairingLink: `https://tasks.example.com/pair#token=waw_pair_${"B".repeat(43)}`,
	linkHost: "tasks.example.com",
	expiresAt: "2026-12-02T13:00:00.000Z",
	qrDataUrl: "data:image/png;base64,AAAA",
};
const V2: PairingView = {
	...V1,
	pairingLink: `https://tasks.example.com/pair#token=waw_pair_${"C".repeat(43)}`,
};

function setup() {
	let now = new Date(NOW);
	const timers: Timer[] = [];
	const clock: TodayClock = {
		now: () => now,
		timeZone: () => "Europe/Kyiv",
		setTimer: (ms, run) => {
			const timer: Timer = { ms, run, cancelled: false };
			timers.push(timer);
			return () => {
				timer.cancelled = true;
			};
		},
	};
	const replies: Deferred[] = [];
	const bridge: PairingBridge = {
		issue: () =>
			new Promise<PairingResult>((resolve) => {
				replies.push({ resolve });
			}),
	};
	return {
		timers,
		replies,
		clock,
		bridge,
		setNow(value: string) {
			now = new Date(value);
		},
	};
}

async function reply(
	deferred: Deferred | undefined,
	result: PairingResult,
): Promise<void> {
	await act(async () => {
		deferred?.resolve(result);
	});
}

async function start(
	rig: ReturnType<typeof setup>,
	result: PairingResult,
	index = rig.replies.length,
) {
	const hook = renderHook(() => usePairing(rig.bridge, rig.clock));
	await act(async () => {
		void hook.result.current.issue();
	});
	await reply(rig.replies[index], result);
	return hook;
}

describe("usePairing", () => {
	it("REQ-007 AC-28 issue shows the link with its host and the local time it works until", async () => {
		const rig = setup();
		const { result } = renderHook(() => usePairing(rig.bridge, rig.clock));
		expect(result.current.state).toBe("idle");
		await act(async () => {
			void result.current.issue();
		});
		expect(result.current.state).toBe("loading");
		await reply(rig.replies[0], { ok: true, value: V1 });
		expect(result.current.state).toBe("shown");
		expect(result.current.view).toEqual(V1);
		expect(result.current.until).toBe("15:00");
		expect(rig.replies).toHaveLength(1);
		expect(rig.timers).toHaveLength(1);
		expect(rig.timers[0]?.ms).toBe(3600000);
	});

	it("REQ-007 expiry swaps to the expired state", async () => {
		const rig = setup();
		const { result } = await start(rig, { ok: true, value: V1 });
		expect(result.current.state).toBe("shown");
		await act(async () => {
			rig.timers[0]?.run();
		});
		expect(result.current.state).toBe("expired");
		expect(result.current.view).toBeUndefined();
		expect(result.current.until).toBeUndefined();
		expect(JSON.stringify(result.current)).not.toContain("waw_pair_");
	});

	it.each([
		["equal to now", NOW],
		["one second before now", "2026-12-02T11:59:59.000Z"],
	])(
		"REQ-007 an expiresAt not after now expires at once (%s)",
		async (_name, expiresAt) => {
			const rig = setup();
			const { result } = await start(rig, {
				ok: true,
				value: { ...V1, expiresAt },
			});
			expect(result.current.state).toBe("expired");
			expect(result.current.view).toBeUndefined();
			expect(rig.timers).toHaveLength(0);
		},
	);

	it("REQ-007 New code calls issue again", async () => {
		const rig = setup();
		const { result } = await start(rig, { ok: true, value: V1 });
		await act(async () => {
			void result.current.issue();
		});
		expect(rig.replies).toHaveLength(2);
		expect(result.current.state).toBe("loading");
		expect(result.current.view).toBeUndefined();
		expect(rig.timers[0]?.cancelled).toBe(true);
		await reply(rig.replies[1], { ok: true, value: V2 });
		expect(result.current.state).toBe("shown");
		expect(result.current.view).toEqual(V2);
		expect(rig.timers).toHaveLength(2);
		expect(rig.timers[1]?.cancelled).toBe(false);

		await act(async () => {
			rig.timers[1]?.run();
		});
		expect(result.current.state).toBe("expired");
		await act(async () => {
			void result.current.issue();
		});
		await reply(rig.replies[2], { ok: true, value: V1 });
		expect(result.current.state).toBe("shown");
		expect(result.current.view).toEqual(V1);
	});

	it("REQ-007 clear drops the link and cancels the expiry timer", async () => {
		const rig = setup();
		const { result } = await start(rig, { ok: true, value: V1 });
		act(() => {
			result.current.clear();
		});
		expect(result.current.state).toBe("idle");
		expect(result.current.view).toBeUndefined();
		expect(result.current.until).toBeUndefined();
		expect(result.current.error).toBeUndefined();
		expect(rig.timers[0]?.cancelled).toBe(true);
	});

	it("REQ-007 a reply that lands after clear is dropped", async () => {
		const rig = setup();
		const { result } = renderHook(() => usePairing(rig.bridge, rig.clock));
		await act(async () => {
			void result.current.issue();
		});
		expect(result.current.state).toBe("loading");
		act(() => {
			result.current.clear();
		});
		await reply(rig.replies[0], { ok: true, value: V1 });
		expect(result.current.state).toBe("idle");
		expect(result.current.view).toBeUndefined();
		expect(rig.timers).toHaveLength(0);
	});

	it("REQ-007 a superseded reply is dropped", async () => {
		const rig = setup();
		const { result } = renderHook(() => usePairing(rig.bridge, rig.clock));
		await act(async () => {
			void result.current.issue();
		});
		await act(async () => {
			void result.current.issue();
		});
		await reply(rig.replies[1], { ok: true, value: V2 });
		await reply(rig.replies[0], { ok: true, value: V1 });
		expect(result.current.view).toEqual(V2);
		expect(result.current.state).toBe("shown");
		expect(rig.timers.filter((timer) => !timer.cancelled)).toHaveLength(1);
	});

	it("REQ-007 unmount cancels the expiry timer and drops a late reply", async () => {
		const first = setup();
		const shown = await start(first, { ok: true, value: V1 });
		shown.unmount();
		expect(first.timers[0]?.cancelled).toBe(true);

		const second = setup();
		const { result, unmount } = renderHook(() =>
			usePairing(second.bridge, second.clock),
		);
		await act(async () => {
			void result.current.issue();
		});
		unmount();
		await reply(second.replies[0], { ok: true, value: V1 });
		expect(second.timers).toHaveLength(0);
	});

	it("REQ-007 a 429 shows Too many open codes", async () => {
		const rig = setup();
		const { result } = await start(rig, {
			ok: false,
			error: "invalid-response",
			limited: true,
		});
		expect(result.current.state).toBe("error");
		expect(result.current.error).toBe("Too many open codes. Try again later.");
		expect(result.current.view).toBeUndefined();
	});

	it.each<[ConnectError, string]>([
		["unreachable", "The server did not answer. Try again."],
		["https-required", "Open this page over HTTPS to sign in."],
		["csrf-forbidden", "Sign-in was refused. Reload the page and try again."],
		[
			"unauthorized",
			"This token is not valid on this server. It may have been revoked.",
		],
		["invalid-response", "Something went wrong. Try again."],
	])("REQ-007 each failure maps to its sentence (%s)", async (error, text) => {
		const rig = setup();
		const { result } = await start(rig, { ok: false, error });
		expect(result.current.state).toBe("error");
		expect(result.current.error).toBe(text);
		expect(result.current.view).toBeUndefined();
	});

	it("REQ-007 the link is never stored, logged or put in the URL", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map(
			(method) => vi.spyOn(console, method).mockImplementation(() => {}),
		);
		const rig = setup();
		const { result } = await start(rig, { ok: true, value: V1 });
		await act(async () => {
			rig.timers[0]?.run();
		});
		await act(async () => {
			void result.current.issue();
		});
		await reply(rig.replies[1], { ok: true, value: V2 });
		expect(result.current.state).toBe("shown");
		act(() => {
			result.current.clear();
		});
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
		expect(window.location.href).not.toContain("waw_pair_");
		for (const spy of spies) {
			for (const call of spy.mock.calls) {
				expect(JSON.stringify(call)).not.toContain("waw_pair_");
			}
		}
	});

	it.each([
		["2026-12-02T13:05:00.000Z", "Europe/Kyiv", "15:05"],
		["2026-12-02T23:30:00.000Z", "UTC", "23:30"],
		["2026-12-03T00:00:00.000Z", "America/New_York", "19:00"],
	])(
		"REQ-007 the until time is HH:MM in the clock time zone (%s %s)",
		(expiresAt, zone, expected) => {
			expect(untilTime(expiresAt, zone)).toBe(expected);
		},
	);
});
