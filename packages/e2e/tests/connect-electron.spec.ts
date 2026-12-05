// The desktop journeys that connect with a server URL and the owner's token.
// Tokens are checked by row id in the spec's own database, never by value.
import { expect, test } from "@playwright/test";
import type { Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
import {
	CONNECT_H1,
	claim,
	deviceRows,
	fieldIsEmpty,
	freshProfile,
	guardFor,
	heading,
	openDesktop,
	recordHoldsSecret,
	rendererClean,
	SHELL_H1,
	storeMode,
	typeSecret,
} from "./support/desktop.ts";
import { withSetupServer } from "./support/setup.ts";

const ADDRESS = "Server URL or pairing link";
const TOKEN = "Access token";

// A trace, screenshot or video would keep a live token on disk. Assertions on
// credentials are booleans: a failure would print a compared value.
test.use({ trace: "off", screenshot: "off", video: "off" });

// Longer than the helpers' own deadlines, so their errors surface.
test.describe.configure({ timeout: 120_000 });

type SetupServer = Parameters<Parameters<typeof withSetupServer>[0]>[0];

/** A claimed server with the owner's row alone, a guard for it and a profile. */
async function prepare(
	defer: Defer,
	{ origin, setupCode, server, databaseUrl }: SetupServer,
) {
	expect(
		origin === (await server.listening()),
		"the server listens at the expected origin",
	).toBe(true);
	const owner = await claim(origin, setupCode);
	const rows = await deviceRows(databaseUrl);
	expect(rows).toHaveLength(1);
	const ownerId = rows[0]?.id as string;
	const guard = await guardFor(origin);
	defer(() => guard.close());
	const profile = await freshProfile(defer);
	return { owner, ownerId, guard, profile };
}

/** From Connect to the shell with the server's URL and the owner's token. */
async function connect(
	win: Page,
	origin: string,
	owner: string,
): Promise<void> {
	await expect(heading(win, CONNECT_H1)).toBeVisible();
	// The address is no secret; the token is.
	await win.getByLabel(ADDRESS, { exact: true }).fill(origin);
	await typeSecret(win, TOKEN, owner);
	await win.getByRole("button", { name: "Connect", exact: true }).click();
	await expect(heading(win, SHELL_H1)).toBeVisible();
}

/** The id of the one row that connecting added; it and the owner's are active. */
async function desktopRowId(
	databaseUrl: string,
	ownerId: string,
): Promise<string> {
	const rows = await deviceRows(databaseUrl);
	const added = rows.filter((row) => row.id !== ownerId);
	expect(added).toHaveLength(1);
	const desktopId = added[0]?.id as string;
	expect(rows).toEqual([
		{ id: ownerId, revoked: false },
		{ id: desktopId, revoked: false },
	]);
	return desktopId;
}

test("REQ-007 AC-28 desktop: a server URL and token reach the shell, and a relaunch restores it", async () => {
	await withSetupServer((setup) =>
		withCleanup(async (defer) => {
			const { origin, databaseUrl } = setup;
			const { owner, ownerId, guard, profile } = await prepare(defer, setup);
			const launch = { profile, guard, mode: storeMode() };

			const first = await openDesktop(defer, launch);
			await connect(first.win, origin, owner);
			const desktopId = await desktopRowId(databaseUrl, ownerId);
			expect(
				await recordHoldsSecret(profile, new URL(origin).host),
				"connection.json holds a credential or the address",
			).toBe(false);
			expect(
				await rendererClean(first.win),
				"the renderer's storage is empty",
			).toBe(true);
			await first.close();

			const second = await openDesktop(defer, launch);
			await expect(heading(second.win, SHELL_H1)).toBeVisible();
			await expect(heading(second.win, CONNECT_H1)).toHaveCount(0);
			expect(await deviceRows(databaseUrl)).toEqual([
				{ id: ownerId, revoked: false },
				{ id: desktopId, revoked: false },
			]);
		}),
	);
});

test("REQ-007 AC-28 desktop: sign out shows Connect and revokes only the desktop token", async () => {
	await withSetupServer((setup) =>
		withCleanup(async (defer) => {
			const { origin, databaseUrl } = setup;
			const { owner, ownerId, guard, profile } = await prepare(defer, setup);

			const { win } = await openDesktop(defer, {
				profile,
				guard,
				mode: storeMode(),
			});
			await connect(win, origin, owner);
			const desktopId = await desktopRowId(databaseUrl, ownerId);

			await win.getByRole("button", { name: new URL(origin).host }).click();
			await win.getByRole("button", { name: "Sign out", exact: true }).click();
			await expect(heading(win, CONNECT_H1)).toBeVisible();
			expect(
				await fieldIsEmpty(win, ADDRESS),
				"the address field is empty",
			).toBe(true);
			expect(await fieldIsEmpty(win, TOKEN), "the token field is empty").toBe(
				true,
			);
			expect(await deviceRows(databaseUrl)).toEqual([
				{ id: ownerId, revoked: false },
				{ id: desktopId, revoked: true },
			]);
			expect(
				await recordHoldsSecret(profile, new URL(origin).host),
				"connection.json is absent",
			).toBe(null);
		}),
	);
});

// Declared on Linux alone: only there can the app run without a keyring.
if (process.platform === "linux") {
	test("REQ-007 AC-28 desktop: without a keyring nothing is saved and the quit revokes only the desktop token", async () => {
		await withSetupServer((setup) =>
			withCleanup(async (defer) => {
				const { origin, databaseUrl } = setup;
				const { owner, ownerId, guard, profile } = await prepare(defer, setup);
				const launch = { profile, guard, mode: "basic" as const };

				const first = await openDesktop(defer, launch);
				await connect(first.win, origin, owner);
				const desktopId = await desktopRowId(databaseUrl, ownerId);
				expect(
					await recordHoldsSecret(profile, new URL(origin).host),
					"connection.json is absent",
				).toBe(null);
				expect(
					await rendererClean(first.win),
					"the renderer's storage is empty",
				).toBe(true);

				// The quit is what revokes: close() returns once the app has exited.
				await first.close();
				expect(await deviceRows(databaseUrl)).toEqual([
					{ id: ownerId, revoked: false },
					{ id: desktopId, revoked: true },
				]);

				const second = await openDesktop(defer, launch);
				await expect(heading(second.win, CONNECT_H1)).toBeVisible();
				await expect(heading(second.win, SHELL_H1)).toHaveCount(0);
			}),
		);
	});
}
