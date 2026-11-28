import type * as SecureStore from "expo-secure-store";

export type {
	CredentialStore,
	StoredConnection,
	StoreRead,
} from "@waw/api-contract/connection";

/** The parts of expo-secure-store the store uses. */
export type SecureStoreApi = Pick<
	typeof SecureStore,
	"getItemAsync" | "setItemAsync" | "deleteItemAsync"
>;
