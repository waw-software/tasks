import {
	type ConnectionView,
	type ConnectResult,
	capabilityKey,
	connect,
	type HealthResponse,
	type LimitedAck,
	normalizeServerOrigin,
	parsePairingLink,
	probeHealth,
	reconcileLimitedAck,
} from "@waw/api-contract/connect";
import { currentDevice, mintDevice, revokeDevice } from "./device-api";
import type {
	CredentialStore,
	DesktopConnection,
	StoredConnection,
	StoreRead,
	Transport,
} from "./types";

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

export function createDesktopConnection(opts: {
	store: CredentialStore;
	transport: Transport;
	/** Called once when a removal of the record failed; no path, no token. */
	onStoreProblem?: (what: "clear-failed") => void;
}): DesktopConnection {
	const { store, transport, onStoreProblem } = opts;
	let active: Active | null = null;
	let storeRead = false;
	/** A removal failed, so the disk may still hold an older record. */
	let removalPending = false;
	/** The removals in flight, which a quit waits for. */
	const removals = new Set<Promise<boolean>>();
	/** Settles with the sign-out that started before the quit; never rejects. */
	let signingOut: Promise<void> | null = null;
	let tail: Promise<unknown> = Promise.resolve();
	/** Aborted once the quit starts: it cancels every run and refuses later ones. */
	const quit = new AbortController();
	const live = { cancel: quit.signal } as const;

	/** Runs the steps one at a time, so writes and clears happen in call order. */
	function queued<T>(step: () => Promise<T>): Promise<T> {
		const result = tail.then(step, step);
		tail = result;
		return result;
	}

	async function readStore(): Promise<StoreRead> {
		try {
			return await store.read();
		} catch {
			// Show Connect for this run; the error is dropped, it can name the path.
			return { kind: "unavailable" };
		}
	}

	/** False when the removal failed. */
	function removeRecord(): Promise<boolean> {
		const removal = clearRecord();
		removals.add(removal);
		const done = () => {
			removals.delete(removal);
		};
		removal.then(done, done);
		return removal;
	}

	async function clearRecord(): Promise<boolean> {
		try {
			await store.clear();
			removalPending = false;
		} catch {
			removalPending = true;
			onStoreProblem?.("clear-failed");
		}
		return !removalPending;
	}

	/** False when the record was not written; the error is dropped, it can name the path. */
	async function writeRecord(credential: Active): Promise<boolean> {
		const { serverUrl, token, limitedAck } = credential;
		const record: StoredConnection = { serverUrl, token, limitedAck };
		try {
			await store.write(record);
		} catch {
			return false;
		}
		// The write replaced whatever was left on disk.
		removalPending = false;
		return true;
	}

	async function saveNew(credential: Active): Promise<void> {
		const write = writeRecord(credential);
		credential.saving = write;
		credential.persisted = await write;
		credential.saving = null;
		// A relaunch must never restore an older connection.
		if (!credential.persisted) await removeRecord();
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
		active = null;
		return credential.persisted || removalPending ? removeRecord() : true;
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
		cancel: AbortSignal;
	}): Promise<ConnectResult<null>> {
		const credential = active;
		const notRemoved = { ok: false, error: "storage" } as const;
		if (credential === null) {
			return !removalPending || (await removeRecord())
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
		load: () =>
			queued(async () => {
				if (!storeRead) {
					storeRead = true;
					const record = await readStore();
					if (record.kind === "found") {
						active = {
							...record.connection,
							persisted: true,
							saving: null,
							health: null,
						};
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
					// The owner's token is never kept: the desktop gets its own.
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

		signOut: () =>
			queued(() => {
				// Queued but not started at the quit: its runs are refused.
				if (quit.signal.aborted) return endSession(live);
				// A sign-out the user started must not be undone by the quit, or the
				// next launch signs them in again: its runs keep only their timeout,
				// and the quit waits for it.
				const step = endSession();
				const done = () => {
					signingOut = null;
				};
				signingOut = step.then(done, done);
				return step;
			}),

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
			const calledAt = performance.now();
			let expired = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const deadline = new Promise<void>((resolve) => {
				timer = setTimeout(() => {
					expired = true;
					resolve();
				}, timeoutMs);
			});
			quit.abort();
			const credential = active;
			const revoke = async () => {
				if (credential === null) return;
				// A save in progress decides: a committed credential is kept.
				const persisted =
					credential.saving === null
						? credential.persisted
						: await credential.saving;
				if (persisted) return;
				const remainingMs = timeoutMs - (performance.now() - calledAt);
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
				while (removals.size > 0) await Promise.all([...removals]);
			};
			const done = Promise.all([revoke(), removed()]).then(() => undefined);
			return Promise.race([done, deadline]).finally(() => clearTimeout(timer));
		},
	};
}
