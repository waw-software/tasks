// What the desktop reads from the "Server URL or pairing link" text before Connect.
import {
	normalizeServerOrigin,
	parsePairingLink,
} from "@waw/api-contract/connect";

// Every pairing token and access token starts with one of these.
const CREDENTIAL_PREFIXES = ["waw_pair_", "waw_dev_"];

/** True for text meant as a pairing link, complete or not. */
export function isPairingText(text: string): boolean {
	try {
		const { protocol, pathname } = new URL(text.trim());
		return (
			(protocol === "http:" || protocol === "https:") && pathname === "/pair"
		);
	} catch {
		return false;
	}
}

/**
 * The origin that may be probed before Connect, or null. An origin that carries
 * a credential is never probed: the request would send it to that host.
 */
export function probeTarget(text: string): string | null {
	const link = parsePairingLink(text);
	let origin: string;
	if (link.ok) {
		origin = link.value.origin;
	} else {
		if (isPairingText(text)) return null;
		const typed = normalizeServerOrigin(text);
		if (!typed.ok) return null;
		origin = typed.value;
	}
	const lower = origin.toLowerCase();
	return CREDENTIAL_PREFIXES.some((prefix) => lower.includes(prefix))
		? null
		: origin;
}
