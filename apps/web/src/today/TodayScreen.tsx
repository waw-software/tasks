import type {
	ConnectResult,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	localToday,
	type ProjectListView,
	type SectionsPort,
	type TodaySnapshot,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MoveChoice } from "../projects/MovePicker.tsx";
import { QuickAddDialog } from "../quick-add/QuickAddDialog.tsx";
import {
	type QuickAddProjects,
	type QuickAddRequests,
	useQuickAdd,
} from "../quick-add/useQuickAdd.ts";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { TodayView } from "./TodayView.tsx";
import { useToday } from "./useToday.ts";

export type TodayMove = {
	list(): ProjectListView | null;
	sections: SectionsPort;
	onMove(taskId: string, to: MoveChoice): Promise<ConnectResult<unknown>>;
};

export type TodayScreenProps = {
	tasks: TasksBridge;
	/** The flow's recheck; resolves when it is over (also when it was skipped). */
	onUnauthorized(): Promise<void>;
	/** With it, the screen hosts the dialog. */
	quickAdd?: {
		hasCapability(name: string): boolean;
		requests: QuickAddRequests;
		shortcutHint?: boolean;
		projects?: QuickAddProjects;
	};
	/** With it, a row opens the task detail. */
	detail?: { bridge: TaskDetailBridge; today(): string };
	/** With it, the detail shows the breadcrumb and the Move item. */
	move?: TodayMove;
	/** Rows show their project; only the app shell, which lists projects, sets it. */
	projectMarkers?: boolean;
	/** With it, the all-done card offers Plan the week. */
	onPlanWeek?: () => void;
	/** With it, the header shows a Search field. */
	onSearch?: (text: string) => void;
};

export type QuickAddHostProps = {
	tasks: TasksBridge;
	hasCapability(name: string): boolean;
	requests: QuickAddRequests;
	shortcutHint?: boolean;
	detail?: TaskDetailBridge;
	projects?: QuickAddProjects;
	/** The day quick add gives a task that has no date of its own; read when the dialog opens. */
	defaultDueDate?: () => string | null;
	onAdded(): void;
	onUnauthorized(): Promise<void>;
};

export function QuickAddHost({
	tasks,
	hasCapability,
	requests,
	shortcutHint,
	detail,
	projects,
	defaultDueDate,
	onAdded,
	onUnauthorized,
}: QuickAddHostProps): React.JSX.Element {
	const quickAdd = useQuickAdd({
		...(defaultDueDate === undefined ? {} : { dueDates: { defaultDueDate } }),
		...(shortcutHint === undefined ? {} : { shortcutHint }),
		...(detail === undefined ? {} : { detail }),
		...(projects === undefined ? {} : { projects }),
		tasks,
		hasCapability,
		today: () =>
			localToday(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone),
		onAdded,
		onUnauthorized,
	});
	const show = useRef(quickAdd.show);
	show.current = quickAdd.show;
	useEffect(() => requests.subscribe(() => show.current()), [requests]);
	return (
		<>
			<QuickAddDialog quickAdd={quickAdd} />
			{quickAdd.added !== null ? (
				<p
					role="status"
					style={{
						margin: 0,
						fontSize: theme.type.meta,
						color: theme.color.muted,
					}}
				>
					{quickAdd.added}
				</p>
			) : null}
		</>
	);
}

// The view shows this one as "Something went wrong" with Retry.
const RECHECKED: TodaySnapshot = { status: "error", error: "invalid-response" };

export function TodayScreen({
	tasks,
	onUnauthorized,
	quickAdd,
	detail,
	move,
	projectMarkers,
	onPlanWeek,
	onSearch,
}: TodayScreenProps): React.JSX.Element {
	const detailToday = detail?.today;
	const todayOptions = useMemo(
		() => (detailToday ? { completionDate: detailToday } : undefined),
		[detailToday],
	);
	const { snapshot, refresh, toggle } = useToday(tasks, todayOptions);
	const [showCompleted, setShowCompleted] = useState(false);
	const [openId, setOpenId] = useState<string | null>(null);
	// The unauthorized snapshot whose recheck ended with this screen still here.
	const [stale, setStale] = useState<TodaySnapshot | null>(null);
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
			if (live) setStale(snapshot);
		});
		return () => {
			live = false;
		};
	}, [snapshot]);

	const todayView = (
		<TodayView
			snapshot={stale === snapshot ? RECHECKED : snapshot}
			showCompleted={showCompleted}
			onShowCompleted={setShowCompleted}
			onToggle={toggle}
			onRetry={refresh}
			{...(projectMarkers ? { projectMarkers } : {})}
			{...(onPlanWeek ? { onPlanWeek } : {})}
			{...(onSearch ? { onSearch } : {})}
			{...(detail ? { onOpen: setOpenId, openId } : {})}
		/>
	);

	return (
		<>
			{quickAdd !== undefined ? (
				<QuickAddHost
					tasks={tasks}
					hasCapability={quickAdd.hasCapability}
					requests={quickAdd.requests}
					{...(quickAdd.shortcutHint === undefined
						? {}
						: { shortcutHint: quickAdd.shortcutHint })}
					{...(quickAdd.projects === undefined
						? {}
						: { projects: quickAdd.projects })}
					{...(detail ? { detail: detail.bridge } : {})}
					onAdded={refresh}
					onUnauthorized={onUnauthorized}
				/>
			) : null}
			{detail ? (
				<TaskDetailHost
					bridge={detail.bridge}
					id={openId}
					today={detail.today}
					list={todayView}
					onClose={() => setOpenId(null)}
					onChanged={refresh}
					onUnauthorized={onUnauthorized}
					{...(move && openId !== null
						? {
								move: {
									list: move.list,
									sections: move.sections,
									onMove: (to: MoveChoice) => move.onMove(openId, to),
								},
							}
						: {})}
				/>
			) : (
				todayView
			)}
		</>
	);
}
