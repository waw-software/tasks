// Stub for the tests of P4 (a plain reader); replaced by the implementation.

import type { ConnectError, ConnectResult } from "./connect.js";
import type { TaskView } from "./today-client.js";
import { localToday } from "./today-model.js";
import type { TodayClock } from "./today-store.js";
import type { UpcomingView } from "./upcoming-client.js";
import {
	firstMonday,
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
	getSnapshot(): UpcomingSnapshot;
	refresh(): Promise<void>;
	showWeek(monday: string): void;
	thisWeek(): void;
	previousWeek(): void;
	nextWeek(): void;
	toggle(id: string, completed: boolean): Promise<void>;
	move(id: string, toDate: string): Promise<void>;
	onResume(): void;
	dispose(): void;
};

export function createUpcomingStore(
	port: UpcomingPort,
	clock: TodayClock,
	_options?: UpcomingStoreOptions,
): UpcomingStore {
	const today = localToday(clock.now(), clock.timeZone());
	const page = weekPage(firstMonday(today), today);
	let snapshot: UpcomingSnapshot = { status: "loading", page };
	const listeners = new Set<() => void>();
	function publish(next: UpcomingSnapshot): void {
		snapshot = next;
		for (const listener of [...listeners]) listener();
	}
	async function refresh(): Promise<void> {
		if (page.query === null) return;
		let result: ConnectResult<UpcomingView>;
		try {
			result = await port.week(page.query);
		} catch {
			result = { ok: false, error: "unreachable" };
		}
		if (!result.ok) {
			publish({ status: "error", page, error: result.error });
			return;
		}
		const reply = result.value;
		publish({
			status: "ready",
			page,
			days: page.days.map((day) => {
				const listed = reply.days.find((entry) => entry.date === day.date);
				return {
					day,
					rows: (listed?.tasks ?? []).map((task) => ({
						task,
						checked: false,
						pending: false,
					})),
					count: listed?.count ?? 0,
					more: 0,
				};
			}),
			openCount: 0,
			failure: null,
			notice: null,
		});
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
		showWeek: () => {},
		thisWeek: () => {},
		previousWeek: () => {},
		nextWeek: () => {},
		toggle: () => Promise.resolve(),
		move: () => Promise.resolve(),
		onResume: () => {},
		dispose: () => {},
	};
}
