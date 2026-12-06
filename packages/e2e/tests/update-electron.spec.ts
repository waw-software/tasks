// The desktop update screen against a real server without "connect", then against
// the same server once it lists every known capability.
import { expect, test } from "@playwright/test";
import type { Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
import {
	CONNECT_H1,
	claim,
	freshProfile,
	guardFor,
	heading,
	openDesktop,
	SHELL_H1,
	storeMode,
	typeSecret,
	UPDATE_TITLE,
} from "./support/desktop.ts";
import {
	freePort,
	type ServerProcess,
	spawnServer,
	withDatabase,
} from "./support/server.ts";
import { setupCodeFrom } from "./support/setup.ts";

// A trace, screenshot or video would keep a live token on disk.
test.use({ trace: "off", screenshot: "off", video: "off" });

test.describe.configure({ timeout: 120_000 });

/** A server on `port`, listening at `origin`, stopped with the other cleanups. */
async function serverAt(
	defer: Defer,
	databaseUrl: string,
	port: number,
	origin: string,
	capabilities: readonly string[],
): Promise<ServerProcess> {
	const server = spawnServer(
		databaseUrl,
		port,
		{ PUBLIC_URL: undefined },
		{ capabilities },
	);
	defer(() => server.stop());
	expect(
		(await server.listening()) === origin,
		"the server listens at the expected origin",
	).toBe(true);
	return server;
}

/** The limited-mode banner's title; on the shell nothing else carries this text. */
function bannerTitle(win: Page) {
	return win.getByText(UPDATE_TITLE, { exact: true });
}

async function expectLimitedShell(win: Page): Promise<void> {
	await expect(heading(win, SHELL_H1)).toBeVisible();
	await expect(bannerTitle(win)).toBeVisible();
	await expect(heading(win, UPDATE_TITLE)).toHaveCount(0);
}

test("REQ-010 AC-35 desktop: a server without connect shows the update screen, continue opens the limited shell, a relaunch keeps it", async () => {
	await withDatabase((databaseUrl) =>
		withCleanup(async (defer) => {
			const port = await freePort();
			const origin = `http://127.0.0.1:${port}`;
			const oldServer = await serverAt(defer, databaseUrl, port, origin, ["x"]);
			const owner = await claim(origin, setupCodeFrom(oldServer.output()));
			const guard = await guardFor(origin);
			defer(() => guard.close());
			const profile = await freshProfile(defer);
			const launch = () =>
				openDesktop(defer, { profile, guard, mode: storeMode() });

			const first = await launch();
			await expect(heading(first.win, CONNECT_H1)).toBeVisible();
			await first.win
				.getByLabel("Server URL or pairing link", { exact: true })
				.fill(origin);
			await typeSecret(first.win, "Access token", owner);
			await first.win
				.getByRole("button", { name: "Connect", exact: true })
				.click();
			await expect(heading(first.win, UPDATE_TITLE)).toBeVisible();
			await expect(heading(first.win, SHELL_H1)).toHaveCount(0);
			await expect(
				first.win.getByText("Today view", { exact: true }),
			).toBeVisible();
			await expect(
				first.win.getByText("Quick add", { exact: true }),
			).toBeVisible();

			await first.win
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expectLimitedShell(first.win);
			await first.close();

			// The choice is remembered while the capability list stays the same.
			const second = await launch();
			await expectLimitedShell(second.win);
			await second.close();

			await oldServer.stop();
			await serverAt(defer, databaseUrl, port, origin, [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]);

			const third = await launch();
			await expect(heading(third.win, SHELL_H1)).toBeVisible();
			await expect(bannerTitle(third.win)).toHaveCount(0);
			await third.close();
		}),
	);
});
