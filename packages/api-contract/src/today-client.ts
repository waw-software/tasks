// The Today client of every app: decoders and task requests. No TypeBox at runtime and no platform types.
import type { ConnectError } from "./connect.js";
import type {
	DeviceRequestInit,
	Failure,
	RequestFn,
} from "./connection-types.js";
import { DEVICE_TOKEN_ID_PATTERN } from "./credential-patterns.js";
import type {
	ParseResult,
	QuickAddToken,
	QuickAddTokenKind,
} from "./quick-add.js";
import {
	type ConnectReply,
	discardReplyBody,
	MAX_REPLY_BYTES,
	readReplyJson,
} from "./reply.js";
import { PROJECT_COLORS, type ProjectColorName } from "./project-fields.js";
import { LABEL_HUES } from "./task-fields.js";

export type { QuickAddToken, QuickAddTokenKind } from "./quick-add.js";

export type ProjectRefView = {
	id: string;
	name: string;
	color: ProjectColorName;
};

export type LabelView = {
	id: string;
	name: string;
	color: "green" | "blue" | "amber" | "violet";
};

export type TaskView = {
	id: string;
	title: string;
	priority: 1 | 2 | 3 | 4;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	completedAt: string | null;
	createdAt: string;
	// The decoder always fills them; they are optional so an M6 value still type-checks.
	description?: string | null;
	parentId?: string | null;
	labels?: LabelView[];
	subtasks?: { done: number; total: number };
	// M8: the decoder always fills them.
	project?: ProjectRefView | null;
	sectionId?: string | null;
};
export type GroupName = "overdue" | "today" | "completed" | "tomorrow";
export type GroupView = { tasks: TaskView[]; count: number };
export type TodayData = {
	date: string;
	overdue: GroupView;
	today: GroupView;
	completed: GroupView;
	tomorrow: GroupView;
	progress: { done: number; total: number; left: number };
};
export type TasksAuth = { kind: "bearer"; token: string } | { kind: "cookie" };

/** The reply limit of a single-task or detail call: a task with its description and a copy of it. */
export const TASK_MAX_REPLY_BYTES = 524_288;
export const TODAY_MAX_REPLY_BYTES = 16_777_216;

/** The most tasks a client lists per group: the server's TODAY_GROUP_LIMITS, held here without TypeBox. */
export const TODAY_LISTED_LIMITS: Readonly<Record<GroupName, number>> = {
	overdue: 500,
	today: 500,
	completed: 200,
	tomorrow: 20,
};

const taskId = new RegExp(DEVICE_TOKEN_ID_PATTERN);
const calendarDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const timeOfDay = /^([01]\d|2[0-3]):[0-5]\d$/;
const dateTime =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isTaskId(value: unknown): value is string {
	return typeof value === "string" && taskId.test(value);
}

function isPriority(value: unknown): value is TaskView["priority"] {
	return value === 1 || value === 2 || value === 3 || value === 4;
}

export function isCalendarDate(value: unknown): value is string {
	const parts = typeof value === "string" ? calendarDate.exec(value) : null;
	if (parts === null) return false;
	const year = Number(parts[1]);
	const month = Number(parts[2]) - 1;
	const day = Number(parts[3]);
	// Not Date.UTC: it reads the years 0 to 99 as 1900 to 1999.
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	return (
		year > 0 &&
		date.getUTCFullYear() === year &&
		date.getUTCMonth() === month &&
		date.getUTCDate() === day
	);
}

export function isDateTime(value: unknown): value is string {
	return (
		typeof value === "string" &&
		dateTime.test(value) &&
		// Date.parse reads 30 February as 2 March.
		isCalendarDate(value.slice(0, 10)) &&
		Number.isFinite(Date.parse(value))
	);
}

function isTime(value: unknown): value is string {
	return typeof value === "string" && timeOfDay.test(value);
}

/** A label with its own keys only; an unknown colour reads as green. */
export function decodeLabel(value: unknown): LabelView | null {
	if (!isObject(value)) return null;
	const { id, name, color } = value;
	if (!isTaskId(id) || typeof name !== "string" || typeof color !== "string") {
		return null;
	}
	return {
		id,
		name,
		color: (LABEL_HUES as readonly string[]).includes(color)
			? (color as LabelView["color"])
			: "green",
	};
}

function decodeLabels(value: unknown): LabelView[] | null {
	if (!Array.isArray(value)) return null;
	const labels: LabelView[] = [];
	for (const item of value as unknown[]) {
		const label = decodeLabel(item);
		if (label === null) return null;
		labels.push(label);
	}
	return labels;
}

function decodeSubtaskCount(
	value: unknown,
): { done: number; total: number } | null {
	if (!isObject(value)) return null;
	const done = decodeCount(value.done);
	const total = decodeCount(value.total);
	return done === null || total === null ? null : { done, total };
}

