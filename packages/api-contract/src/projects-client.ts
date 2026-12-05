// The projects, sections and inbox calls of every app: decoders and requests. No TypeBox at runtime and no platform types.
import type { RequestFn } from "./connection-types.js";
import {
	checkProjectName,
	checkSectionName,
	COMPLETED_LISTED_MAX,
	nameKey,
	OPEN_LISTED_MAX,
	PROJECTS_MAX,
	type ProjectColorName,
	SECTIONS_MAX,
	SECTIONS_PAGE_MAX,
} from "./project-fields.js";
import type { TaskDetailResult } from "./task-detail-client.js";
import {
	decodeCount,
	decodeTaskGroup,
	detailFailureOf,
	isCalendarDate,
	isDateTime,
	isProjectColor,
	isTaskId,
	sendTaskRequest,
	TASK_MAX_REPLY_BYTES,
	TODAY_MAX_REPLY_BYTES,
	type TaskView,
	type TasksAuth,
	taskHeaders,
} from "./today-client.js";

/** The reply cap of the project list and a section page: 500 entries of 120-character names. */
export const LIST_MAX_REPLY_BYTES = 1_048_576;

export type ProjectView = {
	id: string;
	name: string;
	color: ProjectColorName;
	parentId: string | null;
	pinned: boolean;
	archivedAt: string | null;
	createdAt: string;
	openTasks: number;
};
export type SectionView = {
	id: string;
	projectId: string;
	name: string;
	createdAt: string;
};
export type ProjectSectionView = SectionView & { tasks: number };
export type ProjectListView = {
	projects: ProjectView[];
	counts: { inbox: number; today: number };
};
export type SectionPageView = { sections: SectionView[]; next: string | null };
export type CascadeCountsView = {
	tasks: number;
	sections: number;
	subProjects: number;
};
export type ProjectTasksView = {
	project: ProjectView;
	sections: ProjectSectionView[];
	tasks: TaskView[];
	count: number;
	completed: { tasks: TaskView[]; count: number };
};
export type InboxView = { tasks: TaskView[]; count: number };
export type NewProjectInput = {
	name: string;
	color?: ProjectColorName;
	parentId?: string;
	pinned?: boolean;
};
export type ProjectPatch = Partial<{
	name: string;
	color: ProjectColorName;
	parentId: string | null;
	pinned: boolean;
	archived: boolean;
}>;

const INVALID_INPUT = { ok: false, error: "invalid-input" } as const;

