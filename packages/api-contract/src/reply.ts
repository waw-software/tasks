// Reads a server reply within a size limit: a hostile server must not exhaust
// the process that reads it. No platform types: each app passes its own reply.

// The WHATWG TextDecoder, absent in some runtimes; the package compiles without its types.
declare const TextDecoder:
	| undefined
	| (new (
			label: string,
			options: { fatal: boolean },
	  ) => { decode(bytes: Uint8Array): string });

export type ConnectByteReader = {
	read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
	cancel(reason?: unknown): Promise<void>;
	releaseLock(): void;
};

export type ConnectReply = {
	readonly status: number;
	readonly headers: { get(name: string): string | null };
	/** Absent or null where the platform has no streams (React Native's own fetch). */
	readonly body?: { getReader(): ConnectByteReader } | null;
	text(): Promise<string>;
};

export type ReplyJson =
	| { kind: "json"; value: unknown }
	| { kind: "too-large" }
	| { kind: "malformed" };

export const MAX_REPLY_BYTES = 65_536;

/** Best effort and never awaited: a cancel may throw, reject or never settle. */
function releaseReader(reader: ConnectByteReader): void {
	try {
		reader.cancel().then(undefined, () => undefined);
	} catch {}
	try {
		reader.releaseLock();
	} catch {}
}

/**
 * Disposes of a body that will not be read; best effort, never throws, never waits.
 * Cancelling the body does not end the request on every platform (Electron's `net.fetch`
 * keeps it open), so the caller aborts its signal once the exchange has settled.
 */
export function discardReplyBody(reply: ConnectReply): void {
	try {
		const { body } = reply;
		if (body != null) releaseReader(body.getReader());
	} catch {}
}

/** The Content-Length when it counts decoded bytes, otherwise null. */
function decodedLength(reply: ConnectReply): number | null {
	const encoding = reply.headers.get("content-encoding");
	if (encoding !== null && encoding.trim().toLowerCase() !== "identity") {
		return null;
	}
	const length = reply.headers.get("content-length");
	return length !== null && /^\d+$/.test(length) ? Number(length) : null;
}

function utf8ByteLength(text: string): number {
	let bytes = 0;
	// By code point: a valid surrogate pair is one step, a lone surrogate
	// counts 3, as the replacement character it encodes to.
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0;
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code < 0x10000) bytes += 3;
		else bytes += 4;
	}
	return bytes;
}

function parseJson(text: () => string): ReplyJson {
	try {
		return { kind: "json", value: JSON.parse(text()) };
	} catch {
		return { kind: "malformed" };
	}
}

function decodeUtf8(chunks: Uint8Array[], length: number): ReplyJson {
	if (typeof TextDecoder !== "function") return { kind: "malformed" };
	const Decoder = TextDecoder;
	const bytes = new Uint8Array(length);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return parseJson(() => new Decoder("utf-8", { fatal: true }).decode(bytes));
}

async function readStream(
	reader: ConnectByteReader,
	maxBytes: number,
): Promise<ReplyJson> {
	const chunks: Uint8Array[] = [];
	let length = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value === undefined) continue;
			length += value.byteLength;
			if (length > maxBytes) {
				releaseReader(reader);
				return { kind: "too-large" };
			}
			chunks.push(value);
		}
	} catch (error) {
		releaseReader(reader);
		throw error;
	}
	try {
		reader.releaseLock();
	} catch {}
	return decodeUtf8(chunks, length);
}

/**
 * Reads a reply's JSON within `maxBytes` decoded bytes.
 * - too-large: a Content-Length over the limit that counts decoded bytes (no content-encoding,
 *   or identity), or more decoded bytes than the limit; returned as soon as the limit is
 *   crossed; the stream is released, best effort.
 * - malformed: not UTF-8 (strict) or not JSON; also every streamed reply when the runtime has
 *   no TextDecoder (fail closed; the byte cap still applies).
 * - rejects when reading the body fails (network error, abort).
 * Without a stream (React Native's own fetch) it checks Content-Length, then the UTF-8 size of
 * text() before parsing. That caps only what reaches JSON.parse: the platform has already
 * buffered the body, so it cannot cap transport memory, and it cannot check the original bytes
 * for invalid UTF-8.
 * The limit caps size, not time: the caller's signal must cover the read.
 * Cancelling the body is best effort and does not end the request on every platform
 * (Electron's `net.fetch` keeps it open), so the caller aborts its signal once the exchange
 * has settled.
 */
export async function readReplyJson(
	reply: ConnectReply,
	maxBytes: number = MAX_REPLY_BYTES,
): Promise<ReplyJson> {
	const declared = decodedLength(reply);
	if (declared !== null && declared > maxBytes) {
		discardReplyBody(reply);
		return { kind: "too-large" };
	}
	const { body } = reply;
	if (body != null) return readStream(body.getReader(), maxBytes);
	const text = await reply.text();
	if (utf8ByteLength(text) > maxBytes) return { kind: "too-large" };
	return parseJson(() => text);
}
