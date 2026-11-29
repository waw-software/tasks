// The web app's task calls, on its own origin. The session cookie of that origin
// is the credential, and no header names it.
import type { ConnectReply, TasksBridge } from "@waw/api-contract/connect";
import {
	fetchToday,
	setTaskCompleted,
	type TasksAuth,
} from "@waw/api-contract/today";

export type BrowserFetch = (
	url: string,
	init: RequestInit,
) => Promise<ConnectReply>;

type TaskRequest = Parameters<typeof fetchToday<AbortSignal>>[0];

const auth: TasksAuth = { kind: "cookie" };
const unreachable = { ok: false, error: "unreachable" } as const;

export function createBrowserTodayPort(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): TasksBridge {
	const timeoutMs = options.timeoutMs ?? 10_000;
	const request: TaskRequest = (url, init) =>
		fetcher(url, { ...init, credentials: "same-origin", cache: "no-store" });

	/** The signal covers the whole exchange, the reading of the body included. */
	async function bounded<T>(
		exchange: (signal: AbortSignal) => Promise<T>,
	): Promise<T | typeof unreachable> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const result = await exchange(controller.signal);
			// A body read that the timeout cut short is not a bad reply.
			return controller.signal.aborted ? unreachable : result;
		} catch {
			// The thrown error is dropped: it can name the URL or a header.
			return unreachable;
		} finally {
			clearTimeout(timer);
			// Cancelling a body does not end the request everywhere; an abort does.
			// The result is decided by now, so this cannot change it.
			controller.abort();
		}
	}

	return {
		today: (query) =>
			bounded((signal) => fetchToday(request, signal, origin, auth, query)),
		setCompleted: (id, completed) =>
			bounded((signal) =>
				setTaskCompleted(request, signal, origin, auth, id, completed),
			),
	};
}
