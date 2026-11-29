// The desktop Today journeys against a real server. The main process makes the task
// requests, so the page never sees them: a write is awaited in the database, and a
// read of Today is looked for in the server's log.
import { expect, test } from "@playwright/test";
import { Client } from "pg";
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
import { setupCodeFrom, withSetupServer } from "./support/setup.ts";

const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";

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

/** A POST with the Bearer token that declares a JSON content type only when it has a body. */
function post(
	origin: string,
	path: string,
	token: string,
	body?: unknown,
): Promise<Response> {
	const headers = { authorization: `Bearer ${token}` };
	return fetch(
		`${origin}${path}`,
		body === undefined
			? { method: "POST", headers }
			: {
					method: "POST",
					headers: { ...headers, "content-type": "application/json" },
					body: JSON.stringify(body),
				},
	);
}

/** Creates a task and returns its id. */
async function createTask(
	origin: string,
	token: string,
	task: { title: string; dueDate: string; priority?: number },
): Promise<string> {
	const response = await post(origin, "/tasks", token, task);
	expect(response.status).toBe(201);
	const { id } = (await response.json()) as { id: string };
	return id;
}

async function completeTask(
	origin: string,
	token: string,
	id: string,
): Promise<void> {
	const response = await post(origin, `/tasks/${id}/complete`, token);
	expect(response.status).toBe(200);
}

/** The calendar date (YYYY-MM-DD) of `instant` in `tz`. */
function localDate(instant: Date, tz: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);
}

