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
}: UpcomingScreenProps): React.JSX.Element {
	const [store, setStore] = useState<UpcomingStore | null>(null);
	const [initial] = useState(loadingSnapshot);
	const [openId, setOpenId] = useState<string | null>(null);
	const latest = useRef(onUnauthorized);
	latest.current = onUnauthorized;

	// Created here: StrictMode runs the effect twice, and dispose() is permanent.
	useEffect(() => {
		const created = createUpcomingStore(
			{
				week: (query) => upcoming.week(query),
				setCompleted: (id, completed, date) =>
					tasks.setCompleted(id, completed, date),
			},
			clock,
			{ onUnauthorized: () => void latest.current() },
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
	}, [upcoming, tasks]);

	const subscribe = useCallback(
		(listener: () => void) => (store ? store.subscribe(listener) : () => {}),
		[store],
	);
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store?.getSnapshot() ?? initial,
	);

	const view = (
		<UpcomingView
			snapshot={snapshot}
			narrow={narrow}
			openId={openId}
			onToggle={(id, completed) => void store?.toggle(id, completed)}
			onOpen={setOpenId}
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
