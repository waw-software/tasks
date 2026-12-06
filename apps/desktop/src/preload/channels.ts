/** One IPC channel per connect call of the desktop bridge. */
export const CONNECT_CHANNELS = {
	load: "waw:connect:load",
	submit: "waw:connect:submit",
	recheck: "waw:connect:recheck",
	acknowledgeLimited: "waw:connect:acknowledge-limited",
	signOut: "waw:connect:sign-out",
	probe: "waw:connect:probe",
} as const;

export type ConnectMethod = keyof typeof CONNECT_CHANNELS;

/** One IPC channel per task call of the desktop bridge. */
export const TASKS_CHANNELS = {
	today: "waw:tasks:today",
	setCompleted: "waw:tasks:set-completed",
	parse: "waw:tasks:parse",
	cancelParse: "waw:tasks:parse-cancel",
	create: "waw:tasks:create",
} as const;

export type TasksMethod = keyof typeof TASKS_CHANNELS;

/** One IPC channel per task-detail call of the desktop bridge. */
export const TASK_DETAIL_CHANNELS = {
	get: "waw:task-detail:get",
	update: "waw:task-detail:update",
	remove: "waw:task-detail:remove",
	complete: "waw:task-detail:complete",
	addSubtask: "waw:task-detail:add-subtask",
	labels: "waw:task-detail:labels",
	createLabel: "waw:task-detail:create-label",
} as const;

export type TaskDetailMethod = keyof typeof TASK_DETAIL_CHANNELS;

/** One IPC channel per projects call of the desktop bridge. */
export const PROJECTS_CHANNELS = {
	list: "waw:projects:list",
	sections: "waw:projects:sections",
	tasks: "waw:projects:tasks",
	cascade: "waw:projects:cascade",
	inbox: "waw:projects:inbox",
	create: "waw:projects:create",
	update: "waw:projects:update",
	remove: "waw:projects:remove",
	createSection: "waw:projects:create-section",
	renameSection: "waw:projects:rename-section",
	removeSection: "waw:projects:remove-section",
	move: "waw:projects:move",
	updateLabel: "waw:projects:update-label",
	removeLabel: "waw:projects:remove-label",
} as const;

export type ProjectsMethod = keyof typeof PROJECTS_CHANNELS;

/** One IPC channel per filters call of the desktop bridge. */
export const FILTERS_CHANNELS = {
	search: "waw:filters:search",
	list: "waw:filters:list",
	tasks: "waw:filters:tasks",
	create: "waw:filters:create",
	update: "waw:filters:update",
} as const;

export type FiltersMethod = keyof typeof FILTERS_CHANNELS;

/** The Upcoming call of the desktop bridge. */
export const UPCOMING_CHANNELS = { week: "waw:upcoming:week" } as const;

/** The pairing call of the desktop bridge; no arguments. */
export const PAIRING_CHANNELS = { issue: "waw:pairing:issue" } as const;

/** The page tells main it is ready (invoke); main asks the page to open quick add (send, no data). */
export const QUICK_ADD_CHANNELS = {
	ready: "waw:quick-add:ready",
	open: "waw:quick-add:open",
} as const;
