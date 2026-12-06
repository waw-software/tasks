import type {
	FiltersBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	createFilterViewStore,
	type FilterView as FilterData,
	type FilterViewStore,
	type TodayClock,
} from "@waw/api-contract/today";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { FilterView } from "./FilterView.tsx";

export type FilterScreenProps = {
	id: string;
	filters: FiltersBridge;
	tasks: Pick<TasksBridge, "setCompleted">;
	narrow: boolean;
	today(): string;
	timeZone?: string;
	clock?: TodayClock;
	/** With it, a row opens the task detail as an overlay. */
	detail?: { bridge: TaskDetailBridge; today(): string };
	onEdit(filter: FilterData): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	onBack?: () => void;
};

const browserClock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

const loading = { status: "loading" } as const;

export function FilterScreen(p: FilterScreenProps): React.JSX.Element {
	const { id, filters, tasks, clock, onUnauthorized } = p;
	const [store, setStore] = useState<FilterViewStore | null>(null);
	const [openId, setOpenId] = useState<string | null>(null);
	const [showCompleted, setShowCompleted] = useState(false);

	// Created in the effect: StrictMode runs it twice, and dispose() is permanent.
	useEffect(() => {
		const created = createFilterViewStore(
			{
				tasks: (filterId, date) => filters.tasks(filterId, date),
				setCompleted: (taskId, completed, date) =>
					tasks.setCompleted(taskId, completed, date),
			},
			clock ?? browserClock,
			id,
			{ onUnauthorized: () => void onUnauthorized() },
		);
		setStore(created);
		setOpenId(null);
		setShowCompleted(false);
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
	}, [id, filters, tasks, clock, onUnauthorized]);

	const subscribe = useCallback(
		(listener: () => void) => (store ? store.subscribe(listener) : () => {}),
		[store],
	);
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store?.getSnapshot() ?? loading,
	);

	const view = (
		<FilterView
			snapshot={snapshot}
			narrow={p.narrow}
			today={p.today()}
			timeZone={p.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
			showCompleted={showCompleted}
			onShowCompleted={setShowCompleted}
			onToggle={(taskId, completed) => {
				if (store === null) return;
				void store.toggle(taskId, completed).then(() => p.onChanged());
			}}
			onOpen={setOpenId}
			onEdit={() => {
				if (snapshot.status === "ready") p.onEdit(snapshot.filter);
			}}
			onRetry={() => void store?.refresh()}
			openId={openId}
			{...(p.onBack ? { onBack: p.onBack } : {})}
		/>
	);

	if (!p.detail) return view;
	return (
		<TaskDetailHost
			bridge={p.detail.bridge}
			id={openId}
			today={p.detail.today}
			list={view}
			overlayFrom={Number.POSITIVE_INFINITY}
			onClose={() => setOpenId(null)}
			onChanged={() => void store?.refresh()}
			onUnauthorized={onUnauthorized}
		/>
	);
}
