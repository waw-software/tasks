// The search and saved-filter replies of the server: decoded for every app, with the limits of the contract.

import type { Failure, RequestFn } from "./connection-types.js";
import {
	CONDITION_KEYS,
	checkConditions,
	FILTER_PREVIEW_ROWS,
	FILTERS_MAX,
	type FilterConditions,
	isEmptyConditions,
} from "./filter-conditions.js";
import {
	COMPLETED_LISTED_MAX,
	checkProjectName,
	OPEN_LISTED_MAX,
	type ProjectColorName,
} from "./project-fields.js";
import { LIST_MAX_REPLY_BYTES } from "./projects-client.js";
import { LABEL_HUES, type LabelHue } from "./task-fields.js";
import {
	decodeCount,
	decodeTask,
	failureOf,
	isDateTime,
	isProjectColor,
	isTaskId,
	sendTaskRequest,
	TASK_MAX_REPLY_BYTES,
	type TaskReply,
	type TasksAuth,
	type TaskView,
	TODAY_MAX_REPLY_BYTES,
	taskHeaders,
} from "./today-client.js";

export type FilterConditionsView = FilterConditions;
export type FilterProjectRefView =
	| {
			state: "live" | "archived";
			id: string;
			name: string;
			color: ProjectColorName;
	  }
	| { state: "deleted"; id: string };
export type FilterLabelRefView =
	| { state: "live"; id: string; name: string; color: LabelHue }
	| { state: "deleted"; id: string };
export type FilterView = {
	id: string;
	name: string;
	conditions: FilterConditionsView;
	/** Condition keys this client does not know (a newer server); non-empty → read-only. */
	unknownKeys: string[];
	createdAt: string;
	project: FilterProjectRefView | null;
	label: FilterLabelRefView | null;
};
export type FilterSummaryView = FilterView & { count: number };
export type SearchGroupView = { tasks: TaskView[]; count: number };
export type SearchView = {
	open: SearchGroupView;
	completed: SearchGroupView | null;
};
export type FilterTasksView = {
	filter: FilterView;
	open: SearchGroupView;
	completed: SearchGroupView;
};
export type SearchQuery = {
	conditions: FilterConditionsView;
	date: string;
	preview?: boolean;
};
export type NewFilterInput = { name: string; conditions: FilterConditionsView };
export type FilterPatch = { name?: string; conditions?: FilterConditionsView };

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One group: at most `cap` tasks, a count not below them, and only tasks of its kind. */
function decodeGroup(
	value: unknown,
	cap: number,
	kind: "open" | "completed",
): SearchGroupView | null {
	if (!isObject(value)) return null;
	const { tasks } = value;
	const count = decodeCount(value.count);
	if (!Array.isArray(tasks) || count === null) return null;
	if (tasks.length > cap || count < tasks.length) return null;
	const listed: TaskView[] = [];
	for (const item of tasks as unknown[]) {
		const task = decodeTask(item);
		if (task === null || task.parentId !== null) return null;
		if (
			kind === "open" ? task.completedAt !== null : task.completedAt === null
		) {
			return null;
		}
		listed.push(task);
	}
	return { tasks: listed, count };
}

export function decodeSearch(
	value: unknown,
	preview: boolean,
): SearchView | null {
	if (!isObject(value)) return null;
	const open = decodeGroup(
		value.open,
		preview ? FILTER_PREVIEW_ROWS : OPEN_LISTED_MAX,
		"open",
	);
	if (open === null) return null;
	if (preview) {
		return value.completed === null ? { open, completed: null } : null;
	}
	const completed = decodeGroup(
		value.completed,
		COMPLETED_LISTED_MAX,
		"completed",
	);
	return completed === null ? null : { open, completed };
}

