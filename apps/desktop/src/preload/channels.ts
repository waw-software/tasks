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
