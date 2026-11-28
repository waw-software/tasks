// Dev-only proof, on the app's JavaScript engine, of what jest proves on Node.
import {
	isLoopbackHost,
	normalizeServerOrigin,
	parsePairingLink,
} from "@waw/api-contract/connect";
import type { CredentialStore, StoredConnection } from "./types";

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