function addDays(date: string, n: number): string {
	const shifted = new Date(`${date}T00:00:00Z`);
	shifted.setUTCDate(shifted.getUTCDate() + n);
	return shifted.toISOString().slice(0, 10);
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

/** The task's completion time as stored; null while it is open. */
async function completedAt(
	databaseUrl: string,
	id: string,
): Promise<string | null> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<{ completed_at: string | null }>(
			"select completed_at::text as completed_at from tasks where id = $1",
			[id],
		);
		const [row] = rows;
		// A missing row must not read as an open task.
		if (row === undefined) {
			throw new Error("completedAt: there is no such task");
		}
		return row.completed_at;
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

function todayHeading(win: Page) {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function group(
	win: Page,
	name: "overdue" | "today" | "completed" | "tomorrow",
) {
	return win.locator(`section[data-group="${name}"]`);
}

/** The checkboxes of a group, the leaving copy's (hidden from roles) included. */
function checkboxes(win: Page, name: "overdue" | "today" | "completed") {
	return group(win, name).locator('input[type="checkbox"]');
}

function checkbox(
	win: Page,
	name: "overdue" | "today" | "completed",
	title: string,
) {
	return group(win, name).locator(
		`input[type="checkbox"][aria-label="${title}"]`,
	);
}

function completedToggle(win: Page) {
	return win.locator('button[data-part="completed-toggle"]');
}

function progressBar(win: Page) {
	return win.getByRole("progressbar", { name: "Tasks done", exact: true });
}

test("REQ-004 AC-15 desktop Today lists overdue first and P1 first", async () => {
	await withSetupServer(({ origin, setupCode, server }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const T = localDate(new Date(), zone);
			await createTask(origin, owner, {
				title: "Pay rent",
				dueDate: addDays(T, -1),
				priority: 2,
			});
			await createTask(origin, owner, {
				title: "Call bank",
				dueDate: addDays(T, -2),
				priority: 4,
			});
			await createTask(origin, owner, {
				title: "Write report",
				dueDate: T,
				priority: 3,
			});
			await createTask(origin, owner, {
				title: "Ship release",
				dueDate: T,
				priority: 1,
			});
			for (const title of ["Done one", "Done two"]) {
				const id = await createTask(origin, owner, { title, dueDate: T });
				await completeTask(origin, owner, id);
			}
			const { launch } = await launched(defer, origin);
			const desktop = await launch();
			const { win } = desktop;

			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await expect(group(win, "overdue")).toBeVisible();
			await expect(group(win, "today")).toBeVisible();
			const overdueFirst = await win.evaluate(() => {
				const overdue = document.querySelector('section[data-group="overdue"]');
				const today = document.querySelector('section[data-group="today"]');
				return (
					overdue !== null &&
					today !== null &&
					(overdue.compareDocumentPosition(today) &
						Node.DOCUMENT_POSITION_FOLLOWING) !==
						0
				);
			});
			expect(overdueFirst).toBe(true);
			await expect(checkboxes(win, "today").first()).toHaveAttribute(
				"aria-label",
				"Ship release",
			);
			await expect(checkboxes(win, "overdue")).toHaveCount(2);
			await expect(checkboxes(win, "overdue").nth(0)).toHaveAttribute(
				"aria-label",
				"Call bank",
			);
			await expect(checkboxes(win, "overdue").nth(1)).toHaveAttribute(
				"aria-label",
				"Pay rent",
			);
			await expect(progressBar(win)).toHaveAttribute("aria-valuenow", "2");
			await expect(progressBar(win)).toHaveAttribute("aria-valuemax", "6");
			await expect(win.getByText("2 of 6 done", { exact: true })).toBeVisible();
			await expect(win.locator('p[data-part="subtitle"]')).toHaveText(
				/ · 4 tasks left$/,
			);
			await desktop.close();

			// The positive control of the log matcher that AC-34 relies on.
			await expect
				.poll(() => requestCount(server.output(), "GET", "/today"))
				.toBeGreaterThanOrEqual(1);
		}),
	);
});

test("REQ-004 AC-16 completing the last task shows all done with the TOMORROW preview", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const T = localDate(new Date(), zone);
			const last = await createTask(origin, owner, {
				title: "Last one",
				dueDate: T,
			});
			for (const title of ["Water plants", "Book flights"]) {
				await createTask(origin, owner, { title, dueDate: addDays(T, 1) });
			}
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await checkbox(win, "today", "Last one").click();
			await expect.poll(() => completedAt(databaseUrl, last)).not.toBeNull();

			await expect(
				win.getByText("Nothing left for today", { exact: true }),
			).toBeVisible();
			await expect(
				win.getByText("Tomorrow starts with two tasks.", { exact: true }),
			).toBeVisible();
			const tomorrow = group(win, "tomorrow");
			await expect(
				tomorrow.getByRole("heading", { name: "TOMORROW", exact: true }),
			).toBeVisible();
			await expect(
				tomorrow.getByText("Water plants", { exact: true }),
			).toBeVisible();
			await expect(
				tomorrow.getByText("Book flights", { exact: true }),
			).toBeVisible();
		}),
	);
});

test("REQ-004 complete survives a relaunch", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const T = localDate(new Date(), zone);
			const done = await createTask(origin, owner, {
				title: "File taxes",
				dueDate: T,
			});
			await createTask(origin, owner, { title: "Stay open", dueDate: T });
			const { launch } = await launched(defer, origin);
			const first = await launch();
			await connect(first.win, origin, owner);
			await expect(todayHeading(first.win)).toBeVisible();

			await checkbox(first.win, "today", "File taxes").click();

			await expect(completedToggle(first.win)).toHaveText(
				"1 completed today · Show",
			);
			await expect(checkbox(first.win, "today", "File taxes")).toHaveCount(0);
			// Quitting aborts a write in flight: it must be stored first.
			await expect.poll(() => completedAt(databaseUrl, done)).not.toBeNull();
			await first.close();

			const { win } = await launch();
			await expect(todayHeading(win)).toBeVisible();
			await expect(completedToggle(win)).toHaveText("1 completed today · Show");
			await expect(checkbox(win, "today", "Stay open")).toBeVisible();
			await expect(checkbox(win, "today", "File taxes")).toHaveCount(0);
			await completedToggle(win).click();
			await expect(checkbox(win, "completed", "File taxes")).toBeVisible();
			await expect(checkbox(win, "completed", "File taxes")).toBeChecked();
			await expect(checkboxes(win, "completed")).toHaveCount(1);
		}),
	);
});