// The order of the create and update bodies.
const CREATE_KEYS = ["name", "color", "parentId", "pinned"] as const;
const UPDATE_KEYS = [
	"name",
	"color",
	"parentId",
	"pinned",
	"archived",
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeList<T>(
	value: unknown,
	max: number,
	decode: (item: unknown) => T | null,
): T[] | null {
	if (!Array.isArray(value) || value.length > max) return null;
	const items: T[] = [];
	for (const item of value as unknown[]) {
		const decoded = decode(item);
		if (decoded === null) return null;
		items.push(decoded);
	}
	return items;
}

/** A project with its own keys only; a bad id, colour, date or count refuses it. */
export function decodeProject(value: unknown): ProjectView | null {
	if (!isObject(value)) return null;
	const { id, name, color, parentId, pinned, archivedAt, createdAt } = value;
	const openTasks = decodeCount(value.openTasks);
	if (
		!isTaskId(id) ||
		typeof name !== "string" ||
		!isProjectColor(color) ||
		!(parentId === null || isTaskId(parentId)) ||
		typeof pinned !== "boolean" ||
		!(archivedAt === null || isDateTime(archivedAt)) ||
		!isDateTime(createdAt) ||
		openTasks === null
	) {
		return null;
	}
	return {
		id,
		name,
		color,
		parentId,
		pinned,
		archivedAt,
		createdAt,
		openTasks,
	};
}

/** A section with its own keys only. */
export function decodeSection(value: unknown): SectionView | null {
	if (!isObject(value)) return null;
	const { id, projectId, name, createdAt } = value;
	if (
		!isTaskId(id) ||
		!isTaskId(projectId) ||
		typeof name !== "string" ||
		!isDateTime(createdAt)
	) {
		return null;
	}
	return { id, projectId, name, createdAt };
}

/** A section of a project's task list: its own keys and the count of its tasks. */
export function decodeProjectSection(
	value: unknown,
): ProjectSectionView | null {
	if (!isObject(value)) return null;
	const section = decodeSection(value);
	const tasks = decodeCount(value.tasks);
	if (section === null || tasks === null) return null;
	return { ...section, tasks };
}

/** The project list: at most PROJECTS_MAX projects and the two counts. */
export function decodeProjectList(value: unknown): ProjectListView | null {
	if (!isObject(value) || !isObject(value.counts)) return null;
	const inbox = decodeCount(value.counts.inbox);
	const today = decodeCount(value.counts.today);
	const projects = decodeList(value.projects, PROJECTS_MAX, decodeProject);
	if (projects === null || inbox === null || today === null) return null;
	return { projects, counts: { inbox, today } };
}

/** A page of sections: at most SECTIONS_PAGE_MAX and the cursor of the next page. */
export function decodeSectionPage(value: unknown): SectionPageView | null {
	if (!isObject(value)) return null;
	const { next } = value;
	const sections = decodeList(value.sections, SECTIONS_PAGE_MAX, decodeSection);
	if (sections === null || !(next === null || isTaskId(next))) return null;
	return { sections, next };
}

/** What deleting a project removes with it. */
export function decodeCascadeCounts(value: unknown): CascadeCountsView | null {
	if (!isObject(value)) return null;
	const tasks = decodeCount(value.tasks);
	const sections = decodeCount(value.sections);
	const subProjects = decodeCount(value.subProjects);
	if (tasks === null || sections === null || subProjects === null) return null;
	return { tasks, sections, subProjects };
}

/** A project with its sections, its open tasks and its completed tasks. */
export function decodeProjectTasks(value: unknown): ProjectTasksView | null {
	if (!isObject(value)) return null;
	const project = decodeProject(value.project);
	const sections = decodeList(
		value.sections,
		SECTIONS_MAX,
		decodeProjectSection,
	);
	const open = decodeTaskGroup(value, OPEN_LISTED_MAX);
	const completed = decodeTaskGroup(value.completed, COMPLETED_LISTED_MAX);
	if (
		project === null ||
		sections === null ||
		open === null ||
		completed === null
	) {
		return null;
	}
	return {
		project,
		sections,
		tasks: open.tasks,
		count: open.count,
		completed: { tasks: completed.tasks, count: completed.count },
	};
}

/** The tasks without a project. */
export function decodeInbox(value: unknown): InboxView | null {
	const group = decodeTaskGroup(value, OPEN_LISTED_MAX);
	return group === null ? null : { tasks: group.tasks, count: group.count };
}

function sameId(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
}

function projectUrl(serverUrl: string, id: string): string {
	return `${serverUrl}/projects/${encodeURIComponent(id)}`;
}

function sectionUrl(serverUrl: string, id: string): string {
	return `${serverUrl}/sections/${encodeURIComponent(id)}`;
}

/** Lists the projects and the inbox and today counts of `date`. */
export async function listProjects<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	date: string,
): Promise<TaskDetailResult<ProjectListView>> {
	if (!isCalendarDate(date)) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/projects?date=${encodeURIComponent(date)}`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		LIST_MAX_REPLY_BYTES,
	);
	const list = decodeProjectList(reply?.body);
	return list === null ? detailFailureOf(reply) : { ok: true, value: list };
}

/** Lists a page of sections, from the start or after the section `after`. */
export async function listSections<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	after: string | null,
): Promise<TaskDetailResult<SectionPageView>> {
	if (after !== null && !isTaskId(after)) return INVALID_INPUT;
	const url =
		after === null
			? `${serverUrl}/sections`
			: `${serverUrl}/sections?after=${encodeURIComponent(after)}`;
	const reply = await sendTaskRequest(
		request,
		url,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		LIST_MAX_REPLY_BYTES,
	);
	const page = decodeSectionPage(reply?.body);
	return page === null ? detailFailureOf(reply) : { ok: true, value: page };
}

/** Reads a project with its sections and tasks. */
export async function getProjectTasks<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
): Promise<TaskDetailResult<ProjectTasksView>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${projectUrl(serverUrl, id)}/tasks`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TODAY_MAX_REPLY_BYTES,
	);
	const view = decodeProjectTasks(reply?.body);
	return view === null || !sameId(view.project.id, id)
		? detailFailureOf(reply)
		: { ok: true, value: view };
}

/** Reads what deleting a project would remove. */
export async function getCascadeCounts<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
): Promise<TaskDetailResult<CascadeCountsView>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		`${projectUrl(serverUrl, id)}/cascade`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TASK_MAX_REPLY_BYTES,
	);
	const counts = decodeCascadeCounts(reply?.body);
	return counts === null ? detailFailureOf(reply) : { ok: true, value: counts };
}

