import type { TasksBridge } from "@waw/api-contract/connect";
import {
	createTodayStore,
	type TodayClock,
	type TodaySnapshot,
	type TodayStore,
} from "@waw/api-contract/today";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const clock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

const LOADING: TodaySnapshot = { status: "loading" };

export function useToday(
	tasks: TasksBridge,
	options?: { completionDate?: () => string },
): {
	snapshot: TodaySnapshot;
	refresh(): void;
	toggle(id: string, completed: boolean): void;
} {
	const [store, setStore] = useState<TodayStore | null>(null);
	const completionDate = options?.completionDate;

	// Created here: StrictMode runs the effect twice, and dispose() is permanent.
	useEffect(() => {
		const created = createTodayStore(
			tasks,
			clock,
			completionDate ? { completionDate } : {},
		);
		setStore(created);
		void created.refresh();
		const onFocus = () => created.onResume();
		window.addEventListener("focus", onFocus);
		return () => {
			window.removeEventListener("focus", onFocus);
			created.dispose();
		};
	}, [tasks, completionDate]);

	const subscribe = useCallback(
		(listener: () => void) => (store ? store.subscribe(listener) : () => {}),
		[store],
	);
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store?.getSnapshot() ?? LOADING,
	);
	const refresh = useCallback(() => void store?.refresh(), [store]);
	const toggle = useCallback(
		(id: string, completed: boolean) => void store?.toggle(id, completed),
		[store],
	);
	return { snapshot, refresh, toggle };
}
