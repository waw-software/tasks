import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
	type IncomingHttpHeaders,
	type IncomingMessage,
	request,
} from "node:http";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { spawnServer, withDatabase } from "./support/server.ts";
import { withSetupServer } from "./support/setup.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

const DEVICE_TOKEN_PATTERN = /^waw_dev_[A-Za-z0-9_-]{43}$/;
const PAIRING_TOKEN_PATTERN = /^waw_pair_[A-Za-z0-9_-]{43}$/;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

interface Credential {
	id: string;
	token: string;
}

interface Pairing {
	pairingLink: string;
	expiresAt: string;
	qrDataUrl: string;
}

/** Issues a device token with the compiled operator CLI; a non-zero exit rejects. */
async function issueWithCli(databaseUrl: string): Promise<Credential> {
	const { stdout } = await promisify(execFile)(
		process.execPath,
		["apps/core-server/dist/auth/token-cli.js", "issue"],
		{
			cwd: root,
			env: { ...process.env, DATABASE_URL: databaseUrl },
			timeout: 30_000,
		},
	);
	const credential = JSON.parse(stdout) as Credential;
	expect(DEVICE_TOKEN_PATTERN.test(credential.token)).toBe(true);
	return credential;
}

/** Runs a server with PUBLIC_URL set to `publicUrl`, or unset whatever the caller's environment holds. */
async function withServer(
	run: (baseUrl: string, databaseUrl: string) => Promise<void>,
	publicUrl?: string,
): Promise<void> {
	await withDatabase(async (databaseUrl) => {
		const server = spawnServer(databaseUrl, undefined, {
			PUBLIC_URL: publicUrl,
		});
		try {
			await run(await server.listening(), databaseUrl);
		} finally {
			await server.stop();
		}
	});
}

async function withClient<T>(
	databaseUrl: string,
	run: (client: Client) => Promise<T>,
): Promise<T> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

function bearer(token: string): Record<string, string> {
	return { authorization: `Bearer ${token}` };
}

function digest(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

/** POST /tokens/pairing over node:http, which sends a caller's Host header as given. */
async function postPairing(
	baseUrl: string,
	headers: Record<string, string>,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
	const outgoing = request(`${baseUrl}/tokens/pairing`, {
		method: "POST",
		headers,
		signal: AbortSignal.timeout(30_000),
	});
	outgoing.end();
	const [response] = (await once(outgoing, "response")) as [IncomingMessage];
	return {
		status: response.statusCode ?? 0,
		headers: response.headers,
		body: await text(response),
	};
}

async function issuePairing(
	baseUrl: string,
	device: Credential,
): Promise<Pairing> {
	const response = await fetch(`${baseUrl}/tokens/pairing`, {
		method: "POST",
		headers: bearer(device.token),
	});
	expect(response.status).toBe(201);
	return (await response.json()) as Pairing;
}

function pairingToken({ pairingLink }: Pairing): string {
	const token = new URLSearchParams(new URL(pairingLink).hash.slice(1)).get(
		"token",
	);
	expect(PAIRING_TOKEN_PATTERN.test(token ?? "")).toBe(true);
	return token as string;
}

function redeem(baseUrl: string, token: string): Promise<Response> {
	return fetch(`${baseUrl}/tokens/pairing/redeem`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token }),
	});
}

async function expectUnauthorized(response: Response): Promise<void> {
	expect(response.status).toBe(401);
	expect(await response.json()).toEqual({ error: "unauthorized" });
}

