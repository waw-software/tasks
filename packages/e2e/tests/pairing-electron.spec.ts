import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
import type { Guard } from "../src/electron-guard.ts";
import type { Desktop } from "../src/electron-launch.ts";
import {
	CONNECT_H1,
	claim,
	deviceRows,
	freshProfile,
	guardFor,
	heading,
	issuePairingLink,
	openDesktop,
	REJECTED,
	type Row,
	recordHoldsSecret,
	rendererClean,
	SHELL_H1,
	storeMode,
	typeSecret,
} from "./support/desktop.ts";
import { spawnServer, withDatabase } from "./support/server.ts";
import { setupCodeFrom } from "./support/setup.ts";
import { startTlsFront, type TlsFront } from "./support/tls-front.ts";

// The journeys type live credentials: nothing records the screen or the actions.
test.use({ trace: "off", screenshot: "off", video: "off" });
test.describe.configure({ timeout: 120_000 });

const ADDRESS_LABEL = "Server URL or pairing link";

type Pairing = {
	front: TlsFront;
	/** A live, unused pairing link that names the front. */
	link: string;
	ownerId: string;
	guard: Guard;
};

/** A claimed server behind an HTTPS front, with one pairing link issued. */
async function pairingServer(
	defer: Defer,
	databaseUrl: string,
): Promise<Pairing> {
	const certDir = await mkdtemp(join(tmpdir(), "waw-e2e-front-"));
	defer(() => rm(certDir, { recursive: true, force: true }));
	const front = await startTlsFront(certDir);
	defer(() => front.close());

	const server = spawnServer(databaseUrl, undefined, {
		PUBLIC_URL: front.origin,
	});
	defer(() => server.stop());
	const origin = await server.listening();
	front.target(origin);

	const owner = await claim(origin, setupCodeFrom(server.output()));
	const rows = await deviceRows(databaseUrl);
	expect(rows).toEqual([{ id: expect.any(String), revoked: false }]);
	const [{ id: ownerId }] = rows as [Row];

	const link = await issuePairingLink(origin, owner);
	// A boolean: a failed comparison of the link itself would print it.
	expect(
		link.startsWith(`https://localhost:${front.port}/pair#token=`),
		"the link names the front",
	).toBe(true);

	const guard = await guardFor(front.origin);
	defer(() => guard.close());
	return { front, link, ownerId, guard };
}

function launch(
	defer: Defer,
	{ guard, front }: Pairing,
	profile: string,
): Promise<Desktop> {
	return openDesktop(defer, {
		profile,
		guard,
		mode: storeMode(),
		pinFingerprint: front.fingerprint,
	});
}

/** Pastes the link into the Connect screen and submits it. */
async function pasteLink(win: Page, link: string): Promise<void> {
	await expect(heading(win, CONNECT_H1)).toBeVisible();
	await typeSecret(win, ADDRESS_LABEL, link);
	await expect(win.getByLabel("Access token", { exact: true })).toHaveCount(0);
	await win.getByRole("button", { name: "Connect", exact: true }).click();
}

/** The owner's row and the one the redeemed link added, both active. */
async function pairedRows(
	databaseUrl: string,
	ownerId: string,
): Promise<Row[]> {
	const rows = await deviceRows(databaseUrl);
	expect(rows).toEqual([
		{ id: ownerId, revoked: false },
		{ id: expect.any(String), revoked: false },
	]);
	return rows;
}

test("REQ-007 AC-28 desktop: a pasted pairing link reaches the shell and a relaunch restores it", async () => {
	await withDatabase((databaseUrl) =>
		withCleanup(async (defer) => {
			const pairing = await pairingServer(defer, databaseUrl);
			const { front, link, ownerId } = pairing;
			const host = `localhost:${front.port}`;
			const profile = await freshProfile(defer);

			const first = await launch(defer, pairing, profile);
			await pasteLink(first.win, link);
			await expect(heading(first.win, SHELL_H1)).toBeVisible();

			expect(
				front
					.requests()
					.filter(
						({ method, path }) =>
							method === "POST" && path === "/tokens/pairing/redeem",
					),
			).toEqual([
				{
					method: "POST",
					path: "/tokens/pairing/redeem",
					authorization: false,
				},
			]);
			const paired = await pairedRows(databaseUrl, ownerId);
			expect(
				await recordHoldsSecret(profile, host),
				"connection.json holds a credential or the address",
			).toBe(false);
			expect(
				await rendererClean(first.win),
				"the page stored nothing in the renderer",
			).toBe(true);
			await first.close();

			const second = await launch(defer, pairing, profile);
			await expect(heading(second.win, SHELL_H1)).toBeVisible();
			await expect(heading(second.win, CONNECT_H1)).toHaveCount(0);
			expect(await deviceRows(databaseUrl)).toEqual(paired);
		}),
	);
});

test("REQ-007 AC-28 desktop: a used pairing link is refused on a fresh profile", async () => {
	await withDatabase((databaseUrl) =>
		withCleanup(async (defer) => {
			const pairing = await pairingServer(defer, databaseUrl);
			const { front, link, ownerId } = pairing;

			const first = await launch(defer, pairing, await freshProfile(defer));
			await pasteLink(first.win, link);
			await expect(heading(first.win, SHELL_H1)).toBeVisible();
			const paired = await pairedRows(databaseUrl, ownerId);
			await first.close();

			const profile = await freshProfile(defer);
			const { win } = await launch(defer, pairing, profile);
			await pasteLink(win, link);

			await expect(win.getByText(REJECTED, { exact: true })).toBeVisible();
			await expect(heading(win, CONNECT_H1)).toBeVisible();
			await expect(heading(win, SHELL_H1)).toHaveCount(0);
			expect(await deviceRows(databaseUrl)).toEqual(paired);
			expect(
				await recordHoldsSecret(profile, `localhost:${front.port}`),
				"a refused link left a connection.json",
			).toBeNull();
		}),
	);
});
