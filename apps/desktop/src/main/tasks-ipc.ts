import type { TasksBridge } from "@waw/api-contract/connect";
import { TASKS_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";

/** The longest time zone name a renderer may send. */
export const MAX_TZ_LENGTH = 64;

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// A local copy of DEVICE_TOKEN_ID_PATTERN of @waw/api-contract: only its root
// entry exports it, and that one loads TypeBox at runtime.
const TASK_ID_SHAPE =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** A fresh {date, tz} of a well-formed query, or null. */
export function parseTodayQuery(
	value: unknown,
): { date: string; tz: string } | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	if (Object.keys(value).sort().join() !== "date,tz") return null;
	const { date, tz } = value as Record<string, unknown>;
	if (typeof date !== "string" || !DATE_SHAPE.test(date)) return null;
	if (typeof tz !== "string" || tz === "" || tz.length > MAX_TZ_LENGTH) {
		return null;
	}
	return { date, tz };
}

export function isTaskId(value: unknown): value is string {
	return typeof value === "string" && TASK_ID_SHAPE.test(value);
}

function refused(): Error {
	return new Error("refused");
}

/** One handler per task call; the tasks see only trusted, well-formed calls. */
export function registerTasksHandlers(
	ipc: IpcMainLike,
	tasks: TasksBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(TASKS_CHANNELS.today, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 1) throw refused();
		const query = parseTodayQuery(args[0]);
		if (query === null) throw refused();
		return tasks.today(query);
	});
	ipc.handle(TASKS_CHANNELS.setCompleted, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 2) throw refused();
		const [id, completed] = args;
		if (!isTaskId(id) || typeof completed !== "boolean") throw refused();
		return tasks.setCompleted(id, completed);
	});
}
