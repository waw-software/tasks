import type { ConnectError } from "@waw/api-contract/connect";
import {
	connectErrorText,
	holdsCredential,
	isPairingText,
	KEYCHAIN_UNREADABLE,
	loadErrorText,
	MAX_INPUT_LENGTH,
	NOT_A_PAIRING_CODE,
	probeTarget,
	scannedInput,
	TOKEN_ERRORS,
} from "./connect-text";

const PAIR = `waw_pair_${"p".repeat(43)}`;
const DEVICE = `waw_dev_${"d".repeat(43)}`;
const SESSION = `waw_ses_${"s".repeat(43)}`;
const link = `https://tasks.example.com/pair#token=${PAIR}`;
const failed = "Something went wrong. Try again.";

/** A valid pairing link of exactly `length` characters (a long, valid host). */
function linkOfLength(length: number): string {
	const rest = `https://.example/pair#token=${PAIR}`.length;
	return `https://${"a".repeat(length - rest)}.example/pair#token=${PAIR}`;
}

describe("connect text", () => {
	it.each<[string, boolean]>([
		[link, true],
		[" HTTPS://Tasks.example.com/pair#token=x ", true],
		["https://tasks.example.com/pair", true],
		["http://localhost:8080/pair#token=x", true],
		["https://tasks.example.com/", false],
		["https://tasks.example.com/pairing", false],
		["https://tasks.example.com/x?u=/pair#", false],
		["ftp://tasks.example.com/pair", false],
		["tasks.example.com/pair", false],
		["", false],
	])("REQ-007 AC-28 isPairingText: %j", (text, expected) => {
		expect(isPairingText(text)).toBe(expected);
	});

	it.each<[string, boolean]>([
		[link, true],
		["https://tasks.example.com/pair", true],
		["https://tasks.example.com/pair#tok", true],
		["https://tasks.example.com/pair#token=waw_pa", true],
		[DEVICE, true],
		[`  https://tasks.example.com/?t=${DEVICE}  `, true],
		[`tasks ${PAIR}`, true],
		[SESSION, true],
		["WAW_DEV_x", true],
		["waw_dev_", true],
		["https://tasks.example.com", false],
		["http://localhost:8080", false],
		["https://waw.example.com/waw_tasks", false],
		["", false],
	])("REQ-010 AC-35 holdsCredential: %j", (text, expected) => {
		expect(holdsCredential(text)).toBe(expected);
	});

	it.each<[string, string | null]>([
		[link, "https://tasks.example.com"],
		["https://tasks.example.com/", "https://tasks.example.com"],
		["http://localhost:8080", "http://localhost:8080"],
		["https://tasks.example.com/pair#token=x", null],
		["http://192.168.1.2", null],
		["tasks", null],
		["", null],
	])("REQ-007 AC-28 probeTarget: %j", (text, expected) => {
		expect(probeTarget(text)).toBe(expected);
	});

	it.each([
		`https://${PAIR}.example.com/pair#token=${PAIR}`,
		"https://waw_pair_x.example.com/",
		"https://waw_dev_x.example.com/",
		"https://waw_ses_x.example.com/",
		`https://WAW_DEV_x.example.com/pair#token=${PAIR}`,
		"https://WAW_PAIR_x.example.com/",
		"https://WAW_SES_x.example.com/",
	])(
		"REQ-010 AC-35 probeTarget gives no origin that carries a credential: %s",
		(text) => {
			expect(probeTarget(text)).toBeNull();
		},
	);

	it.each<[string, string, string]>([
		["a link", link, "tasks.example.com"],
		[
			"a link with a port",
			`https://tasks.example.com:8443/pair#token=${PAIR}`,
			"tasks.example.com:8443",
		],
		[
			"a link of 4096 characters",
			linkOfLength(4096),
			new URL(linkOfLength(4096)).host,
		],
	])("REQ-007 AC-28 scannedInput accepts %s", (_name, data, host) => {
		expect(scannedInput(data)).toEqual({
			kind: "pairing",
			link: data,
			host,
		});
	});

	it.each<[string, string]>([
		["an http link", `http://localhost:8080/pair#token=${PAIR}`],
		["a plain URL", "https://tasks.example.com"],
		["text", "hello"],
		["nothing", ""],
		["an incomplete link", "https://tasks.example.com/pair#token=x"],
		["4097 characters", linkOfLength(4097)],
		[
			"a host with a pairing token",
			`https://waw_pair_x.example/pair#token=${PAIR}`,
		],
		[
			"a host with a device token",
			`https://WAW_DEV_x.example/pair#token=${PAIR}`,
		],
		[
			"a host with a session token",
			`https://waw_ses_x.example/pair#token=${PAIR}`,
		],
	])("REQ-007 AC-28 scannedInput refuses %s", (_name, data) => {
		expect(scannedInput(data)).toBeNull();
	});

	it("REQ-007 AC-28 the longest input is 4096 characters", () => {
		expect(MAX_INPUT_LENGTH).toBe(4096);
	});

	it.each<[ConnectError, string]>([
		[
			"invalid-address",
			"Enter a server address like https://tasks.example.com, or paste a pairing link.",
		],
		[
			"https-required",
			"Use an https:// address. http:// is allowed for loopback addresses such as localhost.",
		],
		[
			"invalid-pairing-link",
			"That pairing link is incomplete. Copy it again from the setup page.",
		],
		[
			"pairing-rejected",
			"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.",
		],
		["invalid-token", "That is not an access token. It starts with waw_dev_."],
		[
			"unauthorized",
			"This token is not valid on this server. It may have been revoked.",
		],
		["unreachable", "The server did not answer. Try again."],
		["invalid-response", failed],
		["csrf-forbidden", failed],
		["storage", failed],
	])("REQ-007 AC-28 connectErrorText: %s", (error, text) => {
		expect(connectErrorText(error)).toBe(text);
	});

	it.each<[ConnectError, string]>([
		["unreachable", "Can't reach the server"],
		["invalid-response", failed],
		["unauthorized", failed],
		["storage", failed],
	])("REQ-007 AC-28 loadErrorText: %s", (error, text) => {
		expect(loadErrorText(error)).toBe(text);
	});

	it("REQ-007 AC-28 only the token errors belong to Access token", () => {
		expect([...TOKEN_ERRORS].sort()).toEqual(["invalid-token", "unauthorized"]);
	});

	it("REQ-007 AC-28 the scan and Keychain copy", () => {
		expect(NOT_A_PAIRING_CODE).toBe(
			"This is not a WAW Tasks pairing code. Scan the code on your server's setup page.",
		);
		expect(KEYCHAIN_UNREADABLE).toBe(
			"Can't read the saved connection on this phone. Unlock the phone and try again.",
		);
	});
});
