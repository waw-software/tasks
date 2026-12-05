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
		dueTime: null,
		recurrence: null,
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
	/** The full argument array of every setCompleted call. */
	const completeCalls: unknown[][] = [];
	const port: TasksBridge = {
		today(query) {
			const call = deferred<ConnectResult<TodayData>>();
			reads.push({ query, ...call });
			return call.promise;
		},
		setCompleted(...args: [string, boolean, string?]) {
			const [id, completed] = args;
			const call = deferred<ConnectResult<TaskView>>();
			completeCalls.push(args);
			writes.push({ id, completed, ...call });
			return call.promise;
		},
		parse: () => new Promise(() => {}),
		cancelParse: async () => {},
		create: async () => {
			throw new Error("unexpected create");
		},
	};
	/** The read made as number `index`, counted from 0. */
	function read(index: number) {
		const call = reads[index];
		if (call === undefined) throw new Error(`no read ${index}`);
		return call;
	}
	return { port, reads, writes, read, completeCalls };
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

function setup(
	start?: string,
	options?: Parameters<typeof createTodayStore>[2],
) {
	const port = fakePort();
	const clock = fakeClock(start);
	const store = createTodayStore(port.port, clock.clock, options);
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

	it("the first refresh keeps the loading snapshot", async () => {
		const { port, store, seen } = setup();
		const initial = store.getSnapshot();

		void store.refresh();
		expect(store.getSnapshot()).toBe(initial);
		const second = store.refresh();
		expect(store.getSnapshot()).toBe(initial);
		expect(seen).toHaveLength(0);

		port.read(1).resolve(UNREACHABLE);
		await second;
		void store.refresh();

		expect(store.getSnapshot()).toEqual(LOADING);
		expect(seen.at(-1)).toBe(store.getSnapshot());
		expect(seen).toHaveLength(2);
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

	it("REQ-004 onResume after a failed first read reads again only on a new local day", async () => {
		const context = setup("2026-11-29T10:00:00.000Z");
		await refreshWith(context, UNREACHABLE);
		const failed = { status: "error", error: "unreachable" };
		expect(context.store.getSnapshot()).toEqual(failed);

		context.clock.set("2026-11-29T21:59:59.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(1);
		expect(context.store.getSnapshot()).toEqual(failed);

		context.clock.set("2026-11-29T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);
		expect(context.port.read(1).query).toEqual({
			date: "2026-11-30",
			tz: "Europe/Kyiv",
		});
		expect(context.store.getSnapshot()).toEqual(LOADING);

		// The read of the new day is still open.
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);
	});

	it("REQ-004 a failed first read that settles after midnight is judged by the day it asked for", async () => {
		const context = setup("2026-11-29T21:59:59.000Z");
		const done = context.store.refresh();
		expect(context.port.read(0).query.date).toBe("2026-11-29");
		context.clock.set("2026-11-29T22:00:01.000Z");
		context.port.read(0).resolve(UNREACHABLE);
		await done;

		context.store.onResume();

		expect(context.port.reads).toHaveLength(2);
		expect(context.port.read(1).query.date).toBe("2026-11-30");
	});

	it("REQ-004 a re-read after a failed first read that succeeds shows the new day", async () => {
		const context = setup("2026-11-29T10:00:00.000Z");
		await refreshWith(context, UNREACHABLE);
		context.clock.set("2026-11-29T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);

		const next = data({ date: "2026-11-30" });
		context.port.read(1).resolve({ ok: true, value: next });

		await vi.waitFor(() =>
			expect(context.store.getSnapshot()).toEqual(ready(next)),
		);
		expect(context.clock.timers).toHaveLength(1);
		expect(context.clock.timer(0)).toMatchObject({
			ms: 86_400_000,
			cancelled: false,
		});
	});

	it("REQ-004 onResume never reads after unauthorized or dispose, even on a new day", async () => {
		const context = setup("2026-11-29T10:00:00.000Z");
		await refreshWith(context, UNREACHABLE);
		context.clock.set("2026-11-29T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);
		const refused = { status: "error", error: "unauthorized" };
		context.port.read(1).resolve(UNAUTHORIZED);
		await vi.waitFor(() =>
			expect(context.store.getSnapshot()).toEqual(refused),
		);

		context.clock.set("2026-11-30T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);
		expect(context.store.getSnapshot()).toEqual(refused);

		// Retry still recovers.
		const next = data({ date: "2026-12-01" });
		await refreshWith(context, { ok: true, value: next });
		expect(context.store.getSnapshot()).toEqual(ready(next));

		const disposed = setup();
		await refreshWith(disposed, UNREACHABLE);
		disposed.store.dispose();
		disposed.clock.set("2026-11-30T10:00:00.000Z");
		disposed.store.onResume();
		expect(disposed.port.reads).toHaveLength(1);
	});

	it("REQ-004 the latest failed read before a success sets the day", async () => {
		const context = setup("2026-11-29T10:00:00.000Z");
		await refreshWith(context, UNREACHABLE);
		context.clock.set("2026-11-29T22:30:00.000Z");
		await refreshWith(context, UNREACHABLE);
		expect(context.port.read(1).query.date).toBe("2026-11-30");

		// Still the day the Retry asked for.
		context.clock.set("2026-11-29T23:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);

		context.clock.set("2026-11-30T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(3);
		expect(context.port.read(2).query.date).toBe("2026-12-01");
	});

	it("REQ-004 an older failed read that settles last does not set the day", async () => {
		const context = setup("2026-11-29T21:00:00.000Z");
		const first = context.store.refresh();
		expect(context.port.read(0).query.date).toBe("2026-11-29");
		context.clock.set("2026-11-29T22:30:00.000Z");
		const retry = context.store.refresh();
		expect(context.port.read(1).query.date).toBe("2026-11-30");

		context.port.read(1).resolve(UNREACHABLE);
		await retry;
		context.port.read(0).resolve(UNREACHABLE);
		await first;
		expect(context.store.getSnapshot()).toEqual({
			status: "error",
			error: "unreachable",
		});

		// Still the day the Retry asked for.
		context.clock.set("2026-11-29T23:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(2);

		context.clock.set("2026-11-30T22:00:00.000Z");
		context.store.onResume();
		expect(context.port.reads).toHaveLength(3);
		expect(context.port.read(2).query.date).toBe("2026-12-01");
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

const DONE_AT = "2026-11-29T10:00:00.000Z";
const SERVER_DONE_AT = "2026-11-29T10:00:01.000Z";

/** A store that has read `value`. */
async function loaded(value: TodayData): Promise<Setup> {
	const context = setup();
	await refreshWith(context, { ok: true, value });
	return context;
}

function shownData({ store }: Setup): TodayData {
	const snapshot = store.getSnapshot();
	if (snapshot.status !== "ready") throw new Error("no data shown");
	return snapshot.data;
}

function readySnapshot({ store }: Setup) {
	const snapshot = store.getSnapshot();
	if (snapshot.status !== "ready") throw new Error("no data shown");
	return snapshot;
}

/** The write made as number `index`, counted from 0. */
function write({ port }: Setup, index: number) {
	const call = port.writes[index];
	if (call === undefined) throw new Error(`no write ${index}`);
	return call;
}

/** The server accepts the write made as number `index`. */
function accept(context: Setup, index: number): void {
	const { id, completed, resolve } = write(context, index);
	resolve({
		ok: true,
		value: task(id, { completedAt: completed ? SERVER_DONE_AT : null }),
	});
}

/** Lets the continuations of resolved calls run. */
async function flush(): Promise<void> {
	for (let turn = 0; turn < 10; turn += 1) await null;
}

function ids(tasks: TaskView[]): string[] {
	return tasks.map((item) => item.id);
}

function counts(value: TodayData) {
	return {
		overdue: value.overdue.count,
		today: value.today.count,
		completed: value.completed.count,
		progress: value.progress,
	};
}

function group(...tasks: TaskView[]) {
	return { tasks, count: tasks.length };
}

function numbered(prefix: string, index: number): string {
	return `${prefix}${String(index).padStart(3, "0")}`;
}

/** 200 completed tasks, c000 the newest, one second apart. */
function fullCompleted(): TaskView[] {
	return Array.from({ length: 200 }, (_, index) =>
		task(numbered("c", index), {
			completedAt: new Date(
				Date.UTC(2026, 10, 29, 9, 0, 0) - index * 1000,
			).toISOString(),
		}),
	);
}

/** x open today, over a completed list at its cap. */
function atCompletedCap(): TodayData {
	return data({
		today: group(task("x")),
		completed: group(...fullCompleted()),
		progress: { done: 200, total: 201, left: 1 },
	});
}

/** x and y open today. */
function twoOpen(): TodayData {
	return data({
		today: group(task("x", { priority: 1 }), task("y", { priority: 2 })),
		progress: { done: 0, total: 2, left: 2 },
	});
}

describe("today store toggles", () => {
	it("REQ-004 the store passes the completion date only when configured", async () => {
		const plain = setup();
		await refreshWith(plain, { ok: true, value: twoOpen() });
		const first = plain.store.toggle("x", true);
		accept(plain, 0);
		await first;
		expect(plain.port.completeCalls).toEqual([["x", true]]);
		expect(plain.port.completeCalls[0]).toHaveLength(2);

		const dated = setup(undefined, { completionDate: () => "2026-11-29" });
		await refreshWith(dated, { ok: true, value: twoOpen() });
		const complete = dated.store.toggle("x", true);
		accept(dated, 0);
		await complete;
		const uncomplete = dated.store.toggle("x", false);
		accept(dated, 1);
		await uncomplete;
		expect(dated.port.completeCalls).toEqual([
			["x", true, "2026-11-29"],
			["x", false, "2026-11-29"],
		]);
	});

	it("REQ-004 Q3 toggle moves the task at once into completed and keeps it after success", async () => {
		const context = await loaded(twoOpen());

		const toggled = context.store.toggle("x", true);

		const moved = readySnapshot(context);
		expect(moved.data.completed.tasks).toEqual([
			task("x", { priority: 1, completedAt: DONE_AT }),
		]);
		expect(ids(moved.data.today.tasks)).toEqual(["y"]);
		expect(counts(moved.data)).toEqual({
			overdue: 0,
			today: 1,
			completed: 1,
			progress: { done: 1, total: 2, left: 1 },
		});
		expect(moved.model.completedLabel).toBe("1 completed today");
		expect(moved.pending).toEqual(new Set(["x"]));
		expect(moved.justMoved).toBe("x");
		expect(context.seen.at(-1)).toBe(moved);

		accept(context, 0);
		await toggled;

		const kept = readySnapshot(context);
		expect(kept.data.completed.tasks).toEqual([
			task("x", { priority: 1, completedAt: SERVER_DONE_AT }),
		]);
		expect(kept.pending).toEqual(new Set());
		expect(context.port.reads).toHaveLength(2);
		const next = data({ today: group(task("z")) });
		context.port.read(1).resolve({ ok: true, value: next });
		await vi.waitFor(() =>
			expect(context.store.getSnapshot()).toEqual(ready(next)),
		);
		expect(context.port.reads).toHaveLength(2);
	});

	it("REQ-004 a failed toggle moves it back and sets toggleFailed; the next successful toggle clears it", async () => {
		const context = await loaded(twoOpen());

		const failed = context.store.toggle("x", true);
		write(context, 0).resolve(UNREACHABLE);
		await failed;

		expect(context.store.getSnapshot()).toEqual(ready(twoOpen(), true));

		const next = context.store.toggle("x", true);
		accept(context, 1);
		await next;

		expect(readySnapshot(context).toggleFailed).toBe(false);
		expect(ids(shownData(context).completed.tasks)).toEqual(["x"]);
	});

	it("a failed toggle keeps toggleFailed after the read that follows it", async () => {
		const context = await loaded(twoOpen());

		const failed = context.store.toggle("x", true);
		write(context, 0).resolve(UNREACHABLE);
		await failed;
		context.port.read(1).resolve({ ok: true, value: twoOpen() });
		await flush();

		expect(context.store.getSnapshot()).toEqual(ready(twoOpen(), true));
		expect(ids(shownData(context).today.tasks)).toEqual(["x", "y"]);

		await refreshWith(context, { ok: true, value: twoOpen() });

		expect(context.store.getSnapshot()).toEqual(ready(twoOpen()));
	});

	it("completing into a completed list at its cap of 200: the newest is listed, the oldest leaves the list, completed.count is 201, more.completed is 1", async () => {
		const context = await loaded(atCompletedCap());

		void context.store.toggle("x", true);

		const { data: shown, model } = readySnapshot(context);
		const listed = ids(shown.completed.tasks);
		expect(listed).toHaveLength(200);
		expect(listed[0]).toBe("x");
		expect(listed.at(-1)).toBe("c198");
		expect(shown.completed.count).toBe(201);
		expect(model.more.completed).toBe(1);
	});

	it("reopening into a today list at its cap of 500: the task is placed by priority, the last row leaves, today.count + 1", async () => {
		const open = Array.from({ length: 500 }, (_, index) =>
			task(numbered("t", index), { priority: 2 }),
		);
		const context = await loaded(
			data({
				today: group(...open),
				completed: group(task("y", { priority: 1, completedAt: DONE_AT })),
				progress: { done: 1, total: 501, left: 500 },
			}),
		);

		void context.store.toggle("y", false);

		const shown = shownData(context);
		const listed = ids(shown.today.tasks);
		expect(listed).toHaveLength(500);
		expect(shown.today.tasks[0]).toEqual(task("y", { priority: 1 }));
		expect(listed.at(-1)).toBe("t498");
		expect(shown.completed.tasks).toEqual([]);
		expect(counts(shown)).toEqual({
			overdue: 0,
			today: 501,
			completed: 0,
			progress: { done: 0, total: 501, left: 501 },
		});
	});

	it("a rollback at the cap restores both lists and both counts exactly", async () => {
		const context = await loaded(atCompletedCap());

		const toggled = context.store.toggle("x", true);
		expect(ids(shownData(context).completed.tasks)).not.toContain("c199");
		write(context, 0).resolve(UNREACHABLE);
		await toggled;

		expect(shownData(context)).toStrictEqual(atCompletedCap());
	});

	it("two quick toggles of one task end in the last state, with one read after both", async () => {
		const context = await loaded(twoOpen());
		let secondSettled = false;

		const first = context.store.toggle("x", true);
		const second = context.store.toggle("x", false).then(() => {
			secondSettled = true;
		});
		const read = context.store.refresh();

		expect(ids(shownData(context).today.tasks)).toEqual(["x", "y"]);
		expect(readySnapshot(context).pending).toEqual(new Set(["x"]));
		expect(context.port.writes).toHaveLength(1);
		expect(context.port.reads).toHaveLength(1);

		accept(context, 0);
		await vi.waitFor(() => expect(context.port.writes).toHaveLength(2));
		expect(
			context.port.writes.map(({ id, completed }) => [id, completed]),
		).toEqual([
			["x", true],
			["x", false],
		]);
		expect(secondSettled).toBe(false);
		expect(context.port.reads).toHaveLength(1);

		accept(context, 1);
		await Promise.all([first, second]);
		expect(ids(shownData(context).today.tasks)).toEqual(["x", "y"]);
		expect(shownData(context).completed.tasks).toEqual([]);
		expect(readySnapshot(context).pending).toEqual(new Set());
		expect(context.port.reads).toHaveLength(2);

		context.port.read(1).resolve({ ok: true, value: twoOpen() });
		await read;
		expect(context.store.getSnapshot()).toEqual(ready(twoOpen()));
		expect(context.port.reads).toHaveLength(2);
	});

	// The write may have reached the server, with only its reply lost.
	it("a completion whose reply is lost still sends the queued reopen", async () => {
		const context = await loaded(twoOpen());

		const first = context.store.toggle("x", true);
		const second = context.store.toggle("x", false);
		write(context, 0).resolve(UNREACHABLE);
		await flush();

		expect(
			context.port.writes.map(({ id, completed }) => [id, completed]),
		).toEqual([
			["x", true],
			["x", false],
		]);
		expect(readySnapshot(context).pending).toEqual(new Set(["x"]));
		expect(context.port.reads).toHaveLength(1);

		accept(context, 1);
		await Promise.all([first, second]);
		context.port.read(1).resolve({ ok: true, value: twoOpen() });
		await flush();

		expect(ids(shownData(context).today.tasks)).toEqual(["x", "y"]);
		expect(readySnapshot(context).pending).toEqual(new Set());
		expect(context.port.reads).toHaveLength(2);
	});

	it("a task its own move pushed past the cap can still be toggled back", async () => {
		const open = Array.from({ length: 500 }, (_, index) =>
			task(numbered("t", index), { priority: 1 }),
		);
		const context = await loaded(
			data({
				today: group(...open),
				completed: group(task("y", { priority: 4, completedAt: DONE_AT })),
				progress: { done: 1, total: 501, left: 500 },
			}),
		);
		void context.store.toggle("y", false);
		expect(ids(shownData(context).today.tasks)).not.toContain("y");
		expect(shownData(context).completed.tasks).toEqual([]);
		expect(shownData(context).today.count).toBe(501);

		// The state it has already is no new toggle.
		await context.store.toggle("y", false);
		void context.store.toggle("y", true);

		expect(ids(shownData(context).completed.tasks)).toEqual(["y"]);
		expect(shownData(context).today.count).toBe(500);
		expect(context.port.writes).toHaveLength(1);
		accept(context, 0);
		await flush();
		expect(
			context.port.writes.map(({ id, completed }) => [id, completed]),
		).toEqual([
			["y", false],
			["y", true],
		]);
	});

	it("two different tasks toggled, only the first fails: the first returns, the second stays moved", async () => {
		const context = await loaded(twoOpen());

		const first = context.store.toggle("x", true);
		const second = context.store.toggle("y", true);
		expect(context.port.writes).toHaveLength(2);
		write(context, 0).resolve(UNREACHABLE);
		await first;
		expect(context.port.reads).toHaveLength(1);
		accept(context, 1);
		await second;

		const shown = shownData(context);
		expect(ids(shown.today.tasks)).toEqual(["x"]);
		expect(ids(shown.completed.tasks)).toEqual(["y"]);
		expect(counts(shown)).toEqual({
			overdue: 0,
			today: 1,
			completed: 1,
			progress: { done: 1, total: 2, left: 1 },
		});
		expect(context.port.reads).toHaveLength(2);
	});

	it("a failed read after the toggles keeps the confirmed moves", async () => {
		const context = await loaded(twoOpen());
		const toggled = context.store.toggle("x", true);
		const read = context.store.refresh();
		accept(context, 0);
		await toggled;

		context.port.read(1).resolve(UNREACHABLE);
		await read;

		expect(ids(shownData(context).completed.tasks)).toEqual(["x"]);
		expect(readySnapshot(context).toggleFailed).toBe(true);
	});

	it("overlapping moves at a cap: complete x into completed at its cap, reopen y; x fails: x is back in today, y stays reopened, and every count is exact", async () => {
		const context = await loaded(atCompletedCap());

		const x = context.store.toggle("x", true);
		const y = context.store.toggle("c000", false);
		write(context, 0).resolve(UNREACHABLE);
		await x;
		accept(context, 1);
		await y;

		const shown = shownData(context);
		expect(ids(shown.today.tasks)).toEqual(["c000", "x"]);
		const listed = ids(shown.completed.tasks);
		expect(listed).toHaveLength(199);
		expect(listed[0]).toBe("c001");
		expect(listed.at(-1)).toBe("c199");
		expect(counts(shown)).toEqual({
			overdue: 0,
			today: 2,
			completed: 199,
			progress: { done: 199, total: 201, left: 2 },
		});
	});

	it("a tomorrow task toggle is a no-op with no call", async () => {
		const context = await loaded(
			data({ tomorrow: group(task("m", { dueDate: "2026-11-30" })) }),
		);
		const shown = context.store.getSnapshot();

		await context.store.toggle("m", true);
		await context.store.toggle("unknown", true);
		await context.store.toggle("a", false);

		expect(context.port.writes).toHaveLength(0);
		expect(context.store.getSnapshot()).toBe(shown);

		void context.store.toggle("a", true);
		expect(context.port.writes.map(({ id }) => id)).toEqual(["a"]);
	});

	it("a reopened task due before today returns to overdue at its place", async () => {
		const early = task("early", { dueDate: "2026-11-24" });
		const late = task("late", { dueDate: "2026-11-26" });
		const context = await loaded(
			data({
				overdue: group(early, late),
				completed: group(
					task("y", { dueDate: "2026-11-25", completedAt: DONE_AT }),
				),
				progress: { done: 1, total: 4, left: 3 },
			}),
		);

		void context.store.toggle("y", false);

		const shown = shownData(context);
		expect(ids(shown.overdue.tasks)).toEqual(["early", "y", "late"]);
		expect(ids(shown.today.tasks)).toEqual(["a"]);
		expect(counts(shown)).toEqual({
			overdue: 3,
			today: 1,
			completed: 0,
			progress: { done: 0, total: 4, left: 4 },
		});
	});

	it("unauthorized from a toggle surfaces as error unauthorized and clears the moves", async () => {
		const context = await loaded(twoOpen());
		const first = context.store.toggle("x", true);
		const second = context.store.toggle("y", true);
		const read = context.store.refresh();

		write(context, 0).resolve(UNAUTHORIZED);
		await Promise.all([first, second, read]);

		const refused = { status: "error", error: "unauthorized" };
		expect(context.store.getSnapshot()).toEqual(refused);
		expect(context.clock.timer(0).cancelled).toBe(true);
		expect(context.port.reads).toHaveLength(1);
		const notified = context.seen.length;
		accept(context, 1);
		await flush();
		expect(context.seen).toHaveLength(notified);
		expect(context.port.reads).toHaveLength(1);

		await refreshWith(context, { ok: true, value: twoOpen() });
		expect(context.store.getSnapshot()).toEqual(ready(twoOpen()));
	});

	it("a read in flight when a toggle starts is dropped", async () => {
		const context = await loaded(twoOpen());
		const read = context.store.refresh();
		const toggled = context.store.toggle("x", true);

		context.port.read(1).resolve({ ok: true, value: twoOpen() });
		await read;

		expect(ids(shownData(context).completed.tasks)).toEqual(["x"]);
		expect(readySnapshot(context).pending).toEqual(new Set(["x"]));
		accept(context, 0);
		await toggled;
		expect(context.port.reads).toHaveLength(3);
	});

	it("toggle after dispose makes no call", async () => {
		const context = await loaded(twoOpen());
		const pending = context.store.toggle("x", true);
		const queued = context.store.toggle("x", false);
		const read = context.store.refresh();
		const shown = context.store.getSnapshot();
		const notified = context.seen.length;

		context.store.dispose();
		// No write has answered: dispose alone settles every promise.
		await Promise.all([pending, queued, read]);
		await context.store.toggle("y", true);
		accept(context, 0);
		await flush();
		await context.store.refresh();

		expect(context.port.writes.map(({ id }) => id)).toEqual(["x"]);
		expect(context.port.reads).toHaveLength(1);
		expect(context.seen).toHaveLength(notified);
		expect(context.store.getSnapshot()).toBe(shown);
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
