// The state of one saved filter's view for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import type { FilterTasksView, FilterView } from "./filters-client.js";
import type { SearchRow } from "./search-store.js";
import type { TaskView } from "./today-client.js";
import { localToday, msUntilNextLocalMidnight } from "./today-model.js";
import type { TodayClock } from "./today-store.js";

export type FilterViewPort = {
	tasks(id: string, date: string): Promise<ConnectResult<FilterTasksView>>;
	setCompleted(
		id: string,
		completed: boolean,
		date: string,
	): Promise<ConnectResult<TaskView>>;
};

export type FilterViewSnapshot =
	| { status: "loading" }
	| { status: "gone" }
	| { status: "error"; error: ConnectError }
	| {
			status: "ready";
			filter: FilterView;
			open: SearchRow[];
			openCount: number;
			completed: SearchRow[];
			completedCount: number;
			failure: null | "toggle";
	  };

export type FilterViewStore = {
	subscribe(listener: () => void): () => void;
	getSnapshot(): FilterViewSnapshot;
	refresh(): Promise<void>;
	toggle(id: string, completed: boolean): Promise<void>;
	onResume(): void;
	dispose(): void;
};

/** The last successful read, as the server sent it. */
type Base = {
	filter: FilterView;
	open: TaskView[];
	openCount: number;
	completed: TaskView[];
	completedCount: number;
};

