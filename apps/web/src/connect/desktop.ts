// The desktop app's adapter: the preload bridge, whose main process keeps the
// credential. A refused call rejects, and its error is dropped here.
import type {
	ConnectResult,
	DesktopBridge,
	FiltersBridge,
	PairingBridge,
	PairingResult,
	ProjectsBridge,
	ServerProbe,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
	WebConnectAdapter,
} from "@waw/api-contract/connect";
import type { QuickAddRequests } from "../quick-add/useQuickAdd.ts";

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
	"parse",
	"cancelParse",
	"create",
] as const satisfies readonly (keyof TasksBridge)[];

const TASK_DETAIL_CALLS = [
	"get",
	"update",
	"remove",
	"complete",
	"addSubtask",
	"labels",
	"createLabel",
] as const satisfies readonly (keyof TaskDetailBridge)[];

const PROJECT_CALLS = [
	"list",
	"sections",
	"tasks",
	"cascade",
	"inbox",
	"create",
	"update",
	"remove",
	"createSection",
	"renameSection",
	"removeSection",
	"move",
	"updateLabel",
	"removeLabel",
] as const satisfies readonly (keyof ProjectsBridge)[];

const FILTER_CALLS = [
	"search",
	"list",
	"tasks",
	"create",
	"update",
] as const satisfies readonly (keyof FiltersBridge)[];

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

/** The preload's task detail namespace when it has every detail call, else null. */
export function findDesktopTaskDetail(host: {
	wawDesktop?: unknown;
}): TaskDetailBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { taskDetail } = root as { taskDetail?: unknown };
	if (typeof taskDetail !== "object" || taskDetail === null) return null;
	const calls = taskDetail as Record<string, unknown>;
	return TASK_DETAIL_CALLS.every((name) => typeof calls[name] === "function")
		? (taskDetail as TaskDetailBridge)
		: null;
}

/** The preload's projects namespace when it has every project call, else null. */
export function findDesktopProjects(host: {
	wawDesktop?: unknown;
}): ProjectsBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { projects } = root as { projects?: unknown };
	if (typeof projects !== "object" || projects === null) return null;
	const calls = projects as Record<string, unknown>;
	return PROJECT_CALLS.every((name) => typeof calls[name] === "function")
		? (projects as ProjectsBridge)
		: null;
}

/** The preload's Upcoming namespace when it has `week`, else null. */
export function findDesktopUpcoming(host: {
	wawDesktop?: unknown;
}): UpcomingBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { upcoming } = root as { upcoming?: unknown };
	if (typeof upcoming !== "object" || upcoming === null) return null;
	return typeof (upcoming as Record<string, unknown>).week === "function"
		? (upcoming as UpcomingBridge)
		: null;
}

/** The preload's pairing namespace when it has `issue`, else null. */
export function findDesktopPairing(host: {
	wawDesktop?: unknown;
}): PairingBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { pairing } = root as { pairing?: unknown };
	if (typeof pairing !== "object" || pairing === null) return null;
	return typeof (pairing as Record<string, unknown>).issue === "function"
		? (pairing as PairingBridge)
		: null;
}

/** The preload's quick-add open requests when it offers them, else null. */
export function findDesktopQuickAddRequests(host: {
	wawDesktop?: unknown;
}): QuickAddRequests | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { onQuickAddRequest } = root as { onQuickAddRequest?: unknown };
	if (typeof onQuickAddRequest !== "function") return null;
	return {
		subscribe: (listener) =>
			(onQuickAddRequest as (listener: () => void) => () => void).call(
				root,
				listener,
			),
	};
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

export function createDesktopTaskDetailAdapter(
	bridge: TaskDetailBridge,
): TaskDetailBridge {
	return Object.freeze<TaskDetailBridge>({
		get: (id, date) => guard(() => bridge.get(id, date)),
		update: (id, patch, date) => guard(() => bridge.update(id, patch, date)),
		remove: (id) => guard(() => bridge.remove(id)),
		complete: (id, completed, date) =>
			guard(() => bridge.complete(id, completed, date)),
		addSubtask: (parentId, title) =>
			guard(() => bridge.addSubtask(parentId, title)),
		labels: () => guard(() => bridge.labels()),
		createLabel: (name) => guard(() => bridge.createLabel(name)),
	});
}

export function createDesktopProjectsAdapter(
	bridge: ProjectsBridge,
): ProjectsBridge {
	return Object.freeze<ProjectsBridge>({
		list: (date) => guard(() => bridge.list(date)),
		sections: (after) => guard(() => bridge.sections(after)),
		tasks: (id) => guard(() => bridge.tasks(id)),
		cascade: (id) => guard(() => bridge.cascade(id)),
		inbox: () => guard(() => bridge.inbox()),
		create: (input) => guard(() => bridge.create(input)),
		update: (id, patch) => guard(() => bridge.update(id, patch)),
		remove: (id) => guard(() => bridge.remove(id)),
		createSection: (projectId, name) =>
			guard(() => bridge.createSection(projectId, name)),
		renameSection: (id, name) => guard(() => bridge.renameSection(id, name)),
		removeSection: (id) => guard(() => bridge.removeSection(id)),
		move: (taskId, to, date) => guard(() => bridge.move(taskId, to, date)),
		updateLabel: (id, patch) => guard(() => bridge.updateLabel(id, patch)),
		removeLabel: (id) => guard(() => bridge.removeLabel(id)),
	});
}

export function createDesktopUpcomingAdapter(
	bridge: UpcomingBridge,
): UpcomingBridge {
	return Object.freeze<UpcomingBridge>({
		week: (query) => guard(() => bridge.week(query)),
	});
}

/** The preload's filters namespace when it has every filter call, else null. */
export function findDesktopFilters(host: {
	wawDesktop?: unknown;
}): FiltersBridge | null {
	const root = host.wawDesktop;
	if (typeof root !== "object" || root === null) return null;
	const { filters } = root as { filters?: unknown };
	if (typeof filters !== "object" || filters === null) return null;
	const calls = filters as Record<string, unknown>;
	return FILTER_CALLS.every((name) => typeof calls[name] === "function")
		? (filters as FiltersBridge)
		: null;
}

export function createDesktopFiltersAdapter(
	bridge: FiltersBridge,
): FiltersBridge {
	return Object.freeze<FiltersBridge>({
		search: (query) => guard(() => bridge.search(query)),
		list: (date) => guard(() => bridge.list(date)),
		tasks: (id, date) => guard(() => bridge.tasks(id, date)),
		create: (input) => guard(() => bridge.create(input)),
		update: (id, patch) => guard(() => bridge.update(id, patch)),
	});
}

export function createDesktopTasksAdapter(bridge: TasksBridge): TasksBridge {
	return Object.freeze<TasksBridge>({
		today: (query) => guard(() => bridge.today(query)),
		setCompleted: (id, completed, date) =>
			guard(() =>
				date === undefined
					? bridge.setCompleted(id, completed)
					: bridge.setCompleted(id, completed, date),
			),
		parse: (body) => guard(() => bridge.parse(body)),
		create: (input) => guard(() => bridge.create(input)),
		cancelParse: async () => {
			try {
				await bridge.cancelParse();
			} catch {
				// A refused cancel leaves nothing to cancel.
			}
		},
	});
}

export function createDesktopPairingAdapter(
	bridge: PairingBridge,
): PairingBridge {
	return Object.freeze<PairingBridge>({
		// `guard` keeps a resolved answer unchanged, so `limited` passes through.
		issue: () => guard(() => bridge.issue()) as Promise<PairingResult>,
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
