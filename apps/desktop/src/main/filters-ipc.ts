import type { FiltersBridge } from "@waw/api-contract/connect";
import type {
	FilterPatch,
	NewFilterInput,
	SearchQuery,
} from "@waw/api-contract/today";
import type { IpcEventLike, IpcMainLike } from "./ipc";

/** The longest filter name the main process forwards, in UTF-16 units. */
export const FILTER_NAME_MAX_UNITS = 480;

export function parseSearchQuery(_value: unknown): SearchQuery | null {
	throw new Error("not implemented");
}

export function parseFilterInput(_value: unknown): NewFilterInput | null {
	throw new Error("not implemented");
}

export function parseFilterPatch(_value: unknown): FilterPatch | null {
	throw new Error("not implemented");
}

export function registerFiltersHandlers(
	_ipc: IpcMainLike,
	_bridge: FiltersBridge,
	_isTrusted: (event: IpcEventLike) => boolean,
): void {
	throw new Error("not implemented");
}
