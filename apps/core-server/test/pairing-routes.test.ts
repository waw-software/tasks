import Fastify, { type FastifyInstance } from "fastify";
import QRCode from "qrcode";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { loggerOptions } from "../src/auth/device-auth.js";
import type { AppDb } from "../src/auth/device-store.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const cookie = `waw_session=waw_ses_${"A".repeat(43)}`;
const authorization = `Bearer waw_dev_${"C".repeat(43)}`;
const loopbackHost = "127.0.0.1:3000";
const ownOrigin = `http://${loopbackHost}`;
const cookieHeaders = {
	cookie,
	origin: ownOrigin,
	"sec-fetch-site": "same-origin",
};
const replyKeys = ["expiresAt", "pairingLink", "qrDataUrl"];

/**
 * A database that knows every device token (none with `knownDevice: false`), has `open`
 * unused pairing links, and counts lookups, transactions and inserts. An insert outside a
 * transaction is recorded too.
 */
function fakeDb(
	options: { open?: number; failInsert?: boolean; knownDevice?: boolean } = {},
) {
	const counts = { lookups: 0, transactions: 0, inserts: 0 };
	const rows: { tokenHash: string }[] = [];
	const insert = () => ({
		values: async (row: { tokenHash: string }) => {
			counts.inserts += 1;
			rows.push(row);
			if (options.failInsert) {
				throw Object.assign(
					new Error(`Failed query\nparams: ${row.tokenHash}`),
					{ cause: { code: "08006" } },
				);
			}
		},
	});
	const lookup = {
		from: () => lookup,
		where: () => lookup,
		limit: async () => {
			counts.lookups += 1;
			return options.knownDevice === false ? [] : [{ id: deviceId }];
		},
	};
	const tx = {
		execute: async () => {},
		delete: () => ({ where: async () => {} }),
		select: () => ({
			from: () => ({ where: async () => [{ open: options.open ?? 0 }] }),
		}),
		insert,
	};
	const db = {
		select: () => lookup,
		insert,
		transaction: async (run: (inner: typeof tx) => unknown) => {
			counts.transactions += 1;
			return run(tx);
		},
	} as unknown as AppDb;
	return { db, counts, rows };
}

