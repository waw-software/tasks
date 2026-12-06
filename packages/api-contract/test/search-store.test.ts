import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectResult } from "../src/connect.js";
import type { SearchQuery, SearchView } from "../src/filters-client.js";
import {
	createSearchStore,
	draftConditions,
	isActiveDraft,
	type SearchPort,
	type SearchSnapshot,
	type SearchStoreOptions,
} from "../src/search-store.js";
import type { TaskView } from "../src/today-client.js";
import type { TodayClock } from "../src/today-store.js";

const START = "2026-12-06T10:00:00.000Z";
const LABEL = "abcdef01-2345-4678-9abc-def012345678";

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

function view(
	open: TaskView[],
	completed: TaskView[] | null,
	counts: { open?: number; completed?: number } = {},
): SearchView {
	return {
		open: { tasks: open, count: counts.open ?? open.length },
		completed:
			completed === null
				? null
				: { tasks: completed, count: counts.completed ?? completed.length },
	};
}

function ok(value: SearchView): ConnectResult<SearchView> {
	return { ok: true, value };
}

function fakePort(options: { completeThrows?: boolean } = {}) {
	const searches: ({ query: SearchQuery } & Deferred<
		ConnectResult<SearchView>
	>)[] = [];
	const completes: ({ args: [string, boolean, string] } & Deferred<
		ConnectResult<TaskView>
	>)[] = [];
	const port: SearchPort = {
		search(query) {
			const call = deferred<ConnectResult<SearchView>>();
			searches.push({ query, ...call });
			return call.promise;
		},
		setCompleted(id, completed, date) {
			if (options.completeThrows === true) throw new Error("toggle threw");
			const call = deferred<ConnectResult<TaskView>>();
			completes.push({ args: [id, completed, date], ...call });
			return call.promise;
		},
	};
	return { port, searches, completes };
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

function setup(
	options: SearchStoreOptions & { tz?: string; completeThrows?: boolean } = {},
) {
	const { tz, completeThrows, ...storeOptions } = options;
	const port = fakePort(completeThrows === undefined ? {} : { completeThrows });
	const onUnauthorized = vi.fn();
	const store = createSearchStore(port.port, timerClock(tz), {
		onUnauthorized,
		...storeOptions,
	});
	const listener = vi.fn();
	store.subscribe(listener);
	return { ...port, store, listener, onUnauthorized };
}

type Ctx = ReturnType<typeof setup>;

function search(ctx: Ctx, index: number) {
	expect(ctx.searches.length).toBeGreaterThan(index);
	const call = ctx.searches[index];
	if (call === undefined) throw new Error(`no search ${index}`);
	return call;
}

function complete(ctx: Ctx, index: number) {
	expect(ctx.completes.length).toBeGreaterThan(index);
	const call = ctx.completes[index];
	if (call === undefined) throw new Error(`no setCompleted ${index}`);
	return call;
}

type Ready = Extract<SearchSnapshot, { status: "ready" }>;

function ready(ctx: Ctx): Ready {
	const snap = ctx.store.getSnapshot();
	if (snap.status !== "ready") throw new Error(`status ${snap.status}`);
	return snap;
}

function rows(list: Ready["open"] | null) {
	return (list ?? []).map((r) => ({
		id: r.task.id,
		checked: r.checked,
		pending: r.pending,
	}));
}

/** A ready store with open [a, b] (count 2) and completed [c] (count 1). */
async function loaded(options: Parameters<typeof setup>[0] = {}) {
	const ctx = setup(options);
	ctx.store.setDraft({ text: "rent", conditions: {} });
	await flush();
	search(ctx, 0).resolve(ok(view([A, B], [C])));
	await flush();
	return ctx;
}

beforeEach(() => {
	vi.useFakeTimers({ now: new Date(START) });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("the search store", () => {
	it("REQ-004 an idle draft sends nothing", async () => {
		const ctx = setup();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "idle",
			draft: { text: "", conditions: {} },
		});
		ctx.store.setText("   ");
		ctx.store.setText("\n\t");
		vi.advanceTimersByTime(1000);
		await flush();
		expect(ctx.searches).toHaveLength(0);
		expect(ctx.store.getSnapshot().status).toBe("idle");
	});

	it("REQ-004 AC-19 typing r, re, ren, rent 50 ms apart sends one request 250 ms after the last", async () => {
		const ctx = setup();
		ctx.store.setText("r");
		vi.advanceTimersByTime(50);
		ctx.store.setText("re");
		vi.advanceTimersByTime(50);
		ctx.store.setText("ren");
		vi.advanceTimersByTime(50);
		ctx.store.setText("rent");
		vi.advanceTimersByTime(249);
		await flush();
		expect(ctx.searches).toHaveLength(0);
		vi.advanceTimersByTime(1);
		await flush();
		expect(ctx.searches).toHaveLength(1);
		expect(search(ctx, 0).query).toStrictEqual({
			conditions: { text: "rent" },
			date: "2026-12-06",
		});
		const snap = ctx.store.getSnapshot();
		expect(snap.status).toBe("loading");
		if (snap.status === "loading") {
			expect(snap.previous).toBeNull();
			expect(snap.draft).toStrictEqual({ text: "rent", conditions: {} });
		}
	});

	it("a chip change sends at once and cancels the pending timer", async () => {
		const ctx = setup();
		ctx.store.setText("rent");
		vi.advanceTimersByTime(100);
		ctx.store.setCondition("priority", "p1");
		await flush();
		expect(ctx.searches).toHaveLength(1);
		expect(search(ctx, 0).query).toStrictEqual({
			conditions: { text: "rent", priority: "p1" },
			date: "2026-12-06",
		});
		vi.advanceTimersByTime(1000);
		await flush();
		expect(ctx.searches).toHaveLength(1);

		ctx.store.setCondition("priority", null);
		await flush();
		expect(ctx.searches).toHaveLength(2);
		expect(search(ctx, 1).query).toStrictEqual({
			conditions: { text: "rent" },
			date: "2026-12-06",
		});
		expect(ctx.store.getSnapshot().draft).toStrictEqual({
			text: "rent",
			conditions: {},
		});
	});

	it("a slower earlier reply is dropped", async () => {
		const ctx = setup();
		ctx.store.setDraft({ text: "a", conditions: {} });
		ctx.store.setDraft({ text: "b", conditions: {} });
		await flush();
		expect(ctx.searches).toHaveLength(2);
		search(ctx, 1).resolve(ok(view([B], [])));
		await flush();
		expect(rows(ready(ctx).open).map((r) => r.id)).toStrictEqual(["b"]);
		search(ctx, 0).resolve(ok(view([A], [])));
		await flush();
		expect(rows(ready(ctx).open).map((r) => r.id)).toStrictEqual(["b"]);
		expect(ctx.store.getSnapshot().draft.text).toBe("b");

		const reverse = setup();
		reverse.store.setDraft({ text: "a", conditions: {} });
		reverse.store.setDraft({ text: "b", conditions: {} });
		await flush();
		expect(reverse.searches).toHaveLength(2);
		search(reverse, 0).resolve(ok(view([A], [])));
		await flush();
		const stillLoading = reverse.store.getSnapshot();
		expect(stillLoading.status).toBe("loading");
		expect(stillLoading.draft.text).toBe("b");
		search(reverse, 1).resolve(ok(view([B], [])));
		await flush();
		expect(rows(ready(reverse).open).map((r) => r.id)).toStrictEqual(["b"]);
	});

	it("clearing the text and chips goes idle and drops the reply in flight", async () => {
		const ctx = setup();
		ctx.store.setDraft({ text: "rent", conditions: { priority: "p1" } });
		await flush();
		expect(ctx.searches).toHaveLength(1);
		ctx.store.setDraft({ text: "", conditions: {} });
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "idle",
			draft: { text: "", conditions: {} },
		});
		const notified = ctx.listener.mock.calls.length;
		search(ctx, 0).resolve(ok(view([A], [])));
		await flush();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "idle",
			draft: { text: "", conditions: {} },
		});
		expect(ctx.listener.mock.calls.length).toBe(notified);
	});

	it("REQ-004 toggle strikes the row at once, keeps it after success without a re-read and moves openCount and completedCount", async () => {
		const ctx = await loaded();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: false, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "c", checked: true, pending: false },
		]);

		const first = ctx.store.toggle("a", true);
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: true },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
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
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(2);
		expect(ready(ctx).failure).toBeNull();
		expect(ctx.searches).toHaveLength(1);

		const second = ctx.store.toggle("c", false);
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "c", checked: false, pending: true },
		]);
		await flush();
		complete(ctx, 1).resolve({ ok: true, value: task("c") });
		await second;
		await flush();
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "c", checked: false, pending: false },
		]);
		expect(rows(ready(ctx).open).map((r) => r.id)).toStrictEqual(["a", "b"]);
		expect(ready(ctx).openCount).toBe(2);
		expect(ready(ctx).completedCount).toBe(1);
		expect(ctx.searches).toHaveLength(1);
	});

	it("a failed toggle restores the row and sets failure toggle", async () => {
		const ctx = await loaded();
		const pending = ctx.store.toggle("a", true);
		await flush();
		complete(ctx, 0).resolve({ ok: false, error: "unreachable" });
		await pending;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: false, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(2);
		expect(ready(ctx).completedCount).toBe(1);
		expect(ready(ctx).failure).toBe("toggle");
		expect(ctx.onUnauthorized).not.toHaveBeenCalled();

		const thrown = await loaded({ completeThrows: true });
		await thrown.store.toggle("a", true);
		await flush();
		expect(rows(ready(thrown).open)).toStrictEqual([
			{ id: "a", checked: false, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(thrown).openCount).toBe(2);
		expect(ready(thrown).completedCount).toBe(1);
		expect(ready(thrown).failure).toBe("toggle");
	});

	it("an unauthorized read or toggle calls onUnauthorized once", async () => {
		const read = setup();
		read.store.setDraft({ text: "x", conditions: {} });
		await flush();
		search(read, 0).resolve({ ok: false, error: "unauthorized" });
		await flush();
		expect(read.store.getSnapshot()).toStrictEqual({
			status: "error",
			draft: { text: "x", conditions: {} },
			error: "unauthorized",
		});
		expect(read.onUnauthorized).toHaveBeenCalledTimes(1);
		read.store.setText("xy");
		vi.advanceTimersByTime(250);
		await flush();
		expect(read.searches).toHaveLength(1);
		expect(read.onUnauthorized).toHaveBeenCalledTimes(1);

		const toggle = await loaded();
		const toggled = toggle.store.toggle("a", true);
		await flush();
		complete(toggle, 0).resolve({ ok: false, error: "unauthorized" });
		await toggled;
		await flush();
		expect(toggle.onUnauthorized).toHaveBeenCalledTimes(1);
		const snap = toggle.store.getSnapshot();
		expect(snap.status).toBe("error");
		if (snap.status === "error") expect(snap.error).toBe("unauthorized");
		await toggle.store.refresh();
		toggle.store.setText("x");
		vi.advanceTimersByTime(250);
		await flush();
		expect(toggle.searches).toHaveLength(1);
		expect(toggle.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("REQ-006 AC-26 preview sends preview true even with an empty draft", async () => {
		const ctx = setup({ preview: true });
		const pending = ctx.store.refresh();
		await flush();
		expect(ctx.searches).toHaveLength(1);
		expect(search(ctx, 0).query).toStrictEqual({
			conditions: {},
			date: "2026-12-06",
			preview: true,
		});
		search(ctx, 0).resolve(ok(view([A], null, { open: 5 })));
		await pending;
		await flush();
		const snap = ready(ctx);
		expect(snap.completed).toBeNull();
		expect(snap.completedCount).toBe(0);
		expect(snap.openCount).toBe(5);
	});

	it("REQ-004 local midnight re-runs an active draft with the new date", async () => {
		vi.setSystemTime(new Date("2026-12-06T22:59:00.000Z"));
		const ctx = setup();
		ctx.store.setDraft({ text: "rent", conditions: { due: "today" } });
		await flush();
		expect(search(ctx, 0).query).toStrictEqual({
			conditions: { text: "rent", due: "today" },
			date: "2026-12-06",
		});
		search(ctx, 0).resolve(ok(view([A], [])));
		await flush();
		ctx.store.onResume();
		await flush();
		expect(ctx.searches).toHaveLength(1);
		vi.advanceTimersByTime(59_999);
		await flush();
		expect(ctx.searches).toHaveLength(1);
		vi.advanceTimersByTime(1);
		await flush();
		expect(ctx.searches).toHaveLength(2);
		expect(search(ctx, 1).query).toStrictEqual({
			conditions: { text: "rent", due: "today" },
			date: "2026-12-07",
		});
		search(ctx, 1).resolve(ok(view([A], [])));
		await flush();
		ctx.store.onResume();
		await flush();
		expect(ctx.searches).toHaveLength(2);
		ctx.store.dispose();

		vi.setSystemTime(new Date("2026-12-06T22:59:00.000Z"));
		const resumed = setup();
		resumed.store.setDraft({ text: "rent", conditions: { due: "today" } });
		await flush();
		search(resumed, 0).resolve(ok(view([A], [])));
		await flush();
		vi.setSystemTime(new Date("2026-12-06T23:00:30.000Z"));
		resumed.store.onResume();
		await flush();
		expect(resumed.searches).toHaveLength(2);
		expect(search(resumed, 1).query).toStrictEqual({
			conditions: { text: "rent", due: "today" },
			date: "2026-12-07",
		});
	});

	it("the request uses the local date of Pacific/Kiritimati and Pacific/Pago_Pago at the same instant", async () => {
		vi.setSystemTime(new Date("2026-11-22T12:00:00.000Z"));
		const east = setup({ tz: "Pacific/Kiritimati" });
		east.store.setDraft({ text: "x", conditions: {} });
		await flush();
		expect(search(east, 0).query.date).toBe("2026-11-23");
		const west = setup({ tz: "Pacific/Pago_Pago" });
		west.store.setDraft({ text: "x", conditions: {} });
		await flush();
		expect(search(west, 0).query.date).toBe("2026-11-22");
	});

	it("REQ-004 a pasted newline or tab becomes a space", async () => {
		expect(
			draftConditions({ text: " rent\nbills\tnow ", conditions: {} }),
		).toStrictEqual({ text: "rent bills now" });
		expect(
			draftConditions({ text: "a\r\n\r\nb", conditions: {} }),
		).toStrictEqual({ text: "a b" });
		expect(draftConditions({ text: "\n\t ", conditions: {} })).toStrictEqual(
			{},
		);
		expect(isActiveDraft({ text: "\n\t ", conditions: {} })).toBe(false);
		expect(isActiveDraft({ text: "rent", conditions: {} })).toBe(true);
		expect(isActiveDraft({ text: "", conditions: { priority: "p1" } })).toBe(
			true,
		);
		expect(
			draftConditions({
				text: "rent",
				conditions: { label: LABEL, priority: "p1" },
			}),
		).toStrictEqual({ text: "rent", label: LABEL, priority: "p1" });

		const ctx = setup();
		ctx.store.setText("rent\nbills");
		expect(ctx.store.getSnapshot().draft.text).toBe("rent\nbills");
		vi.advanceTimersByTime(250);
		await flush();
		expect(search(ctx, 0).query).toStrictEqual({
			conditions: { text: "rent bills" },
			date: "2026-12-06",
		});

		const long = setup();
		long.store.setText("a".repeat(205));
		vi.advanceTimersByTime(250);
		await flush();
		expect(search(long, 0).query).toStrictEqual({
			conditions: { text: "a".repeat(205) },
			date: "2026-12-06",
		});
	});

	it("dispose stops the timers and drops later results", async () => {
		const ctx = setup();
		ctx.store.setText("rent");
		ctx.store.dispose();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(1000);
		await flush();
		expect(ctx.searches).toHaveLength(0);

		const busy = await loaded();
		const pending = busy.store.toggle("a", true);
		await flush();
		busy.store.dispose();
		expect(vi.getTimerCount()).toBe(0);
		const notified = busy.listener.mock.calls.length;
		complete(busy, 0).resolve({ ok: true, value: task("a") });
		await pending;
		await flush();
		expect(busy.listener.mock.calls.length).toBe(notified);
		await busy.store.refresh();
		expect(busy.searches).toHaveLength(1);
	});

	it("REQ-004 an unauthorized reply of a superseded read still signs out once", async () => {
		const ctx = setup();
		ctx.store.setDraft({ text: "a", conditions: {} });
		ctx.store.setDraft({ text: "b", conditions: {} });
		await flush();
		search(ctx, 0).resolve({ ok: false, error: "unauthorized" });
		await flush();
		const snap = ctx.store.getSnapshot();
		expect(snap.status).toBe("error");
		if (snap.status === "error") expect(snap.error).toBe("unauthorized");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		search(ctx, 1).resolve(ok(view([B], [])));
		await flush();
		const after = ctx.store.getSnapshot();
		expect(after.status).toBe("error");
		if (after.status === "error") expect(after.error).toBe("unauthorized");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("REQ-004 an unauthorized toggle after the draft is cleared still signs out once", async () => {
		const ctx = await loaded();
		const pending = ctx.store.toggle("a", true);
		await flush();
		ctx.store.setDraft({ text: "", conditions: {} });
		expect(ctx.store.getSnapshot().status).toBe("idle");
		complete(ctx, 0).resolve({ ok: false, error: "unauthorized" });
		await pending;
		await flush();
		const snap = ctx.store.getSnapshot();
		expect(snap.status).toBe("error");
		if (snap.status === "error") expect(snap.error).toBe("unauthorized");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("REQ-004 a failed undo keeps the confirmed completion", async () => {
		const ctx = await loaded();
		const done = ctx.store.toggle("a", true);
		await flush();
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await done;
		await flush();
		const undo = ctx.store.toggle("a", false);
		await flush();
		complete(ctx, 1).resolve({ ok: false, error: "unreachable" });
		await undo;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(2);
		expect(ready(ctx).failure).toBe("toggle");
	});

	it("REQ-004 a reply that lands after local midnight re-reads with the new date", async () => {
		vi.setSystemTime(new Date("2026-12-06T22:59:59.000Z"));
		const ctx = setup();
		ctx.store.setDraft({ text: "rent", conditions: { due: "today" } });
		await flush();
		expect(search(ctx, 0).query.date).toBe("2026-12-06");
		vi.setSystemTime(new Date("2026-12-06T23:00:01.000Z"));
		search(ctx, 0).resolve(ok(view([A], [])));
		await flush();
		vi.advanceTimersByTime(0);
		await flush();
		expect(ctx.searches).toHaveLength(2);
		expect(search(ctx, 1).query.date).toBe("2026-12-07");
	});

	it("REQ-004 a read sent before a toggle was confirmed keeps the toggle", async () => {
		const ctx = await loaded();
		const toggled = ctx.store.toggle("a", true);
		await flush();
		const stale = ctx.store.refresh();
		await flush();
		expect(ctx.searches).toHaveLength(2);
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", { completedAt: "2026-12-06T10:00:00.000Z" }),
		});
		await toggled;
		await flush();
		search(ctx, 1).resolve(ok(view([A, B], [C])));
		await stale;
		await flush();
		expect(rows(ready(ctx).open)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "b", checked: false, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(2);

		const fresh = ctx.store.refresh();
		await flush();
		search(ctx, 2).resolve(
			ok(
				view([B], [task("a", { completedAt: "2026-12-06T10:00:00.000Z" }), C]),
			),
		);
		await fresh;
		await flush();
		expect(rows(ready(ctx).open).map((r) => r.id)).toStrictEqual(["b"]);
		expect(rows(ready(ctx).completed)).toStrictEqual([
			{ id: "a", checked: true, pending: false },
			{ id: "c", checked: true, pending: false },
		]);
		expect(ready(ctx).openCount).toBe(1);
		expect(ready(ctx).completedCount).toBe(2);
	});

	it("a toggle without setCompleted leaves the snapshot unchanged", async () => {
		const searches: Deferred<ConnectResult<SearchView>>[] = [];
		const port: SearchPort = {
			search() {
				const call = deferred<ConnectResult<SearchView>>();
				searches.push(call);
				return call.promise;
			},
		};
		const store = createSearchStore(port, timerClock());
		const listener = vi.fn();
		store.subscribe(listener);
		store.setDraft({ text: "rent", conditions: {} });
		await flush();
		searches[0]?.resolve(ok(view([A, B], [C])));
		await flush();
		const before = store.getSnapshot();
		const calls = listener.mock.calls.length;
		await store.toggle("a", true);
		await flush();
		expect(store.getSnapshot()).toBe(before);
		expect(listener.mock.calls.length).toBe(calls);
	});

	it("an unauthorized reply calls onUnauthorized even when a listener throws", async () => {
		const ctx = setup();
		ctx.store.subscribe(() => {
			throw new Error("listener failed");
		});
		ctx.store.setDraft({ text: "rent", conditions: {} });
		await flush();
		search(ctx, 0).resolve({ ok: false, error: "unauthorized" });
		await flush();
		const snap = ctx.store.getSnapshot();
		expect(snap.status).toBe("error");
		if (snap.status === "error") expect(snap.error).toBe("unauthorized");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("a failed read is error; refresh retries", async () => {
		const ctx = setup();
		ctx.store.setDraft({ text: "rent", conditions: {} });
		await flush();
		search(ctx, 0).resolve({ ok: false, error: "unreachable" });
		await flush();
		expect(ctx.store.getSnapshot()).toStrictEqual({
			status: "error",
			draft: { text: "rent", conditions: {} },
			error: "unreachable",
		});
		expect(ctx.onUnauthorized).not.toHaveBeenCalled();
		const retry = ctx.store.refresh();
		await flush();
		expect(ctx.searches).toHaveLength(2);
		search(ctx, 1).resolve(ok(view([A], [])));
		await retry;
		await flush();
		expect(ready(ctx).openCount).toBe(1);
	});
});
