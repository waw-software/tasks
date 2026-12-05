// The desktop quick-add shortcut and dialog against a real server. The shortcut press
// is the app event "waw-quick-add", which the main process treats exactly like a key
// press. The main process makes the task requests, so the page never sees them: a
// write is awaited in the database, and a parse is looked for in the server's log.

import { expect, test } from "@playwright/test";
import { Client } from "pg";
import type { ElectronApplication, Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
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

// The app's local day is the seeded day, with at least 11 hours to local midnight.
const zone = noonZone();
let zoneBefore: string | undefined;

// The app inherits the environment of this process.
test.beforeAll(() => {
	zoneBefore = process.env.TZ;
	process.env.TZ = zone;
});

test.afterAll(() => {
	if (zoneBefore === undefined) {
		delete process.env.TZ;
	} else {
		process.env.TZ = zoneBefore;
	}
});

/** The calendar date (YYYY-MM-DD) of `instant` in `tz`. */
function localDate(instant: Date, tz: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);
}

/** A zone where it is now 12:00 to 12:59, so a test has at least 11 hours before local midnight. */
function noonZone(): string {
	const hours = 12 - new Date().getUTCHours();
	if (hours === 0) {
		return "Etc/GMT";
	}
	// Etc zone names have inverted signs: Etc/GMT-3 is UTC+3.
	return `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`;
}

type StoredTask = {
	due_date: string | null;
	due_time: string | null;
	recurrence: string | null;
	priority: number;
};

/** The stored fields of the task with this title; null while there is none. */
async function taskRow(
	databaseUrl: string,
	title: string,
): Promise<StoredTask | null> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<StoredTask>(
			"select due_date::text as due_date, to_char(due_time, 'HH24:MI') as due_time, recurrence, priority from tasks where title = $1",
			[title],
		);
		return rows[0] ?? null;
	} finally {
		await client.end();
	}
}

/** The names of the labels stored on the task with this title. */
async function taskLabelNames(
	databaseUrl: string,
	title: string,
): Promise<string[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<{ name: string }>(
			"select l.name from tasks t join task_labels tl on tl.task_id = t.id join labels l on l.id = tl.label_id where t.title = $1 order by lower(l.name)",
			[title],
		);
		return rows.map((row) => row.name);
	} finally {
		await client.end();
	}
}

/** How many requests of this method and route template the server's JSON log holds. */
function requestCount(output: string, method: string, route: string): number {
	return output.split("\n").filter((line) => {
		try {
			const { req } = JSON.parse(line) as {
				req?: { method?: unknown; route?: unknown };
			};
			return req?.method === method && req?.route === route;
		} catch {
			// Not a JSON log line.
			return false;
		}
	}).length;
}