/** Reads the tasks that belong to no project. */
export async function getInbox<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
): Promise<TaskDetailResult<InboxView>> {
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/inbox`,
		{ method: "GET", headers: taskHeaders(auth, false), signal },
		[200],
		TODAY_MAX_REPLY_BYTES,
	);
	const inbox = decodeInbox(reply?.body);
	return inbox === null ? detailFailureOf(reply) : { ok: true, value: inbox };
}

/** Creates a project; the body holds only the keys that are set. */
export async function createProject<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	input: NewProjectInput,
): Promise<TaskDetailResult<ProjectView>> {
	if (typeof input.name !== "string") return INVALID_INPUT;
	const checked = checkProjectName(input.name);
	if (!checked.ok) return INVALID_INPUT;
	if (input.color !== undefined && !isProjectColor(input.color)) {
		return INVALID_INPUT;
	}
	if (input.parentId !== undefined && !isTaskId(input.parentId)) {
		return INVALID_INPUT;
	}
	if (input.pinned !== undefined && typeof input.pinned !== "boolean") {
		return INVALID_INPUT;
	}
	const body: Record<string, unknown> = {};
	for (const key of CREATE_KEYS) {
		if (input[key] !== undefined) body[key] = input[key];
	}
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/projects`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			body: JSON.stringify(body),
			signal,
		},
		[201, 409],
		TASK_MAX_REPLY_BYTES,
	);
	// Only a 201 is a success: a 409 body is never read as a project.
	const project = reply?.status === 201 ? decodeProject(reply.body) : null;
	return project === null || nameKey(project.name) !== nameKey(checked.name)
		? detailFailureOf(reply)
		: { ok: true, value: project };
}

/** Changes a project; the body holds exactly the keys of the patch. */
export async function updateProject<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	patch: ProjectPatch,
): Promise<TaskDetailResult<ProjectView>> {
	if (!isTaskId(id)) return INVALID_INPUT;
	const body: Record<string, unknown> = {};
	for (const key of UPDATE_KEYS) {
		if (!Object.hasOwn(patch, key)) continue;
		const field = patch[key];
		const valid =
			key === "name"
				? typeof field === "string" && checkProjectName(field).ok
				: key === "color"
					? isProjectColor(field)
					: key === "parentId"
						? field === null || isTaskId(field)
						: typeof field === "boolean";
		if (!valid) return INVALID_INPUT;
		body[key] = field;
	}
	if (Object.keys(body).length === 0) return INVALID_INPUT;
	const reply = await sendTaskRequest(
		request,
		projectUrl(serverUrl, id),
		{
			method: "PATCH",
			headers: taskHeaders(auth, true),
			body: JSON.stringify(body),
			signal,
		},
		[200, 409],
		TASK_MAX_REPLY_BYTES,
	);
	const project = reply?.status === 200 ? decodeProject(reply.body) : null;
	if (project !== null && sameId(project.id, id)) {
		return { ok: true, value: project };
	}
	return reply?.status === 200
		? { ok: false, error: "invalid-response" }
		: detailFailureOf(reply);
}

/** Deletes a project with its sections and tasks. */
export async function deleteProject<S>(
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
		projectUrl(serverUrl, id),
		{ method: "DELETE", headers: taskHeaders(auth, false), signal },
		[],
		TASK_MAX_REPLY_BYTES,
	);
	return reply?.status === 204
		? { ok: true, value: null }
		: detailFailureOf(reply);
}

/** Creates a section in a project. */
export async function createSection<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	projectId: string,
	name: string,
): Promise<TaskDetailResult<SectionView>> {
	if (
		!isTaskId(projectId) ||
		typeof name !== "string" ||
		!checkSectionName(name).ok
	) {
		return INVALID_INPUT;
	}
	const reply = await sendTaskRequest(
		request,
		`${serverUrl}/sections`,
		{
			method: "POST",
			headers: taskHeaders(auth, true),
			body: JSON.stringify({ projectId, name }),
			signal,
		},
		[201, 409],
		TASK_MAX_REPLY_BYTES,
	);
	// Only a 201 is a success: a 409 body is never read as a section.
	const section = reply?.status === 201 ? decodeSection(reply.body) : null;
	return section === null || !sameId(section.projectId, projectId)
		? detailFailureOf(reply)
		: { ok: true, value: section };
}

/** Renames a section. */
export async function renameSection<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
	id: string,
	name: string,
): Promise<TaskDetailResult<SectionView>> {
	if (!isTaskId(id) || typeof name !== "string" || !checkSectionName(name).ok) {
		return INVALID_INPUT;
	}
	const reply = await sendTaskRequest(
		request,
		sectionUrl(serverUrl, id),
		{
			method: "PATCH",
			headers: taskHeaders(auth, true),
			body: JSON.stringify({ name }),
			signal,
		},
		[200, 409],
		TASK_MAX_REPLY_BYTES,
	);
	const section = reply?.status === 200 ? decodeSection(reply.body) : null;
	if (section !== null && sameId(section.id, id)) {
		return { ok: true, value: section };
	}
	return reply?.status === 200
		? { ok: false, error: "invalid-response" }
		: detailFailureOf(reply);
}

/** Deletes a section with its tasks. */
export async function deleteSection<S>(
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
		sectionUrl(serverUrl, id),
		{ method: "DELETE", headers: taskHeaders(auth, false), signal },
		[],
		TASK_MAX_REPLY_BYTES,
	);
	return reply?.status === 204
		? { ok: true, value: null }
		: detailFailureOf(reply);
}
