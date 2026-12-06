// The types of the connection core every app shares. No platform types: each app
// passes its own fetch, abort signal and credential store.
import type {
	ConnectError,
	ConnectReply,
	DesktopBridge,
	FiltersBridge,
	HealthResponse,
	LimitedAck,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "./connect.js";

/** The parts of the platform AbortSignal the core uses. */
export type ConnectSignal = {
	readonly aborted: boolean;
	throwIfAborted(): void;
	addEventListener(
		type: "abort",
		listener: () => void,
		options?: { once?: boolean },
	): void;
	removeEventListener(type: "abort", listener: () => void): void;
};
export type DeviceRequestInit<S> = {
	method: "GET" | "POST" | "PATCH" | "DELETE";
	headers: Record<string, string>;
	body?: string;
	redirect: "error";
	signal: S;
};
/** What exchanges call; assignable to ConnectFetch<S>. */
export type RequestFn<S> = (
	url: string,
	init: DeviceRequestInit<S>,
) => Promise<ConnectReply>;
/** The platform fetch each app passes in. */
export type PlatformFetch<S> = (
	url: string,
	init: DeviceRequestInit<S> & { credentials: "omit"; cache: "no-store" },
) => Promise<ConnectReply>;
/** Makes one platform AbortController. */
export type AbortPort<S> = () => { readonly signal: S; abort(): void };
export type Failure = {
	ok: false;
	error: ConnectError;
	health?: HealthResponse;
};
export type Transport<S> = {
	/**
	 * One exchange under one timeout (default from createTransport; override per
	 * call). `cancel` already aborted: unreachable, no request. Aborted later, or
	 * the timeout: unreachable at once. The run's request function then refuses
	 * every request before dispatch, and refuses (disposing of its body) a reply
	 * that arrives after the abort.
	 */
	run<T>(
		exchange: (request: RequestFn<S>, signal: S) => Promise<T>,
		options?: { timeoutMs?: number; cancel?: S },
	): Promise<T | Failure>;
};
export type StoredConnection = {
	serverUrl: string; // canonical origin: normalizeServerOrigin(serverUrl) returns it unchanged
	token: string; // matches DEVICE_TOKEN_PATTERN; plaintext only in memory
	limitedAck: LimitedAck | null;
};
export type StoreRead =
	| { kind: "none" } // no record, or a malformed record that was removed
	| { kind: "found"; connection: StoredConnection }
	| { kind: "unavailable" }; // a record that cannot be read now; kept
export type CredentialStore = {
	read(): Promise<StoreRead>;
	/** Private replacement. Rejects (record unchanged) when it cannot be saved. */
	write(connection: StoredConnection): Promise<void>;
	/** Removes the record; resolves when there is none. */
	clear(): Promise<void>;
};
export type ClientConnection = DesktopBridge["connect"] & {
	/** Clean quit: best-effort revoke of a memory-only credential; never rejects. */
	discard(timeoutMs: number): Promise<void>;
	/** Task calls with the active credential; the core adds the Authorization header. */
	tasks: TasksBridge;
	/** Upcoming calls with the active credential. */
	upcoming: UpcomingBridge;
	/** Task detail calls with the active credential. */
	taskDetail: TaskDetailBridge;
	/** Projects calls with the active credential. */
	projects: ProjectsBridge;
	/** Filter and search calls with the active credential. */
	filters: FiltersBridge;
	/** The pairing call with the active credential. */
	pairing: PairingBridge;
};