/** A guard and a fresh profile for one origin; every launch shares both. */
async function launched(defer: Defer, origin: string) {
	const guard = await guardFor(origin);
	defer(() => guard.close());
	const profile = await freshProfile(defer);
	const launch = async () => {
		const desktop = await openDesktop(defer, {
			profile,
			guard,
			mode: storeMode(),
		});
		// Intl may rename a zone (Etc/GMT reads as UTC), so the app's own name for
		// the seeded zone is what its default must equal.
		const zones = await desktop.win.evaluate(
			(seeded) => ({
				app: Intl.DateTimeFormat().resolvedOptions().timeZone,
				seeded: new Intl.DateTimeFormat("en-US", {
					timeZone: seeded,
				}).resolvedOptions().timeZone,
			}),
			zone,
		);
		expect(zones.app, "the app runs in the seeded zone").toBe(zones.seeded);
		return desktop;
	};
	return { launch };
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

/** The shortcut press: the main process listens for this app event. */
async function emitQuickAdd(app: ElectronApplication): Promise<void> {
	await app.evaluate(({ app: electronApp }) => {
		electronApp.emit("waw-quick-add");
	});
}

type Send = { channel: string; args: number };

const OPEN_CHANNEL = "waw:quick-add:open";

/**
 * Wraps `send` on the current window's own webContents, which the main process
 * sends through: every call is kept with its channel and its argument count.
 */
async function recordOpenSends(app: ElectronApplication): Promise<void> {
	await app.evaluate(({ BrowserWindow }) => {
		const contents = BrowserWindow.getAllWindows()[0]?.webContents;
		if (contents === undefined) {
			throw new Error("there is no window to record");
		}
		const sends: Send[] = [];
		(globalThis as { __wawSends?: Send[] }).__wawSends = sends;
		const original = contents.send.bind(contents);
		contents.send = (channel: string, ...args: unknown[]) => {
			sends.push({ channel, args: args.length });
			original(channel, ...args);
		};
	});
}

/** The recorded sends on the open channel. */
function openSends(app: ElectronApplication): Promise<Send[]> {
	return app.evaluate(
		(_electron, channel) =>
			((globalThis as { __wawSends?: Send[] }).__wawSends ?? []).filter(
				(send) => send.channel === channel,
			),
		OPEN_CHANNEL,
	);
}

function windowState(app: ElectronApplication) {
	return app.evaluate(({ BrowserWindow }) => {
		const w = BrowserWindow.getAllWindows()[0];
		return {
			minimized: w?.isMinimized() ?? null,
			visible: w?.isVisible() ?? null,
			focused: w?.isFocused() ?? null,
		};
	});
}

/** Puts the window in the background, and waits until it is. */
async function putAway(app: ElectronApplication): Promise<void> {
	if (process.platform === "linux") {
		// CI's Xvfb has no window manager, so minimise is a no-op there; a hidden
		// window still proves the shortcut brings it forward.
		await app.evaluate(({ BrowserWindow }) => {
			BrowserWindow.getAllWindows()[0]?.hide();
		});
		await expect.poll(async () => (await windowState(app)).visible).toBe(false);
		return;
	}
	await app.evaluate(({ BrowserWindow }) => {
		BrowserWindow.getAllWindows()[0]?.minimize();
	});
	await expect.poll(async () => (await windowState(app)).minimized).toBe(true);
}

function windowCount(app: ElectronApplication): Promise<number> {
	return app.evaluate(
		({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
	);
}

function todayHeading(win: Page) {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function newTaskDialog(win: Page) {
	return win.getByRole("dialog", { name: "New task" });
}

function field(win: Page) {
	return newTaskDialog(win).getByRole("textbox", {
		name: "New task",
		exact: true,
	});
}

/** The dialog's own submit; the shell has an "Add task" button of the same name. */
function submitButton(win: Page) {
	return newTaskDialog(win).getByRole("button", {
		name: "Add task",
		exact: true,
	});
}

/** The chips of the "Understood as" list. */
function chipList(win: Page) {
	return newTaskDialog(win).getByRole("list", { name: "Understood as" });
}

/** The highlighted spans of the mirror behind the field (aria-hidden: found by attribute). */
function mirrorSpans(win: Page, kind?: string) {
	const mirror = newTaskDialog(win).locator('[data-part="mirror"]');
	return kind === undefined
		? mirror.locator("[data-kind]")
		: mirror.locator(`[data-kind="${kind}"]`);
}

/** The row of a Today task, found through its checkbox. */
function todayRow(win: Page, title: string) {
	return win
		.locator('section[data-group="today"] [data-part="row"]')
		.filter({ has: win.getByRole("checkbox", { name: title, exact: true }) });
}

function addTaskButton(win: Page) {
	return win.getByRole("button", { name: "Add task", exact: true });
}

test("REQ-005 AC-25 the window minimised: the shortcut opens the dialog with the field focused", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const { launch } = await launched(defer, origin);
			const { app, win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await recordOpenSends(app);
			await putAway(app);
			await emitQuickAdd(app);

			await expect(newTaskDialog(win)).toBeVisible();
			await expect(field(win)).toBeFocused();
			await expect
				.poll(async () => {
					const { minimized, visible } = await windowState(app);
					return { minimized, visible };
				})
				.toEqual({ minimized: false, visible: true });
			await expect
				.poll(async () => (await windowState(app)).focused)
				.toBe(true);
			expect(await windowCount(app)).toBe(1);
			expect(await openSends(app)).toEqual([
				{ channel: OPEN_CHANNEL, args: 0 },
			]);
		}),
	);
});

test("REQ-005 AC-25 every window closed: the test replaces the window-all-closed listeners, closes the window, emits waw-quick-add, the new window shows the dialog focused", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const { launch } = await launched(defer, origin);
			const { app, win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			// Without a window-all-closed listener Electron quits when the last window
			// closes (on macOS the app's own listener keeps it running): a no-op
			// listener keeps the app alive on every platform.
			await app.evaluate(({ app: electronApp }) => {
				electronApp.removeAllListeners("window-all-closed");
				electronApp.on("window-all-closed", () => {});
			});
			await app.evaluate(({ BrowserWindow }) => {
				BrowserWindow.getAllWindows()[0]?.close();
			});
			await expect.poll(() => windowCount(app)).toBe(0);

			const next = app.waitForEvent("window");
			await emitQuickAdd(app);
			const win2 = await next;

			await expect(todayHeading(win2)).toBeVisible();
			await expect(newTaskDialog(win2)).toBeVisible();
			await expect(field(win2)).toBeFocused();
			expect(await windowCount(app)).toBe(1);
		}),
	);
});