function decodeConditions(
	value: unknown,
): { conditions: FilterConditions; unknownKeys: string[] } | null {
	if (!isObject(value)) return null;
	const known: Record<string, unknown> = {};
	const unknownKeys: string[] = [];
	const knownKeys: readonly string[] = CONDITION_KEYS;
	for (const key of Object.keys(value)) {
		if (!knownKeys.includes(key)) {
			unknownKeys.push(key);
			continue;
		}
		const item = value[key];
		if (typeof item !== "string") return null;
		if (checkConditions({ [key]: item }).ok) {
			known[key] = item;
		} else {
			unknownKeys.push(key);
		}
	}
	const check = checkConditions(known);
	if (!check.ok) return null;
	return { conditions: check.value, unknownKeys };
}

function decodeProjectRef(value: unknown): FilterProjectRefView | null {
	if (!isObject(value)) return null;
	const { state, id, name, color } = value;
	if (!isTaskId(id)) return null;
	if (state === "deleted") return { state, id: id.toLowerCase() };
	if (state !== "live" && state !== "archived") return null;
	if (typeof name !== "string" || !isProjectColor(color)) return null;
	return { state, id: id.toLowerCase(), name, color };
}

function decodeLabelRef(value: unknown): FilterLabelRefView | null {
	if (!isObject(value)) return null;
	const { state, id, name, color } = value;
	if (!isTaskId(id)) return null;
	if (state === "deleted") return { state, id: id.toLowerCase() };
	if (state !== "live") return null;
	if (typeof name !== "string" || typeof color !== "string") return null;
	return {
		state,
		id: id.toLowerCase(),
		name,
		color: (LABEL_HUES as readonly string[]).includes(color)
			? (color as LabelHue)
			: "green",
	};
}

export function decodeFilter(value: unknown): FilterView | null {
	if (!isObject(value)) return null;
	const { id, name, createdAt } = value;
	if (!isTaskId(id) || typeof name !== "string" || name.length === 0) {
		return null;
	}
	if (!isDateTime(createdAt)) return null;
	const decoded = decodeConditions(value.conditions);
	if (decoded === null) return null;
	const { conditions, unknownKeys } = decoded;
	const project =
		value.project === null ? null : decodeProjectRef(value.project);
	const label = value.label === null ? null : decodeLabelRef(value.label);
	if (value.project !== null && project === null) return null;
	if (value.label !== null && label === null) return null;
	if (!unknownKeys.includes("project")) {
		const conditionProject =
			conditions.project !== undefined && conditions.project !== "inbox"
				? conditions.project
				: null;
		if ((conditionProject !== null) !== (project !== null)) return null;
		if (project !== null && project.id !== conditionProject) return null;
	}
	if (!unknownKeys.includes("label")) {
		const conditionLabel = conditions.label ?? null;
		if ((conditionLabel !== null) !== (label !== null)) return null;
		if (label !== null && label.id !== conditionLabel) return null;
	}
	return {
		id: id.toLowerCase(),
		name,
		conditions,
		unknownKeys,
		createdAt,
		project,
		label,
	};
}

export function decodeFilterList(value: unknown): FilterSummaryView[] | null {
	if (!isObject(value)) return null;
	const { filters } = value;
	if (!Array.isArray(filters) || filters.length > FILTERS_MAX) return null;
	const listed: FilterSummaryView[] = [];
	for (const item of filters as unknown[]) {
		const filter = decodeFilter(item);
		const count = isObject(item) ? decodeCount(item.count) : null;
		if (filter === null || count === null) return null;
		listed.push({ ...filter, count });
	}
	return listed;
}

export function decodeFilterTasks(value: unknown): FilterTasksView | null {
	if (!isObject(value)) return null;
	const filter = decodeFilter(value.filter);
	const open = decodeGroup(value.open, OPEN_LISTED_MAX, "open");
	const completed = decodeGroup(
		value.completed,
		COMPLETED_LISTED_MAX,
		"completed",
	);
	if (filter === null || open === null || completed === null) return null;
	return { filter, open, completed };
}

