import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
	type ConnectReply,
	discardReplyBody,
	MAX_REPLY_BYTES,
	readReplyJson,
} from "../src/reply.js";

type CancelMode = "ok" | "throw" | "reject" | "pending";

type FakeOptions = {
	status?: number;
	headers?: Record<string, string>;
	/** Without chunks the reply has no `body`, as with React Native's own fetch. */
	chunks?: Uint8Array[];
	text?: string;
	cancel?: CancelMode;
};

function reply(options: FakeOptions) {
	const seen = { reads: 0, cancelled: false, released: false, texts: 0 };
	const { chunks, headers = {}, cancel = "ok" } = options;
	const base: ConnectReply = {
		status: options.status ?? 200,
		headers: { get: (name) => headers[name.toLowerCase()] ?? null },
		text: async () => {
			seen.texts += 1;
			return options.text ?? "";
		},
	};
	if (chunks === undefined) return { seen, reply: base };
	let next = 0;
	const body: NonNullable<ConnectReply["body"]> = {
		getReader: () => ({
			read: async () => {
				seen.reads += 1;
				const value = chunks[next];
				next += 1;
				return value === undefined ? { done: true } : { done: false, value };
			},
			cancel: () => {
				seen.cancelled = true;
				if (cancel === "throw") throw new Error("cancel threw");
				if (cancel === "reject") {
					return Promise.reject(new Error("cancel rejected"));
				}
				if (cancel === "pending") return new Promise<void>(() => {});
				return Promise.resolve();
			},
			releaseLock: () => {
				seen.released = true;
			},
		}),
	};
	return { seen, reply: { ...base, body } };
}

