import { expect, type Page, test } from "@playwright/test";
import { spawnServer } from "./support/server.ts";
import { withSetupServer } from "./support/setup.ts";

const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

const zone = noonZone();

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
// The browser's local day is the seeded day, with at least 11 hours to local midnight.
test.use({ trace: "off", screenshot: "off", video: "off", timezoneId: zone });

/** Claims a fresh server and returns the owner's access token. */
async function claim(origin: string, code: string): Promise<string> {
	const response = await fetch(`${origin}/setup/claim`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ code }),
	});
	expect(response.status).toBe(201);
	const { accessToken } = (await response.json()) as { accessToken: string };
	return accessToken;
}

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

/** Opens the web client on a claimed server and submits the token on Connect. */
async function signIn(
	page: Page,
	origin: string,
	token: string,
): Promise<void> {
	await page.goto(`${origin}/`);
	await expect(
		page.getByRole("heading", {
			level: 1,
			name: "Connect to your server",
			exact: true,
		}),
	).toBeVisible();
	await submitToken(page, token);
}

/** Runs `run` with the real server on a stopped server's origin and database, then stops it. */
async function withRestartedServer(
	databaseUrl: string,
	origin: string,
	run: () => Promise<void>,
): Promise<void> {
	const server = spawnServer(databaseUrl, Number(new URL(origin).port), {
		PUBLIC_URL: undefined,
	});
	try {
		expect(await server.listening()).toBe(origin);
		await run();
	} finally {
		await server.stop();
	}
}

function todayHeading(page: Page) {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function group(
	page: Page,
	name: "overdue" | "today" | "completed" | "tomorrow",
) {
	return page.locator(`section[data-group="${name}"]`);
}

/** The checkboxes of a group, the leaving copy's (hidden from roles) included. */
function checkboxes(page: Page, name: "overdue" | "today" | "completed") {
	return group(page, name).locator('input[type="checkbox"]');
}

function checkbox(
	page: Page,
	name: "overdue" | "today" | "completed",
	title: string,
) {
	return group(page, name).locator(
		`input[type="checkbox"][aria-label="${title}"]`,
	);
}

function completedToggle(page: Page) {
	return page.locator('button[data-part="completed-toggle"]');
}

function progressBar(page: Page) {
	return page.getByRole("progressbar", { name: "Tasks done", exact: true });
}

type LeavingWindow = Window & { __leaving?: number };

/** Counts the animated copies of leaving rows that enter the document from now on. */
async function leavingCounter(page: Page): Promise<void> {
	await page.evaluate(() => {
		const counted = window as LeavingWindow;
		counted.__leaving = 0;
		new MutationObserver((mutations) => {
			for (const mutation of mutations) {
				for (const node of Array.from(mutation.addedNodes)) {
					if (
						node instanceof Element &&
						(node.matches("[data-leaving]") ||
							node.querySelector("[data-leaving]") !== null)
					) {
						counted.__leaving = (counted.__leaving ?? 0) + 1;
					}
				}
			}
		}).observe(document.body, { subtree: true, childList: true });
	});
}

/** Undefined when no counter is installed, so that a lost counter never reads as 0. */
function readLeaving(page: Page): Promise<number | undefined> {
	return page.evaluate(() => (window as LeavingWindow).__leaving);
}

/** The server's 200 to a completion write; call it before the click that sends it. */
function wroteTask(page: Page, action: "complete" | "uncomplete") {
	const path = new RegExp(`^/tasks/[^/]+/${action}$`);
	return page.waitForResponse(
		(response) =>
			path.test(new URL(response.url()).pathname) && response.status() === 200,
	);
}

test("REQ-004 AC-15 overdue first, P1 first, progress", async ({
	page,
}, testInfo) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		await createTask(origin, token, {
			title: "Pay rent",
			dueDate: addDays(T, -1),
			priority: 2,
		});
		await createTask(origin, token, {
			title: "Call bank",
			dueDate: addDays(T, -2),
			priority: 4,
		});
		await createTask(origin, token, {
			title: "Write report",
			dueDate: T,
			priority: 3,
		});
		await createTask(origin, token, {
			title: "Ship release",
			dueDate: T,
			priority: 1,
		});
		for (const title of ["Done one", "Done two"]) {
			const id = await createTask(origin, token, { title, dueDate: T });
			await completeTask(origin, token, id);
		}

		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		await expect(group(page, "overdue")).toBeVisible();
		await expect(group(page, "today")).toBeVisible();
		const overdueFirst = await page.evaluate(() => {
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
		await expect(checkboxes(page, "today").first()).toHaveAttribute(
			"aria-label",
			"Ship release",
		);
		await expect(checkboxes(page, "overdue")).toHaveCount(2);
		await expect(checkboxes(page, "overdue").nth(0)).toHaveAttribute(
			"aria-label",
			"Call bank",
		);
		await expect(checkboxes(page, "overdue").nth(1)).toHaveAttribute(
			"aria-label",
			"Pay rent",
		);
		await expect(progressBar(page)).toHaveAttribute("aria-valuenow", "2");
		await expect(progressBar(page)).toHaveAttribute("aria-valuemax", "6");
		await expect(page.locator('p[data-part="subtitle"]')).toHaveText(
			/ · 4 tasks left$/,
		);

		// The visual record of the signed-in shell: only task titles are on screen, no token.
		for (const { width, height } of [
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
		]) {
			await page.setViewportSize({ width, height });
			await page.screenshot({
				path: testInfo.outputPath(`today-shell.web-${width}.png`),
				fullPage: true,
			});
		}
	});
});

