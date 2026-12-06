import type { FiltersBridge } from "@waw/api-contract/connect";
import type {
	FilterPatch,
	NewFilterInput,
	SearchQuery,
} from "@waw/api-contract/today";
import { checkConditions, isCalendarDate } from "@waw/api-contract/today";
import { FILTERS_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import { isTaskId, plainObject } from "./tasks-ipc";

/** The longest filter name the main process forwards, in UTF-16 units. */
export const FILTER_NAME_MAX_UNITS = 480;

/** The longest condition text scanned before the condition rules run, in UTF-16 units. */
export const FILTER_TEXT_MAX_UNITS = 1024;

const INVALID_INPUT = { ok: false, error: "invalid-input" } as const;

/** False when the conditions' own `text` is a string too long to scan. */
function boundedConditions(value: unknown): boolean {
	if (typeof value !== "object" || value === null) return true;
	if (!Object.hasOwn(value, "text")) return true;
	const text = (value as { text?: unknown }).text;
	return typeof text !== "string" || text.length <= FILTER_TEXT_MAX_UNITS;
}

const SEARCH_KEYS = new Set(["conditions", "date", "preview"]);
const INPUT_KEYS = new Set(["name", "conditions"]);

/** The object's own keys when all are in `allowed`, else null. */
function allowedKeys(
	value: unknown,
	allowed: ReadonlySet<string>,
): { obj: Record<string, unknown>; keys: string[] } | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	const keys = Object.keys(obj);
	if (!keys.every((key) => allowed.has(key))) return null;
	return { obj, keys };
}

function isFilterName(value: unknown): value is string {
	return typeof value === "string" && value.length <= FILTER_NAME_MAX_UNITS;
}

/** A fresh SearchQuery of a well-formed search body, or null. */
export function parseSearchQuery(value: unknown): SearchQuery | null {
	const found = allowedKeys(value, SEARCH_KEYS);
	if (
		found === null ||
		!found.keys.includes("conditions") ||
		!found.keys.includes("date")
	) {
		return null;
	}
	const { obj, keys } = found;
	if (!boundedConditions(obj.conditions)) return null;
	const check = checkConditions(obj.conditions);
	if (!check.ok || !isCalendarDate(obj.date)) return null;
	const query: SearchQuery = { conditions: check.value, date: obj.date };
	if (keys.includes("preview")) {
		if (typeof obj.preview !== "boolean") return null;
		query.preview = obj.preview;
	}
	return query;
}

/** A fresh NewFilterInput of a well-formed create body, or null. */
export function parseFilterInput(value: unknown): NewFilterInput | null {
	const found = allowedKeys(value, INPUT_KEYS);
	if (found === null || found.keys.length !== INPUT_KEYS.size) return null;
	const { obj } = found;
	if (!isFilterName(obj.name)) return null;
	if (!boundedConditions(obj.conditions)) return null;
	const check = checkConditions(obj.conditions);
	if (!check.ok) return null;
	return { name: obj.name, conditions: check.value };
}

/** A fresh FilterPatch of a well-formed update body, or null. */
export function parseFilterPatch(value: unknown): FilterPatch | null {
	const found = allowedKeys(value, INPUT_KEYS);
	if (found === null || found.keys.length < 1) return null;
	const { obj, keys } = found;
	const patch: FilterPatch = {};
	if (keys.includes("name")) {
		if (!isFilterName(obj.name)) return null;
		patch.name = obj.name;
	}
	if (keys.includes("conditions")) {
		if (!boundedConditions(obj.conditions)) return null;
		const check = checkConditions(obj.conditions);
		if (!check.ok) return null;
		patch.conditions = check.value;
	}
	return patch;
}

/**
 * One handler per filters call. An untrusted sender gets invalid-input before
 * any argument is read; a trusted sender's malformed call gets invalid-input
 * and never reaches the core.
 */
export function registerFiltersHandlers(
	ipc: IpcMainLike,
	bridge: FiltersBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(FILTERS_CHANNELS.search, async (event, ...args) => {
		if (!isTrusted(event)) return INVALID_INPUT;
		if (args.length !== 1) return INVALID_INPUT;
		const query = parseSearchQuery(args[0]);
		if (query === null) return INVALID_INPUT;
		return bridge.search(query);
	});
	ipc.handle(FILTERS_CHANNELS.list, async (event, ...args) => {
		if (!isTrusted(event)) return INVALID_INPUT;
		if (args.length !== 1) return INVALID_INPUT;
		const [date] = args;
		if (!isCalendarDate(date)) return INVALID_INPUT;
		return bridge.list(date);
	});
	ipc.handle(FILTERS_CHANNELS.tasks, async (event, ...args) => {
		if (!isTrusted(event)) return INVALID_INPUT;
		if (args.length !== 2) return INVALID_INPUT;
		const [id, date] = args;
		if (!isTaskId(id) || !isCalendarDate(date)) return INVALID_INPUT;
		return bridge.tasks(id, date);
	});
	ipc.handle(FILTERS_CHANNELS.create, async (event, ...args) => {
		if (!isTrusted(event)) return INVALID_INPUT;
		if (args.length !== 1) return INVALID_INPUT;
		const input = parseFilterInput(args[0]);
		if (input === null) return INVALID_INPUT;
		return bridge.create(input);
	});
	ipc.handle(FILTERS_CHANNELS.update, async (event, ...args) => {
		if (!isTrusted(event)) return INVALID_INPUT;
		if (args.length !== 2) return INVALID_INPUT;
		const [id, rawPatch] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		const patch = parseFilterPatch(rawPatch);
		if (patch === null) return INVALID_INPUT;
		return bridge.update(id, patch);
	});
}