export function isProjectColor(value: unknown): value is ProjectColorName {
	return (
		typeof value === "string" &&
		(PROJECT_COLORS as readonly string[]).includes(value)
	);
}

/** A project reference with its own keys only; an unknown colour refuses it. */
export function decodeProjectRef(value: unknown): ProjectRefView | null {
	if (!isObject(value)) return null;
	const { id, name, color } = value;
	if (!isTaskId(id) || typeof name !== "string" || !isProjectColor(color)) {
		return null;
	}
	return { id, name, color };
}

export function decodeTask(value: unknown): TaskView | null {
	if (!isObject(value)) return null;
	const { id, title, priority, dueDate, completedAt, createdAt } = value;
	// A task of a server before M6 has neither key.
	const dueTime = value.dueTime ?? null;
	const recurrence = value.recurrence ?? null;
	// A task of a server before M7 has none of these four keys.
	const description =
		value.description === undefined ? null : value.description;
	const parentId = value.parentId === undefined ? null : value.parentId;
	const labels =
		value.labels === undefined
			? ([] as LabelView[])
			: decodeLabels(value.labels);
	const subtasks =
		value.subtasks === undefined
			? { done: 0, total: 0 }
			: decodeSubtaskCount(value.subtasks);
	// A task of a server before M8 has neither key.
	const project =
		value.project === undefined || value.project === null
			? null
			: decodeProjectRef(value.project);
	const sectionId = value.sectionId === undefined ? null : value.sectionId;
	if (
		!isTaskId(id) ||
		typeof title !== "string" ||
		!isPriority(priority) ||
		(value.project != null && project === null) ||
		!(sectionId === null || isTaskId(sectionId)) ||
		!(dueDate === null || isCalendarDate(dueDate)) ||
		!(dueTime === null || isTime(dueTime)) ||
		!(recurrence === null || typeof recurrence === "string") ||
		!(completedAt === null || isDateTime(completedAt)) ||
		!isDateTime(createdAt) ||
		!(description === null || typeof description === "string") ||
		!(parentId === null || isTaskId(parentId)) ||
		labels === null ||
		subtasks === null
	) {
		return null;
	}
	return {
		id,
		title,
		priority,
		dueDate,
		dueTime,
		recurrence,
		completedAt,
		createdAt,
		description,
		parentId,
		labels,
		subtasks,
		project,
		sectionId,
	};
}

export type ParseView = ParseResult;

const TOKEN_KINDS: readonly QuickAddTokenKind[] = [
	"date",
	"time",
	"recurrence",
	"priority",
	"project",
	"label",
];

/** Whether offset `index` falls between the two halves of a surrogate pair. */
function insidePair(text: string, index: number): boolean {
	if (index <= 0 || index >= text.length) return false;
	const before = text.charCodeAt(index - 1);
	const after = text.charCodeAt(index);
	return (
		before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
	);
}

/** The tokens of a known kind; a token of another kind is skipped. Null when one is malformed. */
function decodeTokens(value: unknown, text: string): QuickAddToken[] | null {
	if (!Array.isArray(value)) return null;
	const tokens: QuickAddToken[] = [];
	let previousEnd = 0;
	for (const item of value as unknown[]) {
		if (!isObject(item)) return null;
		const { kind, start, end } = item;
		if (typeof kind !== "string") return null;
		if (!TOKEN_KINDS.includes(kind as QuickAddTokenKind)) continue;
		if (
			typeof start !== "number" ||
			typeof end !== "number" ||
			!Number.isSafeInteger(start) ||
			!Number.isSafeInteger(end) ||
			start < 0 ||
			start >= end ||
			end > text.length ||
			start < previousEnd ||
			insidePair(text, start) ||
			insidePair(text, end)
		) {
			return null;
		}
		tokens.push({ kind: kind as QuickAddTokenKind, start, end });
		previousEnd = end;
	}
	return tokens;
}

/** The parse reply of the text sent, or null when it is stale or malformed. Added fields are dropped. */
export function decodeParseResult(
	value: unknown,
	text: string,
): ParseView | null {
	if (!isObject(value) || value.text !== text) return null;
	const { title, dueDate, dueTime, recurrence, priority, project, labels } =
		value;
	if (
		typeof title !== "string" ||
		!(dueDate === null || isCalendarDate(dueDate)) ||
		!(dueTime === null || isTime(dueTime)) ||
		!(priority === null || isPriority(priority)) ||
		!(project === null || typeof project === "string") ||
		!Array.isArray(labels)
	) {
		return null;
	}
	let decodedRecurrence: ParseView["recurrence"] = null;
	if (recurrence !== null) {
		if (
			!isObject(recurrence) ||
			typeof recurrence.rule !== "string" ||
			typeof recurrence.text !== "string"
		) {
			return null;
		}
		decodedRecurrence = { rule: recurrence.rule, text: recurrence.text };
	}
	const names: unknown[] = labels;
	const decodedLabels: string[] = [];
	for (const name of names) {
		if (typeof name !== "string") return null;
		decodedLabels.push(name);
	}
	if (new Set(decodedLabels).size !== decodedLabels.length) return null;
	const tokens = decodeTokens(value.tokens, text);
	if (tokens === null) return null;
	return {
		text,
		title,
		dueDate,
		dueTime,
		recurrence: decodedRecurrence,
		priority,
		project,
		labels: decodedLabels,
		tokens,
	};
}

