// The search state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import { isEmptyConditions } from "./filter-conditions.js";
import type {
	FilterConditionsView,
	SearchQuery,
	SearchView,
} from "./filters-client.js";
import type { SearchDraft } from "./filters-model.js";
import type { TaskView } from "./today-client.js";
import { localToday, msUntilNextLocalMidnight } from "./today-model.js";
import type { TodayClock } from "./today-store.js";

export type SearchRow = { task: TaskView; checked: boolean; pending: boolean };

export type SearchPort = {
	search(query: SearchQuery): Promise<ConnectResult<SearchView>>;
	setCompleted?(
		id: string,
		completed: boolean,
		date: string,
	): Promise<ConnectResult<TaskView>>;
};

export type SearchStoreOptions = {
	preview?: boolean;
	debounceMs?: number;
	onUnauthorized?: () => void;
};

export type SearchResultState = {
	open: SearchRow[];
	openCount: number;
	completed: SearchRow[] | null;
	completedCount: number;
	failure: null | "toggle";
};

export type SearchSnapshot =
	| { status: "idle"; draft: SearchDraft }
	| {
			status: "loading";
			draft: SearchDraft;
			previous: SearchResultState | null;
	  }
	| { status: "error"; draft: SearchDraft; error: ConnectError }
	| ({ status: "ready"; draft: SearchDraft } & SearchResultState);

export type SearchStore = {
	subscribe(listener: () => void): () => void;
	getSnapshot(): SearchSnapshot;
	setText(text: string): void;
	setCondition<K extends keyof SearchDraft["conditions"]>(
		kind: K,
		value: SearchDraft["conditions"][K] | null,
	): void;
	setDraft(draft: SearchDraft): void;
	refresh(): Promise<void>;
	toggle(id: string, completed: boolean): Promise<void>;
	onResume(): void;
	dispose(): void;
};

const DEFAULT_DEBOUNCE_MS = 250;

