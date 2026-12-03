import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeviceRequestInit, RequestFn } from "../src/connection-types.js";
import { decodePairingReply, issuePairingLink } from "../src/pairing-client.js";
import type { ConnectReply } from "../src/reply.js";
import type { TasksAuth } from "../src/today-client.js";

// Fixture tokens only. The pairing link is a credential: it is asserted as a boolean, so
// a failing test never prints it.
const TOKEN = `waw_pair_${"A".repeat(43)}`;
const DEV = `waw_dev_${"d".repeat(43)}`;
const QR = "data:image/png;base64,iVBORw0KGgo=";
const EXPIRES = "2026-12-02T13:00:00.000Z";
const LOOPBACK = "http://127.0.0.1:3000";
const LOOPBACK_LINK = `https://127.0.0.1:3000/pair#token=${TOKEN}`;
const HOST_LINK = `https://tasks.example.com/pair#token=${TOKEN}`;

const BEARER: TasksAuth = { kind: "bearer", token: DEV };
const COOKIE: TasksAuth = { kind: "cookie" };

function textReply(status: number, text: string): ConnectReply {
	return { status, headers: { get: () => null }, text: async () => text };
}

function jsonReply(status: number, body: unknown): ConnectReply {
	return textReply(status, JSON.stringify(body));
}

function issued(link: string) {
	return jsonReply(201, {
		pairingLink: link,
		expiresAt: EXPIRES,
		qrDataUrl: QR,
	});
}

type Sent = { url: string; init: DeviceRequestInit<null> };

/** A fake RequestFn that records each request and answers `answer`, or throws. */
function fake(answer: () => ConnectReply | Promise<ConnectReply>) {
	const sent: Sent[] = [];
	const request: RequestFn<null> = async (url, init) => {
		sent.push({ url, init });
		return answer();
	};
	return { request, sent };
}

const signal = null;

/** The console, reached without DOM or Node types in this package's tsconfig. */
const output = (
	globalThis as unknown as {
		console: Record<
			"log" | "info" | "warn" | "error" | "debug",
			(...args: unknown[]) => void
		>;
	}
).console;

afterEach(() => {
	vi.restoreAllMocks();
});

describe("issuePairingLink", () => {
	it("REQ-007 a loopback http connection accepts an https loopback link", async () => {
		const { request } = fake(() => issued(LOOPBACK_LINK));

		const result = await issuePairingLink(request, signal, LOOPBACK, BEARER);

		if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
		expect(result.value.linkHost).toBe("127.0.0.1:3000");
		expect(result.value.expiresAt).toBe(EXPIRES);
		expect(result.value.qrDataUrl).toBe(QR);
		expect(result.value.pairingLink === LOOPBACK_LINK).toBe(true);
	});

	it("REQ-007 issue posts <server>/tokens/pairing with the Bearer, no body and no content-type", async () => {
		const { request, sent } = fake(() => issued(LOOPBACK_LINK));

		await issuePairingLink(request, signal, LOOPBACK, BEARER);

		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("http://127.0.0.1:3000/tokens/pairing");
		expect(sent[0]?.init.method).toBe("POST");
		expect(sent[0]?.init.headers).toStrictEqual({
			accept: "application/json",
			authorization: `Bearer ${DEV}`,
		});
		expect(sent[0]?.init.body).toBeUndefined();
		expect(sent[0]?.init.redirect).toBe("error");
	});

	it("REQ-007 with the cookie the request carries only the accept header", async () => {
		const { request, sent } = fake(() => issued(LOOPBACK_LINK));

		await issuePairingLink(request, signal, LOOPBACK, COOKIE);

		expect(sent[0]?.init.headers).toStrictEqual({ accept: "application/json" });
	});

	it("REQ-007 a PUBLIC_URL host different from the connection is accepted and named in linkHost", async () => {
		const upper = fake(() =>
			issued(`HTTPS://Tasks.Example.COM/pair#token=${TOKEN}`),
		);
		const upperResult = await issuePairingLink(
			upper.request,
			signal,
			"https://10.0.0.5:3000",
			BEARER,
		);
		if (!upperResult.ok)
			throw new Error(`expected ok, got ${upperResult.error}`);
		expect(upperResult.value.linkHost).toBe("tasks.example.com");

		const port = fake(() =>
			issued(`https://tasks.example.com:8443/pair#token=${TOKEN}`),
		);
		const portResult = await issuePairingLink(
			port.request,
			signal,
			"https://10.0.0.5:3000",
			BEARER,
		);
		if (!portResult.ok) throw new Error(`expected ok, got ${portResult.error}`);
		expect(portResult.value.linkHost).toBe("tasks.example.com:8443");
	});

	it("REQ-007 429 maps to limited", async () => {
		const { request } = fake(() =>
			jsonReply(429, { error: "too_many_pairing_links" }),
		);

		const result = await issuePairingLink(request, signal, LOOPBACK, BEARER);

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({
			ok: false,
			error: "invalid-response",
			limited: true,
		});
	});

	it.each([
		[
			"401 unauthorized",
			jsonReply(401, { error: "unauthorized" }),
			"unauthorized",
		],
		["401 without a code", jsonReply(401, {}), "invalid-response"],
		[
			"403 csrf_forbidden",
			jsonReply(403, { error: "csrf_forbidden" }),
			"csrf-forbidden",
		],
		[
			"403 https_required",
			jsonReply(403, { error: "https_required" }),
			"https-required",
		],
		[
			"400 invalid_public_address",
			jsonReply(400, { error: "invalid_public_address" }),
			"invalid-response",
		],
		["500", textReply(500, ""), "invalid-response"],
		["201 not JSON", textReply(201, "not json"), "invalid-response"],
		[
			"201 over the reply limit",
			textReply(201, JSON.stringify("a".repeat(70000))),
			"invalid-response",
		],
	] as const)(
		"REQ-007 the other statuses map like the task calls: %s",
		async (_name, answer, error) => {
			const { request } = fake(() => answer);

			const result = await issuePairingLink(request, signal, LOOPBACK, BEARER);

			expect(result.ok).toBe(false);
			expect(result).toStrictEqual({ ok: false, error });
		},
	);

	it("REQ-007 a failed request is unreachable and no failure or console line carries the link", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map(
			(method) => vi.spyOn(output, method).mockImplementation(() => {}),
		);
		const failing = fake(() => {
			throw new Error(`fetch failed ${HOST_LINK}`);
		});

		const failed = await issuePairingLink(
			failing.request,
			signal,
			LOOPBACK,
			BEARER,
		);

		expect(failed.ok).toBe(false);
		expect(
			failed.ok === false &&
				failed.error === "unreachable" &&
				Object.keys(failed).length === 2,
		).toBe(true);
		expect(JSON.stringify(failed).includes("waw_pair_")).toBe(false);

		const limited = fake(() =>
			jsonReply(429, { error: "too_many_pairing_links" }),
		);
		const limitedResult = await issuePairingLink(
			limited.request,
			signal,
			LOOPBACK,
			BEARER,
		);
		expect(limitedResult.ok).toBe(false);
		expect(JSON.stringify(limitedResult).includes("waw_pair_")).toBe(false);

		const refused = fake(() =>
			issued(`http://tasks.example.com/pair#token=${TOKEN}`),
		);
		const refusedResult = await issuePairingLink(
			refused.request,
			signal,
			LOOPBACK,
			BEARER,
		);
		expect(refusedResult.ok).toBe(false);
		expect(JSON.stringify(refusedResult).includes("waw_pair_")).toBe(false);
		expect(spies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
	});
});

