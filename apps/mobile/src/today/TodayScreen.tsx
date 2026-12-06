import type { TasksBridge } from "@waw/api-contract/connect";
import type { TodaySnapshot } from "@waw/api-contract/today";
import { useEffect, useMemo, useRef, useState } from "react";
import { TodayView } from "./TodayView";
import { useToday } from "./useToday";

/** What the dev deep links do on the screen, each on the state at call time. */
export type TodayActions = {
	completeFirst(): void;
	showCompleted(): void;
	reopenFirstCompleted(): void;
	refresh(): void;
	/** Opens the first open task, overdue first; false without detail or a row. */
	openFirst(): boolean;
};

export type TodayScreenProps = {
	tasks: TasksBridge;
	/** The flow's recheck; resolves when it is over (also when it was skipped). */
	onUnauthorized(): Promise<void>;
	/** Filled while mounted, null after unmount; for the dev actions. */
	actions?: { current: TodayActions | null };
	/** Given with the capability task-detail. */
	detail?: { completionDate(): string; onOpen(id: string): void };
	/** Given with the capability projects: a row shows its project. */
	projectMarkers?: boolean;
	/** Given with the capability upcoming: the all-done card offers Plan the week. */
	onPlanWeek?: () => void;
};

// The view shows this one as "Something went wrong" with Retry.
const RECHECKED: TodaySnapshot = { status: "error", error: "invalid-response" };

export function TodayScreen({
	tasks,
	onUnauthorized,
	actions,
	detail,
	projectMarkers,
	onPlanWeek,
}: TodayScreenProps): React.JSX.Element {
	const completionDate = detail?.completionDate;
	const options = useMemo(
		() => (completionDate ? { completionDate } : {}),
		[completionDate],
	);
	const { snapshot, current, refresh, toggle } = useToday(tasks, options);
	const detailRef = useRef(detail);
	detailRef.current = detail;
	const [showCompleted, setShowCompleted] = useState(false);
	// Set with the state: an action can follow another before a render.
	const showCompletedRef = useRef(false);
	const setShown = (show: boolean) => {
		showCompletedRef.current = show;
		setShowCompleted(show);
	};
	// The unauthorized snapshot whose recheck ended with this screen still here.
	const [stale, setStale] = useState<TodaySnapshot | null>(null);
	const staleRef = useRef<TodaySnapshot | null>(null);
	const latest = useRef(onUnauthorized);
	latest.current = onUnauthorized;
	const reported = useRef<{
		snapshot: TodaySnapshot;
		recheck: Promise<void>;
	} | null>(null);

	// One recheck per unauthorized snapshot: every new 401 is a new object, so a
	// Retry that fails again reports again. An effect that runs twice for one
	// snapshot waits for the same recheck.
	useEffect(() => {
		if (snapshot.status !== "error" || snapshot.error !== "unauthorized") {
			return;
		}
		if (reported.current?.snapshot !== snapshot) {
			reported.current = { snapshot, recheck: latest.current() };
		}
		let live = true;
		void reported.current.recheck.then(() => {
			if (!live) return;
			staleRef.current = snapshot;
			setStale(snapshot);
		});
		return () => {
			live = false;
		};
	}, [snapshot]);

	useEffect(() => {
		if (actions === undefined) return;
		/** The model on screen right now; null unless the lists are shown. */
		const model = () => {
			const now = current();
			const view = staleRef.current === now ? RECHECKED : now;
			return view.status === "ready" ? view.model : null;
		};
		actions.current = {
			completeFirst() {
				const groups = model()?.groups;
				const task = groups?.overdue.tasks[0] ?? groups?.today.tasks[0];
				if (task !== undefined) toggle(task.id, true);
			},
			showCompleted() {
				const shown = model();
				if (shown !== null && shown.completedLabel !== null) setShown(true);
			},
			reopenFirstCompleted() {
				if (!showCompletedRef.current) return;
				const task = model()?.groups.completed.tasks[0];
				if (task !== undefined) toggle(task.id, false);
			},
			refresh,
			openFirst() {
				const groups = model()?.groups;
				const task = groups?.overdue.tasks[0] ?? groups?.today.tasks[0];
				if (detailRef.current === undefined || task === undefined) return false;
				detailRef.current.onOpen(task.id);
				return true;
			},
		};
		return () => {
			actions.current = null;
		};
	});

	return (
		<TodayView
			snapshot={stale === snapshot ? RECHECKED : snapshot}
			showCompleted={showCompleted}
			onShowCompleted={setShown}
			onToggle={toggle}
			onRetry={refresh}
			{...(detail ? { onOpen: detail.onOpen } : {})}
			{...(projectMarkers !== undefined ? { projectMarkers } : {})}
			{...(onPlanWeek ? { onPlanWeek } : {})}
		/>
	);
}
