// Dev-only proof, on the app's JavaScript engine, of what jest proves on Node.
import {
	type ConnectReply,
	isLoopbackHost,
	normalizeServerOrigin,
	parsePairingLink,
	probeHealth,
} from "@waw/api-contract/connect";
import { createTransport } from "@waw/api-contract/connection";
import { fetch as expoFetch } from "expo/fetch";
import {
	type ExpoFetchLike,
	mobileFetch,
	type ReplyPath,
	replyPath,
} from "./reply-fetch";
import type { CredentialStore, StoredConnection } from "./types";

export const METRO_STATUS_URL = "http://127.0.0.1:8081/status";

const SMALL_REPLY = '{"apiVersion":1,"capabilities":["connect"]}';
// Valid health JSON, so only its size can refuse it.
const OVERSIZED_REPLY = JSON.stringify({
	apiVersion: 1,
	capabilities: ["connect"],
	pad: "x".repeat(70_000),
});

/**
 * A reply with a stream and text() over `json`, which is ASCII; no Content-Length.
 * Reports which of the two is taken.
 */
function memoryReply(
	json: string,
	onRead: (reader: ReplyPath) => void,
): ConnectReply {
	const bytes = Uint8Array.from(json, (character) => character.charCodeAt(0));
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
	return {
		status: 200,
		headers: { get: () => null },
		body: {
			getReader: () => {
				onRead("stream");
				return stream.getReader();
			},
		},
		text: async () => {
			onRead("text");
			return json;
		},
	};
}

// Names only: the in-memory fetch answers by them, and nothing leaves the app.
const SMALL_SERVER = "https://small.check.example";
const OVERSIZED_SERVER = "https://oversized.check.example";

/**
 * The reply size limit, through the production wrapper on the path its selector
 * picks. `path` is the reader that consumed the replies: another one than the
 * selected path's never passes.
 */
export async function runReplyCheck(): Promise<
	| { ok: true; path: ReplyPath }
	| { ok: false; path: ReplyPath; step: "small" | "oversized" | "reader" }
> {
	const selected = replyPath();
	const readers: ReplyPath[] = [];
	const wrapped = mobileFetch(
		async (url) =>
			memoryReply(
				url.startsWith(OVERSIZED_SERVER) ? OVERSIZED_REPLY : SMALL_REPLY,
				(reader) => readers.push(reader),
			),
		selected,
	);
	/** The reader taken instead of the selected one, if any. */
	const consumedBy = () =>
		readers.find((reader) => reader !== selected) ?? selected;
	const transport = createTransport(wrapped, () => new AbortController());
	const probe = (serverUrl: string) =>
		transport.run((request, signal) => probeHealth(serverUrl, request, signal));
	const small = await probe(SMALL_SERVER);
	if (!small.ok) return { ok: false, path: consumedBy(), step: "small" };
	const oversized = await probe(OVERSIZED_SERVER);
	const path = consumedBy();
	if (oversized.ok || oversized.error !== "invalid-response") {
		return { ok: false, path, step: "oversized" };
	}
	// One read of each reply, both by the selected reader.
	return path === selected && readers.length === 2
		? { ok: true, path }
		: { ok: false, path, step: "reader" };
}

type FetchCheck =
	| { ok: true }
	| { ok: false; step: "fetch" | "status" | "body" | "timeout" };

