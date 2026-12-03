// The connection of one start of the app. The core answers an unreadable store as
// signed out and never reads again: its own store read is observed here, so that
// the app can say so and retry with a fresh startup.
import type {
	PlatformFetch,
	QuickAddConnection,
} from "@waw/api-contract/connection";
import * as ExpoSecureStore from "expo-secure-store";
import { createMobileConnection } from "./connection";
import type { SecureStoreApi } from "./types";

export type Startup = {
	connection: QuickAddConnection;
	/** True when the store read of this adapter's first load failed (get, or the cleanup delete in that read). */
	storeUnreadable(): boolean;
	/** Ends the observed phase; call once the first load settled. */
	endStartup(): void;
};

export function createStartup(
	opts: {
		secureStore?: SecureStoreApi;
		fetch?: PlatformFetch<AbortSignal>;
	} = {},
): Startup {
	const { secureStore = ExpoSecureStore, fetch } = opts;
	let observing = true;
	let unreadable = false;

	/** Rethrows the error unchanged. */
	async function observed<T>(operation: () => Promise<T>): Promise<T> {
		try {
			return await operation();
		} catch (error) {
			if (observing) unreadable = true;
			throw error;
		}
	}

	const observer: SecureStoreApi = {
		getItemAsync: (key, options) =>
			observed(() => secureStore.getItemAsync(key, options)),
		setItemAsync: (key, value, options) => {
			// A write comes after the read: what fails from here on is not the read.
			observing = false;
			return secureStore.setItemAsync(key, value, options);
		},
		deleteItemAsync: (key, options) =>
			observed(() => secureStore.deleteItemAsync(key, options)),
	};

	return {
		connection: createMobileConnection({
			secureStore: observer,
			// Left out, not undefined: exactOptionalPropertyTypes.
			...(fetch === undefined ? {} : { fetch }),
		}),
		storeUnreadable: () => unreadable,
		endStartup: () => {
			observing = false;
		},
	};
}