test("REQ-005 AC-25 fired before the renderer loaded: the dialog opens once it has", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const { launch } = await launched(defer, origin);
			const { app, win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await recordOpenSends(app);
			// The app's own did-start-navigation listener was added at window creation,
			// so it runs first: the press lands while the new page is still loading.
			await app.evaluate(({ app: electronApp, BrowserWindow }) => {
				const contents = BrowserWindow.getAllWindows()[0]?.webContents;
				if (contents === undefined) {
					throw new Error("there is no window to reload");
				}
				contents.once("did-start-navigation", (details) => {
					if (details.isMainFrame) {
						electronApp.emit("waw-quick-add");
					}
				});
				contents.reload();
			});

			await expect(todayHeading(win)).toBeVisible();
			await expect(newTaskDialog(win)).toBeVisible();
			await expect(field(win)).toBeFocused();
			expect(await openSends(app)).toEqual([
				{ channel: OPEN_CHANNEL, args: 0 },
			]);

			// One press opens one dialog: closed, it stays closed.
			await newTaskDialog(win)
				.getByRole("button", { name: "Close dialog", exact: true })
				.click();
			await expect(newTaskDialog(win)).toHaveCount(0);
			await expect(todayHeading(win)).toBeVisible();
			await expect(newTaskDialog(win)).toHaveCount(0);
		}),
	);
});

test("REQ-010 AC-34 not connected: only focus", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const { launch } = await launched(defer, origin);
			const { app, win } = await launch();
			await expect(heading(win, CONNECT_H1)).toBeVisible();

			// A window in the background: only a shortcut that does something brings it back.
			await putAway(app);
			await emitQuickAdd(app);

			await expect
				.poll(async () => {
					const { minimized, visible } = await windowState(app);
					return { minimized, visible };
				})
				.toEqual({ minimized: false, visible: true });
			await expect
				.poll(async () => (await windowState(app)).focused)
				.toBe(true);
			await expect(heading(win, CONNECT_H1)).toBeVisible();
			await expect(newTaskDialog(win)).toHaveCount(0);

			// The press is not kept for later: after connecting no dialog opens.
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();
			await expect(newTaskDialog(win)).toHaveCount(0);
		}),
	);
});

