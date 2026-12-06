// The web app's task calls, on its own origin. The session cookie of that origin
// is the credential, and no header names it.
import type {
	ConnectReply,
	FiltersBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import { createTransport } from "@waw/api-contract/connection";
import {
	completeTask,
	createFilter,
	createLabel,
	createProject,
	createSection,
	createTask,
	deleteLabel,
	deleteProject,
	deleteSection,
	deleteTask,
	fetchToday,
	fetchUpcoming,
	getCascadeCounts,
	getFilterTasks,
	getInbox,
	getProjectTasks,
	getTask,
	listFilters,
	listLabels,
	listProjects,
	listSections,
	parseQuickAdd,
	renameSection,
	searchTasks,
	setTaskCompleted,
	type TasksAuth,
	updateFilter,
	updateLabel,
	updateProject,
	updateTask,
} from "@waw/api-contract/today";

export type BrowserFetch = (
	url: string,
	init: RequestInit,
) => Promise<ConnectReply>;

const auth: TasksAuth = { kind: "cookie" };
const unreachable = { ok: false, error: "unreachable" } as const;

function createCookieTransport(
	fetcher: BrowserFetch,
	options: { timeoutMs?: number },
) {
	// The transport omits credentials; this page's own-origin cookie is the credential.
	return createTransport<AbortSignal>(
		(url, init) =>
			fetcher(url, { ...init, credentials: "same-origin", cache: "no-store" }),
		() => new AbortController(),
		options.timeoutMs ?? 10_000,
	);
}

export function createBrowserTaskDetailPort(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): TaskDetailBridge {
	const transport = createCookieTransport(fetcher, options);
	return Object.freeze<TaskDetailBridge>({
		get: (id, date) =>
			transport.run((request, signal) =>
				getTask(request, signal, origin, auth, id, date),
			),
		update: (id, patch, date) =>
			transport.run((request, signal) =>
				updateTask(request, signal, origin, auth, id, patch, date),
			),
		remove: (id) =>
			transport.run((request, signal) =>
				deleteTask(request, signal, origin, auth, id),
			),
		complete: (id, completed, date) =>
			transport.run((request, signal) =>
				completeTask(request, signal, origin, auth, id, completed, date),
			),
		addSubtask: (parentId, title) =>
			transport.run((request, signal) =>
				createTask(request, signal, origin, auth, { title, parentId }),
			),
		labels: () =>
			transport.run((request, signal) =>
				listLabels(request, signal, origin, auth),
			),
		createLabel: (name) =>
			transport.run((request, signal) =>
				createLabel(request, signal, origin, auth, name),
			),
	});
}

export function createBrowserProjectsPort(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): ProjectsBridge {
	const transport = createCookieTransport(fetcher, options);
	return Object.freeze<ProjectsBridge>({
		list: (date) =>
			transport.run((request, signal) =>
				listProjects(request, signal, origin, auth, date),
			),
		sections: (after) =>
			transport.run((request, signal) =>
				listSections(request, signal, origin, auth, after),
			),
		tasks: (id) =>
			transport.run((request, signal) =>
				getProjectTasks(request, signal, origin, auth, id),
			),
		cascade: (id) =>
			transport.run((request, signal) =>
				getCascadeCounts(request, signal, origin, auth, id),
			),
		inbox: () =>
			transport.run((request, signal) =>
				getInbox(request, signal, origin, auth),
			),
		create: (input) =>
			transport.run((request, signal) =>
				createProject(request, signal, origin, auth, input),
			),
		update: (id, patch) =>
			transport.run((request, signal) =>
				updateProject(request, signal, origin, auth, id, patch),
			),
		remove: (id) =>
			transport.run((request, signal) =>
				deleteProject(request, signal, origin, auth, id),
			),
		createSection: (projectId, name) =>
			transport.run((request, signal) =>
				createSection(request, signal, origin, auth, projectId, name),
			),
		renameSection: (id, name) =>
			transport.run((request, signal) =>
				renameSection(request, signal, origin, auth, id, name),
			),
		removeSection: (id) =>
			transport.run((request, signal) =>
				deleteSection(request, signal, origin, auth, id),
			),
		move: (taskId, to, date) =>
			transport.run((request, signal) =>
				updateTask(
					request,
					signal,
					origin,
					auth,
					taskId,
					{ projectId: to.projectId, sectionId: to.sectionId },
					date,
				),
			),
		updateLabel: (id, patch) =>
			transport.run((request, signal) =>
				updateLabel(request, signal, origin, auth, id, patch),
			),
		removeLabel: (id) =>
			transport.run((request, signal) =>
				deleteLabel(request, signal, origin, auth, id),
			),
	});
}

/** The fetcher comes first and the origin second, the order of the M9 plan. */
export function createBrowserUpcomingPort(
	fetcher: BrowserFetch,
	origin: string,
	options: { timeoutMs?: number } = {},
): UpcomingBridge {
	const transport = createCookieTransport(fetcher, options);
	return Object.freeze<UpcomingBridge>({
		week: (query) =>
			transport.run((request, signal) =>
				fetchUpcoming(request, signal, origin, auth, query),
			),
	});
}

export function createBrowserFiltersPort(
	fetcher: BrowserFetch,
	origin: string,
	options: { timeoutMs?: number } = {},
): FiltersBridge {
	const transport = createCookieTransport(fetcher, options);
	return Object.freeze<FiltersBridge>({
		search: (query) =>
			transport.run((request, signal) =>
				searchTasks(request, signal, origin, auth, query),
			),
		list: (date) =>
			transport.run((request, signal) =>
				listFilters(request, signal, origin, auth, date),
			),
		tasks: (id, date) =>
			transport.run((request, signal) =>
				getFilterTasks(request, signal, origin, auth, id, date),
			),
		create: (input) =>
			transport.run((request, signal) =>
				createFilter(request, signal, origin, auth, input),
			),
		update: (id, patch) =>
			transport.run((request, signal) =>
				updateFilter(request, signal, origin, auth, id, patch),
			),
	});
}

export function createBrowserTodayPort(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): TasksBridge {
	const transport = createCookieTransport(fetcher, options);
	/** The in-flight parse's own controller; a newer parse or a cancel aborts it. */
	let parsing: AbortController | null = null;

	return {
		today: (query) =>
			transport.run((request, signal) =>
				fetchToday(request, signal, origin, auth, query),
			),
		setCompleted: (id, completed, date) =>
			transport.run((request, signal) =>
				setTaskCompleted(request, signal, origin, auth, id, completed, date),
			),
		parse: async (body) => {
			parsing?.abort();
			const own = new AbortController();
			parsing = own;
			try {
				const result = await transport.run(
					(request, signal) =>
						parseQuickAdd(request, signal, origin, auth, body),
					{ cancel: own.signal },
				);
				// A cancel that came after the transport decided still wins.
				return own.signal.aborted ? unreachable : result;
			} finally {
				if (parsing === own) parsing = null;
			}
		},
		cancelParse: async () => {
			parsing?.abort();
			parsing = null;
		},
		create: (input) =>
			transport.run((request, signal) =>
				createTask(request, signal, origin, auth, input),
			),
	};
}
