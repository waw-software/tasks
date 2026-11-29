import { describe, expect, it, vi } from "vitest";
import type { ConnectResult, TasksBridge } from "../src/connect.js";
import type { TaskView, TodayData } from "../src/today-client.js";
import { todayModel } from "../src/today-model.js";
import {
	createTodayStore,
	type TodayClock,
	type TodaySnapshot,
} from "../src/today-store.js";

function task(id: string, extra: Partial<TaskView> = {}): TaskView {
	return {
		id,
		title: `Task ${id}`,
		priority: 4,
		dueDate: "2026-11-29",
		completedAt: null,
		createdAt: "2026-11-20T09:00:00.000Z",
		...extra,
	};
}

function data(partial: Partial<TodayData> = {}): TodayData {
	return {
		date: "2026-11-29",
		overdue: { tasks: [], count: 0 },
		today: { tasks: [task("a")], count: 1 },
		completed: { tasks: [], count: 0 },
		tomorrow: { tasks: [], count: 0 },
		progress: { done: 0, total: 1, left: 1 },
		...partial,
	};
}

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function fakePort() {
	const reads: ({
		query: { date: string; tz: string };
	} & ReturnType<typeof deferred<ConnectResult<TodayData>>>)[] = [];
	const writes: ({
		id: string;
		completed: boolean;
	} & ReturnType<typeof deferred<ConnectResult<TaskView>>>)[] = [];
	const port: TasksBridge = {
		today(query) {
			const call = deferred<ConnectResult<TodayData>>();
			reads.push({ query, ...call });
			return call.promise;
		},
		setCompleted(id, completed) {
			const call = deferred<ConnectResult<TaskView>>();
			writes.push({ id, completed, ...call });
			return call.promise;
		},
	};
	/** The read made as number `index`, counted from 0. */
	function read(index: number) {
		const call = reads[index];
		if (call === undefined) throw new Error(`no read ${index}`);
		return call;
	}
	return { port, reads, writes, read };
}

function fakeClock(start = "2026-11-29T10:00:00.000Z") {
	let now = new Date(start);
	const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
	const clock: TodayClock = {
		now: () => now,
		timeZone: () => "Europe/Kyiv",
		setTimer(ms, run) {
			const timer = { ms, run, cancelled: false };
			timers.push(timer);
			return () => {
				timer.cancelled = true;
			};
		},
	};
	function set(instant: string): void {
		now = new Date(instant);
	}
	/** The timer armed as number `index`, counted from 0. */
	function timer(index: number) {
		const armed = timers[index];
		if (armed === undefined) throw new Error(`no timer ${index}`);
		return armed;
	}
	return { clock, timers, timer, set };
}

function setup(start?: string) {
	const port = fakePort();
	const clock = fakeClock(start);
	const store = createTodayStore(port.port, clock.clock);
	const seen: TodaySnapshot[] = [];
	store.subscribe(() => seen.push(store.getSnapshot()));
	return { port, clock, store, seen };
}

type Setup = ReturnType<typeof setup>;

/** One refresh whose read answers `result`. */
async function refreshWith(
	{ port, store }: Setup,
	result: ConnectResult<TodayData>,
): Promise<void> {
	const index = port.reads.length;
	const done = store.refresh();
	port.read(index).resolve(result);
	await done;
}

function ready(value: TodayData, toggleFailed = false): TodaySnapshot {
	return {
		status: "ready",
		data: value,
		model: todayModel(value),
		pending: new Set(),
		toggleFailed,
		justMoved: null,
	};
}

const LOADING: TodaySnapshot = { status: "loading" };
const UNREACHABLE = { ok: false, error: "unreachable" } as const;
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;