export function decodeCount(value: unknown): number | null {
	if (typeof value !== "number") return null;
	if (!Number.isSafeInteger(value) || value < 0) return null;
	// -0 passes both checks.
	return value === 0 ? 0 : value;
}

/**
 * Lists at most `limit` tasks and reads none after them. A count below the listed
 * length is accepted: the server reads its counts and its lists separately.
 */
export function decodeTaskGroup(
	value: unknown,
	limit: number,
): GroupView | null {
	if (!isObject(value)) return null;
	const { tasks } = value;
	const count = decodeCount(value.count);
	if (!Array.isArray(tasks) || count === null) return null;
	const listed: TaskView[] = [];
	for (let index = 0; index < Math.min(tasks.length, limit); index += 1) {
		const task = decodeTask(tasks[index]);
		if (task === null) return null;
		listed.push(task);
	}
	return { tasks: listed, count };
}

function decodeProgress(value: unknown): TodayData["progress"] | null {
	if (!isObject(value)) return null;
	const done = decodeCount(value.done);
	const total = decodeCount(value.total);
	const left = decodeCount(value.left);
	if (done === null || total === null || left === null) return null;
	return total === done + left ? { done, total, left } : null;
}

export function decodeToday(value: unknown): TodayData | null {
	if (!isObject(value)) return null;
	const { date } = value;
	const group = (name: GroupName) =>
		decodeTaskGroup(value[name], TODAY_LISTED_LIMITS[name]);
	const overdue = group("overdue");
	const today = group("today");
	const completed = group("completed");
	const tomorrow = group("tomorrow");
	const progress = decodeProgress(value.progress);
	if (
		!isCalendarDate(date) ||
		overdue === null ||
		today === null ||
		completed === null ||
		tomorrow === null ||
		progress === null
	) {
		return null;
	}
	return { date, overdue, today, completed, tomorrow, progress };
}

export type TaskReply = {
	status: number;
	body: unknown; // only of a `bodyStatuses` reply
	refused: boolean; // the WAW server's own 401
	forbidden: unknown; // the `error` of a 403
};

/** The reply's JSON within the size limit; undefined when it has none. */
async function readBody(
	response: ConnectReply,
	maxBytes: number = MAX_REPLY_BYTES,
): Promise<unknown> {
	const read = await readReplyJson(response, maxBytes);
	return read.kind === "json" ? read.value : undefined;
}

/** The `error` of a refusal's body. */
async function errorOf(response: ConnectReply): Promise<unknown> {
	try {
		const body = await readBody(response);
		return isObject(body) ? body.error : undefined;
	} catch {
		// The status arrived, so the server was reached.
		return undefined;
	}
}

/**
 * One authorized request. The body is read only on a status of `bodyStatuses`,
 * within `maxBytes`, and on 401 and 403, within the reply size limit, and
 * disposed of otherwise. Null when the request or a body read throws; the error
 * is dropped, it can name the URL or a header.
 */
export async function sendTaskRequest<S>(
	request: RequestFn<S>,
	url: string,
	init: Pick<DeviceRequestInit<S>, "method" | "headers" | "signal" | "body">,
	bodyStatuses: readonly number[],
	maxBytes: number,
): Promise<TaskReply | null> {
	try {
		const response: ConnectReply = await request(url, {
			...init,
			redirect: "error",
		});
		const { status } = response;
		// A 401 of a proxy says nothing about the token; only the server's body does.
		const refused =
			status === 401 && (await errorOf(response)) === "unauthorized";
		const forbidden = status === 403 ? await errorOf(response) : undefined;
		const body = bodyStatuses.includes(status)
			? await readBody(response, maxBytes)
			: undefined;
		discardReplyBody(response);
		return { status, body, refused, forbidden };
	} catch {
		return null;
	}
}

function replyError(reply: TaskReply): ConnectError {
	if (reply.refused) return "unauthorized";
	if (reply.status !== 403) return "invalid-response";
	return reply.forbidden === "https_required"
		? "https-required"
		: "csrf-forbidden";
}

/** The failure of a reply that is not the expected one. */
export function failureOf(reply: TaskReply | null): Failure {
	return {
		ok: false,
		error: reply === null ? "unreachable" : replyError(reply),
	};
}

