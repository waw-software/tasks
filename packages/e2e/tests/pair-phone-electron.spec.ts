// The desktop "Pair a phone" journey against a real server. The renderer reaches the
// pairing endpoint only through the preload bridge: the main process makes the request.
// The link on screen is a credential: no assertion, locator, message, screenshot,
// trace or video holds it.

import { expect, test } from "@playwright/test";
import type { Page } from "playwright";
import { withCleanup } from "../src/cleanup.ts";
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
} from "./support/desktop.ts";
import { withSetupServer } from "./support/setup.ts";

// A trace, screenshot or video would keep a live link on disk.
test.use({ trace: "off", screenshot: "off", video: "off" });

test.describe.configure({ timeout: 120_000 });

/** The text of the element in the dialog that is a whole pairing link, or null. */
function shownLink(win: Page): Promise<string | null> {
	return win
		.getByRole("dialog", { name: "Pair a phone" })
		.evaluate((dialog) => {
			const pattern = /^https:\/\/\S+\/pair#token=\S+$/;
			for (const element of Array.from(dialog.querySelectorAll("*"))) {
				const text = (element.textContent ?? "").trim();
				if (element.children.length === 0 && pattern.test(text)) {
					return text;
				}
			}
			return null;
		});
}

/** Parses the shown link; a failure never quotes it (a TypeError would hold it as `input`). */
function parsedLink(link: string): URL {
	const url = URL.parse(link);
	if (url === null) {
		throw new Error("the shown pairing link does not parse");
	}
	return url;
}

function tokenOf(url: URL): string | null {
	return new URLSearchParams(url.hash.slice(1)).get("token");
}

/** POSTs the token to the redeem endpoint and returns the status alone. */
async function redeem(origin: string, token: string): Promise<number> {
	const response = await fetch(`${origin}/tokens/pairing/redeem`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token }),
	});
	await response.body?.cancel();
	return response.status;
}

test("REQ-007 AC-28 desktop: the same through the bridge: the shown link redeems once, the second redeem is 401", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const guard = await guardFor(origin);
			defer(() => guard.close());
			const profile = await freshProfile(defer);
			const { win } = await openDesktop(defer, {
				profile,
				guard,
				mode: storeMode(),
			});

			await expect(heading(win, CONNECT_H1)).toBeVisible();
			await win
				.getByLabel("Server URL or pairing link", { exact: true })
				.fill(origin);
			await typeSecret(win, "Access token", owner);
			await win.getByRole("button", { name: "Connect", exact: true }).click();
			await expect(heading(win, SHELL_H1)).toBeVisible();

			const urls: string[] = [];
			win.on("request", (request) => {
				urls.push(request.url());
			});

			await win.getByRole("button", { name: new URL(origin).host }).click();
			await win
				.getByRole("button", { name: "Pair a phone", exact: true })
				.click();
			const dialog = win.getByRole("dialog", { name: "Pair a phone" });
			await expect(dialog).toBeVisible();
			await expect(
				dialog.getByRole("img", { name: "QR code for the pairing link" }),
			).toBeVisible();

			const link = await shownLink(win);
			expect(link !== null, "the dialog shows a pairing link").toBe(true);
			if (link === null) {
				throw new Error("the dialog shows no pairing link");
			}
			const url = parsedLink(link);
			expect(
				url.host === new URL(origin).host,
				"the link names this server",
			).toBe(true);
			const token = tokenOf(url);
			expect(token !== null, "the link carries a token").toBe(true);

			expect(await redeem(origin, token ?? ""), "the first redeem").toBe(201);
			expect(await redeem(origin, token ?? ""), "the second redeem").toBe(401);

			expect(
				urls.some((url) => new URL(url).pathname === "/tokens/pairing"),
				"the page made no pairing request",
			).toBe(false);

			await dialog
				.getByRole("button", { name: "Close dialog", exact: true })
				.click();
			await expect(dialog).toHaveCount(0);
			const kept = await win.evaluate(() =>
				document.body.innerHTML.includes("/pair#token="),
			);
			expect(kept, "the closed page keeps no pairing link").toBe(false);
		}),
	);
});