describe("today store reads", () => {
	it("a failed first read gives status error with its error; Retry (refresh) recovers", async () => {
		const { port, store, seen } = setup();
		expect(store.getSnapshot()).toEqual(LOADING);

		const first = store.refresh();
		expect(store.getSnapshot()).toEqual(LOADING);
		expect(port.read(0).query).toEqual({
			date: "2026-11-29",
			tz: "Europe/Kyiv",
		});
		port.read(0).resolve(UNREACHABLE);
		await first;
		expect(store.getSnapshot()).toEqual({
			status: "error",
			error: "unreachable",
		});

		const retry = store.refresh();
		expect(store.getSnapshot()).toEqual(LOADING);
		port.read(1).resolve({ ok: true, value: data() });
		await retry;
		expect(store.getSnapshot()).toEqual(ready(data()));
		expect(seen.at(-1)).toBe(store.getSnapshot());
	});

	it("a failed read with data keeps the data and sets toggleFailed", async () => {
		const context = setup();
		await refreshWith(context, { ok: true, value: data() });

		const failed = context.store.refresh();
		// With data on screen, a read shows no loading state.
		expect(context.store.getSnapshot()).toEqual(ready(data()));
		context.port.read(1).resolve({ ok: false, error: "invalid-response" });
		await failed;

		expect(context.store.getSnapshot()).toEqual(ready(data(), true));
		expect(context.seen.at(-1)).toEqual(ready(data(), true));
	});

	it("a successful refresh clears toggleFailed", async () => {
		const context = setup();
		await refreshWith(context, { ok: true, value: data() });
		await refreshWith(context, UNREACHABLE);
		const next = data({
			today: { tasks: [task("b")], count: 1 },
		});

		await refreshWith(context, { ok: true, value: next });

		expect(context.store.getSnapshot()).toEqual(ready(next));
	});

	it("after a read the midnight timer is armed with msUntilNextLocalMidnight and its firing reads the new date", async () => {
		const context = setup("2026-11-29T21:59:00.000Z");
		await refreshWith(context, { ok: true, value: data() });
		expect(context.clock.timers).toHaveLength(1);
		expect(context.clock.timer(0).ms).toBe(60_000);

		context.clock.set("2026-11-29T22:00:00.000Z");
		context.clock.timer(0).run();
		expect(context.port.reads).toHaveLength(2);
		expect(context.port.read(1).query).toEqual({
			date: "2026-11-30",
			tz: "Europe/Kyiv",
		});
		const next = data({ date: "2026-11-30" });
		context.port.read(1).resolve({ ok: true, value: next });
		await vi.waitFor(() => expect(context.clock.timers).toHaveLength(2));

		expect(context.clock.timer(0).cancelled).toBe(true);
		expect(context.clock.timer(1)).toMatchObject({
			ms: 86_400_000,
			cancelled: false,
		});
		expect(context.store.getSnapshot()).toEqual(ready(next));
	});

	it("a read that ends after the local midnight arms the timer at once", async () => {
		const context = setup("2026-11-29T21:59:59.000Z");
		const read = context.store.refresh();
		context.clock.set("2026-11-29T22:00:01.000Z");
		context.port.read(0).resolve({ ok: true, value: data() });
		await read;

		expect(context.clock.timer(0).ms).toBe(0);
	});

	it("onResume reads only when the local date changed", async () => {
		const context = setup("2026-11-29T10:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(0);
		await refreshWith(context, { ok: true, value: data() });

		context.clock.set("2026-11-29T21:59:59.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(1);

		context.clock.set("2026-11-29T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);
		expect(context.port.read(1).query.date).toBe("2026-11-30");
	});

	it("dispose cancels the timer", async () => {
		const context = setup();
		await refreshWith(context, { ok: true, value: data() });
		const pending = context.store.refresh();
		const shown = context.store.getSnapshot();
		const notified = context.seen.length;

		context.store.dispose();
		expect(context.clock.timer(0).cancelled).toBe(true);

		context.clock.set("2026-11-30T10:00:00.000Z");
		await context.store.refresh();
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);

		context.port.read(1).resolve({
			ok: true,
			value: data({ date: "2026-11-30" }),
		});
		await pending;
		expect(context.seen).toHaveLength(notified);
		expect(context.store.getSnapshot()).toBe(shown);
		expect(context.clock.timers).toHaveLength(1);
	});

	it("unauthorized surfaces as error unauthorized", async () => {
		const first = setup();
		await refreshWith(first, UNAUTHORIZED);
		expect(first.store.getSnapshot()).toEqual({
			status: "error",
			error: "unauthorized",
		});

		const context = setup();
		await refreshWith(context, { ok: true, value: data() });
		await refreshWith(context, UNAUTHORIZED);
		expect(context.store.getSnapshot()).toEqual({
			status: "error",
			error: "unauthorized",
		});
		expect(context.seen.at(-1)).toBe(context.store.getSnapshot());
		expect(context.clock.timer(0).cancelled).toBe(true);
		context.clock.set("2026-11-30T10:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);

		const again = context.store.refresh();
		expect(context.store.getSnapshot()).toEqual(LOADING);
		const next = data({ date: "2026-11-30" });
		context.port.read(2).resolve({ ok: true, value: next });
		await again;
		expect(context.store.getSnapshot()).toEqual(ready(next));
	});

	it("getSnapshot returns the same object until a change", async () => {
		const context = setup();
		const initial = context.store.getSnapshot();
		expect(context.store.getSnapshot()).toBe(initial);
		await refreshWith(context, { ok: true, value: data() });
		const shown = context.store.getSnapshot();
		expect(shown).not.toBe(initial);

		const pending = context.store.refresh();
		context.store.onResume();
		expect(context.store.getSnapshot()).toBe(shown);
		context.port.read(1).resolve(UNREACHABLE);
		await pending;
		expect(context.store.getSnapshot()).not.toBe(shown);
	});

	it("an unsubscribed listener hears nothing more", async () => {
		const context = setup();
		let calls = 0;
		const unsubscribe = context.store.subscribe(() => {
			calls += 1;
		});
		await refreshWith(context, { ok: true, value: data() });
		const before = calls;
		expect(before).toBeGreaterThan(0);

		unsubscribe();
		await refreshWith(context, UNREACHABLE);

		expect(calls).toBe(before);
	});

	it("a newer refresh wins over an older read still in flight", async () => {
		const context = setup();
		const older = context.store.refresh();
		const newer = context.store.refresh();
		const kept = data({ today: { tasks: [task("new")], count: 1 } });
		context.port.read(1).resolve({ ok: true, value: kept });
		await newer;
		const notified = context.seen.length;

		context.port.read(0).resolve(UNAUTHORIZED);
		await older;

		expect(context.store.getSnapshot()).toEqual(ready(kept));
		expect(context.seen).toHaveLength(notified);
		expect(context.clock.timers).toHaveLength(1);
		expect(context.clock.timer(0).cancelled).toBe(false);
	});

	it("a port that rejects counts as unreachable", async () => {
		const context = setup();
		const rejected = context.store.refresh();
		context.port.read(0).reject(new Error("boom"));
		await expect(rejected).resolves.toBeUndefined();
		expect(context.store.getSnapshot()).toEqual({
			status: "error",
			error: "unreachable",
		});

		const throwing = createTodayStore(
			{
				...context.port.port,
				today() {
					throw new Error("boom");
				},
			},
			context.clock.clock,
		);
		await expect(throwing.refresh()).resolves.toBeUndefined();
		expect(throwing.getSnapshot()).toEqual({
			status: "error",
			error: "unreachable",
		});
	});
});

describe("today store bundle", () => {
	it("the today store loads no TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(import("../src/today.js")).resolves.toMatchObject({
				createTodayStore: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
