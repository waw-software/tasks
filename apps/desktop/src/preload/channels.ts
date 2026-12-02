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

/** The pairing call of the desktop bridge; no arguments. */
export const PAIRING_CHANNELS = { issue: "waw:pairing:issue" } as const;

/** The page tells main it is ready (invoke); main asks the page to open quick add (send, no data). */
export const QUICK_ADD_CHANNELS = {
	ready: "waw:quick-add:ready",
	open: "waw:quick-add:open",
} as const;
