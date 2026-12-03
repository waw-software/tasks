// The pairing call of every app: issue a link for a phone. No TypeBox at runtime and no
// platform types. The pairing link is a credential: nothing here logs it, puts it in an
// error, or keeps a thrown error (it can name the URL).
import { type ConnectError, parsePairingLink } from "./connect.js";
import type { RequestFn } from "./connection-types.js";
import {
	type ConnectReply,
	discardReplyBody,
	MAX_REPLY_BYTES,
	readReplyJson,
} from "./reply.js";
import type { TasksAuth } from "./today-client.js";

export type PairingView = {
	pairingLink: string;
	linkHost: string;
	expiresAt: string;
	qrDataUrl: string;
};

/** `limited` is set only when the server holds the most open links it allows (429). */
export type PairingResult =
	| { ok: true; value: PairingView }
	| { ok: false; error: ConnectError; limited?: true };

// Well-formed base64 after the prefix: groups of four, the last may end in = or ==.
const QR_DATA_URL =
	/^data:image\/png;base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{4}|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{2}==)$/;
// Copied from today-client.ts, where they are private.
const calendarDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateTime =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/** Copy of today-client.ts `isCalendarDate`, which is private there. */
function isCalendarDate(value: string): boolean {
	const parts = calendarDate.exec(value);
	if (parts === null) return false;
	const year = Number(parts[1]);
	const month = Number(parts[2]) - 1;
	const day = Number(parts[3]);
	// Not Date.UTC: it reads the years 0 to 99 as 1900 to 1999.
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	return (
		year > 0 &&
		date.getUTCFullYear() === year &&
		date.getUTCMonth() === month &&
		date.getUTCDate() === day
	);
}

/** Copy of today-client.ts `isDateTime`, which is private there. */
function isDateTime(value: string): boolean {
	return (
		dateTime.test(value) &&
		// Date.parse reads 30 February as 2 March.
		isCalendarDate(value.slice(0, 10)) &&
		Number.isFinite(Date.parse(value))
	);
}

/** The view of an issue reply, or null when it is malformed. Added fields are dropped. */
export function decodePairingReply(value: unknown): PairingView | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	const { pairingLink, expiresAt, qrDataUrl } = value as Record<
		string,
		unknown
	>;
	if (
		typeof pairingLink !== "string" ||
		typeof expiresAt !== "string" ||
		typeof qrDataUrl !== "string"
	) {
		return null;
	}
	const link = parsePairingLink(pairingLink);
	if (!link.ok || !isDateTime(expiresAt) || !QR_DATA_URL.test(qrDataUrl)) {
		return null;
	}
	return {
		pairingLink,
		linkHost: link.value.origin.slice("https://".length),
		expiresAt,
		qrDataUrl,
	};
}

/** The `error` of a refusal's body; undefined when it has none. */
async function errorOf(response: ConnectReply): Promise<unknown> {
	try {
		const read = await readReplyJson(response, MAX_REPLY_BYTES);
		if (read.kind !== "json") return undefined;
		const body = read.value;
		return typeof body === "object" && body !== null && !Array.isArray(body)
			? (body as Record<string, unknown>).error
			: undefined;
	} catch {
		// The status arrived, so the server was reached.
		return undefined;
	}
}

async function resultOf(response: ConnectReply): Promise<PairingResult> {
	const invalid = { ok: false, error: "invalid-response" } as const;
	switch (response.status) {
		case 201: {
			const read = await readReplyJson(response, MAX_REPLY_BYTES);
			const view = read.kind === "json" ? decodePairingReply(read.value) : null;
			return view === null ? invalid : { ok: true, value: view };
		}
		case 429:
			return { ok: false, error: "invalid-response", limited: true };
		case 401:
			// A 401 of a proxy says nothing about the token; only the server's body does.
			return (await errorOf(response)) === "unauthorized"
				? { ok: false, error: "unauthorized" }
				: invalid;
		case 403:
			return {
				ok: false,
				error:
					(await errorOf(response)) === "https_required"
						? "https-required"
						: "csrf-forbidden",
			};
		default:
			return invalid;
	}
}

export async function issuePairingLink<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	auth: TasksAuth,
): Promise<PairingResult> {
	// A cookie is the platform's to send: no header names it.
	const headers: Record<string, string> =
		auth.kind === "bearer"
			? { accept: "application/json", authorization: `Bearer ${auth.token}` }
			: { accept: "application/json" };
	try {
		const response: ConnectReply = await request(
			`${serverUrl}/tokens/pairing`,
			{
				method: "POST",
				headers,
				redirect: "error",
				signal,
			},
		);
		try {
			return await resultOf(response);
		} finally {
			discardReplyBody(response);
		}
	} catch {
		// Dropped: the error can name the URL.
		return { ok: false, error: "unreachable" };
	}
}
