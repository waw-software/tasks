import { registerFiltersHandlers } from "./filters-ipc";
import {
	type IpcEventLike,
	type IpcMainLike,
	registerConnectHandlers,
} from "./ipc";
import { createShutdown, type Shutdown } from "./lifecycle";
import { registerPairingHandlers } from "./pairing-ipc";
import { registerProjectsHandlers } from "./projects-ipc";
import { registerTaskDetailHandlers } from "./task-detail-ipc";
import { registerTasksHandlers } from "./tasks-ipc";
import type { DesktopConnection } from "./types";
import { registerUpcomingHandlers } from "./upcoming-ipc";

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
	const isTrusted = (event: IpcEventLike) =>
		!shutdown.isShuttingDown() && deps.isTrustedSender(event);
	registerConnectHandlers(deps.ipc, deps.connection, isTrusted);
	registerTasksHandlers(deps.ipc, deps.connection.tasks, isTrusted);
	registerUpcomingHandlers(deps.ipc, deps.connection.upcoming, isTrusted);
	registerTaskDetailHandlers(deps.ipc, deps.connection.taskDetail, isTrusted);
	registerProjectsHandlers(deps.ipc, deps.connection.projects, isTrusted);
	registerFiltersHandlers(deps.ipc, deps.connection.filters, isTrusted);
	registerPairingHandlers(deps.ipc, deps.connection.pairing, isTrusted);
	return shutdown;
}