/** One toggle, applied to the rows until a read replaces it or it fails. */
type Entry = {
	completed: boolean;
	state: "sending" | "confirmed";
	/** The confirmation count when it was confirmed; a read sent after it is the truth. */
	ackedAt?: number;
	/** What a failed toggle goes back to; a later read makes it stale. */
	previous?: Entry | undefined;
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

export function createFilterViewStore(
	port: FilterViewPort,
	clock: TodayClock,
	id: string,
	options: { onUnauthorized?: () => void } = {},
): FilterViewStore {
	const listeners = new Set<() => void>();
	let base: Base | null = null;
	let gone = false;
	let error: ConnectError | null = null;
	let failure: null | "toggle" = null;
	let readSeq = 0;
	let acks = 0; // the toggles confirmed so far
	let epoch = 0;
	let terminal = false;
	let disposed = false;
	let lastDate: string | null = null;
	let cancelTimer: (() => void) | null = null;
	const entries = new Map<string, Entry>();
	let snapshot: FilterViewSnapshot = { status: "loading" };

	/** The rows and counts shown: the last read with every toggle that has not failed. */
	function build(): FilterViewSnapshot {
		if (base !== null) {
			const current = base;
			let openCount = current.openCount;
			let completedCount = current.completedCount;
			const rowOf = (task: TaskView, baseChecked: boolean): SearchRow => {
				const entry = entries.get(task.id);
				if (entry === undefined) {
					return { task, checked: baseChecked, pending: false };
				}
				if (entry.completed !== baseChecked) {
					const step = entry.completed ? 1 : -1;
					openCount = Math.max(0, openCount - step);
					completedCount = Math.max(0, completedCount + step);
				}
				return {
					task,
					checked: entry.completed,
					pending: entry.state === "sending",
				};
			};
			const open = current.open.map((task) => rowOf(task, false));
			const completed = current.completed.map((task) => rowOf(task, true));
			return {
				status: "ready",
				filter: current.filter,
				open,
				openCount,
				completed,
				completedCount,
				failure,
			};
		}
		if (gone) return { status: "gone" };
		if (error !== null) return { status: "error", error };
		return { status: "loading" };
	}

	function publish(): void {
		snapshot = build();
		for (const listener of [...listeners]) {
			try {
				listener();
			} catch {
				// A failing listener must not stop the others.
			}
		}
	}

	function stopTimer(): void {
		cancelTimer?.();
		cancelTimer = null;
	}

	function armTimer(date: string): void {
		stopTimer();
		const now = clock.now();
		const tz = clock.timeZone();
		const ms =
			date === localToday(now, tz) ? msUntilNextLocalMidnight(now, tz) : 0;
		cancelTimer = clock.setTimer(ms, () => void refresh());
	}

	function signOut(): void {
		if (terminal) return;
		terminal = true;
		epoch += 1;
		stopTimer();
		entries.clear();
		base = null;
		gone = false;
		error = "unauthorized";
		publish();
		try {
			options.onUnauthorized?.();
		} catch {
			// A callback that throws must not break the store.
		}
	}

	async function read(): Promise<void> {
		if (disposed || terminal) return;
		readSeq += 1;
		const seq = readSeq;
		const startedIn = epoch;
		const acksAtStart = acks;
		const date = localToday(clock.now(), clock.timeZone());
		lastDate = date;
		const result = await settle(() => port.tasks(id, date));
		if (disposed || startedIn !== epoch) return;
		// A read that a newer call superseded still tells that the session is over.
		if (!result.ok && result.error === "unauthorized") {
			signOut();
			return;
		}
		if (seq !== readSeq) return;
		if (result.ok) {
			const view = result.value;
			base = {
				filter: view.filter,
				open: view.open.tasks,
				openCount: view.open.count,
				completed: view.completed.tasks,
				completedCount: view.completed.count,
			};
			// The read is the truth for a toggle confirmed before it was sent; a toggle
			// confirmed after, or still sending, stays.
			for (const [taskId, entry] of [...entries]) {
				if (entry.state === "confirmed") {
					if ((entry.ackedAt ?? 0) <= acksAtStart) entries.delete(taskId);
				} else {
					entries.set(taskId, { ...entry, previous: undefined });
				}
			}
			gone = false;
			error = null;
			failure = null;
			armTimer(date);
			publish();
			return;
		}
		if (result.error === "not-found") {
			base = null;
			gone = true;
			error = null;
			stopTimer();
			entries.clear();
			publish();
			return;
		}
		if (base === null) {
			error = result.error;
		} else {
			failure = "toggle";
		}
		publish();
	}

	function refresh(): Promise<void> {
		return read();
	}

	/** Whether the task is checked as shown now, or null when it is not listed. */
	function checkedNow(current: Base, taskId: string): boolean | null {
		const entry = entries.get(taskId);
		if (entry?.state === "sending") return null;
		const listedOpen = current.open.some((task) => task.id === taskId);
		const listedCompleted = current.completed.some(
			(task) => task.id === taskId,
		);
		if (!listedOpen && !listedCompleted) return null;
		return entry?.completed ?? listedCompleted;
	}

	async function toggle(taskId: string, completed: boolean): Promise<void> {
		if (disposed || terminal || base === null) return;
		if (checkedNow(base, taskId) === null) return;
		if (checkedNow(base, taskId) === completed) return;
		const startedIn = epoch;
		entries.set(taskId, {
			completed,
			state: "sending",
			previous: entries.get(taskId),
		});
		publish();
		const date = localToday(clock.now(), clock.timeZone());
		const result = await settle(() =>
			port.setCompleted(taskId, completed, date),
		);
		if (disposed || startedIn !== epoch) return;
		if (!result.ok && result.error === "unauthorized") {
			signOut();
			return;
		}
		if (base === null) return;
		if (result.ok) {
			acks += 1;
			entries.set(taskId, { completed, state: "confirmed", ackedAt: acks });
			failure = null;
		} else {
			const previous = entries.get(taskId)?.previous;
			if (previous === undefined) entries.delete(taskId);
			else entries.set(taskId, previous);
			failure = "toggle";
		}
		publish();
	}

	function onResume(): void {
		if (disposed || terminal || gone || lastDate === null) return;
		if (localToday(clock.now(), clock.timeZone()) !== lastDate) {
			void refresh();
		}
	}

	void read();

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
		onResume,
		dispose() {
			disposed = true;
			epoch += 1;
			stopTimer();
			entries.clear();
			listeners.clear();
		},
	};
}
