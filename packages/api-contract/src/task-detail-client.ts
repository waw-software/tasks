// The task detail calls of every app: decoders and requests. No TypeBox at runtime and no platform types.
import type { Failure, RequestFn } from "./connection-types.js";
import {
	checkLabelName,
	LABEL_HUES,
	type LabelHue,
	labelKey,
	SUBTASKS_MAX,
} from "./task-fields.js";
import {
	decodeCount,
	decodeLabel,
	decodeTask,
	detailFailureOf,
	isCalendarDate,
	isDateTime,
	isTaskId,
	type LabelView,
	sendTaskRequest,
	TASK_MAX_REPLY_BYTES,
	type TaskView,
	type TasksAuth,
	taskHeaders,
} from "./today-client.js";

export type SubtaskView = {
	id: string;
	title: string;
	completedAt: string | null;
	createdAt: string;
};
export type TaskDetailView = Required<TaskView> & {
	subtaskItems: SubtaskView[];
	nextDueDate: string | null;
	section: { id: string; name: string } | null;
};
export type LabelCountView = LabelView & { openTasks: number; tasks?: number };
export type CompletionView = { task: TaskView; next: TaskView | null };
export type TaskPatch = {
	title?: string;
	description?: string | null;
	dueDate?: string | null;
	dueTime?: string | null;
	recurrence?: string | null;
	priority?: 1 | 2 | 3 | 4;
	labels?: string[];
	projectId?: string | null;
	sectionId?: string | null;
};
export type LabelPatch = { name?: string; color?: LabelHue };
export type TaskDetailResult<T> = { ok: true; value: T } | Failure;

const INVALID_INPUT = { ok: false, error: "invalid-input" } as const;

// The order of the PATCH body.
const PATCH_KEYS = [
	"title",
	"description",
	"dueDate",
	"dueTime",
	"recurrence",
	"priority",
	"labels",
	"projectId",
	"sectionId",
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeSubtask(value: unknown): SubtaskView | null {
	if (!isObject(value)) return null;
	const { id, title, completedAt, createdAt } = value;
	if (
		!isTaskId(id) ||
		typeof title !== "string" ||
		!(completedAt === null || isDateTime(completedAt)) ||
		!isDateTime(createdAt)
	) {
		return null;
	}
	return { id, title, completedAt, createdAt };
}

export function decodeTaskDetail(value: unknown): TaskDetailView | null {
	const task = decodeTask(value);
	if (task === null || !isObject(value)) return null;
	const { subtaskItems, nextDueDate } = value;
	if (!Array.isArray(subtaskItems) || subtaskItems.length > SUBTASKS_MAX) {
		return null;
	}
	if (!(nextDueDate === null || isCalendarDate(nextDueDate))) return null;
	let section: TaskDetailView["section"] = null;
	if (value.section !== undefined && value.section !== null) {
		const raw = value.section;
		if (!isObject(raw) || !isTaskId(raw.id) || typeof raw.name !== "string") {
			return null;
		}
		section = { id: raw.id, name: raw.name };
	}
	const items: SubtaskView[] = [];
	for (const item of subtaskItems as unknown[]) {
		const subtask = decodeSubtask(item);
		if (subtask === null) return null;
		items.push(subtask);
	}
	return {
		id: task.id,
		title: task.title,
		priority: task.priority,
		dueDate: task.dueDate,
		dueTime: task.dueTime,
		recurrence: task.recurrence,
		completedAt: task.completedAt,
		createdAt: task.createdAt,
		description: task.description ?? null,
		parentId: task.parentId ?? null,
		labels: task.labels ?? [],
		subtasks: task.subtasks ?? { done: 0, total: 0 },
		project: task.project ?? null,
		sectionId: task.sectionId ?? null,
		section,
		subtaskItems: items,
		nextDueDate,
	};
}

function taskUrl(serverUrl: string, id: string, date?: string): string {
	const base = `${serverUrl}/tasks/${encodeURIComponent(id)}`;
	return date === undefined ? base : `${base}?date=${encodeURIComponent(date)}`;
}

export async function getTask<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	date: string,
): Promise<TaskDetailResult<TaskDetailView>> {
	if (!isTaskId(id) || !isCalendarDate(date)) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		taskUrl(serverUrl, id, date),
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const detail = decodeTaskDetail(reply?.body);
	return detail === null || detail.id.toLowerCase() !== id.toLowerCase()
		? detailFailureOf(reply)
		: { ok: true, value: detail };
}

