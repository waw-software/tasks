// The desktop app's adapter: the preload bridge, whose main process keeps the
// credential. A refused call rejects, and its error is dropped here.
import type {
	ConnectResult,
	DesktopBridge,
	ServerProbe,
	TasksBridge,
	WebConnectAdapter,
} from "@waw/api-contract/connect";

/** A probe answer; "refused" means the bridge refused the call, not that the server failed. */
export type ProbeReply =
	| ConnectResult<ServerProbe>
	| { ok: false; error: "refused" };

export type DesktopConnectAdapter = WebConnectAdapter & {
	probe(origin: string): Promise<ProbeReply>;
};

const CALLS = [
	"load",
	"submit",
	"recheck",
	"acknowledgeLimited",
	"signOut",
	"probe",
] as const satisfies readonly (keyof DesktopBridge["connect"])[];

const TASK_CALLS = [
	"today",
	"setCompleted",
] as const satisfies readonly (keyof TasksBridge)[];

export function findDesktopBridge(host: {
	wawDesktop?: unknown;
}): DesktopBridge["connect"] | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { connect } = root as { connect?: unknown };
	if (typeof connect !== "object" || connect === null) return null;
	const calls = connect as Record<string, unknown>;
	return CALLS.every((name) => typeof calls[name] === "function")
		? (connect as DesktopBridge["connect"])
		: null;
}

/** The preload's tasks namespace when it has every task call, else null. */
export function findDesktopTasks(host: {
	wawDesktop?: unknown;
}): TasksBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { tasks } = root as { tasks?: unknown };
	if (typeof tasks !== "object" || tasks === null) return null;
	const calls = tasks as Record<string, unknown>;
	return TASK_CALLS.every((name) => typeof calls[name] === "function")
		? (tasks as TasksBridge)
		: null;
}

async function guard<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T>> {
	try {
		return await call();
	} catch {
		return { ok: false, error: "invalid-response" };
	}
}

export function createDesktopTasksAdapter(bridge: TasksBridge): TasksBridge {
	return Object.freeze<TasksBridge>({
		today: (query) => guard(() => bridge.today(query)),
		setCompleted: (id, completed) =>
			guard(() => bridge.setCompleted(id, completed)),
	});
}

export function createDesktopConnectAdapter(
	bridge: DesktopBridge["connect"],
): DesktopConnectAdapter {
	return Object.freeze<DesktopConnectAdapter>({
		load: () => guard(() => bridge.load()),
		submit: (input) => guard(() => bridge.submit(input)),
		recheck: () => guard(() => bridge.recheck()),
		acknowledgeLimited: () => guard(() => bridge.acknowledgeLimited()),
		signOut: () => guard(() => bridge.signOut()),
		async probe(origin) {
			try {
				return await bridge.probe(origin);
			} catch {
				return { ok: false, error: "refused" };
			}
		},
	});
}