function isControl(char: string): boolean {
	const code = char.codePointAt(0) ?? 0;
	return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** Each run of control characters (a pasted newline or tab) becomes one space. */
function flattenText(text: string): string {
	let out = "";
	let inRun = false;
	for (const char of text) {
		if (isControl(char)) {
			if (!inRun) out += " ";
			inRun = true;
		} else {
			out += char;
			inRun = false;
		}
	}
	return out.trim();
}

export function draftConditions(draft: SearchDraft): FilterConditionsView {
	const text = flattenText(draft.text);
	return { ...(text === "" ? {} : { text }), ...draft.conditions };
}

export function isActiveDraft(draft: SearchDraft): boolean {
	return !isEmptyConditions(draftConditions(draft));
}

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

/** The last successful read, as the server sent it. */
type Base = {
	open: TaskView[];
	openCount: number;
	completed: TaskView[] | null;
	completedCount: number;
};

/** One toggle, applied to the rows until a read replaces it or it fails. */
type Entry = {
	completed: boolean;
	state: "sending" | "confirmed";
	promise: Promise<void>;
	/** The value of `acks` when it was confirmed. */
	ackedAt?: number;
	/** The confirmed toggle this one replaced: it comes back when this one fails. */
	previous?: Entry;
};

export function createSearchStore(
	port: SearchPort,
	clock: TodayClock,
	options: SearchStoreOptions = {},
): SearchStore {
	const preview = options.preview === true;
	const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
	let draft: SearchDraft = { text: "", conditions: {} };
	let status: "idle" | "loading" | "error" | "ready" = "idle";
	let error: ConnectError = "unreachable";
	let base: Base | null = null;
	let failure: null | "toggle" = null;
	let askedDate: string | null = null; // the local date of the latest successful read
	let entries = new Map<string, Entry>();
	let seq = 0; // a read that is not the latest is dropped
	let acks = 0; // confirmed toggles so far: a read keeps those it started before
	let terminal = false;
	let disposed = false;
	let cancelDebounce: (() => void) | null = null;
	let cancelDayTimer: (() => void) | null = null;
	const listeners = new Set<() => void>();
	let snapshot: SearchSnapshot = { status: "idle", draft };

	/** The rows and counts shown: the last read with every toggle that has not failed. */
	function derive(): SearchResultState | null {
		if (base === null) return null;
		let openCount = base.openCount;
		let completedCount = base.completedCount;
		const rowOf = (task: TaskView, baseChecked: boolean): SearchRow => {
			const entry = entries.get(task.id);
			if (entry === undefined) {
				return { task, checked: baseChecked, pending: false };
			}
			if (entry.completed !== baseChecked) {
				const step = entry.completed ? 1 : -1;
				openCount = Math.max(0, openCount - step);
				if (base?.completed != null) {
					completedCount = Math.max(0, completedCount + step);
				}
			}
			return {
				task,
				checked: entry.completed,
				pending: entry.state === "sending",
			};
		};
		const open = base.open.map((task) => rowOf(task, false));
		const completed = base.completed?.map((task) => rowOf(task, true)) ?? null;
		return { open, openCount, completed, completedCount, failure };
	}

	function currentSnapshot(): SearchSnapshot {
		const result = derive();
		if (status === "ready" && result !== null) {
			return { status: "ready", draft, ...result };
		}
		if (status === "loading") return { status, draft, previous: result };
		if (status === "error") return { status, draft, error };
		return { status: "idle", draft };
	}

	function publish(): void {
		snapshot = currentSnapshot();
		if (disposed) return;
		for (const listener of [...listeners]) {
			try {
				listener();
			} catch {
				// A failing listener must not stop the others or the store.
			}
		}
	}

	function stopDebounce(): void {
		cancelDebounce?.();
		cancelDebounce = null;
	}

	function stopDayTimer(): void {
		cancelDayTimer?.();
		cancelDayTimer = null;
	}

	function active(): boolean {
		return preview || isActiveDraft(draft);
	}

	/** Reads again at the next local midnight, or at once for data of another day. */
	function armDayTimer(date: string): void {
		stopDayTimer();
		const now = clock.now();
		const tz = clock.timeZone();
		const ms =
			date === localToday(now, tz) ? msUntilNextLocalMidnight(now, tz) : 0;
		cancelDayTimer = clock.setTimer(ms, () => void read());
	}

	function goTerminal(): void {
		terminal = true;
		seq += 1;
		base = null;
		entries = new Map();
		failure = null;
		status = "error";
		error = "unauthorized";
		stopDebounce();
		stopDayTimer();
		publish();
		try {
			options.onUnauthorized?.();
		} catch {
			// A failing callback must not break the store.
		}
	}

	function goIdle(): void {
		seq += 1; // the reply in flight is dropped, an unauthorized one is not
		status = "idle";
		base = null;
		entries = new Map();
		failure = null;
		askedDate = null;
		stopDebounce();
		stopDayTimer();
	}

	async function read(): Promise<void> {
		if (disposed || terminal) return;
		seq += 1;
		const mine = seq;
		const acksAtStart = acks;
		status = "loading";
		publish();
		const date = localToday(clock.now(), clock.timeZone());
		const query: SearchQuery = {
			conditions: draftConditions(draft),
			date,
			...(preview ? { preview: true } : {}),
		};
		const result = await settle(() => port.search(query));
		if (disposed || terminal) return;
		if (!result.ok && result.error === "unauthorized") {
			goTerminal();
			return;
		}
		if (mine !== seq) return;
		if (result.ok) {
			const view = result.value;
			base = {
				open: view.open.tasks,
				openCount: view.open.count,
				completed: view.completed === null ? null : view.completed.tasks,
				completedCount: view.completed === null ? 0 : view.completed.count,
			};
			// A read is the truth again; only calls still open are kept on top of it.
			for (const [id, entry] of entries) {
				if (entry.state !== "confirmed") delete entry.previous;
				// Only a read sent after the confirmation shows it.
				else if ((entry.ackedAt ?? 0) <= acksAtStart) entries.delete(id);
			}
			failure = null;
			askedDate = date;
			status = "ready";
			armDayTimer(date); // armed before publish: a listener may dispose the store
			publish();
		} else {
			base = null;
			entries = new Map();
			status = "error";
			error = result.error;
			publish();
		}
	}

	/** After a change of the draft: a chip or a whole draft reads at once. */
	function changed(immediate: boolean): void {
		stopDebounce();
		if (!active()) {
			goIdle();
			publish();
			return;
		}
		if (immediate) {
			void read();
			return;
		}
		publish();
		cancelDebounce = clock.setTimer(debounceMs, () => {
			cancelDebounce = null;
			void read();
		});
	}

	function setDraft(next: SearchDraft): void {
		if (disposed || terminal) return;
		draft = { text: next.text, conditions: { ...next.conditions } };
		changed(true);
	}

	async function send(
		id: string,
		entry: Entry,
		setCompleted: NonNullable<SearchPort["setCompleted"]>,
	): Promise<void> {
		const date = localToday(clock.now(), clock.timeZone());
		const result = await settle(() =>
			setCompleted.call(port, id, entry.completed, date),
		);
		if (disposed || terminal) return;
		if (!result.ok && result.error === "unauthorized") {
			goTerminal();
			return;
		}
		// A cleared draft or a failed read dropped the entry: nothing to settle.
		if (entries.get(id) !== entry) return;
		if (result.ok) {
			entry.state = "confirmed";
			acks += 1;
			entry.ackedAt = acks;
			delete entry.previous;
			failure = null;
		} else {
			if (entry.previous === undefined) entries.delete(id);
			else entries.set(id, entry.previous);
			failure = "toggle";
		}
		publish();
	}

	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		setText(text) {
			if (disposed || terminal) return;
			draft = { text, conditions: draft.conditions };
			changed(false);
		},
		setCondition(kind, value) {
			if (disposed || terminal) return;
			const conditions: SearchDraft["conditions"] = { ...draft.conditions };
			if (value === null) delete conditions[kind];
			else conditions[kind] = value;
			draft = { text: draft.text, conditions };
			changed(true);
		},
		setDraft,
		refresh() {
			if (disposed || terminal || !active()) return Promise.resolve();
			stopDebounce();
			return read();
		},
		toggle(id, completed) {
			const setCompleted = port.setCompleted;
			if (
				disposed ||
				terminal ||
				status !== "ready" ||
				base === null ||
				setCompleted === undefined
			) {
				return Promise.resolve();
			}
			const inOpen = base.open.some((task) => task.id === id);
			const inCompleted = base.completed?.some((task) => task.id === id);
			if (!inOpen && inCompleted !== true) return Promise.resolve();
			const existing = entries.get(id);
			if (existing?.state === "sending") return existing.promise;
			if ((existing?.completed ?? inCompleted === true) === completed) {
				return Promise.resolve();
			}
			const entry: Entry = {
				completed,
				state: "sending",
				promise: Promise.resolve(),
				...(existing === undefined ? {} : { previous: existing }),
			};
			entries.set(id, entry);
			publish();
			entry.promise = send(id, entry, setCompleted);
			return entry.promise;
		},
		onResume() {
			if (disposed || terminal || !active() || askedDate === null) return;
			if (status === "loading") return;
			if (askedDate !== localToday(clock.now(), clock.timeZone())) {
				void read();
			}
		},
		dispose() {
			disposed = true;
			stopDebounce();
			stopDayTimer();
			listeners.clear();
			entries = new Map();
		},
	};
}
