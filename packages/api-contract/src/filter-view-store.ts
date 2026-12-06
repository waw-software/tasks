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

type Data = {
	filter: FilterView;
	open: SearchRow[];
	openCount: number;
	completed: SearchRow[];
	completedCount: number;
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
	let data: Data | null = null;
	let gone = false;
	let error: ConnectError | null = null;
	let failure: null | "toggle" = null;
	let readSeq = 0;
	let epoch = 0;
	let terminal = false;
	let disposed = false;
	let lastDate: string | null = null;
	let cancelTimer: (() => void) | null = null;
	// The toggles still sending: the value each one asked for.
	const writes = new Map<string, boolean>();
	let snapshot: FilterViewSnapshot = { status: "loading" };

	function build(): FilterViewSnapshot {
		if (data !== null) {
			return {
				status: "ready",
				filter: data.filter,
				open: data.open,
				openCount: data.openCount,
				completed: data.completed,
				completedCount: data.completedCount,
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
		writes.clear();
		data = null;
		gone = false;
		error = "unauthorized";
		publish();
		try {
			options.onUnauthorized?.();
		} catch {
			// A callback that throws must not break the store.
		}
	}

	function rowsOf(tasks: TaskView[], checked: boolean): SearchRow[] {
		return tasks.map((task) => {
			const write = writes.get(task.id);
			return write === undefined
				? { task, checked, pending: false }
				: { task, checked: write, pending: true };
		});
	}

	async function read(): Promise<void> {
		if (disposed || terminal) return;
		readSeq += 1;
		const seq = readSeq;
		const startedIn = epoch;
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
			data = {
				filter: view.filter,
				open: rowsOf(view.open.tasks, false),
				openCount: view.open.count,
				completed: rowsOf(view.completed.tasks, true),
				completedCount: view.completed.count,
			};
			gone = false;
			error = null;
			failure = null;
			armTimer(date);
			publish();
			return;
		}
		if (result.error === "not-found") {
			data = null;
			gone = true;
			error = null;
			stopTimer();
			writes.clear();
			publish();
			return;
		}
		if (data === null) {
			error = result.error;
		} else {
			failure = "toggle";
		}
		publish();
	}

	function refresh(): Promise<void> {
		return read();
	}

	function setRow(
		list: SearchRow[],
		taskId: string,
		change: Partial<SearchRow>,
	): SearchRow[] {
		return list.map((row) =>
			row.task.id === taskId ? { ...row, ...change } : row,
		);
	}

	function findRow(current: Data, taskId: string): SearchRow | undefined {
		return (
			current.open.find((row) => row.task.id === taskId) ??
			current.completed.find((row) => row.task.id === taskId)
		);
	}

	function shift(current: Data, completed: boolean): Data {
		const step = completed ? 1 : -1;
		return {
			...current,
			openCount: Math.max(0, current.openCount - step),
			completedCount: Math.max(0, current.completedCount + step),
		};
	}

	async function toggle(taskId: string, completed: boolean): Promise<void> {
		if (disposed || terminal || data === null) return;
		const row = findRow(data, taskId);
		if (row === undefined || row.pending || row.checked === completed) return;
		const startedIn = epoch;
		const before = row.checked;
		const moved = shift(data, completed);
		data = {
			...moved,
			open: setRow(moved.open, taskId, { checked: completed, pending: true }),
			completed: setRow(moved.completed, taskId, {
				checked: completed,
				pending: true,
			}),
		};
		writes.set(taskId, completed);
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
		writes.delete(taskId);
		if (data === null) return;
		if (result.ok) {
			data = {
				...data,
				open: setRow(data.open, taskId, { pending: false }),
				completed: setRow(data.completed, taskId, { pending: false }),
			};
			failure = null;
		} else {
			const restored = shift(data, before);
			data = {
				...restored,
				open: setRow(restored.open, taskId, {
					checked: before,
					pending: false,
				}),
				completed: setRow(restored.completed, taskId, {
					checked: before,
					pending: false,
				}),
			};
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
			writes.clear();
			listeners.clear();
		},
	};
}