test("REQ-004 AC-16 completing the last open task shows Nothing left for today and the TOMORROW preview", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		await createTask(origin, token, { title: "Last one", dueDate: T });
		for (const title of ["Water plants", "Book flights"]) {
			await createTask(origin, token, { title, dueDate: addDays(T, 1) });
		}
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		const written = wroteTask(page, "complete");
		await checkbox(page, "today", "Last one").click();
		await written;

		await expect(
			page.getByText("Nothing left for today", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("Tomorrow starts with two tasks.", { exact: true }),
		).toBeVisible();
		const tomorrow = group(page, "tomorrow");
		await expect(
			tomorrow.getByRole("heading", { name: "TOMORROW", exact: true }),
		).toBeVisible();
		await expect(
			tomorrow.getByText("Water plants", { exact: true }),
		).toBeVisible();
		await expect(
			tomorrow.getByText("Book flights", { exact: true }),
		).toBeVisible();
	});
});

test("REQ-004 complete moves the task into completed today and survives a reload", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		for (const title of ["File taxes", "Stay open"]) {
			await createTask(origin, token, { title, dueDate: T });
		}
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(checkbox(page, "today", "File taxes")).toBeVisible();
		await leavingCounter(page);

		const written = wroteTask(page, "complete");
		await checkbox(page, "today", "File taxes").click();

		await expect(checkbox(page, "today", "File taxes")).toHaveCount(0);
		await expect(completedToggle(page)).toHaveText("1 completed today · Show");
		// The positive control of the reduced-motion case: the counter does see a copy.
		await expect.poll(() => readLeaving(page)).toBeGreaterThanOrEqual(1);
		await written;

		await page.reload();
		await expect(todayHeading(page)).toBeVisible();
		await expect(completedToggle(page)).toHaveText("1 completed today · Show");
		await expect(checkbox(page, "today", "Stay open")).toBeVisible();
		await expect(checkbox(page, "today", "File taxes")).toHaveCount(0);
	});
});

test("REQ-004 undo: Show, uncheck, the task is back after a reload", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		await createTask(origin, token, { title: "Stay open", dueDate: T });
		const id = await createTask(origin, token, {
			title: "Done by mistake",
			dueDate: T,
		});
		await completeTask(origin, token, id);
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		await expect(completedToggle(page)).toHaveText("1 completed today · Show");
		await completedToggle(page).click();
		const written = wroteTask(page, "uncomplete");
		await checkbox(page, "completed", "Done by mistake").click();

		await expect(checkbox(page, "today", "Done by mistake")).toBeVisible();
		await written;

		await page.reload();
		await expect(todayHeading(page)).toBeVisible();
		await expect(checkbox(page, "today", "Done by mistake")).toBeVisible();
		await expect(completedToggle(page)).toHaveCount(0);
	});
});

