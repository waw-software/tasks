// Upcoming on the desktop (M9 P7) against a real server: the week of columns, a checkbox, a
// drag to another day with a reload, and the AC-34/AC-35 case for a server without `upcoming`,
// through a recording proxy in front of the server (method, path and top-level body keys only:
// never a header or a value). The app's clock is the machine's, so the tasks are seeded in the
// week after the first page: it is always seven open days, whatever weekday today is.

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

const DRAG_HINT = "Drag a task to another day to reschedule it.";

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

function addDays(date: string, days: number): string {
	const moved = new Date(`${date}T00:00:00Z`);
	moved.setUTCDate(moved.getUTCDate() + days);
	return moved.toISOString().slice(0, 10);
}

/** The Monday of the week that holds `date`. */
function mondayOf(date: string): string {
	const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
	return addDays(date, -((weekday + 6) % 7));
}

/** Mon, Tue, Wed and Thu of the week after the first page (the first page holds tomorrow). */
function nextWeek(): { mon: string; tue: string; wed: string; thu: string } {
	const mon = addDays(mondayOf(addDays(localDate(new Date(), zone), 1)), 7);
	return {
		mon,
		tue: addDays(mon, 1),
		wed: addDays(mon, 2),
		thu: addDays(mon, 3),
	};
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

/** The due date and time of a task, read from the server as the owner. */
async function dueOf(
	origin: string,
	token: string,
	id: string,
): Promise<{ dueDate: string | null; dueTime: string | null }> {
	const response = await fetch(`${origin}/tasks/${id}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	expect(response.status, `GET /tasks/${id}`).toBe(200);
	const { dueDate, dueTime } = (await response.json()) as {
		dueDate: string | null;
		dueTime: string | null;
	};
	return { dueDate, dueTime };
}

function todayHeading(win: Page): Locator {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function upcomingHeading(win: Page): Locator {
	return win.getByRole("heading", {
		level: 2,
		name: "Upcoming",
		exact: true,
	});
}

function sidebar(win: Page): Locator {
	return win.getByRole("navigation", { name: "Sidebar", exact: true });
}

function column(win: Page, date: string): Locator {
	return win.locator(`[data-part="column"][data-date="${date}"]`);
}

function card(win: Page, date: string, title: string): Locator {
	return column(win, date)
		.locator('[data-part="card"]')
		.filter({ has: win.getByRole("button", { name: title, exact: true }) });
}

function hashOf(win: Page): Promise<string> {
	return win.evaluate(() => location.hash);
}

/** Opens Upcoming from the sidebar and pages to the week after the first page. */
async function openNextWeek(win: Page): Promise<void> {
	await sidebar(win)
		.getByRole("link", { name: "Upcoming", exact: true })
		.click();
	await expect(upcomingHeading(win)).toBeVisible();
	await win.getByRole("button", { name: "Next week", exact: true }).click();
}

/** Drags a card with the mouse to the middle of another column: the 6 px threshold is passed on the way. */
async function dragCard(
	win: Page,
	from: { date: string; title: string },
	toDate: string,
): Promise<void> {
	const source = await card(win, from.date, from.title).boundingBox();
	const target = await column(win, toDate).boundingBox();
	if (source === null || target === null) throw new Error("nothing to drag");
	const start = {
		x: source.x + source.width * 0.7,
		y: source.y + source.height / 2,
	};
	await win.mouse.move(start.x, start.y);
	await win.mouse.down();
	await win.mouse.move(start.x + 12, start.y + 4, { steps: 3 });
	await win.mouse.move(target.x + target.width / 2, target.y + 40, {
		steps: 12,
	});
	await win.mouse.up();
}

test("REQ-004 AC-17 AC-18 desktop Upcoming shows seven columns, Tomorrow on the first page, Nothing planned on a day without tasks", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const week = nextWeek();
			await seed(origin, owner, "/tasks", {
				title: "Send the invoice",
				dueDate: week.mon,
				dueTime: "09:00",
			});
			await seed(origin, owner, "/tasks", {
				title: "Book the car service",
				dueDate: week.tue,
				dueTime: "10:30",
			});
			await seed(origin, owner, "/tasks", {
				title: "Call the dentist",
				dueDate: week.thu,
			});
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await sidebar(win)
				.getByRole("link", { name: "Upcoming", exact: true })
				.click();
			await expect(upcomingHeading(win)).toBeVisible();
			await expect.poll(() => hashOf(win)).toBe("#/upcoming");
			await expect(win.locator('[data-part="column"]')).toHaveCount(7);
			await expect(
				win.locator('[data-part="column"]').getByText("Tomorrow"),
			).toHaveCount(1);
			await expect(
				win.getByRole("button", { name: "Previous week", exact: true }),
			).toBeDisabled();

			await win.getByRole("button", { name: "Next week", exact: true }).click();
			await expect(win.getByText(/ · 3 tasks$/)).toBeVisible();
			await expect(card(win, week.mon, "Send the invoice")).toBeVisible();
			await expect(card(win, week.tue, "Book the car service")).toBeVisible();
			await expect(card(win, week.thu, "Call the dentist")).toBeVisible();
			await expect(
				column(win, week.wed).getByText("Nothing planned"),
			).toBeVisible();
		}),
	);
});

test("REQ-004 AC-13 desktop checking a card strikes it through in place and drops the count", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const week = nextWeek();
			await seed(origin, owner, "/tasks", {
				title: "Send the invoice",
				dueDate: week.mon,
			});
			await seed(origin, owner, "/tasks", {
				title: "Call the dentist",
				dueDate: week.thu,
			});
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();
			await openNextWeek(win);
			await expect(win.getByText(/ · 2 tasks$/)).toBeVisible();

			const invoice = card(win, week.mon, "Send the invoice");
			await invoice
				.getByRole("checkbox", { name: "Send the invoice", exact: true })
				.click();

			await expect(
				invoice.getByRole("checkbox", {
					name: "Send the invoice",
					exact: true,
				}),
			).toBeChecked();
			await expect(
				invoice.getByRole("button", { name: "Send the invoice", exact: true }),
			).toHaveCSS("text-decoration-line", "line-through");
			await expect(win.getByText(/ · 1 task$/)).toBeVisible();
			await expect(card(win, week.mon, "Send the invoice")).toBeVisible();
		}),
	);
});

test("REQ-003 desktop dragging Book the car service from Tue to Thu moves it, keeps 10:30 and survives a reload", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const week = nextWeek();
			const id = await seed(origin, owner, "/tasks", {
				title: "Book the car service",
				dueDate: week.tue,
				dueTime: "10:30",
			});
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();
			await openNextWeek(win);
			await expect(card(win, week.tue, "Book the car service")).toBeVisible();
			await expect(win.getByText(DRAG_HINT)).toBeVisible();

			await dragCard(
				win,
				{ date: week.tue, title: "Book the car service" },
				week.thu,
			);

			await expect(card(win, week.thu, "Book the car service")).toBeVisible();
			await expect(card(win, week.tue, "Book the car service")).toHaveCount(0);
			await expect
				.poll(() => dueOf(origin, owner, id))
				.toEqual({ dueDate: week.thu, dueTime: "10:30" });

			await win.reload();
			await expect(upcomingHeading(win)).toBeVisible();
			expect(await hashOf(win)).toBe("#/upcoming");
			await win.getByRole("button", { name: "Next week", exact: true }).click();
			await expect(card(win, week.thu, "Book the car service")).toBeVisible();
			await expect(card(win, week.tue, "Book the car service")).toHaveCount(0);
		}),
	);
});

test("REQ-010 AC-34 AC-35 desktop against connect, today, quick-add, task-detail and projects the update screen names Upcoming; after continue no Upcoming row, #/upcoming shows Today and the recorder sees no /upcoming", async () => {
	await withSetupServer(
		({ origin, setupCode }) =>
			withCleanup(async (defer) => {
				const owner = await claim(origin, setupCode);
				const recorder = await startRequestRecorder(origin);
				defer(() => recorder.close());
				// The seeding goes straight to the server: the recorder sees only the app.
				await seed(origin, owner, "/tasks", {
					title: "Water plants",
					dueDate: localDate(new Date(), zone),
				});
				await seed(origin, owner, "/tasks", {
					title: "Call the dentist",
					dueDate: nextWeek().thu,
				});
				const { launch } = await launched(defer, recorder.url);
				const { win } = await launch();
				await connect(win, recorder.url, owner);
				await expect(heading(win, UPDATE_TITLE)).toBeVisible();
				await expect(win.getByText("Upcoming").first()).toBeVisible();
				await win
					.getByRole("button", {
						name: "Continue with limited features",
						exact: true,
					})
					.click();
				await expect(todayHeading(win)).toBeVisible();

				await expect(
					win.getByRole("link", { name: "Upcoming", exact: true }),
				).toHaveCount(0);
				await win
					.getByRole("checkbox", { name: "Water plants", exact: true })
					.click();
				await expect(
					win.getByText("Nothing left for today", { exact: true }),
				).toBeVisible();
				await expect(
					win.getByRole("button", { name: "Plan the week", exact: true }),
				).toHaveCount(0);

				await win.evaluate(() => {
					location.hash = "#/upcoming";
				});
				await expect(todayHeading(win)).toBeVisible();
				await expect(upcomingHeading(win)).toHaveCount(0);
				expect(await hashOf(win)).toBe("#/upcoming");

				expect(
					recorder
						.requests()
						.filter((request) => request.path.startsWith("/upcoming")),
				).toEqual([]);
			}),
		{
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
			],
		},
	);
});