test("REQ-005 AC-21 AC-23 desktop: type the sentence, add, Today shows it", async () => {
	await withSetupServer(({ origin, setupCode, server, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const { launch } = await launched(defer, origin);
			const desktop = await launch();
			const { win } = desktop;
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await addTaskButton(win).click();
			await expect(newTaskDialog(win)).toBeVisible();
			await expect(field(win)).toBeFocused();
			// "every day" derives today, so no pinned clock is needed.
			await field(win).pressSequentially(
				"Pay rent every day at 9:00 p1 #Home @money",
			);

			await expect(mirrorSpans(win, "recurrence")).toHaveText("every day");
			await expect(mirrorSpans(win, "time")).toHaveText("at 9:00");
			await expect(mirrorSpans(win, "priority")).toHaveText("p1");
			await expect(mirrorSpans(win, "priority")).toHaveAttribute(
				"data-priority",
				"1",
			);
			await expect(mirrorSpans(win, "project")).toHaveCount(0);
			// No label is seeded: the first new hue is green.
			await expect(mirrorSpans(win, "label")).toHaveCount(1);
			await expect(mirrorSpans(win, "label")).toHaveText("@money");
			await expect(mirrorSpans(win, "label")).toHaveAttribute(
				"data-color",
				"green",
			);
			await expect(chipList(win).getByRole("listitem")).toHaveText([
				"Every day",
				"09:00",
				"Priority 1",
				"@money",
			]);
			await expect(
				chipList(win).getByRole("listitem").filter({ hasText: "@money" }),
			).toHaveAttribute("data-color", "green");

			await submitButton(win).click();

			await expect(newTaskDialog(win)).toHaveCount(0);
			const row = todayRow(win, "Pay rent #Home");
			await expect(row).toBeVisible();
			// The schedule text, then the "@money" chip and nothing else.
			await expect(row.locator('[data-part="meta"] > span')).toHaveText([
				"P1 · 09:00 · Every day",
				"@money",
			]);
			await expect
				.poll(() => taskRow(databaseUrl, "Pay rent #Home"))
				.toEqual({
					due_date: localDate(new Date(), zone),
					due_time: "09:00",
					recurrence: "FREQ=DAILY",
					priority: 1,
				});
			expect(await taskLabelNames(databaseUrl, "Pay rent #Home")).toEqual([
				"money",
			]);
			await desktop.close();

			await expect
				.poll(() => requestCount(server.output(), "POST", "/parse"))
				.toBeGreaterThanOrEqual(1);
		}),
	);
});

test("REQ-010 AC-34 desktop against ['connect','today']: Add task without highlights or chips, plain add", async () => {
	await withSetupServer(
		({ origin, setupCode, server, databaseUrl }) =>
			withCleanup(async (defer) => {
				const owner = await claim(origin, setupCode);
				const { launch } = await launched(defer, origin);
				const desktop = await launch();
				const { win } = desktop;

				await connect(win, origin, owner);
				await expect(heading(win, UPDATE_TITLE)).toBeVisible();
				await win
					.getByRole("button", {
						name: "Continue with limited features",
						exact: true,
					})
					.click();
				await expect(todayHeading(win)).toBeVisible();
				await addTaskButton(win).click();
				await expect(newTaskDialog(win)).toBeVisible();

				await field(win).pressSequentially("Buy milk tomorrow p1");
				await expect(field(win)).toHaveValue("Buy milk tomorrow p1");
				await expect(mirrorSpans(win)).toHaveCount(0);
				await expect(chipList(win)).toHaveCount(0);

				const dialog = newTaskDialog(win);
				await dialog
					.getByRole("button", { name: "Set date", exact: true })
					.click();
				await expect(
					dialog.getByRole("radio", { name: "Tomorrow", exact: true }),
				).toBeVisible();
				await expect(dialog.getByLabel("Time", { exact: true })).toHaveCount(0);

				await field(win).fill("");
				await field(win).pressSequentially("Buy milk");
				await expect(field(win)).toHaveValue("Buy milk");
				await submitButton(win).click();

				await expect(
					win.getByText("Added “Buy milk”.", { exact: true }),
				).toBeVisible();
				// The exact {title} body is proven by quick-add-client.test.ts: the main
				// process sends it and the page never sees it.
				await expect
					.poll(() => taskRow(databaseUrl, "Buy milk"))
					.toEqual({
						due_date: null,
						due_time: null,
						recurrence: null,
						priority: 4,
					});
				await desktop.close();
				await server.stop();

				expect(requestCount(server.output(), "POST", "/parse")).toBe(0);
			}),
		{ capabilities: ["connect", "today"] },
	);
});
