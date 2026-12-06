import { describe, expect, it, vi } from "vitest";
import type { ConnectResult } from "../src/connect.js";
import type { TaskView } from "../src/today-client.js";
import type { TodayClock } from "../src/today-store.js";
import type { UpcomingView } from "../src/upcoming-client.js";
import {
	createUpcomingStore,
	type UpcomingPort,
	type UpcomingSnapshot,
} from "../src/upcoming-store.js";

const SUNDAY = "2026-11-22T10:00:00.000Z";
const WEDNESDAY = "2026-11-25T10:00:00.000Z";
const WEEK = [
	"2026-11-23",
	"2026-11-24",
	"2026-11-25",
	"2026-11-26",
	"2026-11-27",
	"2026-11-28",
	"2026-11-29",
];
const NEXT = [
	"2026-11-30",
	"2026-12-01",
	"2026-12-02",
	"2026-12-03",
	"2026-12-04",
	"2026-12-05",
	"2026-12-06",
];
const LATER = [
	"2026-12-07",
	"2026-12-08",
	"2026-12-09",
	"2026-12-10",
	"2026-12-11",
	"2026-12-12",
	"2026-12-13",
];

function task(
	id: string,
	dueDate: string,
	extra: Partial<TaskView> = {},
): TaskView {
	return {
		id,
		title: `Task ${id}`,
		priority: 4,
		dueDate,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-20T09:00:00.000Z",
		parentId: null,
		...extra,
	};
}

