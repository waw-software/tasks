// The connection core every app shares. No platform types: each app passes its
// own store, transport, abort controller and clock.
import {
	type ConnectionView,
	type ConnectResult,
	capabilityKey,
	connect,
	type FiltersBridge,
	type HealthResponse,
	type LimitedAck,
	normalizeServerOrigin,
	type PairingBridge,
	type PairingResult,
	parsePairingLink,
	probeHealth,
	type ProjectsBridge,
	reconcileLimitedAck,
	type TaskDetailBridge,
	type TasksBridge,
	type UpcomingBridge,
} from "./connect.js";
import { createRecordKeeper } from "./connection-records.js";
import type {
	AbortPort,
	ClientConnection,
	ConnectSignal,
	CredentialStore,
	RequestFn,
	StoredConnection,
	Transport,
} from "./connection-types.js";
import { currentDevice, mintDevice, revokeDevice } from "./device-api.js";
import {
	createFilter,
	getFilterTasks,
	listFilters,
	searchTasks,
	updateFilter,
} from "./filters-client.js";
import { issuePairingLink } from "./pairing-client.js";
import {
	createProject,
	createSection,
	deleteProject,
	deleteSection,
	getCascadeCounts,
	getInbox,
	getProjectTasks,
	listProjects,
	listSections,
	renameSection,
	updateProject,
} from "./projects-client.js";
import {
	completeTask,
	createLabel,
	deleteLabel,
	deleteTask,
	getTask,
	listLabels,
	updateLabel,
	updateTask,
} from "./task-detail-client.js";
import {
	createTask,
	fetchToday,
	parseQuickAdd,
	setTaskCompleted,
	type TasksAuth,
} from "./today-client.js";
import { fetchUpcoming } from "./upcoming-client.js";

export { createRecordKeeper, type RecordKeeper } from "./connection-records.js";
export * from "./connection-types.js";
export { currentDevice, mintDevice, revokeDevice } from "./device-api.js";
export { createTransport, DEFAULT_TIMEOUT_MS } from "./transport.js";

