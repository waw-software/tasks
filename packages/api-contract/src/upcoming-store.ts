// The Upcoming screen's state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import type { TaskView } from "./today-client.js";
import { localToday, msUntilNextLocalMidnight } from "./today-model.js";
import type { TodayClock } from "./today-store.js";
import type { UpcomingView } from "./upcoming-client.js";
import {
	firstMonday,
	mondayOf,
	type WeekDay,
	type WeekPage,
	weekPage,
} from "./upcoming-model.js";

export type UpcomingPort = {
	week(query: {
		from: string;
		days: number;
	}): Promise<ConnectResult<UpcomingView>>;
	setCompleted(
		id: string,
		completed: boolean,
		date: string,
	): Promise<ConnectResult<TaskView>>;
	/** Present only with the detail bridge (task-detail): drag is off without it. */
	reschedule?(
		id: string,
		dueDate: string,
		today: string,
	): Promise<ConnectResult<{ dueDate: string | null }>>;
};

/** The shape of NavStoreOptions.onUnauthorized (nav-store.ts:37-41). */
export type UpcomingStoreOptions = { onUnauthorized?: () => void };

export type UpcomingRow = {
	task: TaskView;
	checked: boolean;
	pending: boolean;
};

export type UpcomingDayRows = {
	day: WeekDay;
	rows: UpcomingRow[];
	count: number;
	more: number;
};

export type UpcomingFailure = null | "toggle" | "move";

export type UpcomingSnapshot =
	| { status: "loading"; page: WeekPage }
	| { status: "error"; page: WeekPage; error: ConnectError }
	| {
			status: "ready";
			page: WeekPage;
			days: UpcomingDayRows[];
			openCount: number;
			failure: UpcomingFailure;
			notice: string | null;
	  };

export type UpcomingStore = {
	subscribe(listener: () => void): () => void;
	/** The same object until the next change. */
	getSnapshot(): UpcomingSnapshot;
	/** Never rejects. While writes are pending, it waits for the one read after them. */
	refresh(): Promise<void>;
	/** Ignored for a Monday before the first page or a date that is not a Monday. */
	showWeek(monday: string): void;
	thisWeek(): void;
	previousWeek(): void;
	nextWeek(): void;
	/** Strikes the row at once; resolves when its call has settled. Never rejects. */
	toggle(id: string, completed: boolean): Promise<void>;
	/** Puts the card in the day at once; resolves when its call has settled. Never rejects. */
	move(id: string, toDate: string): Promise<void>;
	/** For focus or foreground: reads when the local date changed since the last read; never after unauthorized. */
	onResume(): void;
	dispose(): void;
};

/** A rejection or a throw of the port is "unreachable"; the error is dropped. */
async function settle<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T>> {
	try {
		return await call();
	} catch {
		return { ok: false, error: "unreachable" };
	}
}

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
	let resolve: () => void = () => {};
	const promise = new Promise<void>((onResolve) => {
		resolve = onResolve;
	});
	return { promise, resolve };
}

function compareText(a: string, b: string): number {
	if (a < b) return -1;
	return a > b ? 1 : 0;
}

/** The order of a day: time (none last), priority, creation time, id. */
function compareUpcoming(a: TaskView, b: TaskView): number {
	if (a.dueTime !== b.dueTime) {
		if (a.dueTime === null) return 1;
		if (b.dueTime === null) return -1;
		return compareText(a.dueTime, b.dueTime);
	}
	if (a.priority !== b.priority) return a.priority - b.priority;
	return compareText(a.createdAt, b.createdAt) || compareText(a.id, b.id);
}

type WriteBase = {
	id: string;
	task: TaskView; // as shown when the write started
	date: string; // the day the row was shown in
	index: number; // its place in that day
	state: "sending" | "confirmed";
	done: Deferred;
};

/** One toggle or move, applied to the data shown until a read covers it or it fails. */
type Write =
	| (WriteBase & { kind: "toggle"; completed: boolean })
	| (WriteBase & { kind: "move"; to: string });

/** A completed row that stays on screen, struck through, until the week changes. */
type Kept = { task: TaskView; date: string; index: number };

function samePage(a: WeekPage, b: WeekPage): boolean {
	return a.monday === b.monday && a.query?.from === b.query?.from;
}