/** A reply for `dates`; a day's count is its tasks' length unless given. */
function reply(
	dates: string[],
	byDate: Record<string, { tasks: TaskView[]; count?: number }> = {},
): UpcomingView {
	return {
		from: dates[0] as string,
		days: dates.map((date) => ({
			date,
			tasks: byDate[date]?.tasks ?? [],
			count: byDate[date]?.count ?? byDate[date]?.tasks.length ?? 0,
		})),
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

type Deferred<T> = ReturnType<typeof deferred<T>>;

function fakePort(
	options: { reschedule?: boolean; weekThrows?: boolean } = {},
) {
	const { reschedule = true, weekThrows = false } = options;
	const weeks: ({ query: { from: string; days: number } } & Deferred<
		ConnectResult<UpcomingView>
	>)[] = [];
	const completes: ({ args: [string, boolean, string] } & Deferred<
		ConnectResult<TaskView>
	>)[] = [];
	const moves: ({ args: [string, string, string] } & Deferred<
		ConnectResult<{ dueDate: string | null }>
	>)[] = [];
	const port: UpcomingPort = {
		week(query) {
			if (weekThrows) throw new Error("week threw");
			const call = deferred<ConnectResult<UpcomingView>>();
			weeks.push({ query, ...call });
			return call.promise;
		},
		setCompleted(id, completed, date) {
			const call = deferred<ConnectResult<TaskView>>();
			completes.push({ args: [id, completed, date], ...call });
			return call.promise;
		},
	};
	if (reschedule) {
		port.reschedule = (id, dueDate, today) => {
			const call = deferred<ConnectResult<{ dueDate: string | null }>>();
			moves.push({ args: [id, dueDate, today], ...call });
			return call.promise;
		};
	}
	return { port, weeks, completes, moves };
}

function fakeClock(start: string, tz = "Europe/Berlin") {
	let now = new Date(start);
	const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
	const clock: TodayClock = {
		now: () => now,
		timeZone: () => tz,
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
	return { clock, timers, set };
}

function setup(
	start = SUNDAY,
	options: {
		tz?: string;
		reschedule?: boolean;
		weekThrows?: boolean;
		onUnauthorized?: () => void;
	} = {},
) {
	const port = fakePort(options);
	const clock = fakeClock(start, options.tz);
	const onUnauthorized = options.onUnauthorized ?? vi.fn();
	const store = createUpcomingStore(port.port, clock.clock, {
		onUnauthorized,
	});
	const seen: UpcomingSnapshot[] = [];
	store.subscribe(() => seen.push(store.getSnapshot()));
	return { port, clock, store, seen, onUnauthorized };
}

type Ctx = ReturnType<typeof setup>;

async function flush(): Promise<void> {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** The week read number `index`; asserts that it was made. */
function week(ctx: Ctx, index: number) {
	expect(ctx.port.weeks.length).toBeGreaterThan(index);
	const call = ctx.port.weeks[index];
	if (call === undefined) throw new Error(`no week read ${index}`);
	return call;
}

function complete(ctx: Ctx, index: number) {
	expect(ctx.port.completes.length).toBeGreaterThan(index);
	const call = ctx.port.completes[index];
	if (call === undefined) throw new Error(`no setCompleted call ${index}`);
	return call;
}

function moveCall(ctx: Ctx, index: number) {
	expect(ctx.port.moves.length).toBeGreaterThan(index);
	const call = ctx.port.moves[index];
	if (call === undefined) throw new Error(`no reschedule call ${index}`);
	return call;
}

/** Answers week read `index` with `view`, then lets the store settle. */
async function answer(
	ctx: Ctx,
	index: number,
	view: UpcomingView,
): Promise<void> {
	week(ctx, index).resolve({ ok: true, value: view });
	await flush();
}

/** Answers write `index` with `value` (a task for a toggle). */
async function acceptComplete(
	ctx: Ctx,
	index: number,
	value: TaskView,
): Promise<void> {
	complete(ctx, index).resolve({ ok: true, value });
	await flush();
}

async function acceptMove(
	ctx: Ctx,
	index: number,
	dueDate: string | null,
): Promise<void> {
	moveCall(ctx, index).resolve({ ok: true, value: { dueDate } });
	await flush();
}

async function loaded(
	view: UpcomingView,
	start = SUNDAY,
	options: Parameters<typeof setup>[1] = {},
): Promise<Ctx> {
	const ctx = setup(start, options);
	const done = ctx.store.refresh();
	await answer(ctx, 0, view);
	await done;
	return ctx;
}

function ready(ctx: Ctx): Extract<UpcomingSnapshot, { status: "ready" }> {
	const snapshot = ctx.store.getSnapshot();
	expect(snapshot.status).toBe("ready");
	if (snapshot.status !== "ready") {
		throw new Error(`the snapshot is ${snapshot.status}`);
	}
	return snapshot;
}

function dayOf(ctx: Ctx, date: string) {
	const found = ready(ctx).days.find((day) => day.day.date === date);
	if (found === undefined) throw new Error(`no day ${date}`);
	return found;
}

function rows(ctx: Ctx, date: string) {
	return dayOf(ctx, date).rows.map((row) => ({
		id: row.task.id,
		checked: row.checked,
		pending: row.pending,
	}));
}

function ids(ctx: Ctx, date: string): string[] {
	return dayOf(ctx, date).rows.map((row) => row.task.id);
}

function open(id: string) {
	return { id, checked: false, pending: false };
}

const UNREACHABLE = { ok: false, error: "unreachable" } as const;
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;
const NOT_FOUND = { ok: false, error: "not-found" } as const;

const A = task("a", "2026-11-23");
const B = task("b", "2026-11-23");
const C = task("c", "2026-11-23");
const D = task("d", "2026-11-24");
const E = task("e", "2026-11-24");
const F = task("f", "2026-11-26");

const BASE = reply(WEEK, {
	"2026-11-23": { tasks: [A, B, C] },
	"2026-11-24": { tasks: [D, E] },
	"2026-11-26": { tasks: [F] },
});
const BASE_NO_A = reply(WEEK, {
	"2026-11-23": { tasks: [B, C] },
	"2026-11-24": { tasks: [D, E] },
	"2026-11-26": { tasks: [F] },
});

const W = task("w", "2026-11-23", { recurrence: "FREQ=WEEKLY;BYDAY=MO" });
const MB = task("b", "2026-11-24", {
	title: "Book the car service",
	dueTime: "10:00",
});
const MX = task("x", "2026-11-24");
const MC = task("c", "2026-11-26", { dueTime: "09:00" });
const MD = task("d", "2026-11-26");

const MOVES = reply(WEEK, {
	"2026-11-23": { tasks: [W] },
	"2026-11-24": { tasks: [MB, MX] },
	"2026-11-26": { tasks: [MC, MD] },
});

function capped(i: number): TaskView {
	return task(`t${String(i).padStart(3, "0")}`, "2026-11-24");
}
const CAPPED_BEFORE = Array.from({ length: 200 }, (_, i) => capped(i));
const CAPPED = reply(WEEK, {
	"2026-11-24": { tasks: CAPPED_BEFORE, count: 230 },
});
const CAPPED_AFTER = reply(WEEK, {
	"2026-11-24": {
		tasks: [...CAPPED_BEFORE.filter((_, i) => i !== 5), capped(200)],
		count: 229,
	},
});

const RECURRENCE = "FREQ=WEEKLY;BYDAY=MO,TH";
const R = task("r", "2026-11-23", {
	title: "Water the plants",
	recurrence: RECURRENCE,
});
const RECUR = reply(WEEK, { "2026-11-23": { tasks: [R] } });
const R2 = task("r2", "2026-11-26", {
	title: "Water the plants",
	recurrence: RECURRENCE,
});
const RECUR_AFTER = reply(WEEK, { "2026-11-26": { tasks: [R2] } });

describe("upcoming store", () => {
	it("REQ-004 AC-17 loads the first page with the T2 query and builds the day rows with Nothing planned days", async () => {
		const ctx = setup();
		const first = ctx.store.getSnapshot();
		expect(first.status).toBe("loading");
		expect(first.page.monday).toBe("2026-11-23");
		expect(first.page.query).toEqual({ from: "2026-11-23", days: 7 });
		expect(first.page.isFirst).toBe(true);
		expect(first.page.previous).toBeNull();
		expect(first.page.rangeLabel).toBe("23 to 29 November");
		expect(ctx.port.weeks).toHaveLength(0);

		const done = ctx.store.refresh();
		expect(week(ctx, 0).query).toEqual({ from: "2026-11-23", days: 7 });
		await answer(ctx, 0, BASE);
		await done;

		const snapshot = ready(ctx);
		expect(snapshot.days.map((day) => day.day.date)).toEqual(WEEK);
		expect(snapshot.days[0]?.day.note).toBe("Tomorrow");
		expect(ids(ctx, "2026-11-23")).toEqual(["a", "b", "c"]);
		expect(ids(ctx, "2026-11-24")).toEqual(["d", "e"]);
		expect(ids(ctx, "2026-11-25")).toEqual([]);
		expect(snapshot.days[2]?.day.state).toBe("open");
		expect(ids(ctx, "2026-11-26")).toEqual(["f"]);
		for (const day of snapshot.days) {
			for (const row of day.rows) {
				expect(row.checked).toBe(false);
				expect(row.pending).toBe(false);
			}
		}
		expect(snapshot.days.map((day) => day.count)).toEqual([
			3, 2, 0, 1, 0, 0, 0,
		]);
		expect(snapshot.days.map((day) => day.more)).toEqual([0, 0, 0, 0, 0, 0, 0]);
		expect(snapshot.openCount).toBe(6);
		expect(snapshot.failure).toBeNull();
		expect(snapshot.notice).toBeNull();

		expect(ctx.seen).toHaveLength(1);
		expect(ctx.store.getSnapshot()).toBe(ctx.store.getSnapshot());
		expect(ctx.seen[0]).toBe(ctx.store.getSnapshot());
		expect(ctx.clock.timers[0]?.ms).toBe(46_800_000);
	});

	it("REQ-004 AC-18 nextWeek, previousWeek and thisWeek read their weeks; previousWeek on the first page does nothing", async () => {
		const ctx = await loaded(BASE);
		const shown = ctx.store.getSnapshot();
		const notified = ctx.seen.length;
		ctx.store.previousWeek();
		expect(ctx.port.weeks).toHaveLength(1);
		expect(ctx.store.getSnapshot()).toBe(shown);
		expect(ctx.seen).toHaveLength(notified);
		ctx.store.showWeek("2026-11-16");
		expect(ctx.port.weeks).toHaveLength(1);
		expect(ctx.store.getSnapshot()).toBe(shown);
		expect(ctx.seen).toHaveLength(notified);

		ctx.store.nextWeek();
		const loading = ctx.store.getSnapshot();
		expect(loading.status).toBe("loading");
		expect(loading.page.monday).toBe("2026-11-30");
		expect(loading.page.rangeLabel).toBe("30 November to 6 December");
		expect(loading.page.monthLabel).toBe("Nov – Dec");
		expect(loading.page.isFirst).toBe(false);
		expect(loading.page.previous).toBe("2026-11-23");
		expect(week(ctx, 1).query).toEqual({ from: "2026-11-30", days: 7 });
		await answer(ctx, 1, reply(NEXT));
		const next = ready(ctx);
		expect(next.days.map((day) => day.count)).toEqual([0, 0, 0, 0, 0, 0, 0]);
		expect(next.openCount).toBe(0);

		ctx.store.nextWeek();
		expect(week(ctx, 2).query).toEqual({ from: "2026-12-07", days: 7 });
		await answer(ctx, 2, reply(LATER));
		ctx.store.previousWeek();
		expect(week(ctx, 3).query).toEqual({ from: "2026-11-30", days: 7 });
		await answer(ctx, 3, reply(NEXT));
		ctx.store.thisWeek();
		expect(week(ctx, 4).query).toEqual({ from: "2026-11-23", days: 7 });
		expect(ctx.store.getSnapshot().page.isFirst).toBe(true);

		const wednesday = setup(WEDNESDAY);
		const wednesdayRead = wednesday.store.refresh();
		expect(week(wednesday, 0).query).toEqual({ from: "2026-11-26", days: 4 });
		await answer(
			wednesday,
			0,
			reply(["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"], {
				"2026-11-26": { tasks: [task("g", "2026-11-26")] },
			}),
		);
		await wednesdayRead;
		const mid = ready(wednesday);
		expect(mid.days.map((day) => day.day.state)).toEqual([
			"past",
			"past",
			"past",
			"open",
			"open",
			"open",
			"open",
		]);
		for (const index of [0, 1, 2]) {
			expect(mid.days[index]?.rows).toEqual([]);
			expect(mid.days[index]?.count).toBe(0);
			expect(mid.days[index]?.more).toBe(0);
		}
		expect(mid.days[3]?.day.note).toBe("Tomorrow");
		expect(mid.openCount).toBe(1);
		wednesday.store.previousWeek();
		expect(wednesday.port.weeks).toHaveLength(1);

		const last = setup("9999-12-20T10:00:00.000Z");
		const lastRead = last.store.refresh();
		expect(week(last, 0).query).toEqual({ from: "9999-12-21", days: 6 });
		await answer(
			last,
			0,
			reply([
				"9999-12-21",
				"9999-12-22",
				"9999-12-23",
				"9999-12-24",
				"9999-12-25",
				"9999-12-26",
			]),
		);
		await lastRead;
		last.store.nextWeek();
		expect(week(last, 1).query).toEqual({ from: "9999-12-27", days: 5 });
		await answer(
			last,
			1,
			reply([
				"9999-12-27",
				"9999-12-28",
				"9999-12-29",
				"9999-12-30",
				"9999-12-31",
			]),
		);
		const end = ready(last);
		expect(end.days.map((day) => day.day.state)).toEqual([
			"open",
			"open",
			"open",
			"open",
			"open",
			"out-of-range",
			"out-of-range",
		]);
		expect(end.page.next).toBeNull();
		last.store.nextWeek();
		expect(last.port.weeks).toHaveLength(2);

		const nothing = setup("9999-12-31T10:00:00.000Z");
		await nothing.store.refresh();
		expect(nothing.port.weeks).toHaveLength(0);
		const empty = ready(nothing);
		expect(empty.page.monday).toBe("9999-12-27");
		expect(empty.page.query).toBeNull();
		for (const day of empty.days) {
			expect(day.rows).toEqual([]);
			expect(day.count).toBe(0);
			expect(day.more).toBe(0);
		}
		expect(empty.openCount).toBe(0);
		expect(nothing.clock.timers).toHaveLength(0);
	});

	it("REQ-004 toggle strikes the row at once, keeps it after the re-read and drops it on a week change", async () => {
		const ctx = await loaded(BASE);
		const done = ctx.store.toggle("a", true);
		expect(rows(ctx, "2026-11-23")).toEqual([
			{ id: "a", checked: true, pending: true },
			open("b"),
			open("c"),
		]);
		expect(complete(ctx, 0).args).toEqual(["a", true, "2026-11-22"]);
		expect(ctx.port.weeks).toHaveLength(1);

		await acceptComplete(
			ctx,
			0,
			task("a", "2026-11-23", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		await done;
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: true,
			pending: false,
		});
		expect(week(ctx, 1).query).toEqual({ from: "2026-11-23", days: 7 });

		await answer(ctx, 1, BASE_NO_A);
		expect(rows(ctx, "2026-11-23")).toEqual([
			{ id: "a", checked: true, pending: false },
			open("b"),
			open("c"),
		]);

		ctx.store.nextWeek();
		await answer(ctx, 2, reply(NEXT));
		ctx.store.thisWeek();
		await answer(ctx, 3, BASE_NO_A);
		expect(ids(ctx, "2026-11-23")).toEqual(["b", "c"]);
	});

	it("REQ-004 after a successful completion and re-read (day count 3 → 2, the completed row kept struck through), the day's count is 2, more is 0 and openCount drops by one (6 → 5)", async () => {
		const ctx = await loaded(BASE);
		expect(ready(ctx).days[0]?.count).toBe(3);
		expect(ready(ctx).openCount).toBe(6);
		const done = ctx.store.toggle("a", true);
		await acceptComplete(
			ctx,
			0,
			task("a", "2026-11-23", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		await done;
		await answer(ctx, 1, BASE_NO_A);
		const snapshot = ready(ctx);
		expect(snapshot.days[0]?.count).toBe(2);
		expect(snapshot.days[0]?.more).toBe(0);
		expect(snapshot.openCount).toBe(5);
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: true,
			pending: false,
		});
		expect(rows(ctx, "2026-11-23")).toHaveLength(3);
	});

	it("REQ-004 while a complete is pending openCount is one lower; while an uncomplete is pending it is one higher", async () => {
		const ctx = await loaded(BASE);
		const completedA = task("a", "2026-11-23", {
			completedAt: "2026-11-22T10:00:00.000Z",
		});
		const first = ctx.store.toggle("a", true);
		expect(ready(ctx).openCount).toBe(5);
		await acceptComplete(ctx, 0, completedA);
		await first;
		expect(ready(ctx).openCount).toBe(5);
		await answer(ctx, 1, BASE_NO_A);
		expect(ready(ctx).openCount).toBe(5);

		const second = ctx.store.toggle("a", false);
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: false,
			pending: true,
		});
		expect(ready(ctx).openCount).toBe(6);
		expect(complete(ctx, 1).args).toEqual(["a", false, "2026-11-22"]);
		await acceptComplete(ctx, 1, task("a", "2026-11-23"));
		await second;
		await answer(ctx, 2, BASE);
		expect(ready(ctx).openCount).toBe(6);
		expect(rows(ctx, "2026-11-23")).toEqual([open("a"), open("b"), open("c")]);
	});

	it("REQ-004 AC-17 a capped day (200 listed, count 230) has more 30; after completing one of its rows and the re-read (200 listed, count 229) more is 29 and the kept checked row is not counted", async () => {
		const ctx = await loaded(CAPPED);
		expect(ready(ctx).days[1]?.rows).toHaveLength(200);
		expect(ready(ctx).days[1]?.count).toBe(230);
		expect(ready(ctx).days[1]?.more).toBe(30);
		expect(ready(ctx).openCount).toBe(230);
		const done = ctx.store.toggle("t005", true);
		expect(ready(ctx).openCount).toBe(229);
		await acceptComplete(
			ctx,
			0,
			task("t005", "2026-11-24", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		await done;
		await answer(ctx, 1, CAPPED_AFTER);
		const snapshot = ready(ctx);
		expect(snapshot.days[1]?.rows).toHaveLength(201);
		expect(rows(ctx, "2026-11-24")[5]).toEqual({
			id: "t005",
			checked: true,
			pending: false,
		});
		expect(rows(ctx, "2026-11-24")[200]?.id).toBe("t200");
		expect(snapshot.days[1]?.count).toBe(229);
		expect(snapshot.days[1]?.more).toBe(29);
		expect(snapshot.openCount).toBe(229);
	});

	it("REQ-003 AC-13 completing a recurring task re-reads and shows the next occurrence on its date", async () => {
		const ctx = await loaded(RECUR);
		const done = ctx.store.toggle("r", true);
		await acceptComplete(ctx, 0, {
			...R,
			completedAt: "2026-11-22T10:00:00.000Z",
		});
		await done;
		expect(week(ctx, 1).query).toEqual({ from: "2026-11-23", days: 7 });
		await answer(ctx, 1, RECUR_AFTER);
		expect(rows(ctx, "2026-11-23")).toEqual([
			{ id: "r", checked: true, pending: false },
		]);
		expect(rows(ctx, "2026-11-26")).toEqual([open("r2")]);
		expect(ready(ctx).days[3]?.count).toBe(1);
		expect(ready(ctx).openCount).toBe(1);
	});

	it("REQ-004 a failed toggle restores the row and sets failure toggle", async () => {
		const ctx = await loaded(BASE);
		const done = ctx.store.toggle("b", true);
		complete(ctx, 0).resolve(UNREACHABLE);
		await flush();
		await done;
		expect(rows(ctx, "2026-11-23")).toEqual([open("a"), open("b"), open("c")]);
		expect(ready(ctx).failure).toBe("toggle");
		expect(ready(ctx).openCount).toBe(6);
		expect(ctx.onUnauthorized).not.toHaveBeenCalled();

		await answer(ctx, 1, BASE);
		expect(ready(ctx).failure).toBe("toggle");
		const retry = ctx.store.refresh();
		await answer(ctx, 2, BASE);
		await retry;
		expect(ready(ctx).failure).toBeNull();

		const thrown = await loaded(BASE);
		const second = thrown.store.toggle("c", true);
		complete(thrown, 0).reject(new Error("x"));
		await flush();
		await second;
		expect(ready(thrown).failure).toBe("toggle");
		expect(rows(thrown, "2026-11-23")[2]).toEqual(open("c"));
	});

	it("REQ-004 an unauthorized toggle calls onUnauthorized once and the snapshot is error unauthorized", async () => {
		const ctx = await loaded(BASE);
		const first = ctx.store.toggle("a", true);
		const second = ctx.store.toggle("d", true);
		complete(ctx, 0).resolve(UNAUTHORIZED);
		await flush();
		const snapshot = ctx.store.getSnapshot();
		expect(snapshot.status).toBe("error");
		if (snapshot.status === "error") {
			expect(snapshot.error).toBe("unauthorized");
		}
		expect(snapshot.page.monday).toBe("2026-11-23");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(ctx.clock.timers[0]?.cancelled).toBe(true);

		const notified = ctx.seen.length;
		complete(ctx, 1).resolve(UNAUTHORIZED);
		await flush();
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(ctx.seen).toHaveLength(notified);
		expect(ctx.port.weeks).toHaveLength(1);
		await Promise.all([first, second]);
	});

	it("REQ-004 an unauthorized read calls onUnauthorized once", async () => {
		const ctx = await loaded(BASE);
		const first = ctx.store.refresh();
		week(ctx, 1).resolve(UNAUTHORIZED);
		await first;
		const snapshot = ctx.store.getSnapshot();
		expect(snapshot.status).toBe("error");
		if (snapshot.status === "error") {
			expect(snapshot.error).toBe("unauthorized");
		}
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(ctx.clock.timers[0]?.cancelled).toBe(true);

		ctx.clock.set("2026-11-23T10:00:00.000Z");
		ctx.store.onResume();
		await flush();
		expect(ctx.port.weeks).toHaveLength(2);

		const again = ctx.store.refresh();
		expect(ctx.store.getSnapshot().status).toBe("loading");
		await answer(ctx, 2, BASE);
		await again;
		expect(ctx.store.getSnapshot().status).toBe("ready");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);

		const throwing = setup(SUNDAY, {
			onUnauthorized: () => {
				throw new Error("x");
			},
		});
		const done = throwing.store.refresh();
		week(throwing, 0).resolve(UNAUTHORIZED);
		await expect(done).resolves.toBeUndefined();
		const failed = throwing.store.getSnapshot();
		expect(failed.status).toBe("error");
		if (failed.status === "error") {
			expect(failed.error).toBe("unauthorized");
		}
	});

	it("REQ-003 move puts the card in the target day at once, sends reschedule with today, and re-reads", async () => {
		const ctx = await loaded(MOVES);
		const done = ctx.store.move("b", "2026-11-26");
		expect(ids(ctx, "2026-11-24")).toEqual(["x"]);
		expect(rows(ctx, "2026-11-26")).toEqual([
			open("c"),
			{ id: "b", checked: false, pending: true },
			open("d"),
		]);
		expect(moveCall(ctx, 0).args).toEqual(["b", "2026-11-26", "2026-11-22"]);
		expect(ready(ctx).openCount).toBe(5);

		await acceptMove(ctx, 0, "2026-11-26");
		await done;
		expect(week(ctx, 1).query).toEqual({ from: "2026-11-23", days: 7 });
		await answer(
			ctx,
			1,
			reply(WEEK, {
				"2026-11-23": { tasks: [W] },
				"2026-11-24": { tasks: [MX] },
				"2026-11-26": {
					tasks: [MC, { ...MB, dueDate: "2026-11-26" }, MD],
				},
			}),
		);
		expect(rows(ctx, "2026-11-26")).toEqual([open("c"), open("b"), open("d")]);
		expect(ready(ctx).notice).toBeNull();
		expect(ready(ctx).failure).toBeNull();
	});

	it("REQ-003 a snapped move outside the week sets the notice Moved to Mon 30 Nov", async () => {
		const ctx = await loaded(MOVES);
		const done = ctx.store.move("w", "2026-11-25");
		expect(ids(ctx, "2026-11-23")).toEqual([]);
		expect(rows(ctx, "2026-11-25")).toEqual([
			{ id: "w", checked: false, pending: true },
		]);
		await acceptMove(ctx, 0, "2026-11-30");
		await done;
		expect(ready(ctx).notice).toBe("Moved to Mon 30 Nov");

		await answer(
			ctx,
			1,
			reply(WEEK, {
				"2026-11-24": { tasks: [MB, MX] },
				"2026-11-26": { tasks: [MC, MD] },
			}),
		);
		expect(ready(ctx).notice).toBe("Moved to Mon 30 Nov");
		expect(ids(ctx, "2026-11-23")).toEqual([]);
		expect(ids(ctx, "2026-11-25")).toEqual([]);

		ctx.store.nextWeek();
		expect(ctx.store.getSnapshot().status).toBe("loading");
		await answer(
			ctx,
			2,
			reply(NEXT, {
				"2026-11-30": { tasks: [{ ...W, dueDate: "2026-11-30" }] },
			}),
		);
		expect(ready(ctx).notice).toBeNull();

		const inside = await loaded(MOVES);
		const insideDone = inside.store.move("w", "2026-11-25");
		await acceptMove(inside, 0, "2026-11-26");
		await insideDone;
		expect(ready(inside).notice).toBeNull();
	});

	it("REQ-003 a failed move returns the card to its day and position and sets failure move; not-found re-reads without failure", async () => {
		const ctx = await loaded(MOVES);
		const done = ctx.store.move("b", "2026-11-26");
		moveCall(ctx, 0).resolve(UNREACHABLE);
		await flush();
		await done;
		expect(ids(ctx, "2026-11-24")).toEqual(["b", "x"]);
		expect(ids(ctx, "2026-11-26")).toEqual(["c", "d"]);
		expect(rows(ctx, "2026-11-24")).toEqual([open("b"), open("x")]);
		expect(rows(ctx, "2026-11-26")).toEqual([open("c"), open("d")]);
		expect(ready(ctx).failure).toBe("move");
		await answer(ctx, 1, MOVES);
		expect(ready(ctx).failure).toBe("move");

		const gone = await loaded(MOVES);
		const goneDone = gone.store.move("x", "2026-11-27");
		moveCall(gone, 0).resolve(NOT_FOUND);
		await flush();
		await goneDone;
		expect(ready(gone).failure).toBeNull();
		expect(week(gone, 1).query).toEqual({ from: "2026-11-23", days: 7 });
		await answer(
			gone,
			1,
			reply(WEEK, {
				"2026-11-23": { tasks: [W] },
				"2026-11-24": { tasks: [MB] },
				"2026-11-26": { tasks: [MC, MD] },
			}),
		);
		expect(ids(gone, "2026-11-24")).toEqual(["b"]);
		expect(ready(gone).failure).toBeNull();
	});

	it("REQ-003 an unauthorized move calls onUnauthorized once and the snapshot is error unauthorized", async () => {
		const ctx = await loaded(MOVES);
		const moved = ctx.store.move("b", "2026-11-26");
		const toggled = ctx.store.toggle("c", true);
		moveCall(ctx, 0).resolve(UNAUTHORIZED);
		await flush();
		const snapshot = ctx.store.getSnapshot();
		expect(snapshot.status).toBe("error");
		if (snapshot.status === "error") {
			expect(snapshot.error).toBe("unauthorized");
		}
		expect(snapshot.page.monday).toBe("2026-11-23");
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);

		const notified = ctx.seen.length;
		complete(ctx, 0).resolve(UNAUTHORIZED);
		await flush();
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(ctx.seen).toHaveLength(notified);
		expect(ctx.port.weeks).toHaveLength(1);
		await Promise.all([moved, toggled]);
	});

	it("REQ-003 move is refused for a past, out-of-range or own day and without reschedule", async () => {
		const ctx = setup(WEDNESDAY);
		const done = ctx.store.refresh();
		await answer(
			ctx,
			0,
			reply(["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"], {
				"2026-11-26": { tasks: [task("c", "2026-11-26")] },
			}),
		);
		await done;
		const before = ctx.store.getSnapshot();
		expect(before.status).toBe("ready");
		const notified = ctx.seen.length;
		await ctx.store.move("c", "2026-11-24");
		await ctx.store.move("c", "2026-11-30");
		await ctx.store.move("c", "");
		await ctx.store.move("c", "2026-11-26");
		await ctx.store.move("nope", "2026-11-27");
		expect(ctx.port.moves).toHaveLength(0);
		expect(ctx.store.getSnapshot()).toBe(before);
		expect(ctx.seen).toHaveLength(notified);
		const allowed = ctx.store.move("c", "2026-11-27");
		expect(moveCall(ctx, 0).args).toEqual(["c", "2026-11-27", "2026-11-25"]);
		moveCall(ctx, 0).resolve(UNREACHABLE);
		await flush();
		await allowed;

		const plain = await loaded(BASE, SUNDAY, { reschedule: false });
		const shown = plain.store.getSnapshot();
		await plain.store.move("d", "2026-11-25");
		expect(plain.store.getSnapshot()).toBe(shown);
		expect(ids(plain, "2026-11-24")).toEqual(["d", "e"]);
		expect(plain.port.moves).toHaveLength(0);
	});

	it("REQ-004 a pending row ignores toggle and move", async () => {
		const ctx = await loaded(MOVES);
		const first = ctx.store.toggle("x", true);
		await ctx.store.toggle("x", false);
		await ctx.store.move("x", "2026-11-27");
		expect(ctx.port.completes).toHaveLength(1);
		expect(ctx.port.moves).toHaveLength(0);
		expect(rows(ctx, "2026-11-24")[1]).toEqual({
			id: "x",
			checked: true,
			pending: true,
		});

		const second = ctx.store.move("c", "2026-11-27");
		await ctx.store.toggle("c", true);
		await ctx.store.move("c", "2026-11-28");
		expect(ctx.port.completes).toHaveLength(1);
		expect(ctx.port.moves).toHaveLength(1);
		complete(ctx, 0).resolve(UNREACHABLE);
		moveCall(ctx, 0).resolve(UNREACHABLE);
		await flush();
		await Promise.all([first, second]);
	});

	it("REQ-004 a read follows only the last of two writes, a refresh while they are pending waits for it, and a stale read does not replace the rows", async () => {
		const ctx = await loaded(BASE);
		const first = ctx.store.refresh();
		const a = ctx.store.toggle("a", true);
		const d = ctx.store.toggle("d", true);
		await answer(ctx, 1, BASE);
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: true,
			pending: true,
		});
		expect(rows(ctx, "2026-11-24")[0]).toEqual({
			id: "d",
			checked: true,
			pending: true,
		});

		const waited = ctx.store.refresh();
		expect(ctx.port.weeks).toHaveLength(2);
		await acceptComplete(
			ctx,
			0,
			task("a", "2026-11-23", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		expect(ctx.port.weeks).toHaveLength(2);
		await acceptComplete(
			ctx,
			1,
			task("d", "2026-11-24", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		expect(ctx.port.weeks).toHaveLength(3);
		expect(week(ctx, 2).query).toEqual({ from: "2026-11-23", days: 7 });

		await answer(
			ctx,
			2,
			reply(WEEK, {
				"2026-11-23": { tasks: [B, C] },
				"2026-11-24": { tasks: [E] },
				"2026-11-26": { tasks: [F] },
			}),
		);
		await Promise.all([a, d, waited, first]);
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: true,
			pending: false,
		});
		expect(ready(ctx).openCount).toBe(4);
	});

	it("REQ-003 a moved card takes its place in the target day by time, then priority, creation time and id", async () => {
		const p1 = task("p1", "2026-11-26", { dueTime: "09:00", priority: 1 });
		const p3old = task("p3old", "2026-11-26", {
			dueTime: "09:00",
			priority: 3,
			createdAt: "2026-11-19T09:00:00.000Z",
		});
		const p3b = task("p3b", "2026-11-26", {
			dueTime: "09:00",
			priority: 3,
			createdAt: "2026-11-20T09:00:00.000Z",
		});
		const p3d = task("p3d", "2026-11-26", {
			dueTime: "09:00",
			priority: 3,
			createdAt: "2026-11-20T09:00:00.000Z",
		});
		const late = task("late", "2026-11-26", { dueTime: "10:00", priority: 1 });
		const view = (card: TaskView) =>
			reply(WEEK, {
				"2026-11-24": { tasks: [card] },
				"2026-11-26": { tasks: [p1, p3old, p3b, p3d, late] },
			});
		async function target(card: TaskView): Promise<string[]> {
			const ctx = await loaded(view(card));
			ctx.store.move(card.id, "2026-11-26");
			return ids(ctx, "2026-11-26");
		}

		expect(
			await target(
				task("p3c", "2026-11-24", {
					dueTime: "09:00",
					priority: 3,
					createdAt: "2026-11-20T09:00:00.000Z",
				}),
			),
		).toEqual(["p1", "p3old", "p3b", "p3c", "p3d", "late"]);
		expect(
			await target(task("q1", "2026-11-24", { dueTime: "09:00", priority: 2 })),
		).toEqual(["p1", "q1", "p3old", "p3b", "p3d", "late"]);
		expect(
			await target(
				task("q2", "2026-11-24", {
					dueTime: "09:00",
					priority: 3,
					createdAt: "2026-11-19T08:00:00.000Z",
				}),
			),
		).toEqual(["p1", "q2", "p3old", "p3b", "p3d", "late"]);
		expect(await target(task("q3", "2026-11-24"))).toEqual([
			"p1",
			"p3old",
			"p3b",
			"p3d",
			"late",
			"q3",
		]);
	});

	it("REQ-003 a checked row kept on screen cannot be moved", async () => {
		const ctx = await loaded(MOVES);
		const done = ctx.store.toggle("x", true);
		await acceptComplete(
			ctx,
			0,
			task("x", "2026-11-24", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		await done;
		await answer(
			ctx,
			1,
			reply(WEEK, {
				"2026-11-23": { tasks: [W] },
				"2026-11-24": { tasks: [MB] },
				"2026-11-26": { tasks: [MC, MD] },
			}),
		);
		expect(rows(ctx, "2026-11-24")[1]).toEqual({
			id: "x",
			checked: true,
			pending: false,
		});
		const before = ctx.store.getSnapshot();
		const notified = ctx.seen.length;
		await ctx.store.move("x", "2026-11-27");
		expect(ctx.port.moves).toHaveLength(0);
		expect(ctx.store.getSnapshot()).toBe(before);
		expect(ctx.seen).toHaveLength(notified);

		const undo = ctx.store.toggle("x", false);
		await acceptComplete(ctx, 1, MX);
		await undo;
		await answer(ctx, 2, MOVES);
		const again = ctx.store.move("x", "2026-11-27");
		expect(ctx.port.moves).toHaveLength(1);
		moveCall(ctx, 0).resolve(UNREACHABLE);
		await flush();
		await again;
	});

	it("REQ-004 an unauthorized reply to a superseded read still drops the data and calls onUnauthorized once", async () => {
		const ctx = await loaded(BASE);
		const first = ctx.store.refresh();
		const second = ctx.store.refresh();
		expect(week(ctx, 2).query).toEqual({ from: "2026-11-23", days: 7 });
		week(ctx, 2).resolve(UNREACHABLE);
		await flush();
		expect(ready(ctx).failure).toBe("toggle");
		expect(ids(ctx, "2026-11-23")).toEqual(["a", "b", "c"]);
		week(ctx, 1).resolve(UNAUTHORIZED);
		await flush();
		const dropped = ctx.store.getSnapshot();
		expect(dropped.status).toBe("error");
		if (dropped.status === "error") {
			expect(dropped.error).toBe("unauthorized");
		}
		expect(ctx.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(ctx.clock.timers[0]?.cancelled).toBe(true);
		await Promise.all([first, second]);

		const written = await loaded(BASE);
		const read = written.store.refresh();
		const toggled = written.store.toggle("a", true);
		week(written, 1).resolve(UNAUTHORIZED);
		await flush();
		const error = written.store.getSnapshot();
		expect(error.status).toBe("error");
		if (error.status === "error") {
			expect(error.error).toBe("unauthorized");
		}
		expect(written.onUnauthorized).toHaveBeenCalledTimes(1);
		complete(written, 0).resolve({
			ok: true,
			value: task("a", "2026-11-23", {
				completedAt: "2026-11-22T10:00:00.000Z",
			}),
		});
		await flush();
		expect(written.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(written.port.weeks).toHaveLength(2);
		await Promise.all([read, toggled]);
	});

	it("REQ-003 a write still in flight after a week change blocks another write to that task and re-reads the shown week when it settles", async () => {
		async function otherWeek(): Promise<Ctx> {
			const ctx = await loaded(MOVES);
			ctx.store.move("b", "2026-11-26");
			ctx.store.nextWeek();
			await answer(ctx, 1, reply(NEXT));
			ctx.store.thisWeek();
			await answer(ctx, 2, MOVES);
			return ctx;
		}

		const ctx = await otherWeek();
		expect(rows(ctx, "2026-11-24")).toEqual([
			{ id: "b", checked: false, pending: true },
			open("x"),
		]);
		const before = ctx.store.getSnapshot();
		await ctx.store.move("b", "2026-11-27");
		await ctx.store.toggle("b", true);
		expect(ctx.port.moves).toHaveLength(1);
		expect(ctx.port.completes).toHaveLength(0);
		expect(ctx.store.getSnapshot()).toBe(before);

		await acceptMove(ctx, 0, "2026-11-26");
		expect(ctx.port.weeks).toHaveLength(4);
		expect(week(ctx, 3).query).toEqual({ from: "2026-11-23", days: 7 });
		expect(ready(ctx).failure).toBeNull();
		expect(ready(ctx).notice).toBeNull();
		await answer(
			ctx,
			3,
			reply(WEEK, {
				"2026-11-23": { tasks: [W] },
				"2026-11-24": { tasks: [MX] },
				"2026-11-26": {
					tasks: [MC, { ...MB, dueDate: "2026-11-26" }, MD],
				},
			}),
		);
		expect(rows(ctx, "2026-11-26")).toEqual([open("c"), open("b"), open("d")]);
		ctx.store.move("b", "2026-11-27");
		expect(ctx.port.moves).toHaveLength(2);

		const failed = await otherWeek();
		moveCall(failed, 0).resolve(UNREACHABLE);
		await flush();
		expect(failed.port.weeks).toHaveLength(4);
		expect(ready(failed).failure).toBeNull();
		await answer(failed, 3, MOVES);
		expect(rows(failed, "2026-11-24")[0]).toEqual({
			id: "b",
			checked: false,
			pending: false,
		});
	});

	it("REQ-004 a completed row shows once before the re-read and after a failed re-read", async () => {
		const ctx = await loaded(BASE);
		const kept = [
			{ id: "a", checked: true, pending: false },
			open("b"),
			open("c"),
		];
		const done = ctx.store.toggle("a", true);
		await acceptComplete(
			ctx,
			0,
			task("a", "2026-11-23", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		await done;
		expect(rows(ctx, "2026-11-23")).toEqual(kept);
		expect(ready(ctx).days[0]?.count).toBe(3);
		expect(ready(ctx).openCount).toBe(5);

		week(ctx, 1).resolve(UNREACHABLE);
		await flush();
		expect(rows(ctx, "2026-11-23")).toEqual(kept);
		expect(ready(ctx).failure).toBe("toggle");
		expect(ready(ctx).openCount).toBe(5);

		const retry = ctx.store.refresh();
		await answer(ctx, 2, BASE_NO_A);
		await retry;
		expect(rows(ctx, "2026-11-23")).toEqual(kept);
		expect(ready(ctx).openCount).toBe(5);
		expect(ready(ctx).failure).toBeNull();
	});

	it("REQ-004 checking a task again before the re-read of its uncheck keeps it checked on screen", async () => {
		const ctx = await loaded(BASE);
		const completedA = task("a", "2026-11-23", {
			completedAt: "2026-11-22T10:00:00.000Z",
		});
		const kept = [
			{ id: "a", checked: true, pending: false },
			open("b"),
			open("c"),
		];
		const first = ctx.store.toggle("a", true);
		await acceptComplete(ctx, 0, completedA);
		await first;
		await answer(ctx, 1, BASE_NO_A);
		expect(rows(ctx, "2026-11-23")).toEqual(kept);

		const second = ctx.store.toggle("a", false);
		await acceptComplete(ctx, 1, task("a", "2026-11-23"));
		await second;
		expect(rows(ctx, "2026-11-23")[0]).toEqual({
			id: "a",
			checked: false,
			pending: false,
		});

		const third = ctx.store.toggle("a", true);
		expect(ctx.port.completes).toHaveLength(3);
		await acceptComplete(ctx, 2, completedA);
		await third;
		await answer(ctx, 2, BASE);
		await answer(ctx, 3, BASE_NO_A);
		expect(rows(ctx, "2026-11-23")).toEqual(kept);
		expect(ready(ctx).openCount).toBe(5);
		ctx.store.toggle("a", false);
		expect(ctx.port.completes).toHaveLength(4);
	});

	it("REQ-003 a drop on yesterday's Tomorrow while the midnight re-read is pending is refused", async () => {
		const ctx = await loaded(MOVES, "2026-11-22T22:59:00.000Z");
		ctx.clock.set("2026-11-22T23:00:00.000Z");
		ctx.clock.timers[0]?.run();
		expect(ctx.port.weeks).toHaveLength(2);
		expect(ready(ctx).days[0]?.day.state).toBe("open");
		const before = ctx.store.getSnapshot();
		ctx.store.move("b", "2026-11-23");
		expect(ctx.port.moves).toHaveLength(0);
		expect(ctx.store.getSnapshot()).toBe(before);
		ctx.store.move("b", "2026-11-25");
		expect(ctx.port.moves).toHaveLength(1);
		expect(moveCall(ctx, 0).args).toEqual(["b", "2026-11-25", "2026-11-23"]);

		const failed = await loaded(MOVES, "2026-11-22T22:59:00.000Z");
		failed.clock.set("2026-11-22T23:00:00.000Z");
		failed.clock.timers[0]?.run();
		week(failed, 1).resolve(UNREACHABLE);
		await flush();
		expect(ready(failed).failure).toBe("toggle");
		failed.store.move("b", "2026-11-23");
		expect(failed.port.moves).toHaveLength(0);
	});

	it("REQ-004 a refresh waiting for writes waits for the read after a newer write", async () => {
		const ctx = await loaded(BASE);
		const a = ctx.store.toggle("a", true);
		const waited = ctx.store.refresh();
		expect(ctx.port.weeks).toHaveLength(1);
		let settled = false;
		void waited.then(() => {
			settled = true;
		});
		await acceptComplete(
			ctx,
			0,
			task("a", "2026-11-23", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		expect(ctx.port.weeks).toHaveLength(2);
		const d = ctx.store.toggle("d", true);
		await answer(ctx, 1, BASE_NO_A);
		expect(settled).toBe(false);

		await acceptComplete(
			ctx,
			1,
			task("d", "2026-11-24", { completedAt: "2026-11-22T10:00:00.000Z" }),
		);
		expect(ctx.port.weeks).toHaveLength(3);
		expect(settled).toBe(false);
		await answer(
			ctx,
			2,
			reply(WEEK, {
				"2026-11-23": { tasks: [B, C] },
				"2026-11-24": { tasks: [E] },
				"2026-11-26": { tasks: [F] },
			}),
		);
		expect(settled).toBe(true);
		expect(ready(ctx).openCount).toBe(4);
		await Promise.all([a, d, waited]);
	});

	it("REQ-004 local midnight re-reads, moves Tomorrow, and on Sunday night jumps to the new first page", async () => {
		const ctx = await loaded(BASE, "2026-11-22T22:59:00.000Z");
		expect(ctx.clock.timers[0]?.ms).toBe(60_000);
		ctx.clock.set("2026-11-22T23:00:00.000Z");
		ctx.clock.timers[0]?.run();
		expect(week(ctx, 1).query).toEqual({ from: "2026-11-24", days: 6 });
		expect(ctx.store.getSnapshot().status).toBe("ready");
		await answer(ctx, 1, reply(WEEK.slice(1)));
		const moved = ready(ctx);
		expect(moved.days[0]?.day.state).toBe("past");
		expect(moved.days[0]?.day.note).toBeNull();
		expect(moved.days[1]?.day.note).toBe("Tomorrow");
		expect(moved.days[0]?.rows).toEqual([]);
		expect(ctx.clock.timers[1]?.ms).toBe(86_400_000);
		expect(ctx.clock.timers[0]?.cancelled).toBe(true);

		const saturday = await loaded(
			reply(["2026-11-29"]),
			"2026-11-28T22:59:00.000Z",
		);
		expect(week(saturday, 0).query).toEqual({ from: "2026-11-29", days: 1 });
		saturday.clock.set("2026-11-28T23:00:00.000Z");
		saturday.clock.timers[0]?.run();
		const jumping = saturday.store.getSnapshot();
		expect(jumping.status).toBe("loading");
		expect(jumping.page.monday).toBe("2026-11-30");
		expect(week(saturday, 1).query).toEqual({ from: "2026-11-30", days: 7 });
		await answer(saturday, 1, reply(NEXT));
		const fresh = ready(saturday);
		expect(fresh.page.isFirst).toBe(true);
		expect(fresh.days[0]?.day.note).toBe("Tomorrow");

		const later = await loaded(
			reply(["2026-11-29"]),
			"2026-11-28T22:59:00.000Z",
		);
		later.store.nextWeek();
		await answer(later, 1, reply(NEXT));
		later.store.nextWeek();
		await answer(later, 2, reply(LATER));
		later.clock.set("2026-11-28T23:00:00.000Z");
		later.clock.timers.at(-1)?.run();
		expect(week(later, 3).query).toEqual({ from: "2026-12-07", days: 7 });

		const resumed = await loaded(BASE);
		resumed.store.onResume();
		expect(resumed.port.weeks).toHaveLength(1);
		resumed.clock.set("2026-11-23T10:00:00.000Z");
		resumed.store.onResume();
		expect(week(resumed, 1).query).toEqual({ from: "2026-11-24", days: 6 });
	});

	it("REQ-004 the T2 query uses the local date of Pacific/Kiritimati and Pacific/Pago_Pago at the same instant", async () => {
		const instant = "2026-11-22T12:00:00.000Z";
		const kiritimati = setup(instant, { tz: "Pacific/Kiritimati" });
		const east = kiritimati.store.refresh();
		expect(week(kiritimati, 0).query).toEqual({ from: "2026-11-24", days: 6 });
		await answer(kiritimati, 0, reply(WEEK.slice(1)));
		await east;
		const eastReady = ready(kiritimati);
		expect(eastReady.page.monday).toBe("2026-11-23");
		expect(eastReady.days[0]?.day.state).toBe("past");
		expect(eastReady.days[1]?.day.note).toBe("Tomorrow");
		expect(kiritimati.clock.timers[0]?.ms).toBe(79_200_000);

		const pago = setup(instant, { tz: "Pacific/Pago_Pago" });
		const west = pago.store.refresh();
		expect(week(pago, 0).query).toEqual({ from: "2026-11-23", days: 7 });
		await answer(pago, 0, reply(WEEK));
		await west;
		expect(ready(pago).days[0]?.day.note).toBe("Tomorrow");
		expect(pago.clock.timers[0]?.ms).toBe(82_800_000);
	});

	it("REQ-004 a failed read shows the error and Retry recovers; a failed re-read keeps the rows and sets failure toggle", async () => {
		const ctx = setup();
		const first = ctx.store.refresh();
		week(ctx, 0).resolve(UNREACHABLE);
		await first;
		const failed = ctx.store.getSnapshot();
		expect(failed.status).toBe("error");
		if (failed.status === "error") {
			expect(failed.error).toBe("unreachable");
		}
		expect(failed.page.monday).toBe("2026-11-23");
		expect(ctx.onUnauthorized).not.toHaveBeenCalled();

		const retry = ctx.store.refresh();
		expect(ctx.store.getSnapshot().status).toBe("loading");
		await answer(ctx, 1, BASE);
		await retry;
		expect(ctx.store.getSnapshot().status).toBe("ready");

		const again = ctx.store.refresh();
		week(ctx, 2).resolve(UNREACHABLE);
		await again;
		expect(ids(ctx, "2026-11-23")).toEqual(["a", "b", "c"]);
		expect(ready(ctx).failure).toBe("toggle");

		const throwing = setup(SUNDAY, { weekThrows: true });
		await throwing.store.refresh();
		const thrown = throwing.store.getSnapshot();
		expect(thrown.status).toBe("error");
		if (thrown.status === "error") {
			expect(thrown.error).toBe("unreachable");
		}
	});

	it("REQ-004 dispose stops the timer and drops later results", async () => {
		const ctx = await loaded(BASE);
		const pending = ctx.store.toggle("a", true);
		ctx.store.dispose();
		expect(ctx.clock.timers[0]?.cancelled).toBe(true);
		const notified = ctx.seen.length;
		await pending;
		complete(ctx, 0).resolve({
			ok: true,
			value: task("a", "2026-11-23", {
				completedAt: "2026-11-22T10:00:00.000Z",
			}),
		});
		await flush();
		expect(ctx.seen).toHaveLength(notified);
		expect(ctx.port.weeks).toHaveLength(1);
		await ctx.store.refresh();
		expect(ctx.port.weeks).toHaveLength(1);
		await ctx.store.toggle("b", true);
		expect(ctx.port.completes).toHaveLength(1);
	});
});

describe("upcoming store bundle", () => {
	it("REQ-004 @waw/api-contract/today exports the upcoming store without TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(import("../src/today.js")).resolves.toMatchObject({
				createUpcomingStore: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