// The timers every client runtime has; the package compiles without their types.
declare function setTimeout(handler: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

/** The one active credential. */
type Active = {
	serverUrl: string;
	token: string;
	limitedAck: LimitedAck | null;
	persisted: boolean;
	/** The first save while it is in progress; true when it committed. */
	saving: Promise<boolean> | null;
	health: HealthResponse | null; // the last fresh /health of this run
};

const signedOut = (): { ok: true; value: null } => ({ ok: true, value: null });

/** True when any string in the decoded value (any depth) contains the token. */
function carriesToken(value: unknown, token: string): boolean {
	if (typeof value === "string") return value.includes(token);
	if (Array.isArray(value)) return value.some((v) => carriesToken(v, token));
	if (typeof value === "object" && value !== null) {
		return Object.values(value).some((v) => carriesToken(v, token));
	}
	return false;
}

export function createClientConnection<S extends ConnectSignal>(opts: {
	store: CredentialStore;
	transport: Transport<S>;
	/**
	 * Called at creation for the controller of the quit barrier, once per
	 * active credential for its task calls, and once per parse.
	 */
	makeController: AbortPort<S>;
	/** A monotonic clock in milliseconds, for the discard budget. */
	now: () => number;
	/** Called once when a removal of the record failed; no path, no token. */
	onStoreProblem?: (what: "clear-failed") => void;
}): ClientConnection {
	const { store, transport, onStoreProblem } = opts;
	const records = createRecordKeeper(store, onStoreProblem);
	let active: Active | null = null;
	let storeRead = false;
	/** Settles with the sign-out that started before the quit; never rejects. */
	let signingOut: Promise<void> | null = null;
	let tail: Promise<unknown> = Promise.resolve();
	/** Aborted once the quit starts: it cancels every run and refuses later ones. */
	const quit = opts.makeController();
	const live = { cancel: quit.signal } as const;
	/** Cancels the task calls of the active credential; null: none may start. */
	let session: ReturnType<AbortPort<S>> | null = null;
	/** The in-flight parse's own controller; a newer parse or a cancel aborts it. */
	let parsing: ReturnType<AbortPort<S>> | null = null;
	/** Sign-outs called whose step has not settled: no task call starts. */
	let signOutsPending = 0;

	function endTaskCalls(): void {
		session?.abort();
		session = null;
		// A parse whose reply is decided has left the session signal already.
		parsing?.abort();
		parsing = null;
	}

	/** A credential became active: the calls of the one it replaces end. */
	function startSession(): void {
		endTaskCalls();
		session = quit.signal.aborted ? null : opts.makeController();
	}

	/**
	 * One task call with the active credential, not queued behind connect steps.
	 * No await comes before the run: a sign-out or a quit either refuses the call
	 * here or finds the run registered on the signal it aborts.
	 */
	async function bound<T>(
		call: (
			request: RequestFn<S>,
			signal: S,
			serverUrl: string,
			auth: TasksAuth,
		) => Promise<ConnectResult<T>>,
		options?: {
			/** A controller of this call alone: it also ends with the session. */
			own?: ReturnType<AbortPort<S>>;
			/** A reply that carries the credential's token is invalid. */
			refuseToken?: boolean;
		},
	): Promise<ConnectResult<T>> {
		if (quit.signal.aborted) return { ok: false, error: "unreachable" };
		const credential = active;
		const current = session;
		if (credential === null || current === null || signOutsPending > 0) {
			return { ok: false, error: "unauthorized" };
		}
		const own = options?.own;
		const onEnd = () => own?.abort();
		if (own !== undefined) {
			if (current.signal.aborted) own.abort();
			current.signal.addEventListener("abort", onEnd, { once: true });
		}
		try {
			const result = await transport.run(
				(request, signal) =>
					call(request, signal, credential.serverUrl, {
						kind: "bearer",
						token: credential.token,
					}),
				{ cancel: own === undefined ? current.signal : own.signal },
			);
			// A call whose session ended while it ran gives nothing to the caller.
			if (quit.signal.aborted || current.signal.aborted) {
				return { ok: false, error: "unreachable" };
			}
			return options?.refuseToken === true &&
				result.ok &&
				carriesToken(result.value, credential.token)
				? { ok: false, error: "invalid-response" }
				: result;
		} finally {
			if (own !== undefined) current.signal.removeEventListener("abort", onEnd);
		}
	}

	/** Runs the steps one at a time, so writes and clears happen in call order. */
	function queued<T>(step: () => Promise<T>): Promise<T> {
		const result = tail.then(step, step);
		tail = result;
		return result;
	}

	/** False when the record was not written. */
	function writeRecord(credential: Active): Promise<boolean> {
		// Only these fields are ever saved.
		const { serverUrl, token, limitedAck } = credential;
		const record: StoredConnection = { serverUrl, token, limitedAck };
		return records.write(record);
	}

	async function saveNew(credential: Active): Promise<void> {
		const write = writeRecord(credential);
		credential.saving = write;
		credential.persisted = await write;
		credential.saving = null;
		// A relaunch must never restore an older connection.
		if (!credential.persisted) await records.remove();
	}

	/**
	 * Writes a changed limited choice into the saved record. When that fails, the
	 * old record holds the same connection: it stays, and only the choice is lost.
	 */
	async function updateSaved(credential: Active): Promise<void> {
		if (credential.persisted) await writeRecord(credential);
	}

	/** False when a removal that was needed failed. */
	async function forget(credential: Active): Promise<boolean> {
		endTaskCalls();
		active = null;
		return credential.persisted || records.removalPending
			? records.remove()
			: true;
	}

	/** Drops a limited choice that no longer fits this health. */
	async function view(
		credential: Active,
		health: HealthResponse,
	): Promise<ConnectionView> {
		const { accepted, clear } = reconcileLimitedAck(
			credential.limitedAck,
			credential.serverUrl,
			health,
		);
		if (clear) {
			credential.limitedAck = null;
			await updateSaved(credential);
		}
		return {
			serverUrl: credential.serverUrl,
			health,
			persisted: credential.persisted,
			limitedAccepted: accepted,
		};
	}

	/** Checks the token, then reads a fresh health. A refused token is forgotten. */
	async function verify(
		credential: Active,
	): Promise<ConnectResult<ConnectionView>> {
		const { serverUrl, token } = credential;
		const device = await transport.run(
			(request, signal) => currentDevice(request, signal, serverUrl, token),
			live,
		);
		if (!device.ok) {
			if (device.error === "unauthorized") await forget(credential);
			return device;
		}
		const health = await transport.run(
			(request, signal) => probeHealth(serverUrl, request, signal),
			live,
		);
		if (!health.ok) return health;
		credential.health = health.value;
		return { ok: true, value: await view(credential, health.value) };
	}

	/** Revokes the device, then forgets the credential. */
	async function endSession(options?: {
		cancel: S;
	}): Promise<ConnectResult<null>> {
		const credential = active;
		const notRemoved = { ok: false, error: "storage" } as const;
		if (credential === null) {
			return !records.removalPending || (await records.remove())
				? signedOut()
				: notRemoved;
		}
		const { serverUrl, token } = credential;
		const device = await transport.run(
			(request, signal) => currentDevice(request, signal, serverUrl, token),
			options,
		);
		const revoked = device.ok
			? await transport.run(
					(request, signal) =>
						revokeDevice(request, signal, serverUrl, token, device.id),
					options,
				)
			: device;
		// A token the server already refuses needs no revoke.
		if (!revoked.ok && revoked.error !== "unauthorized") return revoked;
		return (await forget(credential)) ? signedOut() : notRemoved;
	}

	return {
		upcoming: Object.freeze<UpcomingBridge>({
			week: (query) =>
				bound(
					(request, signal, serverUrl, auth) =>
						fetchUpcoming(request, signal, serverUrl, auth, query),
					{ refuseToken: true },
				),
		}),
		tasks: Object.freeze<TasksBridge>({
			today: (query) =>
				bound(
					(request, signal, serverUrl, auth) =>
						fetchToday(request, signal, serverUrl, auth, query),
					{ refuseToken: true },
				),
			setCompleted: (id, completed, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						setTaskCompleted(
							request,
							signal,
							serverUrl,
							auth,
							id,
							completed,
							date,
						),
					{ refuseToken: true },
				),
			parse: async (body) => {
				parsing?.abort();
				const own = opts.makeController();
				parsing = own;
				try {
					const result = await bound(
						(request, signal, serverUrl, auth) =>
							parseQuickAdd(request, signal, serverUrl, auth, body),
						{ own, refuseToken: true },
					);
					// A cancel that came after the transport decided still wins.
					return own.signal.aborted
						? { ok: false, error: "unreachable" }
						: result;
				} finally {
					if (parsing === own) parsing = null;
				}
			},
			cancelParse: async () => {
				parsing?.abort();
				parsing = null;
			},
			create: (input) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createTask(request, signal, serverUrl, auth, input),
					{ refuseToken: true },
				),
		}),

		taskDetail: Object.freeze<TaskDetailBridge>({
			get: (id, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						getTask(request, signal, serverUrl, auth, id, date),
					{ refuseToken: true },
				),
			update: (id, patch, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						updateTask(request, signal, serverUrl, auth, id, patch, date),
					{ refuseToken: true },
				),
			remove: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						deleteTask(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
			complete: (id, completed, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						completeTask(request, signal, serverUrl, auth, id, completed, date),
					{ refuseToken: true },
				),
			addSubtask: (parentId, title) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createTask(request, signal, serverUrl, auth, { title, parentId }),
					{ refuseToken: true },
				),
			labels: () =>
				bound(
					(request, signal, serverUrl, auth) =>
						listLabels(request, signal, serverUrl, auth),
					{ refuseToken: true },
				),
			createLabel: (name) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createLabel(request, signal, serverUrl, auth, name),
					{ refuseToken: true },
				),
		}),

		projects: Object.freeze<ProjectsBridge>({
			list: (date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						listProjects(request, signal, serverUrl, auth, date),
					{ refuseToken: true },
				),
			sections: (after) =>
				bound(
					(request, signal, serverUrl, auth) =>
						listSections(request, signal, serverUrl, auth, after),
					{ refuseToken: true },
				),
			tasks: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						getProjectTasks(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
			cascade: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						getCascadeCounts(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
			inbox: () =>
				bound(
					(request, signal, serverUrl, auth) =>
						getInbox(request, signal, serverUrl, auth),
					{ refuseToken: true },
				),
			create: (input) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createProject(request, signal, serverUrl, auth, input),
					{ refuseToken: true },
				),
			update: (id, patch) =>
				bound(
					(request, signal, serverUrl, auth) =>
						updateProject(request, signal, serverUrl, auth, id, patch),
					{ refuseToken: true },
				),
			remove: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						deleteProject(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
			createSection: (projectId, name) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createSection(request, signal, serverUrl, auth, projectId, name),
					{ refuseToken: true },
				),
			renameSection: (id, name) =>
				bound(
					(request, signal, serverUrl, auth) =>
						renameSection(request, signal, serverUrl, auth, id, name),
					{ refuseToken: true },
				),
			removeSection: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						deleteSection(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
			move: (taskId, to, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						updateTask(
							request,
							signal,
							serverUrl,
							auth,
							taskId,
							{ projectId: to.projectId, sectionId: to.sectionId },
							date,
						),
					{ refuseToken: true },
				),
			updateLabel: (id, patch) =>
				bound(
					(request, signal, serverUrl, auth) =>
						updateLabel(request, signal, serverUrl, auth, id, patch),
					{ refuseToken: true },
				),
			removeLabel: (id) =>
				bound(
					(request, signal, serverUrl, auth) =>
						deleteLabel(request, signal, serverUrl, auth, id),
					{ refuseToken: true },
				),
		}),

		filters: Object.freeze<FiltersBridge>({
			search: (query) =>
				bound(
					(request, signal, serverUrl, auth) =>
						searchTasks(request, signal, serverUrl, auth, query),
					{ refuseToken: true },
				),
			list: (date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						listFilters(request, signal, serverUrl, auth, date),
					{ refuseToken: true },
				),
			tasks: (id, date) =>
				bound(
					(request, signal, serverUrl, auth) =>
						getFilterTasks(request, signal, serverUrl, auth, id, date),
					{ refuseToken: true },
				),
			create: (input) =>
				bound(
					(request, signal, serverUrl, auth) =>
						createFilter(request, signal, serverUrl, auth, input),
					{ refuseToken: true },
				),
			update: (id, patch) =>
				bound(
					(request, signal, serverUrl, auth) =>
						updateFilter(request, signal, serverUrl, auth, id, patch),
					{ refuseToken: true },
				),
		}),

		pairing: Object.freeze<PairingBridge>({
			// `limited` of a 429 passes through `bound` unchanged.
			issue: () =>
				bound(
					(request, signal, serverUrl, auth) =>
						issuePairingLink(request, signal, serverUrl, auth),
					{ refuseToken: true },
				) as Promise<PairingResult>,
		}),

		load: () =>
			queued(async () => {
				if (!storeRead) {
					storeRead = true;
					const record = await records.read();
					if (record.kind === "found") {
						active = {
							...record.connection,
							persisted: true,
							saving: null,
							health: null,
						};
						startSession();
					}
				}
				if (active === null) return signedOut();
				const result = await verify(active);
				// `verify` forgets a refused token: Connect is shown, not an error.
				return !result.ok && result.error === "unauthorized"
					? signedOut()
					: result;
			}),

		recheck: () =>
			queued(async () =>
				active === null ? { ok: false, error: "unauthorized" } : verify(active),
			),

		submit: (input) =>
			queued(async () => {
				// A run can resolve just before the quit: no state changes after it.
				const quitting = { ok: false, error: "unreachable" } as const;
				const connected = await transport.run(
					(request, signal) => connect(input, request, signal),
					live,
				);
				if (quit.signal.aborted) return quitting;
				if (!connected.ok) return connected;
				const { serverUrl, health } = connected.value;
				let { token } = connected.value;
				if (input.kind === "manual") {
					// The owner's token is never kept: the app gets its own.
					const ownerToken = token;
					const minted = await transport.run(
						(request, signal) =>
							mintDevice(request, signal, serverUrl, ownerToken),
						live,
					);
					if (quit.signal.aborted) return quitting;
					if (!minted.ok) return minted;
					token = minted.token;
				}
				const credential: Active = {
					serverUrl,
					token,
					limitedAck: null,
					persisted: false,
					saving: null,
					health,
				};
				active = credential;
				startSession();
				// A later load must not replace this credential with a stored one.
				storeRead = true;
				await saveNew(credential);
				return { ok: true, value: await view(credential, health) };
			}),

		acknowledgeLimited: () =>
			queued(async () => {
				const credential = active;
				const health = credential?.health;
				if (!credential || !health) {
					return { ok: false, error: "invalid-response" };
				}
				credential.limitedAck = {
					serverUrl: credential.serverUrl,
					capabilityKey: capabilityKey(health),
				};
				await updateSaved(credential);
				return { ok: true, value: await view(credential, health) };
			}),

		signOut: () => {
			// At the call, not at the queued step: calls in flight end now.
			endTaskCalls();
			signOutsPending += 1;
			return queued(async () => {
				const credential = active;
				try {
					// Queued but not started at the quit: its runs are refused.
					if (quit.signal.aborted) return await endSession(live);
					// A sign-out the user started must not be undone by the quit, or the
					// next launch signs them in again: its runs keep only their timeout,
					// and the quit waits for it.
					const step = endSession();
					const done = () => {
						signingOut = null;
					};
					signingOut = step.then(done, done);
					return await step;
				} finally {
					signOutsPending -= 1;
					// A failed sign-out kept the credential: its calls run again.
					if (
						signOutsPending === 0 &&
						credential !== null &&
						active === credential &&
						session === null &&
						!quit.signal.aborted
					) {
						session = opts.makeController();
					}
				}
			});
		},

		probe: async (text) => {
			const link = parsePairingLink(text);
			const origin = link.ok
				? ({ ok: true, value: link.value.origin } as const)
				: normalizeServerOrigin(text);
			if (!origin.ok) return origin;
			const serverUrl = origin.value;
			const health = await transport.run(
				(request, signal) => probeHealth(serverUrl, request, signal),
				live,
			);
			return health.ok
				? { ok: true, value: { serverUrl, health: health.value } }
				: health;
		},

		/**
		 * Sets the quit barrier before it returns. It waits for no queued step: only
		 * for the first save of the active credential, the revoke when that is not
		 * saved, a sign-out already started, and the removals in flight.
		 */
		discard: (timeoutMs) => {
			// The limit runs from this call.
			const calledAt = opts.now();
			let expired = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const deadline = new Promise<void>((resolve) => {
				timer = setTimeout(() => {
					expired = true;
					resolve();
				}, timeoutMs);
			});
			quit.abort();
			endTaskCalls();
			const credential = active;
			const revoke = async () => {
				if (credential === null) return;
				// A save in progress decides: a committed credential is kept.
				const persisted =
					credential.saving === null
						? credential.persisted
						: await credential.saving;
				if (persisted) return;
				const remainingMs = timeoutMs - (opts.now() - calledAt);
				if (!expired && remainingMs > 0) {
					const { serverUrl, token } = credential;
					// Best effort: the result does not matter, the app is quitting.
					await transport.run(
						async (request, signal) => {
							const device = await currentDevice(
								request,
								signal,
								serverUrl,
								token,
							);
							return device.ok
								? revokeDevice(request, signal, serverUrl, token, device.id)
								: device;
						},
						{ timeoutMs: remainingMs },
					);
				}
				// With or without a revoke, the quit ends this credential.
				if (active === credential) active = null;
			};
			const removed = async () => {
				// The cleanup of a failed save starts when the save settles.
				if (credential?.saving) await credential.saving;
				// A started sign-out must finish: its removal begins only at its end.
				if (signingOut) await signingOut;
				await records.removalsSettled();
			};
			const done = Promise.all([revoke(), removed()]).then(() => undefined);
			return Promise.race([done, deadline]).finally(() => clearTimeout(timer));
		},
	};
}
