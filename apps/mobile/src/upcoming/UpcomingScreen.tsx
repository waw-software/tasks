import type { TasksBridge, UpcomingBridge } from "@waw/api-contract/connect";
import {
	createUpcomingStore,
	firstMonday,
	localToday,
	type TodayClock,
	type UpcomingSnapshot,
	type UpcomingStore,
	weekPage,
} from "@waw/api-contract/today";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import { UpcomingView, type UpcomingViewActions } from "./UpcomingView";

export type UpcomingScreenProps = {
	upcoming: UpcomingBridge;
	tasks: TasksBridge;
	/** The flow's recheck; resolves when it is over (also when it was skipped). */
	onUnauthorized(): Promise<void>;
	/** Given with the capability task-detail. */
	detail?: { completionDate(): string; onOpen(id: string): void };
	/** Given with the capability projects: a row shows its project. */
	projectMarkers?: boolean;
	/** Bumped by a write elsewhere (a detail change): the week is read again. */
	changes?: number;
	/** Written with the pressed day while mounted, null after: quick add's default day. */
	pressedDay?: { current: string | null };
	/** Filled while mounted, null after unmount; for the dev actions. */
	actions?: { current: UpcomingActions | null };
};

/** What the dev deep links do on the screen; false = nothing to act on. */
export type UpcomingActions = {
	thisWeek(): boolean;
	nextWeek(): boolean;
	/** Presses the nth day (1..7) of the strip. */
	press(n: number): boolean;
	/** Completes the first open task of the week. */
	completeFirst(): boolean;
	/** Opens the first task of the week; false without task detail or a task. */
	openFirst(): boolean;
};

const clock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

/** What shows before the store exists: the first page, loading. */
function firstPage(): UpcomingSnapshot {
	const today = localToday(clock.now(), clock.timeZone());
	return { status: "loading", page: weekPage(firstMonday(today), today) };
}

export function UpcomingScreen({
	upcoming,
	tasks,
	onUnauthorized,
	detail,
	projectMarkers,
	changes = 0,
	pressedDay,
	actions,
}: UpcomingScreenProps): React.JSX.Element {
	const [store, setStore] = useState<UpcomingStore | null>(null);
	const viewActions = useRef<UpcomingViewActions | null>(null);
	const initial = useMemo(firstPage, []);
	const latest = useRef(onUnauthorized);
	latest.current = onUnauthorized;
	const recheck = useRef<Promise<void> | null>(null);

	// Created here: StrictMode runs the effect twice, and dispose() is permanent.
	useEffect(() => {
		const created = createUpcomingStore(
			{ week: upcoming.week, setCompleted: tasks.setCompleted },
			clock,
			{
				onUnauthorized: () => {
					recheck.current = latest.current();
				},
			},
		);
		setStore(created);
		void created.refresh();
		const subscription = AppState.addEventListener("change", (state) => {
			if (state === "active") created.onResume();
		});
		return () => {
			subscription.remove();
			created.dispose();
		};
	}, [upcoming, tasks]);

	// The screen reads when it mounts: only a later change reads again.
	const seenChanges = useRef(changes);
	useEffect(() => {
		if (seenChanges.current === changes) return;
		seenChanges.current = changes;
		void store?.refresh();
	}, [changes, store]);

	useEffect(() => {
		if (actions === undefined) return;
		actions.current = {
			thisWeek() {
				if (store === null) return false;
				store.thisWeek();
				return true;
			},
			nextWeek() {
				if (store === null || store.getSnapshot().page.next === null) {
					return false;
				}
				store.nextWeek();
				return true;
			},
			press: (n) => viewActions.current?.press(n) ?? false,
			completeFirst() {
				const now = store?.getSnapshot();
				if (store === null || now?.status !== "ready") return false;
				for (const entry of now.days) {
					const row = entry.rows.find((r) => !r.checked);
					if (row !== undefined) {
						void store.toggle(row.task.id, true);
						return true;
					}
				}
				return false;
			},
			openFirst() {
				const now = store?.getSnapshot();
				if (detail === undefined || now?.status !== "ready") return false;
				for (const entry of now.days) {
					const row = entry.rows[0];
					if (row !== undefined) {
						detail.onOpen(row.task.id);
						return true;
					}
				}
				return false;
			},
		};
		return () => {
			actions.current = null;
		};
	}, [actions, store, detail]);

	useEffect(
		() => () => {
			if (pressedDay) pressedDay.current = null;
		},
		[pressedDay],
	);

	const subscribe = useCallback(
		(listener: () => void) => (store ? store.subscribe(listener) : () => {}),
		[store],
	);
	const current = useCallback(
		() => store?.getSnapshot() ?? initial,
		[store, initial],
	);
	const snapshot = useSyncExternalStore(subscribe, current);

	// The unauthorized snapshot whose recheck ended with this screen still here: the view
	// shows it as "Something went wrong" with Retry.
	const [stale, setStale] = useState<UpcomingSnapshot | null>(null);
	useEffect(() => {
		if (snapshot.status !== "error" || snapshot.error !== "unauthorized") {
			return;
		}
		// The store called onUnauthorized once for this snapshot, before it published it.
		let live = true;
		void (recheck.current ?? Promise.resolve()).then(() => {
			if (live) setStale(snapshot);
		});
		return () => {
			live = false;
		};
	}, [snapshot]);

	const shown: UpcomingSnapshot =
		stale === snapshot && snapshot.status === "error"
			? { status: "error", page: snapshot.page, error: "invalid-response" }
			: snapshot;

	return (
		<UpcomingView
			snapshot={shown}
			onToggle={(id, completed) => void store?.toggle(id, completed)}
			onRetry={() => void store?.refresh()}
			onPreviousWeek={() => store?.previousWeek()}
			onNextWeek={() => store?.nextWeek()}
			actions={viewActions}
			onPressedChange={(date) => {
				if (pressedDay) pressedDay.current = date;
			}}
			{...(detail ? { onOpen: detail.onOpen } : {})}
			{...(projectMarkers !== undefined ? { projectMarkers } : {})}
		/>
	);
}