test("REQ-004 AC-16 empty: Nothing planned for today", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);

		await signIn(page, origin, token);

		await expect(todayHeading(page)).toBeVisible();
		await expect(
			page.getByText("Nothing planned for today", { exact: true }),
		).toBeVisible();
		await expect(page.getByRole("progressbar")).toHaveCount(0);
	});
});

test("REQ-004 a stopped server shows 'The server did not answer. Try again.' and Retry recovers after restart", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode, server, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		await createTask(origin, token, { title: "Still here", dueDate: T });

		// The first read is held until the server is gone. Without the hold, only a
		// reload would reach a stopped server, and that lands on M4's
		// "Can't reach the server" screen, not on Today.
		let release!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		let reached!: () => void;
		const arrived = new Promise<void>((resolve) => {
			reached = resolve;
		});
		const isToday = (url: URL) => url.pathname === "/today";
		await page.route(isToday, async (route) => {
			reached();
			await held;
			await route.continue().catch(() => {});
		});

		await signIn(page, origin, token);
		await arrived;
		await expect(todayHeading(page)).toBeVisible();
		await server.stop();
		release();

		await expect(page.getByText(UNREACHABLE, { exact: true })).toBeVisible();
		await page.unroute(isToday);

		await withRestartedServer(databaseUrl, origin, async () => {
			await page.getByRole("button", { name: "Retry", exact: true }).click();
			await expect(checkbox(page, "today", "Still here")).toBeVisible();
			await expect(page.getByText(UNREACHABLE, { exact: true })).toHaveCount(0);
		});
	});
});

test("REQ-010 AC-34 a server without today (fixture ['connect']): update screen, Continue, the shell without Today, no /today request (page.on('request'))", async ({
	page,
}) => {
	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			const paths: string[] = [];
			page.on("request", (request) => {
				paths.push(new URL(request.url()).pathname);
			});

			await signIn(page, origin, token);

			const updateHeading = page.getByRole("heading", {
				level: 1,
				name: "Your server needs an update",
				exact: true,
			});
			const expectLimitedShellWithoutToday = async () => {
				await expect(
					page.getByRole("heading", {
						level: 1,
						name: "WAW Tasks",
						exact: true,
					}),
				).toBeVisible();
				// The limited banner's title; on the shell nothing else carries this text.
				await expect(
					page.getByText("Your server needs an update", { exact: true }),
				).toBeVisible();
				await expect(updateHeading).toHaveCount(0);
				// A read would start with the shell: let it show before looking for none.
				await page.waitForLoadState("networkidle");
				await expect(todayHeading(page)).toHaveCount(0);
				await expect(page.getByText(UNREACHABLE, { exact: true })).toHaveCount(
					0,
				);
				await expect(page.getByText(FAILED, { exact: true })).toHaveCount(0);
				expect(paths).not.toContain("/today");
			};

			await expect(updateHeading).toBeVisible();
			await page
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expectLimitedShellWithoutToday();

			await page.reload();
			await expectLimitedShellWithoutToday();
			// The listener did see the app's requests.
			expect(paths).toContain("/health");
		},
		{ capabilities: ["connect"] },
	);
});

test("REQ-004 with reducedMotion 'reduce' the row leaves without a transition", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const T = localDate(new Date(), zone);
		for (const title of ["File taxes", "Stay open"]) {
			await createTask(origin, token, { title, dueDate: T });
		}
		await page.emulateMedia({ reducedMotion: "reduce" });
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(checkbox(page, "today", "File taxes")).toBeVisible();
		await leavingCounter(page);

		const written = wroteTask(page, "complete");
		await checkbox(page, "today", "File taxes").click();
		await written;

		await expect(checkbox(page, "today", "File taxes")).toHaveCount(0);
		await expect(completedToggle(page)).toHaveText("1 completed today · Show");
		expect(await readLeaving(page)).toBe(0);
	});
});
