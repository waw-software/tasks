// The state of one saved filter's view for every app: no framework, no TypeBox and no platform types.
import type { ConnectError, ConnectResult } from "./connect.js";
import type { FilterTasksView, FilterView } from "./filters-client.js";
import type { SearchRow } from "./search-store.js";
import type { TaskView } from "./today-client.js";
import type { TodayClock } from "./today-store.js";

export type FilterViewPort = {
	tasks(id: string, date: string): Promise<ConnectResult<FilterTasksView>>;
	setCompleted(
		id: string,
		completed: boolean,
		date: string,
	): Promise<ConnectResult<TaskView>>;
};

export type FilterViewSnapshot =
	| { status: "loading" }
	| { status: "gone" }
	| { status: "error"; error: ConnectError }
	| {
			status: "ready";
			filter: FilterView;
			open: SearchRow[];
			openCount: number;
			completed: SearchRow[];
			completedCount: number;
			failure: null | "toggle";
	  };

export type FilterViewStore = {
	subscribe(listener: () => void): () => void;
	getSnapshot(): FilterViewSnapshot;
	refresh(): Promise<void>;
	toggle(id: string, completed: boolean): Promise<void>;
	onResume(): void;
	dispose(): void;
};

export function createFilterViewStore(
	_port: FilterViewPort,
	_clock: TodayClock,
	_id: string,
	_options?: { onUnauthorized?: () => void },
): FilterViewStore {
	throw new Error("not implemented");
}