/** The id the server knows a device token by. */
async function currentId(baseUrl: string, token: string): Promise<string> {
	const response = await fetch(`${baseUrl}/tokens/current`, {
		headers: bearer(token),
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as { id: string }).id;
}

test("REQ-011 AC-39 issues a one-hour pairing link from the request origin", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);
		const origin = {
			host: "tasks.example.test",
			"x-forwarded-proto": "https",
		};

		const before = Date.now();
		const response = await postPairing(baseUrl, {
			...origin,
			...bearer(device.token),
		});
		const after = Date.now();

		expect(response.status).toBe(201);
		expect(response.headers["cache-control"]).toContain("no-store");
		const first = JSON.parse(response.body) as Pairing;
		expect(Object.keys(first).sort()).toEqual([
			"expiresAt",
			"pairingLink",
			"qrDataUrl",
		]);
		expect(/^data:image\/png;base64,/.test(first.qrDataUrl)).toBe(true);
		expect(
			/^https:\/\/tasks\.example\.test\/pair#token=waw_pair_[A-Za-z0-9_-]{43}$/.test(
				first.pairingLink,
			),
		).toBe(true);
		const expiresAt = Date.parse(first.expiresAt);
		expect(expiresAt).toBeGreaterThanOrEqual(before + HOUR_MS - MINUTE_MS);
		expect(expiresAt).toBeLessThanOrEqual(after + HOUR_MS + MINUTE_MS);

		// Plain HTTP with no forwarded protocol still gives an HTTPS link.
		const plain = await postPairing(baseUrl, {
			host: origin.host,
			...bearer(device.token),
		});
		expect(plain.status).toBe(201);
		expect(
			/^https:\/\/tasks\.example\.test\/pair#token=waw_pair_[A-Za-z0-9_-]{43}$/.test(
				(JSON.parse(plain.body) as Pairing).pairingLink,
			),
		).toBe(true);

		const anonymous = await postPairing(baseUrl, origin);
		expect(anonymous.status).toBe(401);
		expect(JSON.parse(anonymous.body)).toEqual({ error: "unauthorized" });

		const second = await issuePairing(baseUrl, device);
		expect(pairingToken(second) === pairingToken(first)).toBe(false);

		// REQ-010 AC-36: pairing leaves /health as it was.
		const health = await fetch(`${baseUrl}/health`);
		expect(health.status).toBe(200);
		expect(await health.json()).toEqual({
			apiVersion: 1,
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			],
		});
	});
});

test("REQ-011 AC-39 uses PUBLIC_URL when it is set", async () => {
	for (const publicUrl of [
		"https://tasks.example.com",
		"http://tasks.example.com",
	]) {
		await withServer(async (baseUrl, databaseUrl) => {
			const device = await issueWithCli(databaseUrl);

			const { pairingLink } = await issuePairing(baseUrl, device);

			expect(
				/^https:\/\/tasks\.example\.com\/pair#token=waw_pair_[A-Za-z0-9_-]{43}$/.test(
					pairingLink,
				),
				publicUrl,
			).toBe(true);
		}, publicUrl);
	}
});

test("REQ-011 AC-39 redeems a pairing token exactly once for a working device token", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);
		const token = pairingToken(await issuePairing(baseUrl, device));

		const redeemed = await redeem(baseUrl, token);
		expect(redeemed.status).toBe(201);
		const paired = (await redeemed.json()) as Credential;
		expect(Object.keys(paired).sort()).toEqual(["id", "token"]);
		expect(DEVICE_TOKEN_PATTERN.test(paired.token)).toBe(true);
		expect(paired.token === device.token).toBe(false);
		expect(paired.id).not.toBe(device.id);
		expect(await currentId(baseUrl, paired.token)).toBe(paired.id);

		await expectUnauthorized(await redeem(baseUrl, token));

		const raced = pairingToken(await issuePairing(baseUrl, device));
		const responses = await Promise.all([
			redeem(baseUrl, raced),
			redeem(baseUrl, raced),
		]);
		expect(responses.map((response) => response.status).sort()).toEqual([
			201, 401,
		]);
	});
});

test("REQ-011 AC-39 rejects expired, unknown and wrong-kind tokens", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);

		const expired = pairingToken(await issuePairing(baseUrl, device));
		await withClient(databaseUrl, async (client) => {
			const { rowCount } = await client.query(
				"UPDATE public.pairing_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1",
				[digest(expired)],
			);
			expect(rowCount).toBe(1);
		});
		await expectUnauthorized(await redeem(baseUrl, expired));

		const unknown = `waw_pair_${randomBytes(32).toString("base64url")}`;
		await expectUnauthorized(await redeem(baseUrl, unknown));

		expect((await redeem(baseUrl, device.token)).status).toBe(400);

		const fresh = pairingToken(await issuePairing(baseUrl, device));
		await expectUnauthorized(
			await fetch(`${baseUrl}/tokens/current`, { headers: bearer(fresh) }),
		);
		// It was refused for its kind: as a pairing token it still works.
		expect((await redeem(baseUrl, fresh)).status).toBe(201);
	});
});

test("REQ-011 AC-39 stores only digests of pairing tokens", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);
		const token = pairingToken(await issuePairing(baseUrl, device));

		const rows = await withClient(databaseUrl, async (client) => {
			const result = await client.query<{ token_hash: string }>(
				"SELECT * FROM public.pairing_tokens",
			);
			return result.rows;
		});

		// Booleans: a row that wrongly held the token would be printed.
		expect(rows.length).toBe(1);
		expect(rows[0]?.token_hash === digest(token)).toBe(true);
		// Neither the whole token nor its secret part, in any column.
		expect(JSON.stringify(rows).includes(token.slice("waw_pair_".length))).toBe(
			false,
		);
	});
});

