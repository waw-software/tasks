// A sandboxed preload can require only `electron`, so the contract is a type-only import.
import type {
	DesktopBridge,
	FiltersBridge,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import {
	CONNECT_CHANNELS,
	FILTERS_CHANNELS,
	PAIRING_CHANNELS,
	PROJECTS_CHANNELS,
	QUICK_ADD_CHANNELS,
	TASK_DETAIL_CHANNELS,
	TASKS_CHANNELS,
	UPCOMING_CHANNELS,
} from "./channels";

export type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/** Listens on a channel; the returned function stops it. */
export type Listen = (
	channel: string,
	handler: (...args: unknown[]) => void,
) => () => void;

/** The desktop bridge with the quick-add task calls and the quick-add request. */
export type DesktopQuickAddBridge = DesktopBridge & {
	tasks: TasksBridge;
	upcoming: UpcomingBridge;
	taskDetail: TaskDetailBridge;
	projects: ProjectsBridge;
	filters: FiltersBridge;
	pairing: PairingBridge;
	onQuickAddRequest(listener: () => void): () => void;
};

/** Each call forwards to the main process on its own channel; no other channel is reachable. */
export function createBridge(
	invoke: Invoke,
	listen: Listen,
): DesktopQuickAddBridge {
	let current: (() => void) | null = null;

	// The main process owns the answers, so their types are the contract's.
	function forward<T>(channel: string, ...args: unknown[]): Promise<T> {
		return invoke(channel, ...args) as Promise<T>;
	}

	return Object.freeze({
		connect: Object.freeze<DesktopBridge["connect"]>({
			load: () => forward(CONNECT_CHANNELS.load),
			submit: (input) => forward(CONNECT_CHANNELS.submit, input),
			recheck: () => forward(CONNECT_CHANNELS.recheck),
			acknowledgeLimited: () => forward(CONNECT_CHANNELS.acknowledgeLimited),
			signOut: () => forward(CONNECT_CHANNELS.signOut),
			probe: (text) => forward(CONNECT_CHANNELS.probe, text),
		}),
		tasks: Object.freeze<TasksBridge>({
			today: (query) => forward(TASKS_CHANNELS.today, query),
			setCompleted: (id, completed, date) =>
				date === undefined
					? forward(TASKS_CHANNELS.setCompleted, id, completed)
					: forward(TASKS_CHANNELS.setCompleted, id, completed, date),
			parse: (body) => forward(TASKS_CHANNELS.parse, body),
			cancelParse: () => forward(TASKS_CHANNELS.cancelParse),
			create: (input) => forward(TASKS_CHANNELS.create, input),
		}),
		upcoming: Object.freeze<UpcomingBridge>({
			week: (query) => forward(UPCOMING_CHANNELS.week, query),
		}),
		taskDetail: Object.freeze<TaskDetailBridge>({
			get: (id, date) => forward(TASK_DETAIL_CHANNELS.get, id, date),
			update: (id, patch, date) =>
				forward(TASK_DETAIL_CHANNELS.update, id, patch, date),
			remove: (id) => forward(TASK_DETAIL_CHANNELS.remove, id),
			complete: (id, completed, date) =>
				forward(TASK_DETAIL_CHANNELS.complete, id, completed, date),
			addSubtask: (parentId, title) =>
				forward(TASK_DETAIL_CHANNELS.addSubtask, parentId, title),
			labels: () => forward(TASK_DETAIL_CHANNELS.labels),
			createLabel: (name) => forward(TASK_DETAIL_CHANNELS.createLabel, name),
		}),
		projects: Object.freeze<ProjectsBridge>({
			list: (date) => forward(PROJECTS_CHANNELS.list, date),
			sections: (after) => forward(PROJECTS_CHANNELS.sections, after),
			tasks: (id) => forward(PROJECTS_CHANNELS.tasks, id),
			cascade: (id) => forward(PROJECTS_CHANNELS.cascade, id),
			inbox: () => forward(PROJECTS_CHANNELS.inbox),
			create: (input) => forward(PROJECTS_CHANNELS.create, input),
			update: (id, patch) => forward(PROJECTS_CHANNELS.update, id, patch),
			remove: (id) => forward(PROJECTS_CHANNELS.remove, id),
			createSection: (projectId, name) =>
				forward(PROJECTS_CHANNELS.createSection, projectId, name),
			renameSection: (id, name) =>
				forward(PROJECTS_CHANNELS.renameSection, id, name),
			removeSection: (id) => forward(PROJECTS_CHANNELS.removeSection, id),
			move: (taskId, to, date) =>
				forward(PROJECTS_CHANNELS.move, taskId, to, date),
			updateLabel: (id, patch) =>
				forward(PROJECTS_CHANNELS.updateLabel, id, patch),
			removeLabel: (id) => forward(PROJECTS_CHANNELS.removeLabel, id),
		}),
		filters: Object.freeze<FiltersBridge>({
			search: (query) => forward(FILTERS_CHANNELS.search, query),
			list: (date) => forward(FILTERS_CHANNELS.list, date),
			tasks: (id, date) => forward(FILTERS_CHANNELS.tasks, id, date),
			create: (input) => forward(FILTERS_CHANNELS.create, input),
			update: (id, patch) => forward(FILTERS_CHANNELS.update, id, patch),
		}),
		pairing: Object.freeze<PairingBridge>({
			issue: () => forward(PAIRING_CHANNELS.issue),
		}),
		onQuickAddRequest: (listener) => {
			current?.();
			const stop = listen(QUICK_ADD_CHANNELS.open, () => listener());
			let stopped = false;
			const unsubscribe = () => {
				if (stopped) return;
				stopped = true;
				stop();
				if (current === unsubscribe) current = null;
			};
			current = unsubscribe;
			// A refused ready only means no open request arrives.
			invoke(QUICK_ADD_CHANNELS.ready).catch(() => {});
			return unsubscribe;
		},
	});
}