export function createUpcomingStore(
	port: UpcomingPort,
	clock: TodayClock,
	options: UpcomingStoreOptions = {},
): UpcomingStore {
	const initialToday = localToday(clock.now(), clock.timeZone());
	let monday = firstMonday(initialToday);
	let page = weekPage(monday, initialToday);
	let data: UpcomingView | null = null; // the last successful read of the shown week
	let dataToday: string | null = null; // the local date of that read
	let error: ConnectError | null = null; // only without data
	let failedDay: string | null = null; // the local date the latest failed first read asked for
	let failure: UpcomingFailure = null;
	let notice: string | null = null;
	let readSeq = 0; // a read that is not the latest is dropped
	let epoch = 0; // results from before "unauthorized" or dispose are dropped
	let pageId = 0; // results of writes of another week are dropped
	let cancelTimer: (() => void) | null = null;
	let disposed = false;
	const listeners = new Set<() => void>();
	let snapshot: UpcomingSnapshot = { status: "loading", page };

	let writes: Write[] = []; // in the order of the calls
	const kept = new Map<string, Kept>();
	let afterWrites: Deferred | null = null; // refresh() while writes are open
	const inFlight = new Set<string>(); // the ids whose call has not answered yet, on any week

	/** The days shown: the last read with the kept rows and every write that has not failed. */
	function build(): { days: UpcomingDayRows[]; openCount: number } | null {
		if (data === null) return null;
		const view = data;
		const listedIds = new Set(
			view.days.flatMap((entry) => entry.tasks.map((task) => task.id)),
		);
		const lists = new Map<string, UpcomingRow[]>();
		let openCount = 0;
		const days = page.days.map((day): UpcomingDayRows => {
			if (day.state !== "open") return { day, rows: [], count: 0, more: 0 };
			const listed = view.days.find((entry) => entry.date === day.date);
			const tasks = listed?.tasks ?? [];
			const rows = tasks.map((task) => ({
				task,
				checked: false,
				pending: false,
			}));
			// A reply that still lists the task shows it once: its write marks it checked.
			const keptHere = [...kept]
				.filter(([id, row]) => row.date === day.date && !listedIds.has(id))
				.map(([, row]) => row)
				.sort((a, b) => a.index - b.index);
			for (const row of keptHere) {
				rows.splice(Math.min(row.index, rows.length), 0, {
					task: row.task,
					checked: true,
					pending: false,
				});
			}
			lists.set(day.date, rows);
			const count = listed?.count ?? 0;
			openCount += count;
			return { day, rows, count, more: Math.max(0, count - tasks.length) };
		});
		for (const write of writes) {
			const pending = write.state === "sending";
			if (write.kind === "toggle") {
				openCount += write.completed ? -1 : 1;
				for (const rows of lists.values()) {
					const row = rows.find((entry) => entry.task.id === write.id);
					if (row !== undefined) {
						row.checked = write.completed;
						row.pending = pending;
					}
				}
				continue;
			}
			const source = [...lists.values()].find((rows) =>
				rows.some((entry) => entry.task.id === write.id),
			);
			const target = lists.get(write.to);
			if (source === undefined || target === undefined) continue;
			const [moved] = source.splice(
				source.findIndex((entry) => entry.task.id === write.id),
				1,
			);
			if (moved === undefined) continue;
			moved.pending = pending;
			const next = target.findIndex(
				(other) => compareUpcoming(moved.task, other.task) < 0,
			);
			target.splice(next === -1 ? target.length : next, 0, moved);
		}
		// A call of another week that has not answered keeps its row pending.
		for (const rows of lists.values()) {
			for (const row of rows) {
				if (
					inFlight.has(row.task.id) &&
					!writes.some((write) => write.id === row.task.id)
				) {
					row.pending = true;
				}
			}
		}
		return { days, openCount: Math.max(0, openCount) };
	}

	function currentSnapshot(): UpcomingSnapshot {
		const built = build();
		if (built !== null) {
			return {
				status: "ready",
				page,
				days: built.days,
				openCount: built.openCount,
				failure,
				notice,
			};
		}
		return error === null
			? { status: "loading", page }
			: { status: "error", page, error };
	}

	function publish(): void {
		snapshot = currentSnapshot();
		if (disposed) return;
		for (const listener of [...listeners]) listener();
	}

	/** The row with this id as shown, and where. */
	function locate(
		id: string,
	): { date: string; index: number; row: UpcomingRow } | null {
		const built = build();
		if (built === null) return null;
		for (const day of built.days) {
			const index = day.rows.findIndex((row) => row.task.id === id);
			const row = day.rows[index];
			if (row !== undefined) return { date: day.day.date, index, row };
		}
		return null;
	}

	/** Drops every write and settles every promise that waits for one. */
	function releaseWrites(): void {
		for (const write of writes) write.done.resolve();
		writes = [];
		afterWrites?.resolve();
		afterWrites = null;
	}

	function stopTimer(): void {
		cancelTimer?.();
		cancelTimer = null;
	}

	/** Reads again at the next local midnight, or at once for data of another day. */
	function armTimer(date: string): void {
		stopTimer();
		const now = clock.now();
		const tz = clock.timeZone();
		const ms =
			date === localToday(now, tz) ? msUntilNextLocalMidnight(now, tz) : 0;
		cancelTimer = clock.setTimer(ms, () => void refresh());
	}

	function drop(): void {
		epoch += 1;
		data = null;
		error = "unauthorized";
		failedDay = null;
		stopTimer();
		releaseWrites();
		inFlight.clear();
		kept.clear();
		publish();
		try {
			options.onUnauthorized?.();
		} catch {
			// A callback that throws must not break the store.
		}
	}

	/** Shows another week as loading: its rows, writes, failure and notice are gone. */
	function resetPage(next: string, today: string): void {
		monday = next;
		pageId += 1;
		data = null;
		error = null;
		failedDay = null;
		failure = null;
		notice = null;
		kept.clear();
		releaseWrites();
		page = weekPage(next, today);
		publish();
	}

	function refresh(): Promise<void> {
		if (afterWrites !== null && writes.some((w) => w.state === "sending")) {
			return afterWrites.promise;
		}
		return read();
	}

	async function read({
		afterWrites: afterTheWrites = false,
	} = {}): Promise<void> {
		if (disposed) return;
		readSeq += 1;
		const seq = readSeq;
		const startedIn = epoch;
		const today = localToday(clock.now(), clock.timeZone());
		if (monday < firstMonday(today)) resetPage(firstMonday(today), today);
		const next = weekPage(monday, today);
		if (data === null) {
			error = null;
			page = next;
			// Already loading this week: a new snapshot would be no change.
			if (snapshot.status !== "loading" || !samePage(snapshot.page, next)) {
				publish();
			}
		}
		const query = next.query;
		const result: ConnectResult<UpcomingView> =
			query === null
				? { ok: true, value: { from: next.monday, days: [] } }
				: await settle(() => port.week(query));
		if (disposed || startedIn !== epoch) return;
		// A read that a newer call superseded still tells that the session is over.
		if (!result.ok && result.error === "unauthorized") {
			drop();
			return;
		}
		if (seq !== readSeq) return;
		if (result.ok) {
			// An uncompleted row is listed again, or gone: it is no longer kept.
			// Only when the last toggle of the task is the uncomplete.
			const lastToggle = new Map<string, boolean>();
			for (const write of writes) {
				if (write.kind === "toggle") lastToggle.set(write.id, write.completed);
			}
			for (const [id, completed] of lastToggle) {
				if (!completed) kept.delete(id);
			}
			for (const day of result.value.days) {
				for (const task of day.tasks) kept.delete(task.id);
			}
			writes = [];
			data = result.value;
			dataToday = today;
			page = next;
			error = null;
			failedDay = null;
			// The read that follows the writes must not hide a failure or a notice of one of them.
			if (!afterTheWrites) {
				failure = null;
				notice = null;
			}
			// Armed first: a listener may dispose the store, which cancels the timer.
			if (query !== null) armTimer(today);
			publish();
		} else {
			if (data === null) {
				error = result.error;
				failedDay = today;
			} else {
				failure ??= "toggle";
			}
			publish();
		}
	}

	async function send<T>(
		entry: Write,
		call: () => Promise<ConnectResult<T>>,
		onOk: (value: T) => void,
	): Promise<void> {
		const startedIn = epoch;
		const startedPage = pageId;
		const result = await settle(call);
		if (startedIn !== epoch) return;
		inFlight.delete(entry.id);
		if (!result.ok && result.error === "unauthorized") {
			drop();
			return;
		}
		if (startedPage !== pageId) {
			// A write of another week: the shown week may not know it yet.
			publish();
			void refresh();
			return;
		}
		if (result.ok) {
			entry.state = "confirmed";
			failure = null;
			onOk(result.value);
		} else {
			writes = writes.filter((write) => write !== entry);
			// A task that is gone is no failure: the read after the writes removes it.
			if (!(entry.kind === "move" && result.error === "not-found")) {
				failure = entry.kind;
			}
		}
		publish();
		entry.done.resolve();
		// A listener may have disposed the store.
		if (startedIn !== epoch) return;
		// The write may have reached the server with only its reply lost: read after a failure too.
		if (afterWrites !== null && !writes.some((w) => w.state === "sending")) {
			const round = afterWrites;
			afterWrites = null;
			void read({ afterWrites: true }).then(() => {
				// A newer write opened a new round: its read is the one that follows the writes.
				if (afterWrites === null) round.resolve();
				else void afterWrites.promise.then(round.resolve);
			});
		}
	}

	function begin(entry: Write): void {
		notice = null;
		writes.push(entry);
		inFlight.add(entry.id);
		readSeq += 1; // a read in flight does not know this write
		afterWrites ??= deferred();
		publish();
	}

	function toggle(id: string, completed: boolean): Promise<void> {
		if (disposed || inFlight.has(id)) return Promise.resolve();
		const found = locate(id);
		if (
			found === null ||
			found.row.pending ||
			found.row.checked === completed
		) {
			return Promise.resolve();
		}
		const today = localToday(clock.now(), clock.timeZone());
		const entry: Write = {
			kind: "toggle",
			id,
			completed,
			task: found.row.task,
			date: found.date,
			index: found.index,
			state: "sending",
			done: deferred(),
		};
		const startedIn = epoch;
		begin(entry);
		if (startedIn === epoch) {
			void send(
				entry,
				() => port.setCompleted(id, completed, today),
				() => {
					if (completed) {
						kept.set(id, {
							task: entry.task,
							date: entry.date,
							index: entry.index,
						});
					}
				},
			);
		}
		return entry.done.promise;
	}

	function move(id: string, toDate: string): Promise<void> {
		if (disposed || inFlight.has(id) || port.reschedule === undefined) {
			return Promise.resolve();
		}
		const reschedule = port.reschedule.bind(port);
		const found = locate(id);
		if (found === null || found.row.pending || found.row.checked) {
			return Promise.resolve();
		}
		const today = localToday(clock.now(), clock.timeZone());
		const target = page.days.find(
			(day) => day.state === "open" && day.date === toDate,
		);
		if (target === undefined || toDate === found.date || toDate <= today) {
			return Promise.resolve();
		}
		const entry: Write = {
			kind: "move",
			id,
			to: toDate,
			task: found.row.task,
			date: found.date,
			index: found.index,
			state: "sending",
			done: deferred(),
		};
		const startedIn = epoch;
		begin(entry);
		if (startedIn === epoch) {
			void send(
				entry,
				() => reschedule(id, toDate, today),
				(value) => {
					const due = value.dueDate;
					if (
						due === null ||
						due === toDate ||
						page.days.some((day) => day.date === due)
					) {
						return;
					}
					const label = weekPage(mondayOf(due), today).days.find(
						(day) => day.date === due,
					)?.listLabel;
					if (label !== undefined) notice = `Moved to ${label}`;
				},
			);
		}
		return entry.done.promise;
	}

	function showWeek(next: string): void {
		if (disposed) return;
		const today = localToday(clock.now(), clock.timeZone());
		if (next < firstMonday(today) || mondayOf(next) !== next) return;
		resetPage(next, today);
		void read();
	}

	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		refresh,
		showWeek,
		thisWeek() {
			showWeek(firstMonday(localToday(clock.now(), clock.timeZone())));
		},
		previousWeek() {
			if (page.previous !== null) showWeek(page.previous);
		},
		nextWeek() {
			if (page.next !== null) showWeek(page.next);
		},
		toggle,
		move,
		onResume() {
			if (disposed) return;
			const today = localToday(clock.now(), clock.timeZone());
			if (data !== null) {
				if (today !== dataToday) void refresh();
				return;
			}
			// After a failed first read: once a new local day has begun since the day it asked for.
			if (
				error !== null &&
				error !== "unauthorized" &&
				failedDay !== null &&
				today !== failedDay
			) {
				void refresh();
			}
		},
		dispose() {
			disposed = true;
			epoch += 1;
			stopTimer();
			listeners.clear();
			releaseWrites();
			inFlight.clear();
		},
	};
}
