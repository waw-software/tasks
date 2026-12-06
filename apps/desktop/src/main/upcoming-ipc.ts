import type { UpcomingBridge } from "@waw/api-contract/connect";
import { isCalendarDate } from "@waw/api-contract/today";
import { UPCOMING_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import { plainObject, refused } from "./tasks-ipc";

// A local copy of UPCOMING_DAYS_MAX of @waw/api-contract: only its root
// entry exports it, and that one loads TypeBox at runtime.
const UPCOMING_DAYS_MAX = 7;

const INVALID_INPUT = { ok: false, error: "invalid-input" } as const;

/** A fresh {from, days} of a well-formed week query, or null. */
export function parseUpcomingQuery(
	value: unknown,
): { from: string; days: number } | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	if (Object.keys(obj).sort().join() !== "days,from") return null;
	const { from, days } = obj;
	if (!isCalendarDate(from)) return null;
	if (
		typeof days !== "number" ||
		!Number.isInteger(days) ||
		days < 1 ||
		days > UPCOMING_DAYS_MAX
	)
		return null;
	return { from, days };
}

/** The week call; an untrusted sender is refused before any argument is read. */
export function registerUpcomingHandlers(
	ipc: IpcMainLike,
	upcoming: UpcomingBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(UPCOMING_CHANNELS.week, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const query = parseUpcomingQuery(args[0]);
		if (query === null) return INVALID_INPUT;
		return upcoming.week(query);
	});
}
