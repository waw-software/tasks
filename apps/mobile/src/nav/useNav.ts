// The navigation state of the connected app: one store per mounted shell.
import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	createNavStore,
	type LabelCountView,
	type NavSnapshot,
} from "@waw/api-contract/today";
import {
	useCallback,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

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
}): NavHandle {
	const latest = useRef(o.onUnauthorized);
	latest.current = o.onUnauthorized;
	// One store per mounted shell: the connection of a start never changes.
	const [store] = useState(() =>
		createNavStore(
			{ list: o.projects.list, labels: o.labels },
			{
				host: new URL(o.serverUrl).host,
				today: o.today,
				onUnauthorized: () => latest.current(),
			},
		),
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

/** Reports the answers of the task calls to the nav: a failed read or write, and every write. */
export function withNavReports(
	tasks: TasksBridge,
	o: { onWrite(): void; onFailure(error: ConnectError): void },
): TasksBridge {
	function report<T>(result: ConnectResult<T>): ConnectResult<T> {
		if (!result.ok && reportable(result.error)) o.onFailure(result.error);
		return result;
	}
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