/** The failure of a reply of a detail call: 400, 404 and 409 are told apart. */
export function detailFailureOf(reply: TaskReply | null): Failure {
	if (reply === null || reply.refused) return failureOf(reply);
	if (reply.status === 400) return { ok: false, error: "invalid-input" };
	if (reply.status === 404) return { ok: false, error: "not-found" };
	if (reply.status === 409) {
		const code = isObject(reply.body) ? reply.body.error : undefined;
		if (code === "name_taken") return { ok: false, error: "name-taken" };
		if (code === "too_many_projects" || code === "too_many_sections") {
			return { ok: false, error: "limit-reached" };
		}
		return { ok: false, error: "conflict" };
	}
	return failureOf(reply);
}

/** A cookie is the platform's to send: no header names it. */
export function taskHeaders(
	auth: TasksAuth,
	json: boolean,
): Record<string, string> {
	const base: Record<string, string> =
		auth.kind === "bearer"
			? { accept: "application/json", authorization: `Bearer ${auth.token}` }
			: { accept: "application/json" };
	return json ? { ...base, "content-type": "application/json" } : base;
}

function headers(auth: TasksAuth): Record<string, string> {
	return taskHeaders(auth, false);
}

function jsonHeaders(auth: TasksAuth): Record<string, string> {
	return taskHeaders(auth, true);
}

export async function fetchToday<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	query: { date: string; tz: string },
): Promise<{ ok: true; value: TodayData } | Failure> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/today?date=${encodeURIComponent(query.date)}&tz=${encodeURIComponent(query.tz)}`,
		{ method: "GET", headers: headers(auth), signal },
		[200],
		TODAY_MAX_REPLY_BYTES,
	);
	// The body is undefined on every other status, which no decoder accepts.
	const data = decodeToday(reply?.body);
	return data === null || data.date !== query.date
		? failureOf(reply)
		: { ok: true, value: data };
}

export async function setTaskCompleted<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	completed: boolean,
	date?: string,
): Promise<{ ok: true; value: TaskView } | Failure> {
	// Checked before the URL: ".." would name another path.
	if (!isTaskId(id)) return { ok: false, error: "invalid-response" };
	const action = completed ? "complete" : "uncomplete";
	// Without a date the request is exactly the M6 one: no body, no content type.
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/tasks/${encodeURIComponent(id)}/${action}`,
		date === undefined
			? { method: "POST", headers: headers(auth), signal }
			: {
					method: "POST",
					headers: jsonHeaders(auth),
					body: JSON.stringify({ date }),
					signal,
				},
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const task = decodeTask(reply?.body);
	return task === null ||
		task.id.toLowerCase() !== id.toLowerCase() ||
		(task.completedAt !== null) !== completed
		? failureOf(reply)
		: { ok: true, value: task };
}

export async function parseQuickAdd<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	body: { text: string; date: string },
): Promise<{ ok: true; value: ParseView } | Failure> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/parse`,
		{
			method: "POST",
			headers: jsonHeaders(auth),
			body: JSON.stringify({ text: body.text, date: body.date }),
			signal,
		},
		[200],
		MAX_REPLY_BYTES,
	);
	const view = decodeParseResult(reply?.body, body.text);
	return view === null ? failureOf(reply) : { ok: true, value: view };
}

export type NewTaskInput = {
	title: string;
	dueDate?: string;
	dueTime?: string;
	recurrence?: string;
	priority?: 1 | 2 | 3 | 4;
	labels?: string[];
	description?: string;
	parentId?: string;
	projectId?: string;
};

/** The create body: a key is written only when it is set, so a plain title stays {"title":...}. */
export function createTaskBody(input: NewTaskInput): string {
	const body: Record<string, string | number | string[]> = {
		title: input.title,
	};
	if (input.dueDate != null) body.dueDate = input.dueDate;
	if (input.dueTime != null) body.dueTime = input.dueTime;
	if (input.recurrence != null) body.recurrence = input.recurrence;
	if (input.priority != null) body.priority = input.priority;
	if (input.labels !== undefined && input.labels.length > 0) {
		body.labels = input.labels;
	}
	if (input.description != null) body.description = input.description;
	if (input.parentId != null) body.parentId = input.parentId;
	if (input.projectId != null) body.projectId = input.projectId;
	return JSON.stringify(body);
}

export async function createTask<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	input: NewTaskInput,
): Promise<{ ok: true; value: TaskView } | Failure> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/tasks`,
		{
			method: "POST",
			headers: jsonHeaders(auth),
			body: createTaskBody(input),
			signal,
		},
		[201],
		TASK_MAX_REPLY_BYTES,
	);
	const task = decodeTask(reply?.body);
	return task === null ? failureOf(reply) : { ok: true, value: task };
}
