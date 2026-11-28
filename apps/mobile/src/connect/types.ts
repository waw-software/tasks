import type { LimitedAck } from "@waw/api-contract/connect";
import type * as SecureStore from "expo-secure-store";

/** The parts of expo-secure-store the store uses. */
export type SecureStoreApi = Pick<
	typeof SecureStore,
	"getItemAsync" | "setItemAsync" | "deleteItemAsync"
>;
export type StoredConnection = {
	serverUrl: string; // canonical origin: normalizeServerOrigin(serverUrl) returns it unchanged
	token: string; // matches DEVICE_TOKEN_PATTERN
	limitedAck: LimitedAck | null;
};
export type StoreRead =
	| { kind: "none" } // nothing saved, or a malformed record that was removed
	| { kind: "found"; connection: StoredConnection }
	| { kind: "unavailable" }; // the Keychain could not be read now; the record is kept
export type CredentialStore = {
	read(): Promise<StoreRead>;
	/** Replaces the record. Rejects (record unchanged) when the Keychain refuses. */
	write(connection: StoredConnection): Promise<void>;
	/** Removes the record; resolves when there is none. */
	clear(): Promise<void>;
};
