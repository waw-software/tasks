// The navigation state of the connected app: one store per mounted shell.
import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	createNavStore,
	type FilterSummaryView,
	type LabelCountView,
	type NavSnapshot,
} from "@waw/api-contract/today";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";

export type NavHandle = {
	snapshot: NavSnapshot;
	refresh(): void;
	reportFailure(error: ConnectError): void;
};

export function useNav(o: {
	projects: ProjectsBridge;
	labels(): Promise<ConnectResult<LabelCountView[]>>;
	serverUrl: string;
	today(): string;
	onUnauthorized(): void;
	/** Given with the capability filters: /filters is read only then. */
	filters?(date: string): Promise<ConnectResult<FilterSummaryView[]>>;
}): NavHandle {
	const latest = useRef(o.onUnauthorized);
	latest.current = o.onUnauthorized;
	const filtersRef = useRef(o.filters);
	filtersRef.current = o.filters;
	const hasFilters = o.filters !== undefined;
	// One store per mounted shell and per filters capability: the connection of a start never changes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the other options are read at creation, `hasFilters` is the trigger
	const store = useMemo(
		() =>
			createNavStore(
				{
					list: o.projects.list,
					labels: o.labels,
					...(hasFilters
						? {
								filters: (date: string) =>
									filtersRef.current?.(date) ??
									Promise.resolve({ ok: true as const, value: [] }),
							}
						: {}),
				},
				{
					host: new URL(o.serverUrl).host,
					today: o.today,
					onUnauthorized: () => latest.current(),
				},
			),
		[hasFilters],
	);
	const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
	const refresh = useCallback(() => void store.refresh(), [store]);
	const reportFailure = useCallback(
		(error: ConnectError) => store.reportFailure(error),
		[store],
	);
	return useMemo(
		() => ({ snapshot, refresh, reportFailure }),
		[snapshot, refresh, reportFailure],
	);
}

const reportable = (error: ConnectError): boolean =>
	error === "unreachable" || error === "invalid-response";

type Reports = { onWrite(): void; onFailure(error: ConnectError): void };

function reporter(o: Reports) {
	return function report<T>(result: ConnectResult<T>): ConnectResult<T> {
		if (!result.ok && reportable(result.error)) o.onFailure(result.error);
		return result;
	};
}

/** Reports every answer of the detail calls to the nav, and every write after it settles. */
export function withDetailReports(
	detail: TaskDetailBridge,
	o: Reports,
): TaskDetailBridge {
	const report = reporter(o);
	async function write<T>(
		call: () => Promise<ConnectResult<T>>,
	): Promise<ConnectResult<T>> {
		try {
			return report(await call());
		} finally {
			o.onWrite();
		}
	}
	return {
		...detail,
		get: async (id, date) => report(await detail.get(id, date)),
		labels: async () => report(await detail.labels()),
		update: (id, patch, date) => write(() => detail.update(id, patch, date)),
		remove: (id) => write(() => detail.remove(id)),
		complete: (id, completed, date) =>
			write(() => detail.complete(id, completed, date)),
		addSubtask: (parentId, title) =>
			write(() => detail.addSubtask(parentId, title)),
		createLabel: (name) => write(() => detail.createLabel(name)),
	};
}

/** Reports the answers of the task calls to the nav: a failed read or write, and every write. */
export function withNavReports(tasks: TasksBridge, o: Reports): TasksBridge {
	const report = reporter(o);
	return {
		...tasks,
		today: async (query) => report(await tasks.today(query)),
		setCompleted: async (id, completed, date) => {
			try {
				return report(await tasks.setCompleted(id, completed, date));
			} finally {
				o.onWrite();
			}
		},
		create: async (input) => {
			try {
				return report(await tasks.create(input));
			} finally {
				o.onWrite();
			}
		},
	};
}
