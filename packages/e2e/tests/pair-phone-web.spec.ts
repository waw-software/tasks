import { expect, type Page, test } from "@playwright/test";
import { chromium } from "playwright";
import { withCleanup } from "../src/cleanup.ts";
import { claim } from "./support/desktop.ts";
import { withSetupServer } from "./support/setup.ts";

// The pairing link is a credential: it never reaches an assertion, a locator, a log or an
// Error message. Assertions compare booleans and status numbers only, and this spec runs
// under the Electron config (no trace, screenshot or video).
test.describe.configure({ timeout: 120_000 });
test.use({ trace: "off", screenshot: "off", video: "off" });

const LINK_PATTERN = "^https:\\/\\/\\S+\\/pair#token=\\S+$";

type Viewport = { width: number; height: number };

function pairDialog(page: Page) {
	return page.getByRole("dialog", { name: "Pair a phone" });
}

/** The text of the element in the open dialog that is exactly a pairing link, or null. */
function shownLink(page: Page): Promise<string | null> {
	return pairDialog(page).evaluate((dialog, source) => {
		const pattern = new RegExp(source);
		for (const element of Array.from(dialog.querySelectorAll("*"))) {
			const text = element.textContent?.trim() ?? "";
			if (element.children.length === 0 && pattern.test(text)) {
				return text;
			}
		}
		return null;
	}, LINK_PATTERN);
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

/** Redeems a pairing token; returns the status only (a 201 body holds a device credential). */
async function redeem(origin: string, token: string): Promise<number> {
	const response = await fetch(`${origin}/tokens/pairing/redeem`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token }),
	});
	await response.body?.cancel();
	return response.status;
}

async function submitToken(page: Page, token: string): Promise<void> {
	// evaluate, not fill: a failed or reported fill step would quote the token.
	await page
		.getByLabel("Access token", { exact: true })
		.evaluate((element, value) => {
			const input = element as HTMLInputElement;
			// React tracks the value; the prototype setter makes it see the change.
			Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set?.call(input, value);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		}, token);
	await page.getByRole("button", { name: "Connect", exact: true }).click();
}

/** Claims a fresh server, opens the web client in its own browser and signs in. */
async function withSignedIn(
	viewport: Viewport,
	run: (page: Page, origin: string) => Promise<void>,
): Promise<void> {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await withCleanup(async (defer) => {
			const browser = await chromium.launch();
			defer(() => browser.close());
			const context = await browser.newContext({ viewport });
			defer(() => context.close());
			const page = await context.newPage();
			await page.goto(`${origin}/`);
			await submitToken(page, token);
			await expect(
				page.getByRole("heading", { level: 1, name: "WAW Tasks", exact: true }),
			).toBeVisible();
			await run(page, origin);
		});
	});
}

async function openPairDialog(page: Page, origin: string): Promise<void> {
	await page.getByRole("button", { name: new URL(origin).host }).click();
	await page.getByRole("button", { name: "Pair a phone", exact: true }).click();
	await expect(pairDialog(page)).toBeVisible();
	await expect(
		page.getByRole("img", { name: "QR code for the pairing link" }),
	).toBeVisible();
}

async function closeDialog(page: Page, label: string): Promise<void> {
	await pairDialog(page)
		.getByRole("button", { name: label, exact: true })
		.click();
	await expect(pairDialog(page)).toHaveCount(0);
}

test("REQ-007 AC-28 web: open Pair a phone, the shown link redeems once, the second redeem is 401", async () => {
	await withSignedIn({ width: 1440, height: 900 }, async (page, origin) => {
		await openPairDialog(page, origin);
		const link = await shownLink(page);
		expect(link !== null, "the dialog shows a pairing link").toBe(true);
		if (link === null) {
			throw new Error("no pairing link in the dialog");
		}
		const url = parsedLink(link);
		expect(
			url.host === new URL(origin).host,
			"the link names this server",
		).toBe(true);
		const token = tokenOf(url);
		if (token === null) {
			throw new Error("the pairing link has no token");
		}

		expect(await redeem(origin, token)).toBe(201);
		expect(await redeem(origin, token)).toBe(401);

		await closeDialog(page, "Close dialog");
		expect(
			await page.evaluate(() =>
				document.body.innerHTML.includes("/pair#token="),
			),
			"no link left after close",
		).toBe(false);
	});
});

test("REQ-007 New code gives another link", async () => {
	await withSignedIn({ width: 1440, height: 900 }, async (page, origin) => {
		await openPairDialog(page, origin);
		const first = await shownLink(page);
		if (first === null) {
			throw new Error("no pairing link in the dialog");
		}

		await pairDialog(page)
			.getByRole("button", { name: "New code", exact: true })
			.click();
		await expect
			.poll(async () => {
				const next = await shownLink(page);
				return next !== null && next !== first;
			})
			.toBe(true);

		const second = await shownLink(page);
		const token = second === null ? null : tokenOf(parsedLink(second));
		if (token === null) {
			throw new Error("no token in the new pairing link");
		}
		expect(await redeem(origin, token)).toBe(201);

		await closeDialog(page, "Close dialog");
	});
});

test("REQ-007 AC-28 web at 390 px: the page fits, and Pair a phone from Browse opens a sheet", async () => {
	await withSignedIn({ width: 390, height: 844 }, async (page, origin) => {
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
			"the page does not overflow horizontally",
		).toBe(true);
		await expect(
			page.getByRole("button", { name: "Add task", exact: true }),
		).toBeVisible();
		await page
			.getByRole("navigation", { name: "Main" })
			.getByRole("button", { name: "Browse", exact: true })
			.click();
		await page.getByRole("button", { name: new URL(origin).host }).click();
		for (const name of ["Pair a phone", "Sign out"]) {
			await expect(
				page.getByRole("button", { name, exact: true }),
			).toBeVisible();
		}

		await page
			.getByRole("button", { name: "Pair a phone", exact: true })
			.click();
		await expect(pairDialog(page)).toBeVisible();
		await expect(
			pairDialog(page).getByRole("button", {
				name: "Close sheet",
				exact: true,
			}),
		).toBeVisible();

		await closeDialog(page, "Close sheet");
	});
});
