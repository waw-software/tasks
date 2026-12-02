// The mobile connection: the shared core over the Keychain store and expo/fetch.
// `discard` is never called: a mobile app has no clean quit (ADR 0005).
import {
	createClientConnection,
	createTransport,
	type PlatformFetch,
	type QuickAddConnection,
} from "@waw/api-contract/connection";
import { createCredentialStore } from "./credential-store";
import { mobileFetch } from "./reply-fetch";
import type { SecureStoreApi } from "./types";

export function createMobileConnection(
	opts: {
		fetch?: PlatformFetch<AbortSignal>;
		secureStore?: SecureStoreApi;
	} = {},
): QuickAddConnection {
	const { fetch = mobileFetch(), secureStore } = opts;
	// Left out, not undefined: exactOptionalPropertyTypes.
	const store = createCredentialStore(
		secureStore === undefined ? {} : { secureStore },
	);
	return createClientConnection({
		store,
		transport: createTransport(fetch, () => new AbortController()),
		makeController: () => new AbortController(),
		now: () => Date.now(),
	});
}
