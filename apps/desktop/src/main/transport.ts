// The desktop's adapter over the shared transport: it adds the AbortController.
import {
	createTransport as createSharedTransport,
	DEFAULT_TIMEOUT_MS,
} from "@waw/api-contract/connection";
import type { DesktopFetch, Transport } from "./types";

export { DEFAULT_TIMEOUT_MS };

export function createTransport(
	fetch: DesktopFetch,
	timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Transport {
	return createSharedTransport(fetch, () => new AbortController(), timeoutMs);
}