/** One expo/fetch request to Metro on loopback that must stream some bytes. */
export async function runFetchCheck(
	fetch: ExpoFetchLike = expoFetch,
	deadlineMs = 5_000,
): Promise<FetchCheck> {
	const controller = new AbortController();
	const { signal } = controller;
	const timedOut: FetchCheck = { ok: false, step: "timeout" };
	// The deadline holds even for a fetch or a read that ignores the signal.
	const deadline = new Promise<FetchCheck>((resolve) => {
		signal.addEventListener("abort", () => resolve(timedOut), { once: true });
	});
	const timer = setTimeout(() => controller.abort(), deadlineMs);
	const attempt = async (): Promise<FetchCheck> => {
		const reply = await fetch(METRO_STATUS_URL, {
			method: "GET",
			credentials: "omit",
			redirect: "error",
			signal,
		});
		if (reply.status < 200 || reply.status > 299) {
			return { ok: false, step: "status" };
		}
		const read = await reply.body?.getReader().read();
		return read?.value?.byteLength ? { ok: true } : { ok: false, step: "body" };
	};
	try {
		return await Promise.race([attempt(), deadline]);
	} catch {
		// The error is dropped; only the step is shown.
		return { ok: false, step: "fetch" };
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}

export type UrlCase = { name: string; run: () => unknown; expected: unknown };

// Made up, in the shape of the real tokens.
const pairingToken = `waw_pair_${"A".repeat(43)}`;
const checkConnection: StoredConnection = {
	serverUrl: "https://check.example",
	token: `waw_dev_${"A".repeat(43)}`,
	limitedAck: null,
};

function origin(raw: string, expected: unknown): UrlCase {
	return {
		name: `origin of ${raw}`,
		run: () => normalizeServerOrigin(raw),
		expected,
	};
}

export const URL_CASES: readonly UrlCase[] = [
	origin("https://Tasks.Example.com/", {
		ok: true,
		value: "https://tasks.example.com",
	}),
	origin("http://localhost:3000", {
		ok: true,
		value: "http://localhost:3000",
	}),
	origin("http://127.0.0.1:3000/", {
		ok: true,
		value: "http://127.0.0.1:3000",
	}),
	origin("http://[::1]:8080", { ok: true, value: "http://[::1]:8080" }),
	origin("https://example.com:443", {
		ok: true,
		value: "https://example.com",
	}),
	origin("https://example.com:8443/", {
		ok: true,
		value: "https://example.com:8443",
	}),
	origin("https://bücher.example", {
		ok: true,
		value: "https://xn--bcher-kva.example",
	}),
	origin("http://tasks.example.com", { ok: false, error: "https-required" }),
	origin("https://example.com:99999", {
		ok: false,
		error: "invalid-address",
	}),
	origin("https://1.2.3.4.5", { ok: false, error: "invalid-address" }),
	{
		name: "pairing link",
		run: () =>
			parsePairingLink(`HTTPS://Tasks.Example.com/pair#token=${pairingToken}`),
		expected: {
			ok: true,
			value: { origin: "https://tasks.example.com", token: pairingToken },
		},
	},
	{
		name: "pairing link with a bad token",
		run: () => parsePairingLink("https://x.example/pair#token=bad"),
		expected: { ok: false, error: "invalid-pairing-link" },
	},
	{
		name: "loopback host",
		run: () => isLoopbackHost("127.0.0.1:3000"),
		expected: true,
	},
	{
		name: "other host",
		run: () => isLoopbackHost("example.com"),
		expected: false,
	},
];

export function runUrlCheck(cases: readonly UrlCase[] = URL_CASES): {
	passed: number;
	total: number;
	failed: string[];
} {
	const failed = cases
		.filter(({ run, expected }) => {
			try {
				return JSON.stringify(run()) !== JSON.stringify(expected);
			} catch {
				return true;
			}
		})
		.map(({ name }) => name);
	return {
		passed: cases.length - failed.length,
		total: cases.length,
		failed,
	};
}

export function engineName(): "Hermes" | "other" {
	const { HermesInternal } = globalThis as { HermesInternal?: unknown };
	return typeof HermesInternal === "object" && HermesInternal !== null
		? "Hermes"
		: "other";
}

/** The key of the round trip's disposable record, apart from the real connection. */
export const CHECK_KEY = "waw.devcheck.v1";

export async function runStoreCheck(
	store: CredentialStore,
): Promise<{ ok: true } | { ok: false; step: string }> {
	let step = "write";
	try {
		await store.write(checkConnection);
		step = "read";
		const saved = await store.read();
		if (
			saved.kind !== "found" ||
			saved.connection.serverUrl !== checkConnection.serverUrl ||
			saved.connection.token !== checkConnection.token ||
			saved.connection.limitedAck !== null
		) {
			return { ok: false, step };
		}
		step = "clear";
		await store.clear();
		return (await store.read()).kind === "none"
			? { ok: true }
			: { ok: false, step };
	} catch {
		return { ok: false, step };
	} finally {
		// A failed step may leave the record behind; the step is already reported.
		await store.clear().catch(() => {});
	}
}
