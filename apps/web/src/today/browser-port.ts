// The web app's task calls, on its own origin. The session cookie of that origin
// is the credential, and no header names it.
import type {
	ConnectReply,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import { createTransport } from "@waw/api-contract/connection";
import {
	completeTask,
	createLabel,
	createTask,
	deleteTask,
	fetchToday,
	getTask,
	listLabels,
	parseQuickAdd,
	setTaskCompleted,
	type TasksAuth,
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