/** Inserts `count` unexpired, unconsumed pairing rows named seed-1 … seed-<count>. */
async function seedOpenLinks(databaseUrl: string, count: number) {
	await withClient(databaseUrl, async (client) => {
		const { rowCount } = await client.query(
			"INSERT INTO public.pairing_tokens (token_hash, expires_at) SELECT 'seed-' || g, now() + interval '1 hour' FROM generate_series(1, $1::int) g",
			[count],
		);
		expect(rowCount).toBe(count);
	});
}

test("REQ-007 12 concurrent issues with 8 open links give 2 links and 10 × 429", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);
		await seedOpenLinks(databaseUrl, 8);

		const responses = await Promise.all(
			Array.from({ length: 12 }, async () => {
				const response = await fetch(`${baseUrl}/tokens/pairing`, {
					method: "POST",
					headers: bearer(device.token),
				});
				return {
					status: response.status,
					cacheControl: response.headers.get("cache-control"),
					body: (await response.json()) as Record<string, unknown>,
				};
			}),
		);

		expect(responses.map(({ status }) => status).sort()).toEqual([
			201,
			201,
			...Array<number>(10).fill(429),
		]);
		for (const { status, cacheControl, body } of responses) {
			if (status === 429) {
				expect(body).toEqual({ error: "too_many_pairing_links" });
				expect(cacheControl).toContain("no-store");
			} else {
				// Keys only: the values hold a live pairing link.
				expect(Object.keys(body).sort()).toEqual([
					"expiresAt",
					"pairingLink",
					"qrDataUrl",
				]);
			}
		}
		const open = await withClient(databaseUrl, async (client) => {
			const result = await client.query<{ open: number }>(
				"SELECT count(*)::int AS open FROM public.pairing_tokens WHERE consumed_at IS NULL AND expires_at > now()",
			);
			return result.rows[0]?.open;
		});
		expect(open).toBe(10);
	});
});

test("REQ-007 AC-28 issuing prunes links expired or consumed over 24 h ago", async () => {
	await withServer(async (baseUrl, databaseUrl) => {
		const device = await issueWithCli(databaseUrl);
		const seeds = [
			"old-expired",
			"recent-expired",
			"old-consumed",
			"recent-consumed",
			"open",
		];
		await withClient(databaseUrl, async (client) => {
			const { rowCount } = await client.query(
				`INSERT INTO public.pairing_tokens (token_hash, expires_at, consumed_at) VALUES
					('old-expired', now() - interval '25 hours', NULL),
					('recent-expired', now() - interval '1 hour', NULL),
					('old-consumed', now() + interval '1 hour', now() - interval '25 hours'),
					('recent-consumed', now() + interval '1 hour', now() - interval '1 hour'),
					('open', now() + interval '1 hour', NULL)`,
			);
			expect(rowCount).toBe(seeds.length);
		});

		await issuePairing(baseUrl, device);

		const remaining = await withClient(databaseUrl, async (client) => {
			const result = await client.query<{ token_hash: string }>(
				"SELECT token_hash FROM public.pairing_tokens WHERE token_hash = ANY($1::text[])",
				[seeds],
			);
			return result.rows.map((row) => row.token_hash).sort();
		});
		expect(remaining).toEqual(["open", "recent-consumed", "recent-expired"]);
	});
});

test("REQ-011 AC-39 setup still issues its link inside its claim", async () => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		await seedOpenLinks(databaseUrl, 10);

		const claimed = await fetch(`${origin}/setup/claim`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ code: setupCode }),
		});
		expect(claimed.status).toBe(201);
		const { accessToken, pairingLink } = (await claimed.json()) as {
			accessToken: string;
			pairingLink: string;
		};
		const token = new URLSearchParams(new URL(pairingLink).hash.slice(1)).get(
			"token",
		);
		// A boolean: a failed pattern match would print the token.
		expect(PAIRING_TOKEN_PATTERN.test(token ?? "")).toBe(true);
		expect((await redeem(origin, token ?? "")).status).toBe(201);

		// The setup's link is consumed, so the 10 seeded ones are still the open ones.
		const capped = await fetch(`${origin}/tokens/pairing`, {
			method: "POST",
			headers: bearer(accessToken),
		});
		expect(capped.status).toBe(429);
	});
});

test("fails startup on an invalid PUBLIC_URL", async () => {
	await withDatabase(async (databaseUrl) => {
		const server = spawnServer(databaseUrl, undefined, {
			PUBLIC_URL: "https://x.example/path",
		});
		try {
			expect(await server.exited(), server.output()).toBe(1);
			expect(server.output()).not.toContain("Server listening");
		} finally {
			await server.stop();
		}
	});
});
