// The Today screen's state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult, TasksBridge } from "./connect.js";
import {
	type GroupName,
	type TaskView,
	TODAY_LISTED_LIMITS,
	type TodayData,
} from "./today-client.js";
import {
	compareInGroup,
	localToday,
	msUntilNextLocalMidnight,
	type TodayModel,
	todayModel,
} from "./today-model.js";

export type TodayClock = {
	now(): Date;
	timeZone(): string;
	/** Returns the cancel of the timer. */
	setTimer(ms: number, run: () => void): () => void;
};

export type TodaySnapshot =
	| { status: "loading" }
	/** There is no data to show; "unauthorized" drops the data there was. */
	| { status: "error"; error: ConnectError }
	| {
			status: "ready";
			data: TodayData;
			model: TodayModel;
			pending: ReadonlySet<string>;
			toggleFailed: boolean;
			justMoved: string | null;
	  };

export type TodayStore = {
	subscribe(listener: () => void): () => void;
	/** The same object until the next change. */
	getSnapshot(): TodaySnapshot;
	/** Never rejects. While toggles are pending, it waits for the one read after them. */
	refresh(): Promise<void>;
	/** Moves the task at once; resolves when no call for it is left. Never rejects. */
	toggle(id: string, completed: boolean): Promise<void>;
	/** For focus or foreground: reads when the local date changed since the last read, also after a failed first read; never after unauthorized. */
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

/** One toggle, applied to the data shown until a read covers it or it fails. */
type Entry = {
	id: string;
	completed: boolean;
	row: TaskView; // as shown when toggled: it can leave a capped list later
	at: string; // the completedAt of a complete
	state: "sending" | "queued" | "confirmed";
};

const SHOWN_GROUPS = ["overdue", "today", "completed"] as const;

function lists(data: TodayData, group: GroupName, id: string): boolean {
	return data[group].tasks.some((task) => task.id === id);
}

/** The data with the entry's task moved; the same data when it is there already. */
function applyMove(data: TodayData, entry: Entry): TodayData {
	const { id, completed, row } = entry;
	const open =
		row.dueDate !== null && row.dueDate < data.date ? "overdue" : "today";
	const target = completed ? "completed" : open;
	if (lists(data, target, id)) return data;
	// A row that a cap pushed out of its list is still counted where it was.
	const source = completed
		? ((["overdue", "today"] as const).find((name) => lists(data, name, id)) ??
			open)
		: "completed";
	const moved = { ...row, completedAt: completed ? entry.at : null };
	const tasks = [...data[target].tasks];
	const next = tasks.findIndex(
		(other) => compareInGroup(target, moved, other) < 0,
	);
	tasks.splice(next === -1 ? tasks.length : next, 0, moved);
	const step = completed ? 1 : -1;
	const done = Math.max(0, data.progress.done + step);
	const left = Math.max(0, data.progress.left - step);
	return {
		...data,
		[source]: {
			tasks: data[source].tasks.filter((task) => task.id !== id),
			count: Math.max(0, data[source].count - 1),
		},
		[target]: {
			tasks: tasks.slice(0, TODAY_LISTED_LIMITS[target]),
			count: data[target].count + 1,
		},
		progress: { done, total: done + left, left },
	};
}

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
	let resolve: () => void = () => {};
	const promise = new Promise<void>((onResolve) => {
		resolve = onResolve;
	});
	return { promise, resolve };
}

export type TodayStoreOptions = { completionDate?: () => string };

