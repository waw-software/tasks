// The desktop app's adapter: the preload bridge, whose main process keeps the
// credential. A refused call rejects, and its error is dropped here.
import type {
	ConnectResult,
	DesktopBridge,
	ServerProbe,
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

async function guard<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T>> {
	try {
		return await call();
	} catch {
		return { ok: false, error: "invalid-response" };
	}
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
