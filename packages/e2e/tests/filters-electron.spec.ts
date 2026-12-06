// Search and saved filters on the desktop (M10 P7) against a real server: the Priority chip's
// popover, Save as filter, the filter view with Edit filter, and the AC-34 case for a server
// without `filters`, through a recording proxy in front of the server (method, path and
// top-level body keys only: never a header or a value). The window is 1440 wide, so the
// pickers are popovers and the editor is the right panel.

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
import { startRequestRecorder } from "../src/request-recorder.ts";
import {
	CONNECT_H1,
	claim,
	freshProfile,
	guardFor,
	heading,
	openDesktop,
	storeMode,
	typeSecret,
	UPDATE_TITLE,
} from "./support/desktop.ts";
import { withSetupServer } from "./support/setup.ts";

// A trace, screenshot or video would keep a live token on disk. No assertion takes
// a token or the server's output: a failure would print it.
test.use({ trace: "off", screenshot: "off", video: "off" });

test.describe.configure({ timeout: 120_000 });

/** A guard and a fresh profile for one origin. */
async function launched(defer: Defer, origin: string) {
	const guard = await guardFor(origin);
	defer(() => guard.close());
	const profile = await freshProfile(defer);
	return openDesktop(defer, { profile, guard, mode: storeMode() });
}

/** Fills the Connect form with the owner's token and submits it. */
async function connect(
	win: Page,
	origin: string,
	owner: string,
): Promise<void> {
	await expect(heading(win, CONNECT_H1)).toBeVisible();
	await win
		.getByLabel("Server URL or pairing link", { exact: true })
		.fill(origin);
	await typeSecret(win, "Access token", owner);
	await win.getByRole("button", { name: "Connect", exact: true }).click();
}

/** Creates a record straight on the server (201) and returns its id. */
async function seed(
	origin: string,
	token: string,
	path: string,
	body: Record<string, unknown>,
): Promise<string> {
	const response = await fetch(`${origin}${path}`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
	});
	expect(response.status, `POST ${path}`).toBe(201);
	const { id } = (await response.json()) as { id: string };
	return id;
}

