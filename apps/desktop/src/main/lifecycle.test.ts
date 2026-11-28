import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	claimSingleInstance,
	createShutdown,
	type SingleInstanceApp,
	type WindowLike,
} from "./lifecycle";

function quitEvent() {
	const event = {
		prevented: false,
		preventDefault: () => {
			event.prevented = true;
		},
	};
	return event;
}

/** A discard that settles after delayMs, and a record of what was called. */
function fakeShutdown(
	delayMs: number,
	outcome: "resolve" | "reject" | "throw",
) {
	const calls = { discard: [] as number[], quit: 0 };
	const shutdown = createShutdown({
		discard: (timeoutMs) => {
			calls.discard.push(timeoutMs);
			if (outcome === "throw") throw new Error("discard threw");
			return new Promise<void>((resolve, reject) => {
				setTimeout(() => {
					if (outcome === "resolve") resolve();
					else reject(new Error("discard failed"));
				}, delayMs);
			});
		},
		quit: () => {
			calls.quit += 1;
		},
	});
	return { shutdown, calls };
}

describe("createShutdown", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("REQ-007 AC-28: the first quit request starts shutting down at once, discards, then quits once", async () => {
		const { shutdown, calls } = fakeShutdown(50, "resolve");
		const event = quitEvent();
		expect(shutdown.isShuttingDown()).toBe(false);

		shutdown.onBeforeQuit(event);

		expect(shutdown.isShuttingDown()).toBe(true);
		expect(event.prevented).toBe(true);
		await vi.advanceTimersByTimeAsync(49);
		expect(calls).toEqual({ discard: [3000], quit: 0 });
		await vi.advanceTimersByTimeAsync(1);
		expect(calls).toEqual({ discard: [3000], quit: 1 });
	});

	it("REQ-007 AC-28: quit requests while discarding are held back", async () => {
		const { shutdown, calls } = fakeShutdown(50, "resolve");
		shutdown.onBeforeQuit(quitEvent());
		const second = quitEvent();
		const third = quitEvent();

		shutdown.onBeforeQuit(second);
		await vi.advanceTimersByTimeAsync(10);
		shutdown.onBeforeQuit(third);

		expect(second.prevented).toBe(true);
		expect(third.prevented).toBe(true);
		await vi.advanceTimersByTimeAsync(100);
		expect(calls).toEqual({ discard: [3000], quit: 1 });
	});

	it("REQ-007 AC-28: after the discard the quit goes through", async () => {
		const { shutdown, calls } = fakeShutdown(50, "resolve");
		shutdown.onBeforeQuit(quitEvent());
		await vi.advanceTimersByTimeAsync(50);
		const after = quitEvent();

		shutdown.onBeforeQuit(after);
		await vi.advanceTimersByTimeAsync(100);

		expect(after.prevented).toBe(false);
		expect(shutdown.isShuttingDown()).toBe(true);
		expect(calls).toEqual({ discard: [3000], quit: 1 });
	});

	it.each(["resolve", "reject", "throw"] as const)(
		"REQ-007 AC-28 the first quit request calls discard before it returns, and quits once whatever discard does (%s)",
		async (outcome) => {
			const { shutdown, calls } = fakeShutdown(50, outcome);

			shutdown.onBeforeQuit(quitEvent());

			expect(calls.discard).toEqual([3000]);
			const second = quitEvent();
			shutdown.onBeforeQuit(second);
			expect(second.prevented).toBe(true);
			await vi.advanceTimersByTimeAsync(50);
			expect(calls).toEqual({ discard: [3000], quit: 1 });
		},
	);

	it("REQ-007 AC-28: a failing discard still quits", async () => {
		const { shutdown, calls } = fakeShutdown(50, "reject");

		shutdown.onBeforeQuit(quitEvent());
		await vi.advanceTimersByTimeAsync(50);

		expect(calls.quit).toBe(1);
	});
});

function fakeApp(options: { lock: boolean; ready: boolean }) {
	const calls = { quit: 0 };
	const secondInstance: (() => void)[] = [];
	const app: SingleInstanceApp = {
		requestSingleInstanceLock: () => options.lock,
		quit: () => {
			calls.quit += 1;
		},
		isReady: () => options.ready,
		on: (_event, listener) => {
			secondInstance.push(listener);
		},
	};
	const emitSecondInstance = () => {
		for (const listener of secondInstance) listener();
	};
	return { app, calls, emitSecondInstance };
}

function fakeWindows(state: "minimized" | "none") {
	const log: string[] = [];
	const window: WindowLike = {
		isMinimized: () => state === "minimized",
		restore: () => {
			log.push("restore");
		},
		show: () => {
			log.push("show");
		},
		focus: () => {
			log.push("focus");
		},
	};
	const windows = {
		current: () => (state === "none" ? null : window),
		create: () => {
			log.push("create");
		},
	};
	return { windows, log };
}

describe("claimSingleInstance", () => {
	it("REQ-001 AC-05 (issue #17 item 2): a second launch on the same profile quits", () => {
		const { app, calls } = fakeApp({ lock: false, ready: false });
		const { windows, log } = fakeWindows("none");

		expect(claimSingleInstance(app, windows)).toBe(false);

		expect(calls.quit).toBe(1);
		expect(log).toEqual([]);
	});

	it("REQ-001 AC-05 (issue #17 item 2): a second launch brings the window back", () => {
		const { app, calls, emitSecondInstance } = fakeApp({
			lock: true,
			ready: true,
		});
		const { windows, log } = fakeWindows("minimized");

		expect(claimSingleInstance(app, windows)).toBe(true);
		emitSecondInstance();

		expect(log).toEqual(["restore", "show", "focus"]);
		expect(calls.quit).toBe(0);
	});

	it("REQ-001 AC-05 (issue #17 item 2): a second launch with no window open creates one", () => {
		const { app, emitSecondInstance } = fakeApp({ lock: true, ready: true });
		const { windows, log } = fakeWindows("none");

		claimSingleInstance(app, windows);
		emitSecondInstance();

		expect(log).toEqual(["create"]);
	});

	it("REQ-001 AC-05 (issue #17 item 2): a second launch before the app is ready changes nothing", () => {
		const { app, emitSecondInstance } = fakeApp({ lock: true, ready: false });
		const { windows, log } = fakeWindows("minimized");

		claimSingleInstance(app, windows);
		emitSecondInstance();

		expect(log).toEqual([]);
	});
});
