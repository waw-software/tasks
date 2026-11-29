// The Today screen's state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult, TasksBridge } from "./connect.js";
import type { TodayData } from "./today-client.js";
import {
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
	/** Never rejects. */
	refresh(): Promise<void>;
	/** Does nothing yet. */
	toggle(id: string, completed: boolean): Promise<void>;
	/** For focus or foreground: reads when the local date changed. */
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

export function createTodayStore(
	port: TasksBridge,
	clock: TodayClock,
): TodayStore {
	let base: TodayData | null = null; // the last successful read
	let failure: ConnectError | null = null; // only without a base
	let toggleFailed = false;
	let justMoved: string | null = null;
	let readSeq = 0; // a read that is not the latest is dropped
	let epoch = 0; // results from before "unauthorized" or dispose are dropped
	let cancelTimer: (() => void) | null = null;
	let disposed = false;
	const listeners = new Set<() => void>();
	let snapshot: TodaySnapshot = { status: "loading" };

	/** The data shown. */
	function display(): TodayData | null {
		return base;
	}

	function currentSnapshot(): TodaySnapshot {
		const data = display();
		if (data !== null) {
			return {
				status: "ready",
				data,
				model: todayModel(data),
				pending: new Set(),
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
		stopTimer();
		publish();
	}

	async function refresh(): Promise<void> {
		if (disposed) return;
		readSeq += 1;
		const seq = readSeq;
		const startedIn = epoch;
		if (base === null) {
			failure = null;
			publish();
		}
		const result = await settle(() => {
			const tz = clock.timeZone();
			return port.today({ date: localToday(clock.now(), tz), tz });
		});
		if (disposed || startedIn !== epoch || seq !== readSeq) return;
		if (result.ok) {
			base = result.value;
			failure = null;
			toggleFailed = false;
			justMoved = null;
			// Armed first: a listener may dispose the store, which cancels the timer.
			armTimer(base.date);
			publish();
		} else if (result.error === "unauthorized") {
			dropAll();
		} else {
			if (base === null) {
				failure = result.error;
			} else {
				toggleFailed = true;
			}
			publish();
		}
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
		toggle: () => Promise.resolve(),
		onResume() {
			if (disposed || base === null) return;
			if (localToday(clock.now(), clock.timeZone()) !== base.date) {
				void refresh();
			}
		},
		dispose() {
			disposed = true;
			epoch += 1;
			stopTimer();
			listeners.clear();
		},
	};
}
