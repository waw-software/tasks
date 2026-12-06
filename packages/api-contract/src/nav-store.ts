// The navigation state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import type { FilterSummaryView } from "./filters-client.js";
import type {
	ProjectListView,
	SectionPageView,
	SectionView,
} from "./projects-client.js";
import type { ProjectChoice } from "./quick-add-client.js";
import type { LabelCountView } from "./task-detail-client.js";

export type NavPort = {
	list(date: string): Promise<ConnectResult<ProjectListView>>;
	labels(): Promise<ConnectResult<LabelCountView[]>>;
	filters?(date: string): Promise<ConnectResult<FilterSummaryView[]>>;
};

export type ServerStatus = {
	host: string;
	state: "connected" | "not-reachable" | "unknown";
};

export type NavSnapshot = {
	status: ServerStatus;
	projects: ProjectListView | null;
	labels: LabelCountView[];
	filters?: FilterSummaryView[] | null;
};

export type NavStore = {
	subscribe(listener: () => void): () => void;
	/** The same object until the next change. */
	snapshot(): NavSnapshot;
	/** Never rejects; one run in flight, one queued. */
	refresh(): Promise<void>;
	reportFailure(error: ConnectError): void;
	choices(): ProjectChoice[];
};

export type NavStoreOptions = {
	host: string;
	today(): string;
	onUnauthorized?: () => void;
};

export type SectionsPort = {
	sections(after: string | null): Promise<ConnectResult<SectionPageView>>;
};

export type SectionLoad = {
	sections: SectionView[];
	state: "loading" | "done" | "error";
};

export type SectionLoader = {
	subscribe(listener: () => void): () => void;
	snapshot(): SectionLoad;
	start(): void;
	retry(): void;
	cancel(): void;
};

/** A rejection or a throw of the port is "unreachable"; the error is dropped. */
async function settle<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T>> {
	try {
		return await call();
	} catch {
		return { ok: false, error: "unreachable" };
	}
}

/** The status after a failure; "unauthorized" is handled before this. */
function stateAfter(
	error: ConnectError,
	current: ServerStatus["state"],
): ServerStatus["state"] {
	switch (error) {
		case "unreachable":
		case "invalid-response":
			return "not-reachable";
		case "not-found":
		case "conflict":
		case "name-taken":
		case "limit-reached":
		case "csrf-forbidden":
		case "pairing-rejected":
			return "connected";
		default:
			return current;
	}
}

export function createNavStore(port: NavPort, o: NavStoreOptions): NavStore {
	const listeners = new Set<() => void>();
	let snap: NavSnapshot = {
		status: { host: o.host, state: "unknown" },
		projects: null,
		labels: [],
		filters: null,
	};
	let running: Promise<void> | null = null;
	let queued: Promise<void> | null = null;

	function publish(next: NavSnapshot): void {
		snap = next;
		for (const listener of [...listeners]) {
			try {
				listener();
			} catch {
				// A failing listener must not stop the others or break refresh.
			}
		}
	}

	function unauthorized(): void {
		try {
			o.onUnauthorized?.();
		} catch {
			// A failing callback must not break refresh.
		}
	}

	async function run(): Promise<void> {
		const filtersCall = port.filters;
		const [list, labels, filters] = await Promise.all([
			settle(() => port.list(o.today())),
			settle(() => port.labels()),
			filtersCall === undefined
				? Promise.resolve(null)
				: settle(() => filtersCall.call(port, o.today())),
		]);
		if (
			(!list.ok && list.error === "unauthorized") ||
			(!labels.ok && labels.error === "unauthorized") ||
			(filters !== null && !filters.ok && filters.error === "unauthorized")
		) {
			unauthorized();
			return;
		}
		const unreachable = [list, labels, filters].some(
			(r) =>
				r !== null &&
				!r.ok &&
				(r.error === "unreachable" || r.error === "invalid-response"),
		);
		publish({
			status: {
				host: o.host,
				state: unreachable ? "not-reachable" : "connected",
			},
			projects: list.ok ? list.value : snap.projects,
			labels: labels.ok ? labels.value : snap.labels,
			filters:
				filters === null
					? null
					: filters.ok
						? filters.value
						: (snap.filters ?? null),
		});
	}

	function refresh(): Promise<void> {
		if (running === null) {
			running = run().finally(() => {
				running = null;
			});
			return running;
		}
		if (queued === null) {
			const next = (): Promise<void> => {
				queued = null;
				return refresh();
			};
			queued = running.then(next, next);
		}
		return queued;
	}

	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		snapshot: () => snap,
		refresh,
		reportFailure(error) {
			if (error === "unauthorized") {
				unauthorized();
				return;
			}
			const state = stateAfter(error, snap.status.state);
			if (state === snap.status.state) return;
			publish({ ...snap, status: { host: o.host, state } });
		},
		choices() {
			const projects = snap.projects?.projects;
			if (projects === undefined) return [];
			const byId = new Map(projects.map((p) => [p.id, p]));
			return projects
				.filter((p) => {
					if (p.archivedAt !== null) return false;
					if (p.parentId === null) return true;
					const parent = byId.get(p.parentId);
					return parent === undefined || parent.archivedAt === null;
				})
				.map((p) => ({ id: p.id, name: p.name, color: p.color }));
		},
	};
}

export function createSectionLoader(port: SectionsPort): SectionLoader {
	const listeners = new Set<() => void>();
	let snap: SectionLoad = { sections: [], state: "loading" };
	let epoch = 0;
	let cursor: string | null = null;

	function publish(next: SectionLoad): void {
		snap = next;
		for (const listener of [...listeners]) listener();
	}

	async function load(after: string | null, e: number): Promise<void> {
		const result = await settle(() => port.sections(after));
		if (e !== epoch) return;
		if (!result.ok) {
			publish({ sections: snap.sections, state: "error" });
			return;
		}
		cursor = result.value.next;
		const sections = [...snap.sections, ...result.value.sections];
		if (result.value.next === null) {
			publish({ sections, state: "done" });
			return;
		}
		publish({ sections, state: "loading" });
		if (e !== epoch) return;
		void load(result.value.next, e);
	}

	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		snapshot: () => snap,
		start() {
			epoch += 1;
			cursor = null;
			if (snap.sections.length !== 0 || snap.state !== "loading") {
				publish({ sections: [], state: "loading" });
			}
			void load(null, epoch);
		},
		retry() {
			if (snap.state !== "error") return;
			publish({ sections: snap.sections, state: "loading" });
			void load(cursor, epoch);
		},
		cancel() {
			epoch += 1;
		},
	};
}