test("REQ-004 undo: Show, uncheck, back after a relaunch", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const T = localDate(new Date(), zone);
			await createTask(origin, owner, { title: "Stay open", dueDate: T });
			const id = await createTask(origin, owner, {
				title: "Done by mistake",
				dueDate: T,
			});
			await completeTask(origin, owner, id);
			// The positive control of the poll for null below.
			expect(await completedAt(databaseUrl, id)).not.toBeNull();
			const { launch } = await launched(defer, origin);
			const first = await launch();
			await connect(first.win, origin, owner);
			await expect(todayHeading(first.win)).toBeVisible();

			await expect(completedToggle(first.win)).toHaveText(
				"1 completed today · Show",
			);
			await completedToggle(first.win).click();
			await checkbox(first.win, "completed", "Done by mistake").click();

			await expect(
				checkbox(first.win, "today", "Done by mistake"),
			).toBeVisible();
			// Quitting aborts a write in flight: it must be stored first.
			await expect.poll(() => completedAt(databaseUrl, id)).toBeNull();
			await first.close();

			const { win } = await launch();
			await expect(todayHeading(win)).toBeVisible();
			await expect(checkbox(win, "today", "Done by mistake")).toBeVisible();
			await expect(completedToggle(win)).toHaveCount(0);
		}),
	);
});

test("REQ-010 AC-34 desktop against a server without today shows the shell without Today and the server log has no GET /today", async () => {
	await withDatabase((databaseUrl) =>
		withCleanup(async (defer) => {
			// Both servers share a port: the app keeps the origin it connected to.
			const port = await freePort();
			const serve = async (options?: {
				capabilities: readonly string[];
			}): Promise<{ server: ServerProcess; origin: string }> => {
				const server = spawnServer(
					databaseUrl,
					port,
					{ PUBLIC_URL: undefined },
					options,
				);
				defer(() => server.stop());
				return { server, origin: await server.listening() };
			};
			const { server: oldServer, origin } = await serve({
				capabilities: ["connect"],
			});
			const owner = await claim(origin, setupCodeFrom(oldServer.output()));
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			const requests = (server: ServerProcess, route: string) =>
				requestCount(server.output(), "GET", route);

			const checkAgain = win.getByRole("button", {
				name: "Check again",
				exact: true,
			});
			const expectLimitedShellWithoutToday = async () => {
				await expect(heading(win, SHELL_H1)).toBeVisible();
				// The limited banner's title; on the shell nothing else carries this text.
				await expect(
					win.getByText(UPDATE_TITLE, { exact: true }),
				).toBeVisible();
				await expect(heading(win, UPDATE_TITLE)).toHaveCount(0);
				await expect(todayHeading(win)).toHaveCount(0);
				await expect(win.getByText(UNREACHABLE, { exact: true })).toHaveCount(
					0,
				);
				await expect(win.getByText(FAILED, { exact: true })).toHaveCount(0);
			};

			await connect(win, origin, owner);
			await expect(heading(win, UPDATE_TITLE)).toBeVisible();
			await win
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expectLimitedShellWithoutToday();

			// The settle point: a read of Today that the shell started would reach the
			// server before the health read of this later check.
			const healthBefore = requests(oldServer, "/health");
			await checkAgain.click();
			await expect
				.poll(() => requests(oldServer, "/health"))
				.toBeGreaterThan(healthBefore);
			await expectLimitedShellWithoutToday();

			// The same app against a server with Today: it was only the capability.
			await oldServer.stop();
			// Stopping ends the requests in flight: the log now holds all that reached it.
			expect(requests(oldServer, "/today")).toBe(0);
			const updated = await serve();
			expect(updated.origin).toBe(origin);
			await checkAgain.click();
			await expect(todayHeading(win)).toBeVisible();
			await expect
				.poll(() => requests(updated.server, "/today"))
				.toBeGreaterThanOrEqual(1);
		}),
	);
});