describe("pairing link issue", () => {
	let server: FastifyInstance | undefined;

	beforeAll(warmApp, WARM_APP_TIMEOUT);

	afterEach(async () => {
		await server?.close();
		server = undefined;
	});

	async function start(
		db: AppDb,
		publicUrl?: string,
	): Promise<FastifyInstance> {
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		await server.register(app, { db, publicUrl });
		return server;
	}

	function issue(target: FastifyInstance, headers: Record<string, string>) {
		return target.inject({
			method: "POST",
			url: "/tokens/pairing",
			remoteAddress: "127.0.0.1",
			headers: { host: loopbackHost, ...headers },
		});
	}

	it("REQ-007 AC-28 cookie with own Origin and Sec-Fetch-Site same-origin mints", async () => {
		const { db, counts } = fakeDb();

		const res = await issue(await start(db), cookieHeaders);

		expect(res.statusCode).toBe(201);
		expect(Object.keys(res.json()).sort()).toEqual(replyKeys);
		// A boolean, so that a failure does not print the link.
		expect(
			/^https:\/\/127\.0\.0\.1:3000\/pair#token=waw_pair_[A-Za-z0-9_-]{43}$/.test(
				res.json().pairingLink,
			),
		).toBe(true);
		expect(res.headers["cache-control"]).toContain("no-store");
		expect(res.headers["set-cookie"]).toBeUndefined();
		expect(counts).toEqual({ lookups: 1, transactions: 1, inserts: 1 });
	});

	it.each<
		[string, string | undefined, string, "csrf_forbidden" | "https_required"]
	>([
		["no Origin", undefined, loopbackHost, "csrf_forbidden"],
		["Origin null", "null", loopbackHost, "csrf_forbidden"],
		["a foreign host", "https://evil.example", loopbackHost, "csrf_forbidden"],
		["another port", "http://127.0.0.1:3001", loopbackHost, "csrf_forbidden"],
		[
			"a remote host over http",
			"http://tasks.example.com",
			"tasks.example.com",
			"https_required",
		],
	])(
		"REQ-007 AC-28 foreign Origin 403: %s",
		async (_name, origin, host, error) => {
			const { db, counts } = fakeDb();
			const headers: Record<string, string> = {
				cookie,
				host,
				"sec-fetch-site": "same-origin",
			};
			if (origin !== undefined) headers.origin = origin;

			const res = await issue(await start(db), headers);

			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({ error });
			expect(res.headers["cache-control"]).toContain("no-store");
			expect(counts).toEqual({ lookups: 0, transactions: 0, inserts: 0 });
		},
	);

	it.each([
		["missing", undefined],
		["cross-site", "cross-site"],
		["same-site", "same-site"],
		["none", "none"],
	])(
		"REQ-007 AC-28 missing or cross-site Sec-Fetch-Site 403 for the cookie: %s",
		async (_name, site) => {
			const { db, counts } = fakeDb();
			const headers: Record<string, string> = { cookie, origin: ownOrigin };
			if (site !== undefined) headers["sec-fetch-site"] = site;

			const res = await issue(await start(db), headers);

			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({ error: "csrf_forbidden" });
			expect(res.headers["cache-control"]).toContain("no-store");
			expect(counts).toEqual({ lookups: 0, transactions: 0, inserts: 0 });
		},
	);

	it("REQ-007 AC-28 Bearer unchanged", async () => {
		const target = await start(fakeDb().db);

		const bearer = await issue(target, { authorization });
		const both = await issue(target, {
			authorization,
			cookie,
			origin: "https://evil.example",
			"sec-fetch-site": "cross-site",
		});
		const neither = await issue(target, {});

		// A usable cookie is never a fallback for an Authorization header that fails.
		const refusedBearers = [
			{
				name: "a malformed token",
				header: "Bearer not-a-token",
				knownDevice: true,
				lookups: 0,
			},
			{
				name: "an unknown device token",
				header: authorization,
				knownDevice: false,
				lookups: 1,
			},
		];
		for (const { name, header, knownDevice, lookups } of refusedBearers) {
			await server?.close();
			const { db, counts } = fakeDb({ knownDevice });

			const res = await issue(await start(db), {
				...cookieHeaders,
				authorization: header,
			});

			// The status first: the body of a wrong 201 holds a link.
			expect(res.statusCode, name).toBe(401);
			expect(res.json(), name).toEqual({ error: "unauthorized" });
			// The cookie path would clear the refused cookie.
			expect(res.headers["set-cookie"], name).toBeUndefined();
			expect(counts, name).toEqual({ lookups, transactions: 0, inserts: 0 });
		}

		for (const res of [bearer, both]) {
			expect(res.statusCode).toBe(201);
			expect(Object.keys(res.json()).sort()).toEqual(replyKeys);
			expect(res.headers["set-cookie"]).toBeUndefined();
		}
		expect(neither.statusCode).toBe(401);
		expect(neither.json()).toEqual({ error: "unauthorized" });
		expect(neither.headers["cache-control"]).toContain("no-store");
	});

	it("REQ-007 AC-28 qrDataUrl equals QRCode.toDataURL(link)", async () => {
		const res = await issue(await start(fakeDb().db), { authorization });

		expect(res.statusCode).toBe(201);
		const { pairingLink, qrDataUrl } = res.json();
		expect(qrDataUrl?.startsWith("data:image/png;base64,")).toBe(true);
		// A boolean, so that a failure prints neither the link nor its picture.
		expect(qrDataUrl === (await QRCode.toDataURL(pairingLink))).toBe(true);
	});

	it("REQ-007 AC-28 the 11th open link is 429", async () => {
		const full = fakeDb({ open: 10 });
		const refused = await issue(await start(full.db), { authorization });

		expect(refused.statusCode).toBe(429);
		expect(refused.json()).toEqual({ error: "too_many_pairing_links" });
		expect(refused.headers["cache-control"]).toContain("no-store");
		expect(full.counts.inserts).toBe(0);

		await server?.close();
		const room = fakeDb({ open: 9 });
		const issued = await issue(await start(room.db), { authorization });

		expect(issued.statusCode).toBe(201);
		expect(room.counts.inserts).toBe(1);
	});

	it.each<[string, string, string | undefined]>([
		["the Host header", `${"a".repeat(254)}:3000`, undefined],
		["PUBLIC_URL", loopbackHost, `https://${"a".repeat(254)}`],
	])(
		"REQ-007 AC-28 an oversized public address is 400 and issues nothing: %s",
		async (_name, host, publicUrl) => {
			const { db, counts } = fakeDb();

			const res = await issue(await start(db, publicUrl), {
				authorization,
				host,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual({ error: "invalid_public_address" });
			expect(res.headers["cache-control"]).toContain("no-store");
			expect(counts.transactions).toBe(0);
			expect(counts.inserts).toBe(0);
		},
	);

	it.each<[string, string, string | undefined]>([
		["253 characters", `${"a".repeat(253)}:3000`, undefined],
		[
			"253 characters and a trailing dot",
			`${"a".repeat(253)}.:3000`,
			undefined,
		],
		[
			"253 characters in PUBLIC_URL",
			loopbackHost,
			`https://${"a".repeat(253)}`,
		],
	])(
		"REQ-007 AC-28 an oversized public address is 400 and issues nothing: not %s",
		async (_name, host, publicUrl) => {
			const { db, counts } = fakeDb();

			const res = await issue(await start(db, publicUrl), {
				authorization,
				host,
			});

			expect(res.statusCode).toBe(201);
			expect(Object.keys(res.json()).sort()).toEqual(replyKeys);
			expect(counts).toEqual({ lookups: 1, transactions: 1, inserts: 1 });
		},
	);

	it("REQ-007 AC-28 the log has no waw_pair_", async () => {
		let log = "";
		const options = { failInsert: false };
		const { db, rows } = fakeDb(options);
		server = Fastify({
			trustProxy: publicAddressTrustProxy,
			logger: {
				...loggerOptions,
				stream: {
					write: (line: string) => {
						log += line;
					},
				},
			},
		});
		await server.register(app, { db });

		const bearer = await issue(server, { authorization });
		const byCookie = await issue(server, cookieHeaders);
		options.failInsert = true;
		const failed = await issue(server, { authorization });

		expect([bearer, byCookie, failed].map((res) => res.statusCode)).toEqual([
			201, 201, 500,
		]);
		for (const res of [bearer, byCookie]) {
			expect(res.body.includes("waw_pair_")).toBe(true);
		}
		// A boolean, so that a failure does not print the log.
		expect(log.includes("/tokens/pairing")).toBe(true);
		expect(log.includes("waw_pair_")).toBe(false);
		expect(rows).toHaveLength(3);
		for (const { tokenHash } of rows) {
			expect(log.includes(tokenHash)).toBe(false);
		}
	});
});