const REFUSED_LINKS = [
	["an http link", `http://tasks.example.com/pair#token=${TOKEN}`],
	[
		"a javascript: link",
		`javascript:alert(1)//https://tasks.example.com/pair#token=${TOKEN}`,
	],
	["a trailing slash", `https://tasks.example.com/pair/#token=${TOKEN}`],
	["an upper-case path", `https://tasks.example.com/PAIR#token=${TOKEN}`],
	["a query", `https://tasks.example.com/pair?x=1#token=${TOKEN}`],
	["user info", `https://user@tasks.example.com/pair#token=${TOKEN}`],
	["a short token", "https://tasks.example.com/pair#token=waw_pair_short"],
	["a device token", `https://tasks.example.com/pair#token=${DEV}`],
	["a number", 42],
] as const;

function reply(link: unknown) {
	return { pairingLink: link, expiresAt: EXPIRES, qrDataUrl: QR };
}

describe("decodePairingReply", () => {
	it.each([
		...REFUSED_LINKS.map(([name, link]) => [name, reply(link)] as const),
		["a missing key", { expiresAt: EXPIRES, qrDataUrl: QR }] as const,
	])(
		"REQ-007 an http link, a javascript: link, a wrong path and a bad token are refused: %s",
		async (_name, body) => {
			expect(decodePairingReply(body) === null).toBe(true);

			const { request } = fake(() => jsonReply(201, body));
			const result = await issuePairingLink(request, signal, LOOPBACK, BEARER);

			expect(result.ok).toBe(false);
			expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
		},
	);

	it.each([
		"data:image/svg+xml;base64,PHN2Zz4=",
		"data:text/html;base64,PGI+",
		"https://tasks.example.com/qr.png",
		"DATA:image/png;base64,iVBORw0KGgo=",
		"data:image/png;base64,",
		"data:image/png;base64,iV BO",
		"data:image/png;base64,A",
		"data:image/png;base64,iVBORw0KGgo",
		"data:image/png;base64,iVBORw0KG===",
		"data:image/png;base64,iVBO=w0KGgo=",
		7,
	])("REQ-007 a bad qrDataUrl prefix is refused: %s", (qr) => {
		const view = decodePairingReply({
			pairingLink: HOST_LINK,
			expiresAt: EXPIRES,
			qrDataUrl: qr,
		});

		expect(view === null).toBe(true);
	});

	it.each([
		["2026-12-02T13:00:00Z", true],
		["2026-12-02T15:00:00+02:00", true],
		["2026-12-02", false],
		["2026-02-30T13:00:00.000Z", false],
		["2026-12-02 13:00:00Z", false],
		["soon", false],
		[1764680400000, false],
	])(
		"REQ-007 expiresAt must be an ISO date-time: %s",
		(expiresAt, accepted) => {
			const view = decodePairingReply({
				pairingLink: HOST_LINK,
				expiresAt,
				qrDataUrl: QR,
			});

			expect(view !== null).toBe(accepted);
			if (view !== null) expect(view.expiresAt).toBe(expiresAt);
		},
	);

	it("REQ-007 added fields are dropped", () => {
		const view = decodePairingReply({ ...reply(HOST_LINK), token: "x" });

		expect(view !== null).toBe(true);
		expect(Object.keys(view ?? {}).sort()).toEqual([
			"expiresAt",
			"linkHost",
			"pairingLink",
			"qrDataUrl",
		]);
	});
});
