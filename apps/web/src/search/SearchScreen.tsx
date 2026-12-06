import type { TaskDetailBridge } from "@waw/api-contract/connect";
import {
	type ChipKind,
	DUE_CHOICES,
	type DueChoice,
	type LabelCountView,
	PRIORITY_CHOICES,
	type PriorityChoice,
	type ProjectListView,
	type SearchDraft,
	type SearchStore,
} from "@waw/api-contract/today";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { SearchView } from "./SearchView.tsx";

export type SearchScreenProps = {
	store: SearchStore;
	narrow: boolean;
	list: ProjectListView | null;
	labels: LabelCountView[];
	today(): string;
	timeZone?: string;
	/** With it, a row opens the task detail as an overlay. */
	detail?: { bridge: TaskDetailBridge; today(): string };
	onUnauthorized(): Promise<void>;
	/** Retry after a 401: the shell makes a new store with this draft. */
	onReset(draft: SearchDraft): void;
	onSaveAsFilter?: () => void;
	focusSignal?: number;
	initialPicker?: ChipKind;
};

function condition(
	store: SearchStore,
	kind: ChipKind,
	value: string | null,
): void {
	if (value === null) {
		store.setCondition(kind, null);
	} else if (kind === "priority") {
		store.setCondition(
			kind,
			(PRIORITY_CHOICES as readonly string[]).includes(value)
				? (value as PriorityChoice)
				: null,
		);
	} else if (kind === "due") {
		store.setCondition(
			kind,
			(DUE_CHOICES as readonly string[]).includes(value)
				? (value as DueChoice)
				: null,
		);
	} else {
		store.setCondition(kind, value);
	}
}

export function SearchScreen(p: SearchScreenProps): React.JSX.Element {
	const { store, onUnauthorized } = p;
	const [openId, setOpenId] = useState<string | null>(null);
	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

	// The store outlives the screen: coming back re-reads an active search, so a task changed
	// elsewhere meanwhile is not shown as it was. An idle draft sends nothing.
	useEffect(() => {
		const current = store.getSnapshot();
		if (current.status !== "idle" && current.status !== "loading") {
			void store.refresh();
		}
	}, [store]);

	useEffect(() => {
		const onResume = () => store.onResume();
		const onVisible = () => {
			if (document.visibilityState === "visible") store.onResume();
		};
		window.addEventListener("focus", onResume);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.removeEventListener("focus", onResume);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [store]);

	// The store reports a 401 itself (its onUnauthorized option); Retry then makes a new store.
	const onRetry = useCallback(() => {
		const current = store.getSnapshot();
		if (current.status === "error" && current.error === "unauthorized") {
			p.onReset(current.draft);
		} else {
			void store.refresh();
		}
	}, [store, p.onReset]);

	const view = (
		<SearchView
			snapshot={snapshot}
			narrow={p.narrow}
			list={p.list}
			labels={p.labels}
			today={p.today()}
			timeZone={p.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
			onText={(text) => store.setText(text)}
			onCondition={(kind, value) => condition(store, kind, value)}
			onToggle={(id, completed) => void store.toggle(id, completed)}
			onOpen={setOpenId}
			onRetry={onRetry}
			openId={openId}
			{...(p.onSaveAsFilter ? { onSaveAsFilter: p.onSaveAsFilter } : {})}
			{...(p.focusSignal !== undefined ? { focusSignal: p.focusSignal } : {})}
			{...(p.initialPicker !== undefined
				? { initialPicker: p.initialPicker }
				: {})}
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
			onChanged={() => void store.refresh()}
			onUnauthorized={onUnauthorized}
		/>
	);
}
