import type { TasksBridge } from "@waw/api-contract/connect";
import type { NewTaskInput } from "@waw/api-contract/today";
import {
	checkLabelName,
	isCalendarDate,
	LABELS_PER_TASK_MAX,
	recurrenceText,
} from "@waw/api-contract/today";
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
	"labels",
	"description",
	"parentId",
	"projectId",
]);

/** The most UTF-16 units of a description a renderer may send; the server's rule is stricter. */
export const MAX_DESCRIPTION_UNITS = 40_000;

export function plainObject(value: unknown): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	if (Object.getPrototypeOf(value) !== Object.prototype) return null;
	return value as Record<string, unknown>;
}

export function isText(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length >= 1 &&
		value.length <= MAX_INPUT_LENGTH
	);
}

export function isTime(value: unknown): value is string {
	return typeof value === "string" && TIME_SHAPE.test(value);
}

export function isRule(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length >= 1 &&
		value.length <= MAX_RECURRENCE_LENGTH &&
		recurrenceText(value) !== null
	);
}

export function isDescription(value: unknown): value is string {
	return typeof value === "string" && value.length <= MAX_DESCRIPTION_UNITS;
}

/** A fresh array of well-formed label names, or null. */
export function parseLabelNames(value: unknown): string[] | null {
	if (!Array.isArray(value) || value.length > LABELS_PER_TASK_MAX) return null;
	const names: string[] = [];
	for (const name of value as unknown[]) {
		if (typeof name !== "string" || !checkLabelName(name).ok) return null;
		names.push(name);
	}
	return names;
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
		if (!isTime(dueTime)) return null;
		input.dueTime = dueTime;
	}
	if (keys.includes("recurrence")) {
		const recurrence = obj.recurrence;
		if (!isRule(recurrence)) return null;
		input.recurrence = recurrence;
	}
	if (keys.includes("priority")) {
		const priority = obj.priority;
		if (priority !== 1 && priority !== 2 && priority !== 3 && priority !== 4) {
			return null;
		}
		input.priority = priority;
	}
	if (keys.includes("labels")) {
		const labels = parseLabelNames(obj.labels);
		if (labels === null) return null;
		input.labels = labels;
	}
	if (keys.includes("description")) {
		const description = obj.description;
		if (!isDescription(description)) return null;
		input.description = description;
	}
	if (keys.includes("parentId")) {
		const parentId = obj.parentId;
		if (!isTaskId(parentId)) return null;
		input.parentId = parentId;
	}
	if (keys.includes("projectId")) {
		const projectId = obj.projectId;
		if (!isTaskId(projectId)) return null;
		input.projectId = projectId;
	}
	return input;
}

export function isTaskId(value: unknown): value is string {
	return typeof value === "string" && TASK_ID_SHAPE.test(value);
}

export function refused(): Error {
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
		if (!isTrusted(event) || (args.length !== 2 && args.length !== 3)) {
			throw refused();
		}
		const [id, completed, date] = args;
		if (!isTaskId(id) || typeof completed !== "boolean") throw refused();
		if (args.length === 2) return tasks.setCompleted(id, completed);
		if (!isCalendarDate(date)) throw refused();
		return tasks.setCompleted(id, completed, date);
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
