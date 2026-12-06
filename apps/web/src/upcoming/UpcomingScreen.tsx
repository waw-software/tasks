import type {
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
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
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { UpcomingView } from "./UpcomingView.tsx";

export type UpcomingScreenProps = {
	upcoming: UpcomingBridge;
	tasks: TasksBridge;
	narrow: boolean;
	/** The flow's recheck; resolves when it is over. */
	onUnauthorized(): Promise<void>;
	/** With it, a card opens the task detail as an overlay. */
	detail?: { bridge: TaskDetailBridge; today(): string };
	/** The column's "Add task": opens quick add with that day. */
	onAddToDay?: (date: string) => void;
	/** The narrow strip's pressed day: the day the add button uses. */
	onPressedDay?: (date: string) => void;
	/** A change of the number re-reads the week shown, in place: the page and the open task stay. */
	refreshSignal?: number;
};

const clock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

function loadingSnapshot(): UpcomingSnapshot {
	const today = localToday(clock.now(), clock.timeZone());
	return { status: "loading", page: weekPage(firstMonday(today), today) };
}

export function UpcomingScreen({
	upcoming,
	tasks,
	narrow,
	onUnauthorized,
	detail,
	onAddToDay,
	onPressedDay,
	refreshSignal,
}: UpcomingScreenProps): React.JSX.Element {
	const detailBridge = detail?.bridge;
	const [store, setStore] = useState<UpcomingStore | null>(null);
	const [initial] = useState(loadingSnapshot);
	const [openId, setOpenId] = useState<string | null>(null);
	// The unauthorized snapshot whose recheck ended with this screen still here.
	const [stale, setStale] = useState<UpcomingSnapshot | null>(null);
	const latest = useRef(onUnauthorized);
	latest.current = onUnauthorized;
	const reported = useRef<{
		snapshot: UpcomingSnapshot;
		recheck: Promise<void>;
	} | null>(null);

	// Created here: StrictMode runs the effect twice, and dispose() is permanent.
	useEffect(() => {
		const created = createUpcomingStore(
			{
				week: (query) => upcoming.week(query),
				setCompleted: (id, completed, date) =>
					tasks.setCompleted(id, completed, date),
				...(detailBridge
					? {
							reschedule: async (id: string, dueDate: string, day: string) => {
								const result = await detailBridge.update(id, { dueDate }, day);
								return result.ok
									? {
											ok: true as const,
											value: { dueDate: result.value.dueDate },
										}
									: result;
							},
						}
					: {}),
			},
			clock,
		);
		setStore(created);
		void created.refresh();
		const onResume = () => created.onResume();
		const onVisible = () => {
			if (document.visibilityState === "visible") created.onResume();
		};
		window.addEventListener("focus", onResume);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.removeEventListener("focus", onResume);
			document.removeEventListener("visibilitychange", onVisible);
			created.dispose();
		};
	}, [upcoming, tasks, detailBridge]);

	const seenSignal = useRef(refreshSignal);
	useEffect(() => {
		if (seenSignal.current === refreshSignal) return;
		seenSignal.current = refreshSignal;
		void store?.refresh();
	}, [refreshSignal, store]);

	const subscribe = useCallback(
		(listener: () => void) => (store ? store.subscribe(listener) : () => {}),
		[store],
	);
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store?.getSnapshot() ?? initial,
	);

	// One recheck per unauthorized snapshot: every new 401 is a new object, so a Retry that
	// fails again reports again. When the recheck ends with this screen still here, the
	// view shows the error with Retry instead of Loading.
	useEffect(() => {
		if (snapshot.status !== "error" || snapshot.error !== "unauthorized") {
			return;
		}
		if (reported.current?.snapshot !== snapshot) {
			reported.current = { snapshot, recheck: latest.current() };
		}
		let live = true;
		void reported.current.recheck.then(() => {
			if (live) setStale(snapshot);
		});
		return () => {
			live = false;
		};
	}, [snapshot]);

	const view = (
		<UpcomingView
			snapshot={
				stale === snapshot && snapshot.status === "error"
					? { ...snapshot, error: "invalid-response" }
					: snapshot
			}
			narrow={narrow}
			openId={openId}
			onToggle={(id, completed) => void store?.toggle(id, completed)}
			onOpen={setOpenId}
			{...(detail
				? { onMove: (id: string, date: string) => void store?.move(id, date) }
				: {})}
			{...(onAddToDay ? { onAddToDay } : {})}
			{...(onPressedDay ? { onPressedDay } : {})}
			onRetry={() => void store?.refresh()}
			onPage={(to) => {
				if (to === "previous") store?.previousWeek();
				else if (to === "next") store?.nextWeek();
				else store?.thisWeek();
			}}
		/>
	);

	if (!detail) return view;
	return (
		<TaskDetailHost
			bridge={detail.bridge}
			id={openId}
			today={detail.today}
			list={view}
			overlayFrom={Number.POSITIVE_INFINITY}
			onClose={() => setOpenId(null)}
			onChanged={() => void store?.refresh()}
			onUnauthorized={onUnauthorized}
		/>
	);
}