function ascii(text: string): Uint8Array {
	return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

const EURO = [0xe2, 0x82, 0xac];
const HEAD = '{"apiVersion":1,"capabilities":["connect"],"pad":"';
const TAIL = '"}';

/** Valid health JSON of ASCII characters, exactly `length` bytes long. */
function padded(length: number): string {
	return `${HEAD}${"a".repeat(length - HEAD.length - TAIL.length)}${TAIL}`;
}

/** The bytes of `padded(length)` whose pad ends with "€" (3 bytes). */
function paddedEndingWithEuro(length: number): Uint8Array {
	const bytes = ascii(padded(length));
	bytes.set(EURO, length - TAIL.length - EURO.length);
	return bytes;
}

/** Health JSON with the given pad. */
function withPad(pad: string): string {
	return `${HEAD}${pad}${TAIL}`;
}

function split(bytes: Uint8Array, size: number): Uint8Array[] {
	const chunks: Uint8Array[] = [];
	for (let at = 0; at < bytes.byteLength; at += size) {
		chunks.push(bytes.subarray(at, at + size));
	}
	return chunks;
}

function oversizedChunks(): Uint8Array[] {
	return split(ascii("a".repeat(128 * 1024)), 16 * 1024);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("reply reader", () => {
	it("REQ-007 AC-28 a stream past the limit is too-large at once", async () => {
		const fake = reply({ chunks: oversizedChunks() });

		await expect(readReplyJson(fake.reply)).resolves.toEqual({
			kind: "too-large",
		});
		expect(fake.seen).toEqual({
			reads: 5,
			cancelled: true,
			released: true,
			texts: 0,
		});
	});

	it.each<CancelMode>(["ok", "throw", "reject", "pending"])(
		"REQ-007 AC-28 an over-limit result settles even when cancel throws, rejects or never settles, and no more chunks are read (cancel: %s)",
		async (cancel) => {
			const fake = reply({ chunks: oversizedChunks(), cancel });

			await expect(readReplyJson(fake.reply)).resolves.toEqual({
				kind: "too-large",
			});
			expect(fake.seen.reads).toBe(5);
			expect(fake.seen.released).toBe(true);
		},
	);

	it("REQ-007 AC-28 a Content-Length rejects early only when it counts decoded bytes", async () => {
		const plain = reply({
			headers: { "content-length": "65537" },
			chunks: [ascii(padded(100))],
		});
		const identity = reply({
			headers: { "content-length": "65537", "content-encoding": " Identity " },
			chunks: [ascii(padded(100))],
		});
		const gzip = reply({
			headers: { "content-length": "65564", "content-encoding": "gzip" },
			chunks: [ascii(padded(MAX_REPLY_BYTES))],
		});

		for (const early of [plain, identity]) {
			await expect(readReplyJson(early.reply)).resolves.toEqual({
				kind: "too-large",
			});
			expect(early.seen.reads).toBe(0);
			expect(early.seen.cancelled).toBe(true);
		}
		await expect(readReplyJson(gzip.reply)).resolves.toEqual({
			kind: "json",
			value: JSON.parse(padded(MAX_REPLY_BYTES)),
		});
	});

	it("REQ-007 AC-28 a Content-Length smaller than the body does not lift the limit", async () => {
		const fake = reply({
			headers: { "content-length": "10" },
			chunks: split(ascii(padded(70_000)), 16 * 1024),
		});

		await expect(readReplyJson(fake.reply)).resolves.toEqual({
			kind: "too-large",
		});
	});

	it("REQ-010 AC-36 the limit is 65,536 decoded bytes, also across a multibyte character", async () => {
		expect(MAX_REPLY_BYTES).toBe(65_536);
		await expect(
			readReplyJson(reply({ chunks: [ascii(padded(65_536))] }).reply),
		).resolves.toMatchObject({ kind: "json" });
		await expect(
			readReplyJson(reply({ chunks: [ascii(padded(65_537))] }).reply),
		).resolves.toEqual({ kind: "too-large" });

		// The first chunk ends after the first byte of "€".
		const cut = 65_536 - TAIL.length - EURO.length + 1;
		const exact = paddedEndingWithEuro(65_536);
		const result = await readReplyJson(
			reply({ chunks: [exact.subarray(0, cut), exact.subarray(cut)] }).reply,
		);
		expect(result).toMatchObject({
			kind: "json",
			value: { pad: expect.stringMatching(/a€$/) },
		});
		const over = paddedEndingWithEuro(65_537);
		await expect(
			readReplyJson(
				reply({
					chunks: [over.subarray(0, cut + 1), over.subarray(cut + 1)],
				}).reply,
			),
		).resolves.toEqual({ kind: "too-large" });
	});

	it("REQ-007 AC-28 a reply without a stream is limited by its UTF-8 size, not its length", async () => {
		const parse = vi.spyOn(JSON, "parse");
		onTestFinished(() => parse.mockRestore());
		const euros = withPad("€".repeat(22_000));
		expect(euros.length).toBeLessThan(MAX_REPLY_BYTES);
		await expect(readReplyJson(reply({ text: euros }).reply)).resolves.toEqual({
			kind: "too-large",
		});

		// One character of each UTF-8 width (1, 2, 3 and 4 bytes) is 10 bytes.
		const room = MAX_REPLY_BYTES - HEAD.length - TAIL.length;
		const pad = "aé€😀".repeat(Math.floor(room / 10)) + "a".repeat(room % 10);
		await expect(
			readReplyJson(reply({ text: withPad(pad) }).reply),
		).resolves.toMatchObject({ kind: "json", value: { pad } });
		await expect(
			readReplyJson(reply({ text: withPad(`${pad}a`) }).reply),
		).resolves.toEqual({ kind: "too-large" });
		// Only the text within the limit ever reaches the parser.
		expect(parse.mock.calls.map(([text]) => text)).toEqual([withPad(pad)]);

		const declared = reply({
			headers: { "content-length": "70000" },
			text: padded(100),
		});
		await expect(readReplyJson(declared.reply)).resolves.toEqual({
			kind: "too-large",
		});
		expect(declared.seen.texts).toBe(0);

		await expect(
			readReplyJson(reply({ text: "not json" }).reply),
		).resolves.toEqual({ kind: "malformed" });
	});

	it("REQ-007 AC-28 invalid UTF-8 inside valid JSON is malformed", async () => {
		const invalid = ascii('{"pad":"?"}');
		invalid[invalid.indexOf("?".charCodeAt(0))] = 0xff;

		await expect(
			readReplyJson(reply({ chunks: [invalid] }).reply),
		).resolves.toEqual({ kind: "malformed" });
		await expect(
			readReplyJson(reply({ chunks: [ascii("not json")] }).reply),
		).resolves.toEqual({ kind: "malformed" });
	});

	it("REQ-007 AC-28 with a stream and no TextDecoder the cap holds and nothing decodes", async () => {
		vi.stubGlobal("TextDecoder", undefined);
		const large = reply({
			chunks: split(ascii(padded(70_000)), 16 * 1024),
			text: padded(100),
		});
		const small = reply({ chunks: [ascii(padded(100))], text: padded(100) });

		await expect(readReplyJson(large.reply)).resolves.toEqual({
			kind: "too-large",
		});
		await expect(readReplyJson(small.reply)).resolves.toEqual({
			kind: "malformed",
		});
		expect(large.seen.texts + small.seen.texts).toBe(0);
	});

	it("REQ-007 AC-28 a failing read rejects and releases the reader", async () => {
		const failure = new Error("connection reset");
		const seen = { cancelled: false, released: false };
		const failing: ConnectReply = {
			...reply({}).reply,
			body: {
				getReader: () => ({
					read: () => Promise.reject(failure),
					cancel: async () => {
						seen.cancelled = true;
					},
					releaseLock: () => {
						seen.released = true;
					},
				}),
			},
		};

		await expect(readReplyJson(failing)).rejects.toBe(failure);
		expect(seen).toEqual({ cancelled: true, released: true });
	});

	it("REQ-007 AC-28 discarding a body is best effort", () => {
		const locked: ConnectReply = {
			...reply({}).reply,
			body: {
				getReader: () => {
					throw new TypeError("locked");
				},
			},
		};
		const rejecting = reply({ chunks: [ascii("a")], cancel: "reject" });

		expect(discardReplyBody(reply({}).reply)).toBeUndefined();
		expect(
			discardReplyBody({ ...reply({}).reply, body: null }),
		).toBeUndefined();
		expect(discardReplyBody(locked)).toBeUndefined();
		expect(discardReplyBody(rejecting.reply)).toBeUndefined();
		expect(rejecting.seen).toEqual({
			reads: 0,
			cancelled: true,
			released: true,
			texts: 0,
		});
	});
});
