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
import { UpcomingView } from "./UpcomingView";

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
}: UpcomingScreenProps): React.JSX.Element {
	const [store, setStore] = useState<UpcomingStore | null>(null);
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
			{...(detail ? { onOpen: detail.onOpen } : {})}
			{...(projectMarkers !== undefined ? { projectMarkers } : {})}
		/>
	);
}
