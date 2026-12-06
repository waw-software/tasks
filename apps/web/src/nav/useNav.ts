import type {
	FiltersBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	createNavStore,
	type NavSnapshot,
	type ServerStatus,
} from "@waw/api-contract/today";
import {
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

type DetailPort = { bridge: TaskDetailBridge; today(): string };

export type Nav = {
	snapshot: NavSnapshot;
	refresh(): Promise<void>;
	tasks: TasksBridge;
	detail: DetailPort | null;
};

export type UseNavOptions = {
	projects: ProjectsBridge;
	tasks: TasksBridge;
	detail: DetailPort | null;
	filters?: FiltersBridge | null;
	host: string;
	today(): string;
	onUnauthorized(): void;
};

export function statusText(s: ServerStatus): string {
	switch (s.state) {
		case "connected":
			return `${s.host} · connected`;
		case "not-reachable":
			return `${s.host} · not reachable`;
		default:
			return s.host;
	}
}

export function statusTone(s: ServerStatus): "synced" | "offline" | "neutral" {
	switch (s.state) {
		case "connected":
			return "synced";
		case "not-reachable":
			return "offline";
		default:
			return "neutral";
	}
}

export function useNav(o: UseNavOptions): Nav {
	const latest = useRef(o);
	latest.current = o;

	const [store] = useState(() =>
		createNavStore(
			{
				list: (date) => latest.current.projects.list(date),
				labels: () => {
					const detail = latest.current.detail;
					return detail
						? detail.bridge.labels()
						: Promise.resolve({ ok: true as const, value: [] });
				},
				// Without a bridge nothing is requested; a bridge that appears later is read by
				// the refresh below.
				filters: (date) => {
					const bridge = latest.current.filters;
					return bridge
						? bridge.list(date)
						: Promise.resolve({ ok: true as const, value: [] });
				},
			},
			{
				host: o.host,
				today: () => latest.current.today(),
				onUnauthorized: () => latest.current.onUnauthorized(),
			},
		),
	);

	const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);

	useEffect(() => {
		void store.refresh();
	}, [store]);

	const hasFilters = o.filters != null;
	const hadFilters = useRef(hasFilters);
	useEffect(() => {
		if (hasFilters && !hadFilters.current) void store.refresh();
		hadFilters.current = hasFilters;
	}, [hasFilters, store]);

	const tasksInner = o.tasks;
	const tasks = useMemo<TasksBridge>(() => {
		const after = async <T>(call: Promise<T>): Promise<T> => {
			try {
				return await call;
			} finally {
				void store.refresh();
			}
		};
		return {
			today: async (query) => {
				const result = await tasksInner.today(query);
				if (!result.ok || store.snapshot().status.state === "not-reachable") {
					void store.refresh();
				}
				return result;
			},
			parse: (body) => tasksInner.parse(body),
			cancelParse: () => tasksInner.cancelParse(),
			create: (input) => after(tasksInner.create(input)),
			setCompleted: (id, completed, date) =>
				after(tasksInner.setCompleted(id, completed, date)),
		};
	}, [tasksInner, store]);

	const detailInner = o.detail;
	const detail = useMemo<DetailPort | null>(() => {
		if (detailInner === null) return null;
		const bridge = detailInner.bridge;
		const after = async <T>(call: Promise<T>): Promise<T> => {
			try {
				return await call;
			} finally {
				void store.refresh();
			}
		};
		return {
			today: detailInner.today,
			bridge: {
				get: (id, date) => bridge.get(id, date),
				labels: () => bridge.labels(),
				update: (id, patch, date) => after(bridge.update(id, patch, date)),
				remove: (id) => after(bridge.remove(id)),
				complete: (id, completed, date) =>
					after(bridge.complete(id, completed, date)),
				addSubtask: (parentId, title) =>
					after(bridge.addSubtask(parentId, title)),
				createLabel: (name) => after(bridge.createLabel(name)),
			},
		};
	}, [detailInner, store]);

	return { snapshot, refresh: store.refresh, tasks, detail };
}
