import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectResult } from "../src/connect.js";
import {
	createFilterViewStore,
	type FilterViewPort,
	type FilterViewSnapshot,
} from "../src/filter-view-store.js";
import type { FilterTasksView, FilterView } from "../src/filters-client.js";
import type { TaskView } from "../src/today-client.js";
import type { TodayClock } from "../src/today-store.js";

const START = "2026-12-06T10:00:00.000Z";
const ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function task(id: string, extra: Partial<TaskView> = {}): TaskView {
	return {
		id,
		title: `Task ${id}`,
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-20T09:00:00.000Z",
		parentId: null,
		...extra,
	};
}

const A = task("a");
const B = task("b");
const C = task("c", { completedAt: "2026-12-05T09:00:00.000Z" });

const F: FilterView = {
	id: ID,
	name: "Rent",
	conditions: { text: "rent" },
	unknownKeys: [],
	createdAt: "2026-12-01T09:00:00.000Z",
	project: null,
	label: null,
};

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

type Deferred<T> = ReturnType<typeof deferred<T>>;

async function flush(): Promise<void> {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function reply(
	open: TaskView[],
	completed: TaskView[],
	counts: { open?: number; completed?: number } = {},
): FilterTasksView {
	return {
		filter: F,
		open: { tasks: open, count: counts.open ?? open.length },
		completed: {
			tasks: completed,
			count: counts.completed ?? completed.length,
		},
	};
}

function ok(value: FilterTasksView): ConnectResult<FilterTasksView> {
	return { ok: true, value };
}

type Timers = {
	setTimeout(run: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
};

/** A clock whose timers are the fake timers of vitest, read at call time. */
function timerClock(tz = "Europe/Berlin"): TodayClock {
	const timers = () => globalThis as unknown as Timers;
	return {
		now: () => new Date(),
		timeZone: () => tz,
		setTimer: (ms, run) => {
			const handle = timers().setTimeout(run, ms);
			return () => timers().clearTimeout(handle);
		},
	};
}

function setup() {
	const reads: ({ args: [string, string] } & Deferred<
		ConnectResult<FilterTasksView>
	>)[] = [];
	const completes: ({ args: [string, boolean, string] } & Deferred<
		ConnectResult<TaskView>
	>)[] = [];
	const port: FilterViewPort = {
		tasks(id, date) {
			const call = deferred<ConnectResult<FilterTasksView>>();
			reads.push({ args: [id, date], ...call });
			return call.promise;
		},
		setCompleted(id, completed, date) {
			const call = deferred<ConnectResult<TaskView>>();
			completes.push({ args: [id, completed, date], ...call });
			return call.promise;
		},
	};
	const onUnauthorized = vi.fn();
	const store = createFilterViewStore(port, timerClock(), ID, {
		onUnauthorized,
	});
	const listener = vi.fn();
	store.subscribe(listener);
	return { store, reads, completes, onUnauthorized, listener };
}

type Ctx = ReturnType<typeof setup>;

function read(ctx: Ctx, index: number) {
	expect(ctx.reads.length).toBeGreaterThan(index);
	const call = ctx.reads[index];
	if (call === undefined) throw new Error(`no tasks read ${index}`);
	return call;
}

function complete(ctx: Ctx, index: number) {
	expect(ctx.completes.length).toBeGreaterThan(index);
	const call = ctx.completes[index];
	if (call === undefined) throw new Error(`no setCompleted ${index}`);
	return call;
}

type Ready = Extract<FilterViewSnapshot, { status: "ready" }>;

function ready(ctx: Ctx): Ready {
	const snap = ctx.store.getSnapshot();
	if (snap.status !== "ready") throw new Error(`status ${snap.status}`);
	return snap;
}

function rows(list: Ready["open"]) {
	return list.map((r) => ({
		id: r.task.id,
		checked: r.checked,
		pending: r.pending,
	}));
}

async function loaded() {
	const ctx = setup();
	read(ctx, 0).resolve(ok(reply([A, B], [C], { open: 3, completed: 1 })));
	await flush();
	return ctx;
}

beforeEach(() => {
	vi.useFakeTimers({ now: new Date(START) });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("the filter view store", () => {
	it("REQ-004 loads the filter with open and completed", async () => {
		const ctx = setup();
		expect(ctx.store.getSnapshot()).toStrictEqual({ status: "loading" });
		expect(read(ctx, 0).args).toStrictEqual([ID, "2026-12-06"]);
		read(ctx, 0).resolve(
			ok({
				filter: F,
				open: { tasks: [A], count: 3 },
				completed: { tasks: [C], count: 1 },
			}),
		);
		await flush();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "ready",
			filter: F,
			open: [{ task: A, checked: false, pending: false }],
			openCount: 3,
			completed: [{ task: C, checked: true, pending: false }],
			completedCount: 1,
			failure: null,
		});
	});

	it("not-found is gone", async () => {
		const first = setup();
		read(first, 0).resolve({ ok: false, error: "not-found" });
		await flush();
		expect(first.store.getSnapshot()).toStrictEqual({ status: "gone" });
		expect(first.onUnauthorized).not.toHaveBeenCalled();

		const later = await loaded();
		const pending = later.store.refresh();
		await flush();
		read(later, 1).resolve({ ok: false, error: "not-found" });
		await pending;
		await flush();
		expect(later.store.getSnapshot()).toStrictEqual({ status: "gone" });
	});

	it("toggle as in search", async () => {
		const ctx = await loaded();
		const first = ctx.store.toggle("a", true);
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: true },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(2);
		expect(ready(ctx).completedCount).toBe(2);
		await flush();
		expect(complete(ctx, 0).args).toStrictEqual(["a", true, "2026-12-06"]);
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await first;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(2);
		expect(ready(ctx).completedCount).toBe(2);
		expect(ready(ctx).failure).toBeNull();
		expect(ctx.reads).toHaveLength(1);

		const second = ctx.store.toggle("b", true);
		await flush();
		complete(ctx, 1).resolve({ ok: false, error: "unreachable" });
		await second;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(2);
		expect(ready(ctx).completedCount).toBe(2);
		expect(ready(ctx).failure).toBe("toggle");
		expect(ctx.reads).toHaveLength(1);
	});

	it("refresh re-reads", async () => {
		const ctx = await loaded();
		const toggled = ctx.store.toggle("a", true);
		await flush();
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await toggled;
		await flush();
		expect(ctx.reads).toHaveLength(1);

		const again = ctx.store.refresh();
		await flush();
		expect(ctx.reads).toHaveLength(2);
		expect(read(ctx, 1).args).toStrictEqual([ID, "2026-12-06"]);
		read(ctx, 1).resolve(
			ok(
				reply(
					[B],
					[task("a", { completedAt: "2026-12-06T10:00:00.000Z" }), C],
					{ open: 1, completed: 2 },
				),
			),
		);
		await again;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "b", checked: false, pending: false },
		]);
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "c", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(2);
	});

	it("midnight re-reads", async () => {
		vi.setSystemTime(new Date("2026-12-06T22:59:00.000Z"));
		const ctx = setup();
		expect(read(ctx, 0).args).toStrictEqual([ID, "2026-12-06"]);
		read(ctx, 0).resolve(ok(reply([A], [])));
		await flush();
		ctx.store.onResume();
		await flush();
		expect(ctx.reads).toHaveLength(1);
		vi.advanceTimersByTime(60_000);
		await flush();
		expect(ctx.reads).toHaveLength(2);
		expect(read(ctx, 1).args).toStrictEqual([ID, "2026-12-07"]);
		read(ctx, 1).resolve(ok(reply([A], [])));
		await flush();
		ctx.store.onResume();
		await flush();
		expect(ctx.reads).toHaveLength(2);
		ctx.store.dispose();

		vi.setSystemTime(new Date("2026-12-06T22:59:00.000Z"));
		const resumed = setup();
		read(resumed, 0).resolve(ok(reply([A], [])));
		await flush();
		vi.setSystemTime(new Date("2026-12-06T23:00:30.000Z"));
		resumed.store.onResume();
		await flush();
		expect(resumed.reads).toHaveLength(2);
		expect(read(resumed, 1).args).toStrictEqual([ID, "2026-12-07"]);
	});

	it("an unauthorized toggle calls onUnauthorized once and stops the store", async () => {
		const ctx = await loaded();
		const toggled = ctx.store.toggle("a", true);
		await flush();
		complete(ctx, 0).resolve({ ok: false, error: "unauthorized" });
		await toggled;
		await flush();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "error",
			error: "unauthorized",
		});
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		await ctx.store.refresh();
		expect(ctx.reads).toHaveLength(1);
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("an unauthorized read calls onUnauthorized once", async () => {
		const ctx = setup();
		read(ctx, 0).resolve({ ok: false, error: "unauthorized" });
		await flush();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "error",
			error: "unauthorized",
		});
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		await ctx.store.refresh();
		expect(ctx.reads).toHaveLength(1);
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("a failed first read is error; a failed re-read keeps the rows and sets failure toggle", async () => {
		const first = setup();
		read(first, 0).resolve({ ok: false, error: "unreachable" });
		await flush();
		expect(first.store.getSnapshot()).toStrictEqual({
			status: "error",
			error: "unreachable",
		});
		expect(first.onUnauthorized).not.toHaveBeenCalled();

		const ctx = await loaded();
		const pending = ctx.store.refresh();
		await flush();
		read(ctx, 1).resolve({ ok: false, error: "unreachable" });
		await pending;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: false, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(3);
		expect(ready(ctx).failure).toBe("toggle");
	});

	it("dispose stops the timer", async () => {
		const ctx = await loaded();
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		ctx.store.dispose();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(86_400_000);
		await flush();
		expect(ctx.reads).toHaveLength(1);
	});

	async function refreshedDuringToggle() {
		const ctx = setup();
		read(ctx, 0).resolve(ok(reply([A], [])));
		await flush();
		const toggled = ctx.store.toggle("a", true);
		await flush();
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);
		const again = ctx.store.refresh();
		await flush();
		read(ctx, 1).resolve(ok(reply([A], [])));
		await again;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: true },
		]);
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);
		return { ctx, toggled };
	}

	it("REQ-004 a refresh during a pending toggle keeps the counts right when the toggle fails", async () => {
		const { ctx, toggled } = await refreshedDuringToggle();
		complete(ctx, 0).resolve({ ok: false, error: "unreachable" });
		await toggled;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(0);
		expect(ready(ctx).failure).toBe("toggle");
	});

	it("REQ-004 a refresh during a pending toggle keeps the counts right when the toggle succeeds", async () => {
		const { ctx, toggled } = await refreshedDuringToggle();
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await toggled;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);
	});

	it("REQ-004 a read sent before a toggle was confirmed keeps the toggle", async () => {
		const ctx = setup();
		read(ctx, 0).resolve(ok(reply([A], [])));
		await flush();
		const toggled = ctx.store.toggle("a", true);
		await flush();
		const stale = ctx.store.refresh();
		await flush();
		expect(ctx.reads).toHaveLength(2);
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await toggled;
		await flush();
		read(ctx, 1).resolve(ok(reply([A], [])));
		await stale;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);

		const fresh = ctx.store.refresh();
		await flush();
		read(ctx, 2).resolve(
			ok(reply([], [task("a", { completedAt: "2026-12-06T10:00:00.000Z" })])),
		);
		await fresh;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([]);
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);
	});

	it("REQ-004 a failed undo keeps the confirmed completion", async () => {
		const ctx = setup();
		read(ctx, 0).resolve(ok(reply([A], [])));
		await flush();
		const first = ctx.store.toggle("a", true);
		await flush();
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await first;
		await flush();
		const undo = ctx.store.toggle("a", false);
		await flush();
		complete(ctx, 1).resolve({ ok: false, error: "unreachable" });
		await undo;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(0);
		expect(ready(ctx).completedCount).toBe(1);
		expect(ready(ctx).failure).toBe("toggle");
	});
});

describe("filter view store bundle", () => {
	it("REQ-004 @waw/api-contract/today exports the search and filter-view stores without TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(import("../src/today.js")).resolves.toMatchObject({
				createSearchStore: expect.any(Function),
				createFilterViewStore: expect.any(Function),
				isActiveDraft: expect.any(Function),
				draftConditions: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
