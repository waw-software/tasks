import type { QuickAddTasks } from "@waw/api-contract/connect";
import type { NewTaskInput } from "@waw/api-contract/today";
import { recurrenceText } from "@waw/api-contract/today";
import { TASKS_CHANNELS } from "../preload/channels";
import { type IpcEventLike, type IpcMainLike, MAX_INPUT_LENGTH } from "./ipc";

/** The longest time zone name a renderer may send. */
export const MAX_TZ_LENGTH = 64;

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// A local copy of the pattern of TaskTimeSchema of @waw/api-contract: only its
// root entry exports it, and that one loads TypeBox at runtime.
const TIME_SHAPE = /^([01]\d|2[0-3]):[0-5]\d$/;

// The contract's maxLength of a recurrence rule.
const MAX_RECURRENCE_LENGTH = 200;

// A local copy of DEVICE_TOKEN_ID_PATTERN of @waw/api-contract: only its root
// entry exports it, and that one loads TypeBox at runtime.
const TASK_ID_SHAPE =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const QUICK_ADD_KEYS = new Set(["date", "text"]);
const NEW_TASK_KEYS = new Set([
	"title",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
]);

function plainObject(value: unknown): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	if (Object.getPrototypeOf(value) !== Object.prototype) return null;
	return value as Record<string, unknown>;
}

function isText(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length >= 1 &&
		value.length <= MAX_INPUT_LENGTH
	);
}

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

/** A fresh {date, text} of a well-formed quick-add body, or null. */
export function parseQuickAddBody(
	value: unknown,
): { date: string; text: string } | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	const keys = Object.keys(obj);
	if (keys.length !== 2 || !keys.every((key) => QUICK_ADD_KEYS.has(key))) {
		return null;
	}
	const date = obj.date;
	const text = obj.text;
	if (!isText(text)) return null;
	if (typeof date !== "string" || !DATE_SHAPE.test(date)) return null;
	return { date, text };
}

/** A fresh NewTaskInput of a well-formed new task, or null. */
export function parseNewTaskInput(value: unknown): NewTaskInput | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	const keys = Object.keys(obj);
	if (!keys.every((key) => NEW_TASK_KEYS.has(key))) return null;
	if (!keys.includes("title")) return null;
	const title = obj.title;
	if (!isText(title)) return null;
	const input: NewTaskInput = { title };
	if (keys.includes("dueDate")) {
		const dueDate = obj.dueDate;
		if (typeof dueDate !== "string" || !DATE_SHAPE.test(dueDate)) return null;
		input.dueDate = dueDate;
	}
	if (keys.includes("dueTime")) {
		const dueTime = obj.dueTime;
		if (typeof dueTime !== "string" || !TIME_SHAPE.test(dueTime)) return null;
		input.dueTime = dueTime;
	}
	if (keys.includes("recurrence")) {
		const recurrence = obj.recurrence;
		if (
			typeof recurrence !== "string" ||
			recurrence.length < 1 ||
			recurrence.length > MAX_RECURRENCE_LENGTH ||
			recurrenceText(recurrence) === null
		) {
			return null;
		}
		input.recurrence = recurrence;
	}
	if (keys.includes("priority")) {
		const priority = obj.priority;
		if (priority !== 1 && priority !== 2 && priority !== 3 && priority !== 4) {
			return null;
		}
		input.priority = priority;
	}
	return input;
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
	tasks: QuickAddTasks,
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
	ipc.handle(TASKS_CHANNELS.parse, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 1) throw refused();
		const body = parseQuickAddBody(args[0]);
		if (body === null) throw refused();
		return tasks.parse(body);
	});
	ipc.handle(TASKS_CHANNELS.cancelParse, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 0) throw refused();
		return tasks.cancelParse();
	});
	ipc.handle(TASKS_CHANNELS.create, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 1) throw refused();
		const input = parseNewTaskInput(args[0]);
		if (input === null) throw refused();
		return tasks.create(input);
	});
}