export function createTodayStore(
	port: TasksBridge,
	clock: TodayClock,
	options: TodayStoreOptions = {},
): TodayStore {
	let base: TodayData | null = null; // the last successful read
	let failure: ConnectError | null = null; // only without a base
	let failedDay: string | null = null; // the local date the latest failed first read asked for
	let toggleFailed = false;
	let justMoved: string | null = null;
	let readSeq = 0; // a read that is not the latest is dropped
	let epoch = 0; // results from before "unauthorized" or dispose are dropped
	let cancelTimer: (() => void) | null = null;
	let disposed = false;
	const listeners = new Set<() => void>();
	let snapshot: TodaySnapshot = { status: "loading" };

	let entries: Entry[] = []; // in the order of the toggles
	const waiters = new Map<string, Deferred>(); // the toggle() promise of each id
	let afterToggles: Deferred | null = null; // refresh() while calls are open

	/** The data shown: the last read with every move that has not failed. */
	function display(): TodayData | null {
		return base === null ? null : entries.reduce(applyMove, base);
	}

	/** The ids with a call that is open or still to be sent. */
	function pendingIds(): Set<string> {
		return new Set(
			entries
				.filter((entry) => entry.state !== "confirmed")
				.map((entry) => entry.id),
		);
	}

	function findEntry(id: string, state: Entry["state"]): Entry | undefined {
		return entries.find((entry) => entry.id === id && entry.state === state);
	}

	function remove(removed: Entry): void {
		entries = entries.filter((entry) => entry !== removed);
	}

	/** Drops every move and settles every promise that waits for one. */
	function releaseToggles(): void {
		entries = [];
		for (const waiter of waiters.values()) waiter.resolve();
		waiters.clear();
		afterToggles?.resolve();
		afterToggles = null;
	}

	function currentSnapshot(): TodaySnapshot {
		const data = display();
		if (data !== null) {
			return {
				status: "ready",
				data,
				model: todayModel(data),
				pending: pendingIds(),
				toggleFailed,
				justMoved,
			};
		}
		return failure === null
			? { status: "loading" }
			: { status: "error", error: failure };
	}

	function publish(): void {
		snapshot = currentSnapshot();
		if (disposed) return;
		for (const listener of listeners) listener();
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

	function dropAll(): void {
		epoch += 1;
		base = null;
		failure = "unauthorized";
		failedDay = null;
		stopTimer();
		releaseToggles();
		publish();
	}

	function refresh(): Promise<void> {
		if (afterToggles !== null && pendingIds().size > 0) {
			return afterToggles.promise;
		}
		return read();
	}

	async function read({ afterToggles = false } = {}): Promise<void> {
		if (disposed) return;
		readSeq += 1;
		const seq = readSeq;
		const startedIn = epoch;
		if (base === null) {
			failure = null;
			// Already loading: a new snapshot would be no change.
			if (snapshot.status !== "loading") publish();
		}
		let asked: string | null = null;
		const result = await settle(() => {
			const tz = clock.timeZone();
			asked = localToday(clock.now(), tz);
			return port.today({ date: asked, tz });
		});
		if (disposed || startedIn !== epoch || seq !== readSeq) return;
		if (result.ok) {
			base = result.value;
			entries = []; // all confirmed: a toggle drops the reads before it
			failure = null;
			failedDay = null;
			// The read that follows the toggles must not hide a failure of one of them.
			if (!afterToggles) toggleFailed = false;
			justMoved = null;
			// Armed first: a listener may dispose the store, which cancels the timer.
			armTimer(base.date);
			publish();
		} else if (result.error === "unauthorized") {
			dropAll();
		} else {
			if (base === null) {
				failure = result.error;
				failedDay = asked;
			} else {
				toggleFailed = true;
			}
			publish();
		}
	}

	async function send(entry: Entry): Promise<void> {
		const startedIn = epoch;
		const completionDate = options.completionDate;
		const result = await settle(() =>
			completionDate === undefined
				? port.setCompleted(entry.id, entry.completed)
				: port.setCompleted(entry.id, entry.completed, completionDate()),
		);
		if (startedIn !== epoch) return;
		if (result.ok) {
			entry.state = "confirmed";
			entry.at = result.value.completedAt ?? entry.at;
			toggleFailed = false;
		} else if (result.error === "unauthorized") {
			dropAll();
			return;
		} else {
			remove(entry);
			toggleFailed = true;
			justMoved = null;
		}
		// A queued choice always differs from the call it waited for. It is sent after a
		// failure too: the write may have reached the server, with only its reply lost,
		// and both routes are idempotent.
		const next = findEntry(entry.id, "queued");
		if (next !== undefined) next.state = "sending";
		publish();
		// A listener may have disposed the store.
		if (startedIn !== epoch) return;
		if (next !== undefined) void send(next);
		const pending = pendingIds();
		if (!pending.has(entry.id)) {
			waiters.get(entry.id)?.resolve();
			waiters.delete(entry.id);
		}
		if (pending.size === 0 && afterToggles !== null) {
			const round = afterToggles;
			afterToggles = null;
			void read({ afterToggles: true }).then(round.resolve);
		}
	}

	function toggle(id: string, completed: boolean): Promise<void> {
		const shown = disposed ? null : display();
		if (shown === null) return Promise.resolve();
		const group = SHOWN_GROUPS.find((name) => lists(shown, name, id));
		const sending = findEntry(id, "sending");
		const queued = findEntry(id, "queued");
		// A cap can leave a task out of every list while its call is open.
		const row = group
			? shown[group].tasks.find((task) => task.id === id)
			: sending?.row;
		// Not listed and no call open: a task of tomorrow only, or an unknown one.
		if (row === undefined) return Promise.resolve();
		const state = group
			? group === "completed"
			: (queued ?? sending)?.completed;
		if (state === completed && queued === undefined) return Promise.resolve();
		if (queued !== undefined) remove(queued);
		const entry: Entry = {
			id,
			completed,
			row,
			at: clock.now().toISOString(),
			state: sending === undefined ? "sending" : "queued",
		};
		if (sending?.completed !== completed) entries.push(entry);
		if (sending === undefined) {
			readSeq += 1; // a read in flight does not know this move
			afterToggles ??= deferred();
		}
		const waiter = waiters.get(id) ?? deferred();
		waiters.set(id, waiter);
		justMoved = id;
		const startedIn = epoch;
		publish();
		if (sending === undefined && startedIn === epoch) void send(entry);
		return waiter.promise;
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
		toggle,
		onResume() {
			if (disposed) return;
			const today = localToday(clock.now(), clock.timeZone());
			if (base !== null) {
				if (today !== base.date) void refresh();
				return;
			}
			// After a failed first read: once a new local day has begun since the day it asked for.
			if (
				failure !== null &&
				failure !== "unauthorized" &&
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
			releaseToggles();
		},
	};
}