/** Completes a task straight on the server. */
async function complete(
	origin: string,
	token: string,
	id: string,
): Promise<void> {
	const response = await fetch(`${origin}/tasks/${id}/complete`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}` },
	});
	expect(response.ok, `POST /tasks/${id}/complete`).toBe(true);
}

function todayHeading(win: Page): Locator {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function sidebar(win: Page): Locator {
	return win.getByRole("navigation", { name: "Sidebar", exact: true });
}

function taskBox(win: Page, title: string): Locator {
	return win.getByRole("checkbox", { name: title, exact: true });
}

function hashOf(win: Page): Promise<string> {
	return win.evaluate(() => location.hash);
}

async function openSearch(win: Page): Promise<void> {
	await sidebar(win).getByRole("link", { name: "Search", exact: true }).click();
	await expect(win.getByLabel("Search tasks", { exact: true })).toBeVisible();
}

test("AC-19 the Priority chip opens a popover in the desktop app", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			await seed(origin, owner, "/tasks", { title: "Pay rent", priority: 1 });
			await seed(origin, owner, "/tasks", {
				title: "Book flights",
				priority: 2,
			});
			await seed(origin, owner, "/tasks", {
				title: "Sort the shelf",
				priority: 3,
			});
			await seed(origin, owner, "/tasks", {
				title: "Call the bank",
				priority: 4,
			});
			const { win } = await launched(defer, origin);
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();
			await openSearch(win);

			const chip = win.getByRole("button", { name: "Priority", exact: true });
			await chip.click();
			const popover = win.getByRole("dialog", {
				name: "Priority",
				exact: true,
			});
			await expect(popover).toBeVisible();
			await expect(popover.getByRole("radio").first()).toBeChecked();
			await expect(popover.locator("label").first()).toHaveText("Any");

			await popover.getByText("Priority 1 or 2", { exact: true }).click();
			await expect(popover).toHaveCount(0);
			await expect(
				win.getByRole("button", { name: "Priority: P1 or P2", exact: true }),
			).toBeVisible();
			await expect(taskBox(win, "Pay rent")).toBeVisible();
			await expect(taskBox(win, "Book flights")).toBeVisible();
			await expect(taskBox(win, "Sort the shelf")).toHaveCount(0);
			await expect(taskBox(win, "Call the bank")).toHaveCount(0);

			await win
				.getByRole("button", { name: "Priority: P1 or P2", exact: true })
				.click();
			const reopened = win.getByRole("dialog", {
				name: "Priority",
				exact: true,
			});
			await expect(reopened).toBeVisible();
			await expect(
				reopened.getByRole("radio", { name: "Priority 1 or 2", exact: true }),
			).toBeChecked();

			await reopened.getByText("Any", { exact: true }).click();
			await expect(
				win.getByRole("button", { name: "Priority", exact: true }),
			).toBeVisible();
			await expect(
				win.getByText("Type to search your tasks, or pick a condition.", {
					exact: true,
				}),
			).toBeVisible();
			await expect(win.getByRole("checkbox")).toHaveCount(0);
		}),
	);
});

test("REQ-006 AC-26 save as filter in the desktop app", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			await seed(origin, owner, "/tasks", { title: "Pay rent" });
			await seed(origin, owner, "/tasks", {
				title: "Renew the rental insurance",
			});
			await seed(origin, owner, "/tasks", { title: "Call the bank" });
			const { win } = await launched(defer, origin);
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();
			await openSearch(win);

			await win.getByLabel("Search tasks", { exact: true }).fill("rent");
			await expect(taskBox(win, "Pay rent")).toBeVisible();
			await win
				.getByRole("button", { name: "Save as filter", exact: true })
				.click();

			await expect(
				win.getByRole("heading", {
					level: 1,
					name: "Save as filter",
					exact: true,
				}),
			).toBeVisible();
			await expect(win.getByLabel("Name", { exact: true })).toHaveValue("rent");
			await expect(
				win.getByText("Matches 2 open tasks now.", { exact: true }),
			).toBeVisible();

			await win
				.getByRole("button", { name: "Save filter", exact: true })
				.click();
			await expect(
				win.getByRole("heading", { level: 2, name: "rent", exact: true }),
			).toBeVisible();
			await expect.poll(() => hashOf(win)).toMatch(/^#\/filter\/[0-9a-f-]+$/);
			await expect(
				sidebar(win).getByRole("link", { name: /^rent, 2 tasks$/ }),
			).toBeVisible();
		}),
	);
});

test("REQ-004 the filter view and Edit filter in the desktop app", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			await seed(origin, owner, "/tasks", { title: "Pay rent" });
			await seed(origin, owner, "/tasks", {
				title: "Renew the rental insurance",
			});
			const van = await seed(origin, owner, "/tasks", { title: "Rent a van" });
			await complete(origin, owner, van);
			await seed(origin, owner, "/filters", {
				name: "Rent matters",
				conditions: { text: "rent" },
			});
			const { win } = await launched(defer, origin);
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await sidebar(win)
				.getByRole("link", { name: /^Rent matters/ })
				.click();
			await expect(
				win.getByRole("heading", {
					level: 2,
					name: "Rent matters",
					exact: true,
				}),
			).toBeVisible();
			await expect(win.getByText("2 tasks", { exact: true })).toBeVisible();
			await expect(taskBox(win, "Pay rent")).toBeVisible();
			await expect(taskBox(win, "Renew the rental insurance")).toBeVisible();
			await expect(taskBox(win, "Rent a van")).toHaveCount(0);
			await expect(
				win.getByRole("button", { name: "1 completed · Show", exact: true }),
			).toBeVisible();

			await win
				.getByRole("button", { name: "Edit filter", exact: true })
				.click();
			await expect(
				win.getByRole("heading", {
					level: 1,
					name: "Edit filter",
					exact: true,
				}),
			).toBeVisible();
			await win.getByLabel("Name", { exact: true }).fill("Rent and housing");
			await win
				.getByRole("button", { name: "Save filter", exact: true })
				.click();

			await expect(
				win.getByRole("heading", {
					level: 2,
					name: "Rent and housing",
					exact: true,
				}),
			).toBeVisible();
			await expect(
				sidebar(win).getByRole("link", { name: /^Rent and housing, 2 tasks$/ }),
			).toBeVisible();
			await expect(
				sidebar(win).getByRole("link", { name: /^Rent matters/ }),
			).toHaveCount(0);
		}),
	);
});

test("REQ-010 AC-34 the desktop app sends no Search or filters request to an M9 server", async () => {
	await withSetupServer(
		({ origin, setupCode }) =>
			withCleanup(async (defer) => {
				const owner = await claim(origin, setupCode);
				const recorder = await startRequestRecorder(origin);
				defer(() => recorder.close());
				const { win } = await launched(defer, recorder.url);
				await connect(win, recorder.url, owner);
				await expect(heading(win, UPDATE_TITLE)).toBeVisible();
				await expect(win.getByText("Search and filters").first()).toBeVisible();
				await win
					.getByRole("button", {
						name: "Continue with limited features",
						exact: true,
					})
					.click();
				await expect(todayHeading(win)).toBeVisible();

				await expect(
					sidebar(win).getByRole("link", { name: "Search", exact: true }),
				).toHaveCount(0);
				await expect(
					sidebar(win).getByText("Filters", { exact: true }),
				).toHaveCount(0);
				await expect(
					win.getByRole("searchbox", { name: "Search tasks", exact: true }),
				).toHaveCount(0);

				const before = await hashOf(win);
				await win.keyboard.press("/");
				await expect(todayHeading(win)).toBeVisible();
				expect(await hashOf(win)).toBe(before);

				expect(
					recorder
						.requests()
						.filter(
							(request) =>
								request.path.startsWith("/search") ||
								request.path.startsWith("/filters"),
						),
				).toEqual([]);
			}),
		{
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
			],
		},
	);
});
