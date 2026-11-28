// The transport of the connection core every app shares. No platform types: each
// app passes its own fetch and abort controller.
import { discardReplyBody } from "./connect.js";
import type {
	AbortPort,
	ConnectSignal,
	Failure,
	PlatformFetch,
	RequestFn,
	Transport,
} from "./connection-types.js";

// The timers every client runtime has; the package compiles without their types.
declare function setTimeout(handler: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

export const DEFAULT_TIMEOUT_MS = 10_000;

const unreachable = (): Failure => ({ ok: false, error: "unreachable" });

export function createTransport<S extends ConnectSignal>(
	fetch: PlatformFetch<S>,
	makeController: AbortPort<S>,
	timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Transport<S> {
	/** The request function of one run, closed once the run's signal aborts. */
	const requestFor =
		(run: S): RequestFn<S> =>
		async (url, init) => {
			run.throwIfAborted();
			const reply = await fetch(url, {
				...init,
				redirect: "error",
				credentials: "omit",
				cache: "no-store",
			});
			if (run.aborted) {
				discardReplyBody(reply);
				run.throwIfAborted();
			}
			return reply;
		};

	return {
		async run(exchange, options) {
			const cancel = options?.cancel;
			if (cancel?.aborted) return unreachable();
			const controller = makeController();
			const { signal } = controller;
			const abort = () => controller.abort();
			const timer = setTimeout(abort, options?.timeoutMs ?? timeoutMs);
			cancel?.addEventListener("abort", abort, { once: true });
			// An exchange that waits for something deaf to the signal must not hold the run.
			const aborted = new Promise<Failure>((resolve) => {
				signal.addEventListener("abort", () => resolve(unreachable()), {
					once: true,
				});
			});
			try {
				const result = await Promise.race([
					exchange(requestFor(signal), signal),
					aborted,
				]);
				// A body read cut by the abort can look like an invalid response.
				return signal.aborted ? unreachable() : result;
			} catch {
				// The thrown error is dropped: it can name the URL or a header.
				return unreachable();
			} finally {
				clearTimeout(timer);
				cancel?.removeEventListener("abort", abort);
				// Electron's net.fetch does not end a request when its body is
				// cancelled; the abort does. The result is already decided.
				controller.abort();
			}
		},
	};
}