/** The failure of a filter reply: 404, and the 409 codes, are told apart; a 400 is invalid-response. */
function filterFailureOf(reply: TaskReply | null): Failure {
	if (reply === null || reply.refused) return failureOf(reply);
	if (reply.status === 404) return { ok: false, error: "not-found" };
	if (reply.status === 409) {
		const code = isObject(reply.body) ? reply.body.error : undefined;
		if (code === "name_taken") return { ok: false, error: "name-taken" };
		if (code === "too_many_filters") {
			return { ok: false, error: "limit-reached" };
		}
		return { ok: false, error: "conflict" };
	}
	return failureOf(reply);
}

const INVALID_INPUT: Failure = { ok: false, error: "invalid-input" };

export async function searchTasks<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	query: SearchQuery,
): Promise<{ ok: true; value: SearchView } | Failure> {
	const preview = query.preview === true;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/search`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			signal,
			body: JSON.stringify(
				preview
					? { conditions: query.conditions, date: query.date, preview: true }
					: { conditions: query.conditions, date: query.date },
			),
		},
		[200],
		TODAY_MAX_REPLY_BYTES,
	);
	// The body is undefined on every other status, which no decoder accepts.
	const view = decodeSearch(reply?.body, preview);
	return view === null ? failureOf(reply) : { ok: true, value: view };
}

export async function listFilters<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	date: string,
): Promise<{ ok: true; value: FilterSummaryView[] } | Failure> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/filters?date=${encodeURIComponent(date)}`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		LIST_MAX_REPLY_BYTES,
	);
	const list = decodeFilterList(reply?.body);
	return list === null ? failureOf(reply) : { ok: true, value: list };
}

export async function getFilterTasks<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	date: string,
): Promise<{ ok: true; value: FilterTasksView } | Failure> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/filters/${encodeURIComponent(id)}/tasks?date=${encodeURIComponent(date)}`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200, 404],
		TODAY_MAX_REPLY_BYTES,
	);
	const view = reply?.status === 200 ? decodeFilterTasks(reply.body) : null;
	return view === null ? filterFailureOf(reply) : { ok: true, value: view };
}

/** The conditions of a request: checked, and not empty. */
function requestConditions(value: unknown): FilterConditions | null {
	const check = checkConditions(value);
	return check.ok && !isEmptyConditions(check.value) ? check.value : null;
}

export async function createFilter<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	input: NewFilterInput,
): Promise<{ ok: true; value: FilterView } | Failure> {
	const checked = checkProjectName(input.name);
	const conditions = requestConditions(input.conditions);
	if (!checked.ok || conditions === null) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/filters`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			signal,
			body: JSON.stringify({ name: checked.name, conditions }),
		},
		[201, 409],
		TASK_MAX_REPLY_BYTES,
	);
	const view = reply?.status === 201 ? decodeFilter(reply.body) : null;
	return view === null ? filterFailureOf(reply) : { ok: true, value: view };
}

export async function updateFilter<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	patch: FilterPatch,
): Promise<{ ok: true; value: FilterView } | Failure> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const body: { name?: string; conditions?: FilterConditions } = {};
	if (patch.name !== undefined) {
		const checked = checkProjectName(patch.name);
		if (!checked.ok) return INVALID_INPUT;
		body.name = checked.name;
	}
	if (patch.conditions !== undefined) {
		const conditions = requestConditions(patch.conditions);
		if (conditions === null) return INVALID_INPUT;
		body.conditions = conditions;
	}
	if (Object.keys(body).length === 0) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/filters/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			headers: taskHeaders(auth, true),
			signal,
			body: JSON.stringify(body),
		},
		[200, 404, 409],
		TASK_MAX_REPLY_BYTES,
	);
	const view = reply?.status === 200 ? decodeFilter(reply.body) : null;
	return view === null ? filterFailureOf(reply) : { ok: true, value: view };
}
