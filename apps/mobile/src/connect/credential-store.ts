// The saved connection: the server address, this device's own token and the limited
// choice, as JSON in one Keychain item. One item binds the token to its address (as
// ADR 0004 seals them together on desktop): no write can pair it with another server.
import {
	isDeviceToken,
	type LimitedAck,
	normalizeServerOrigin,
} from "@waw/api-contract/connect";
import * as ExpoSecureStore from "expo-secure-store";
import type {
	CredentialStore,
	SecureStoreApi,
	StoredConnection,
} from "./types";

export const CONNECTION_KEY = "waw.connection.v1";

export const STORE_OPTIONS: ExpoSecureStore.SecureStoreOptions = {
	keychainAccessible: ExpoSecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isLimitedAck(value: unknown): value is LimitedAck | null {
	return (
		value === null ||
		(isObject(value) &&
			Object.keys(value).length === 2 &&
			typeof value.serverUrl === "string" &&
			typeof value.capabilityKey === "string")
	);
}

/** Null when malformed. */
function parseRecord(text: string): StoredConnection | null {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(value) || value.v !== 1) return null;
	const { serverUrl, token, limitedAck } = value;
	if (typeof serverUrl !== "string" || typeof token !== "string") return null;
	const origin = normalizeServerOrigin(serverUrl);
	if (!origin.ok || origin.value !== serverUrl) return null;
	if (!isDeviceToken(token)) return null;
	if (!isLimitedAck(limitedAck)) return null;
	return { serverUrl, token, limitedAck };
}

/** The end of each item's queue, shared by every store created with its key. */
const tails = new Map<string, Promise<unknown>>();

export function createCredentialStore(
	opts: { secureStore?: SecureStoreApi; key?: string } = {},
): CredentialStore {
	const { secureStore = ExpoSecureStore, key = CONNECTION_KEY } = opts;

	// One operation at a time on an item: the cleanup of a malformed record must
	// not remove a record written while it ran.
	function queued<T>(operation: () => Promise<T>): Promise<T> {
		const result = (tails.get(key) ?? Promise.resolve()).then(operation);
		tails.set(
			key,
			result.catch(() => {}),
		);
		return result;
	}

	// The platform's error is dropped here and in write: it may quote the value.
	async function remove(): Promise<void> {
		try {
			await secureStore.deleteItemAsync(key, STORE_OPTIONS);
		} catch {
			throw new Error("secure storage refused the removal");
		}
	}

	return {
		read: () =>
			queued(async () => {
				let text: string | null;
				try {
					text = await secureStore.getItemAsync(key, STORE_OPTIONS);
				} catch {
					// A Keychain problem is not proof of a malformed record.
					return { kind: "unavailable" };
				}
				if (text === null) return { kind: "none" };
				const connection = parseRecord(text);
				if (connection !== null) return { kind: "found", connection };
				await remove();
				return { kind: "none" };
			}),

		write: ({ serverUrl, token, limitedAck }) =>
			queued(async () => {
				const text = JSON.stringify({
					v: 1,
					serverUrl,
					token,
					// A LimitedAck may carry more fields, which read would refuse.
					limitedAck: limitedAck && {
						serverUrl: limitedAck.serverUrl,
						capabilityKey: limitedAck.capabilityKey,
					},
				});
				// What read would refuse, it would also remove, with the token.
				if (parseRecord(text) === null) {
					throw new Error("not a connection to save");
				}
				try {
					await secureStore.setItemAsync(key, text, STORE_OPTIONS);
				} catch {
					throw new Error("secure storage refused the write");
				}
			}),

		clear: () => queued(remove),
	};
}
