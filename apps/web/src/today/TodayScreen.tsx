import type { QuickAddTasks, TasksBridge } from "@waw/api-contract/connect";
import { localToday, type TodaySnapshot } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { QuickAddDialog } from "../quick-add/QuickAddDialog.tsx";
import {
	type QuickAddRequests,
	useQuickAdd,
} from "../quick-add/useQuickAdd.ts";
import { TodayView } from "./TodayView.tsx";
import { useToday } from "./useToday.ts";

export type TodayScreenProps = {
	tasks: TasksBridge | QuickAddTasks;
	/** The flow's recheck; resolves when it is over (also when it was skipped). */
	onUnauthorized(): Promise<void>;
	/** With it and a bridge that has the quick-add calls, the screen hosts the dialog. */
	quickAdd?: {
		hasCapability(name: string): boolean;
		requests: QuickAddRequests;
		shortcutHint?: boolean;
	};
};

export function hasQuickAdd(
	tasks: TasksBridge | QuickAddTasks,
): tasks is QuickAddTasks {
	const candidate = tasks as Partial<QuickAddTasks>;
	return (
		typeof candidate.parse === "function" &&
		typeof candidate.cancelParse === "function" &&
		typeof candidate.create === "function"
	);
}

type QuickAddHostProps = {
	tasks: QuickAddTasks;
	hasCapability(name: string): boolean;
	requests: QuickAddRequests;
	shortcutHint?: boolean;
	onAdded(): void;
	onUnauthorized(): Promise<void>;
};

function QuickAddHost({
	tasks,
	hasCapability,
	requests,
	shortcutHint,
	onAdded,
	onUnauthorized,
}: QuickAddHostProps): React.JSX.Element {
	const quickAdd = useQuickAdd({
		...(shortcutHint === undefined ? {} : { shortcutHint }),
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
}: TodayScreenProps): React.JSX.Element {
	const { snapshot, refresh, toggle } = useToday(tasks);
	const [showCompleted, setShowCompleted] = useState(false);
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

	return (
		<>
			{quickAdd !== undefined && hasQuickAdd(tasks) ? (
				<QuickAddHost
					tasks={tasks}
					hasCapability={quickAdd.hasCapability}
					requests={quickAdd.requests}
					{...(quickAdd.shortcutHint === undefined
						? {}
						: { shortcutHint: quickAdd.shortcutHint })}
					onAdded={refresh}
					onUnauthorized={onUnauthorized}
				/>
			) : null}
			<TodayView
				snapshot={stale === snapshot ? RECHECKED : snapshot}
				showCompleted={showCompleted}
				onShowCompleted={setShowCompleted}
				onToggle={toggle}
				onRetry={refresh}
			/>
		</>
	);
}
