// The desktop's adapter over the shared connection core: it adds the
// AbortController and the monotonic clock.
import { createClientConnection } from "@waw/api-contract/connection";
import type { CredentialStore, DesktopConnection, Transport } from "./types";

export function createDesktopConnection(opts: {
	store: CredentialStore;
	transport: Transport;
	/** Called once when a removal of the record failed; no path, no token. */
	onStoreProblem?: (what: "clear-failed") => void;
}): DesktopConnection {
	return createClientConnection({
		...opts,
		makeController: () => new AbortController(),
		now: () => performance.now(),
	});
}
