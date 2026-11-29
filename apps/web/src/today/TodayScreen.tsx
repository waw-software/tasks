import type { TasksBridge } from "@waw/api-contract/connect";
import type { TodaySnapshot } from "@waw/api-contract/today";
import { useEffect, useRef, useState } from "react";
import { TodayView } from "./TodayView.tsx";
import { useToday } from "./useToday.ts";

export type TodayScreenProps = {
	tasks: TasksBridge;
	/** The flow's recheck; resolves when it is over (also when it was skipped). */
	onUnauthorized(): Promise<void>;
};

// The view shows this one as "Something went wrong" with Retry.
const RECHECKED: TodaySnapshot = { status: "error", error: "invalid-response" };

export function TodayScreen({
	tasks,
	onUnauthorized,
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
		<TodayView
			snapshot={stale === snapshot ? RECHECKED : snapshot}
			showCompleted={showCompleted}
			onShowCompleted={setShowCompleted}
			onToggle={toggle}
			onRetry={refresh}
		/>
	);
}
