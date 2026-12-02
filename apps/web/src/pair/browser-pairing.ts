// The web app's pairing call, on its own origin. The session cookie of that origin is
// the credential: no Authorization header, and the browser adds Origin and
// Sec-Fetch-Site itself. The pairing link is a credential: nothing here logs it.
import type { PairingBridge } from "@waw/api-contract/connect";
import { createTransport } from "@waw/api-contract/connection";
import { issuePairingLink } from "@waw/api-contract/today";
import type { BrowserFetch } from "../today/browser-port.ts";

export function createBrowserPairing(
	origin: string,
	fetcher: BrowserFetch,
	options: { timeoutMs?: number } = {},
): PairingBridge {
	// The transport omits credentials; this page's own-origin cookie is the credential.
	const transport = createTransport<AbortSignal>(
		(url, init) =>
			fetcher(url, { ...init, credentials: "same-origin", cache: "no-store" }),
		() => new AbortController(),
		options.timeoutMs ?? 10_000,
	);
	return {
		issue: () =>
			transport.run((request, signal) =>
				issuePairingLink(request, signal, origin, { kind: "cookie" }),
			),
	};
}
