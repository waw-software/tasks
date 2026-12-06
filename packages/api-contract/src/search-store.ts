// The search state for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import type {
	FilterConditionsView,
	SearchQuery,
	SearchView,
} from "./filters-client.js";
import type { SearchDraft } from "./filters-model.js";
import type { TaskView } from "./today-client.js";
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

export function isActiveDraft(_draft: SearchDraft): boolean {
	throw new Error("not implemented");
}

export function draftConditions(_draft: SearchDraft): FilterConditionsView {
	throw new Error("not implemented");
}

export function createSearchStore(
	_port: SearchPort,
	_clock: TodayClock,
	_options?: SearchStoreOptions,
): SearchStore {
	throw new Error("not implemented");
}
