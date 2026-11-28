// What the phone reads from the "Server URL" text and a scanned code, and the
// copy of the connect screens.
import {
	type ConnectError,
	normalizeServerOrigin,
	parsePairingLink,
} from "@waw/api-contract/connect";

/** The longest Server URL, access token or scanned code that is accepted. */
export const MAX_INPUT_LENGTH = 4096;

// Every pairing token, access token and session token starts with one of these.
const CREDENTIAL_PREFIX = /waw_(dev|pair|ses)_/i;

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

/** True for text that must stay hidden on screen. */
export function holdsCredential(text: string): boolean {
	return isPairingText(text) || CREDENTIAL_PREFIX.test(text);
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
	return CREDENTIAL_PREFIX.test(origin) ? null : origin;
}

/**
 * The pairing input a scanned code gives, or null. The host is shown on screen,
 * so a host that carries a credential is refused.
 */
export function scannedInput(
	data: string,
): { kind: "pairing"; link: string; host: string } | null {
	if (data.length > MAX_INPUT_LENGTH) return null;
	const link = parsePairingLink(data);
	if (!link.ok) return null;
	const { host } = new URL(link.value.origin);
	return CREDENTIAL_PREFIX.test(host)
		? null
		: { kind: "pairing", link: data, host };
}

const FAILED = "Something went wrong. Try again.";

const connectErrors: Partial<Record<ConnectError, string>> = {
	"invalid-address":
		"Enter a server address like https://tasks.example.com, or paste a pairing link.",
	"https-required":
		"Use an https:// address. http:// is allowed for loopback addresses such as localhost.",
	"invalid-pairing-link":
		"That pairing link is incomplete. Copy it again from the setup page.",
	"pairing-rejected":
		"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.",
	"invalid-token": "That is not an access token. It starts with waw_dev_.",
	unauthorized:
		"This token is not valid on this server. It may have been revoked.",
	unreachable: "The server did not answer. Try again.",
};

/** The errors about the access token; every other one is about the address. */
export const TOKEN_ERRORS: ReadonlySet<ConnectError> = new Set<ConnectError>([
	"invalid-token",
	"unauthorized",
]);

/** The message for a Connect or Scan attempt that failed. */
export function connectErrorText(e: ConnectError): string {
	return connectErrors[e] ?? FAILED;
}

/** The message when the saved connection cannot be checked at start. */
export function loadErrorText(e: ConnectError): string {
	return e === "unreachable" ? "Can't reach the server" : FAILED;
}

export const NOT_A_PAIRING_CODE: string =
	"This is not a WAW Tasks pairing code. Scan the code on your server's setup page.";

export const KEYCHAIN_UNREADABLE: string =
	"Can't read the saved connection on this phone. Unlock the phone and try again.";
