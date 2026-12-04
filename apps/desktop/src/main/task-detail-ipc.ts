import type { TaskDetailBridge } from "@waw/api-contract/connect";
import type { TaskPatch } from "@waw/api-contract/today";
import { checkLabelName, isCalendarDate } from "@waw/api-contract/today";
import { TASK_DETAIL_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import {
	isDescription,
	isRule,
	isTaskId,
	isText,
	isTime,
	parseLabelNames,
	plainObject,
	refused,
} from "./tasks-ipc";

const PATCH_KEYS = new Set([
	"title",
	"description",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
	"labels",
]);

/** A fresh TaskPatch of a well-formed update body, or null. */
export function parseTaskPatch(value: unknown): TaskPatch | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	const keys = Object.keys(obj);
	if (keys.length < 1 || !keys.every((key) => PATCH_KEYS.has(key))) return null;
	const patch: TaskPatch = {};
	if (keys.includes("title")) {
		const title = obj.title;
		if (!isText(title)) return null;
		patch.title = title;
	}
	if (keys.includes("description")) {
		const description = obj.description;
		if (description !== null && !isDescription(description)) return null;
		patch.description = description;
	}
	if (keys.includes("dueDate")) {
		const dueDate = obj.dueDate;
		if (dueDate !== null && !isCalendarDate(dueDate)) return null;
		patch.dueDate = dueDate;
	}
	if (keys.includes("dueTime")) {
		const dueTime = obj.dueTime;
		if (dueTime !== null && !isTime(dueTime)) return null;
		patch.dueTime = dueTime;
	}
	if (keys.includes("recurrence")) {
		const recurrence = obj.recurrence;
		if (recurrence !== null && !isRule(recurrence)) return null;
		patch.recurrence = recurrence;
	}
	if (keys.includes("priority")) {
		const priority = obj.priority;
		if (priority !== 1 && priority !== 2 && priority !== 3 && priority !== 4) {
			return null;
		}
		patch.priority = priority;
	}
	if (keys.includes("labels")) {
		const labels = parseLabelNames(obj.labels);
		if (labels === null) return null;
		patch.labels = labels;
	}
	return patch;
}

/** One handler per task-detail call; the core sees only trusted, well-formed calls. */
export function registerTaskDetailHandlers(
	ipc: IpcMainLike,
	taskDetail: TaskDetailBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(TASK_DETAIL_CHANNELS.get, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 2) throw refused();
		const [id, date] = args;
		if (!isTaskId(id) || !isCalendarDate(date)) throw refused();
		return taskDetail.get(id, date);
	});
	ipc.handle(TASK_DETAIL_CHANNELS.update, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 3) throw refused();
		const [id, rawPatch, date] = args;
		if (!isTaskId(id) || !isCalendarDate(date)) throw refused();
		const patch = parseTaskPatch(rawPatch);
		if (patch === null) throw refused();
		return taskDetail.update(id, patch, date);
	});
	ipc.handle(TASK_DETAIL_CHANNELS.remove, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 1) throw refused();
		const [id] = args;
		if (!isTaskId(id)) throw refused();
		return taskDetail.remove(id);
	});
	ipc.handle(TASK_DETAIL_CHANNELS.complete, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 3) throw refused();
		const [id, completed, date] = args;
		if (!isTaskId(id) || typeof completed !== "boolean") throw refused();
		if (!isCalendarDate(date)) throw refused();
		return taskDetail.complete(id, completed, date);
	});
	ipc.handle(TASK_DETAIL_CHANNELS.addSubtask, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 2) throw refused();
		const [parentId, title] = args;
		if (!isTaskId(parentId) || !isText(title)) throw refused();
		return taskDetail.addSubtask(parentId, title);
	});
	ipc.handle(TASK_DETAIL_CHANNELS.labels, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 0) throw refused();
		return taskDetail.labels();
	});
	ipc.handle(TASK_DETAIL_CHANNELS.createLabel, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 1) throw refused();
		const [name] = args;
		if (typeof name !== "string" || !checkLabelName(name).ok) throw refused();
		return taskDetail.createLabel(name);
	});
}