export async function updateTask<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	patch: TaskPatch,
	date: string,
): Promise<TaskDetailResult<TaskDetailView>> {
	if (!isTaskId(id) || !isCalendarDate(date)) return INVALID_INPUT;
	for (const key of ["projectId", "sectionId"] as const) {
		const ref = patch[key];
		if (Object.hasOwn(patch, key) && ref !== null && !isTaskId(ref)) {
			return INVALID_INPUT;
		}
	}
	const body: Record<string, unknown> = {};
	for (const key of PATCH_KEYS) {
		if (Object.hasOwn(patch, key)) body[key] = patch[key];
	}
	const reply = await sendTaskRequest(
		request,
		taskUrl(serverUrl, id, date),
		{
			method: "PATCH",
			headers: taskHeaders(auth, true),
			body: JSON.stringify(body),
			signal,
		},
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const detail = decodeTaskDetail(reply?.body);
	return detail === null || detail.id.toLowerCase() !== id.toLowerCase()
		? detailFailureOf(reply)
		: { ok: true, value: detail };
}

export async function deleteTask<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
): Promise<TaskDetailResult<null>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	// A 204 has no body: it is never read.
	const reply = await sendTaskRequest(
		request,
		taskUrl(serverUrl, id),
		{ method: "DELETE", headers: taskHeaders(auth, false), signal },
		[],
		TASK_MAX_REPLY_BYTES,
	);
	return reply?.status === 204
		? { ok: true, value: null }
		: detailFailureOf(reply);
}

export async function completeTask<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	completed: boolean,
	date: string,
): Promise<TaskDetailResult<CompletionView>> {
	if (!isTaskId(id) || !isCalendarDate(date)) return INVALID_INPUT;
	const action = completed ? "complete" : "uncomplete";
	const reply = await sendTaskRequest(
		request,
		`${taskUrl(serverUrl, id)}/${action}`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			body: JSON.stringify({ date }),
			signal,
		},
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const task = decodeTask(reply?.body);
	const raw = reply?.body;
	if (
		task === null ||
		!isObject(raw) ||
		task.id.toLowerCase() !== id.toLowerCase() ||
		(task.completedAt !== null) !== completed
	) {
		return detailFailureOf(reply);
	}
	const next =
		raw.nextOccurrence === null ? null : decodeTask(raw.nextOccurrence);
	return next === null && raw.nextOccurrence !== null
		? detailFailureOf(reply)
		: { ok: true, value: { task, next } };
}

function decodeLabelCount(value: unknown): LabelCountView | null {
	const label = decodeLabel(value);
	if (label === null || !isObject(value)) return null;
	const openTasks = decodeCount(value.openTasks);
	// A server before M8 has no `tasks`.
	const tasks =
		value.tasks === undefined ? openTasks : decodeCount(value.tasks);
	if (openTasks === null || tasks === null) return null;
	return { ...label, openTasks, tasks };
}

export async function listLabels<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
): Promise<TaskDetailResult<LabelCountView[]>> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/labels`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const body = reply?.body;
	if (isObject(body) && Array.isArray(body.labels)) {
		const labels: LabelCountView[] = [];
		for (const item of body.labels as unknown[]) {
			const label = decodeLabelCount(item);
			if (label === null) return detailFailureOf(reply);
			labels.push(label);
		}
		return { ok: true, value: labels };
	}
	return detailFailureOf(reply);
}

export async function updateLabel<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	patch: LabelPatch,
): Promise<TaskDetailResult<LabelView>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const body: Record<string, string> = {};
	if (Object.hasOwn(patch, "name")) {
		if (typeof patch.name !== "string" || !checkLabelName(patch.name).ok) {
			return INVALID_INPUT;
		}
		body.name = patch.name;
	}
	if (Object.hasOwn(patch, "color")) {
		if (
			typeof patch.color !== "string" ||
			!(LABEL_HUES as readonly string[]).includes(patch.color)
		) {
			return INVALID_INPUT;
		}
		body.color = patch.color;
	}
	if (Object.keys(body).length === 0) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/labels/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			headers: taskHeaders(auth, true),
			body: JSON.stringify(body),
			signal,
		},
		[200, 409],
		TASK_MAX_REPLY_BYTES,
	);
	const label = reply?.status === 200 ? decodeLabel(reply.body) : null;
	if (label !== null && label.id.toLowerCase() === id.toLowerCase()) {
		return { ok: true, value: label };
	}
	return reply?.status === 200
		? { ok: false, error: "invalid-response" }
		: detailFailureOf(reply);
}

export async function deleteLabel<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
): Promise<TaskDetailResult<null>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	// A 204 has no body: it is never read.
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/labels/${encodeURIComponent(id)}`,
		{ method: "DELETE", headers: taskHeaders(auth, false), signal },
		[],
		TASK_MAX_REPLY_BYTES,
	);
	return reply?.status === 204
		? { ok: true, value: null }
		: detailFailureOf(reply);
}

export async function createLabel<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	name: string,
): Promise<TaskDetailResult<LabelView>> {
	if (!checkLabelName(name).ok) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/labels`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			body: JSON.stringify({ name }),
			signal,
		},
		[200, 201],
		TASK_MAX_REPLY_BYTES,
	);
	const label = decodeLabel(reply?.body);
	return label === null || labelKey(label.name) !== labelKey(name)
		? detailFailureOf(reply)
		: { ok: true, value: label };
}
