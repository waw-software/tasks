import {
	type IpcEventLike,
	type IpcMainLike,
	registerConnectHandlers,
} from "./ipc";
import { createShutdown, type Shutdown } from "./lifecycle";
import type { DesktopConnection } from "./types";

/**
 * Puts the connection behind the IPC handlers. From the first quit request on,
 * every call is refused while the connection discards an unsaved credential.
 */
export function wireConnection(deps: {
	ipc: IpcMainLike;
	connection: DesktopConnection;
	isTrustedSender: (event: IpcEventLike) => boolean;
	quit(): void;
	timeoutMs?: number;
}): Shutdown {
	const shutdown = createShutdown({
		discard: (timeoutMs) => deps.connection.discard(timeoutMs),
		quit: deps.quit,
		...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
	});
	registerConnectHandlers(
		deps.ipc,
		deps.connection,
		(event) => !shutdown.isShuttingDown() && deps.isTrustedSender(event),
	);
	return shutdown;
}
