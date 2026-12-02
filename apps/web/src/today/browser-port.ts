// The web app's task calls, on its own origin. The session cookie of that origin
// is the credential, and no header names it.
import type { ConnectReply, QuickAddTasks } from "@waw/api-contract/connect";
import { createTransport } from "@waw/api-contract/connection";
import {
	createTask,
	fetchToday,
	parseQuickAdd,
	setTaskCompleted,
	type TasksAuth,
} from "@waw/api-contract/today";

export type BrowserFetch = (
	url: string,
	init: RequestInit,
) => Promise<ConnectReply>;

const auth: TasksAuth = { kind: "cookie" };
const unreachable = { ok: false, error: "unreachable" } as const;

export function createBrowserTodayPort(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): QuickAddTasks {
	// The transport omits credentials; this page's own-origin cookie is the credential.
	const transport = createTransport<AbortSignal>(
		(url, init) =>
			fetcher(url, { ...init, credentials: "same-origin", cache: "no-store" }),
		() => new AbortController(),
		options.timeoutMs ?? 10_000,
	);
	/** The in-flight parse's own controller; a newer parse or a cancel aborts it. */
	let parsing: AbortController | null = null;

	return {
		today: (query) =>
			transport.run((request, signal) =>
				fetchToday(request, signal, origin, auth, query),
			),
		setCompleted: (id, completed) =>
			transport.run((request, signal) =>
				setTaskCompleted(request, signal, origin, auth, id, completed),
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
