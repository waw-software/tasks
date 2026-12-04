import { expect, type Page, test } from "@playwright/test";
import { withSetupServer } from "./support/setup.ts";

const SENTENCE = "Pay rent every 1st at 9:00 p1 #Home @money";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
// The page's clock is pinned in each test, so the client's today is 2026-12-01.
test.use({
	timezoneId: "UTC",
	trace: "off",
	screenshot: "off",
	video: "off",
});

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

/** Pins the clock, opens the web client on a claimed server and submits the token on Connect. */
async function signIn(
	page: Page,
	origin: string,
	token: string,
): Promise<void> {
	await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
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

function todayHeading(page: Page) {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function newTaskDialog(page: Page) {
	return page.getByRole("dialog", { name: "New task" });
}

/** The dialog's own submit; the shell has an "Add task" button of the same name. */
function submitButton(page: Page) {
	return newTaskDialog(page).getByRole("button", {
		name: "Add task",
		exact: true,
	});
}

/** The chips of the "Understood as" list, in order. */
function chipList(page: Page) {
	return newTaskDialog(page).getByRole("list", { name: "Understood as" });
}

/** The highlighted spans of the mirror behind the field (aria-hidden: found by attribute). */
function mirrorSpans(page: Page, kind?: string) {
	const mirror = newTaskDialog(page).locator('[data-part="mirror"]');
	return kind === undefined
		? mirror.locator("[data-kind]")
		: mirror.locator(`[data-kind="${kind}"]`);
}

/** The row of a Today task, found through its checkbox. */
function todayRow(page: Page, title: string) {
	return page
		.locator('section[data-group="today"] [data-part="row"]')
		.filter({ has: page.getByRole("checkbox", { name: title, exact: true }) });
}

/** Opens the dialog from a signed-in shell with Today shown. */
async function openDialog(page: Page): Promise<void> {
	await expect(todayHeading(page)).toBeVisible();
	await page.getByRole("button", { name: "Add task", exact: true }).click();
	await expect(newTaskDialog(page)).toBeVisible();
}

function createRequest(page: Page) {
	return page.waitForRequest(
		(request) =>
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/tasks",
	);
}

test("REQ-005 AC-21 AC-22 AC-23 type the sentence, see highlights and chips, add, Today shows it", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await openDialog(page);

		const field = newTaskDialog(page).getByRole("textbox", {
			name: "New task",
			exact: true,
		});
		await expect(field).toBeFocused();
		await field.pressSequentially(SENTENCE);

		await expect(mirrorSpans(page, "recurrence")).toHaveText("every 1st");
		await expect(mirrorSpans(page, "time")).toHaveText("at 9:00");
		await expect(mirrorSpans(page, "priority")).toHaveText("p1");
		await expect(mirrorSpans(page, "priority")).toHaveAttribute(
			"data-priority",
			"1",
		);
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(mirrorSpans(page, "label")).toHaveCount(0);
		await expect(chipList(page).getByRole("listitem")).toHaveText([
			"Every month on the 1st",
			"09:00",
			"Priority 1",
			"@money",
		]);

		await submitButton(page).click();

		await expect(newTaskDialog(page)).toHaveCount(0);
		const row = todayRow(page, "Pay rent #Home");
		await expect(row).toBeVisible();
		// The schedule text, then the "@money" chip and nothing else.
		await expect(row.locator('[data-part="meta"] > span')).toHaveText([
			"P1 · 09:00 · Every month on the 1st",
			"@money",
		]);
		await expect(page.getByText(/^Added “/)).toHaveCount(0);
	});
});

test("REQ-005 AC-24 manual date, time and priority", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await openDialog(page);

		const dialog = newTaskDialog(page);
		await dialog
			.getByRole("textbox", { name: "New task", exact: true })
			.pressSequentially("Call mom tomorrow p3");
		await expect(chipList(page).getByRole("listitem")).toHaveText([
			"Tomorrow",
			"Priority 3",
		]);

		await dialog.getByRole("button", { name: "Set date", exact: true }).click();
		await dialog.getByRole("radio", { name: "Today", exact: true }).check();
		await dialog.getByLabel("Time", { exact: true }).fill("10:30");
		await dialog
			.getByRole("button", { name: "Set priority", exact: true })
			.click();
		await dialog.getByRole("radio", { name: "P2", exact: true }).check();
		await expect(chipList(page).getByRole("listitem")).toHaveText([
			"Today",
			"10:30",
			"Priority 2",
		]);

		const requested = createRequest(page);
		await submitButton(page).click();
		const request = await requested;
		expect(request.postDataJSON()).toEqual({
			title: "Call mom",
			dueDate: "2026-12-01",
			dueTime: "10:30",
			priority: 2,
		});
		expect((await request.response())?.status()).toBe(201);

		const row = todayRow(page, "Call mom");
		await expect(row).toBeVisible();
		await expect(row.locator('[data-part="meta"]')).toHaveText("P2 · 10:30");
	});
});

test("REQ-010 AC-34 fixture ['connect','today']: no time field, no /parse request, the POST /tasks body is exactly {title} and 201", async ({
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

			await expect(
				page.getByRole("heading", {
					level: 1,
					name: "Your server needs an update",
					exact: true,
				}),
			).toBeVisible();
			await page
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await openDialog(page);

			const dialog = newTaskDialog(page);
			const field = dialog.getByRole("textbox", {
				name: "New task",
				exact: true,
			});
			await field.pressSequentially("Buy milk tomorrow p1");
			await expect(field).toHaveValue("Buy milk tomorrow p1");
			await expect(mirrorSpans(page)).toHaveCount(0);
			await expect(chipList(page)).toHaveCount(0);

			await dialog
				.getByRole("button", { name: "Set date", exact: true })
				.click();
			await expect(
				dialog.getByRole("radio", { name: "Tomorrow", exact: true }),
			).toBeVisible();
			await expect(dialog.getByLabel("Time", { exact: true })).toHaveCount(0);

			await field.fill("");
			await field.pressSequentially("Buy milk");
			await expect(field).toHaveValue("Buy milk");

			const requested = createRequest(page);
			await submitButton(page).click();
			const request = await requested;
			expect(request.postDataJSON()).toEqual({ title: "Buy milk" });
			expect((await request.response())?.status()).toBe(201);

			await expect(newTaskDialog(page)).toHaveCount(0);
			await expect(
				page.getByText("Added “Buy milk”.", { exact: true }),
			).toBeVisible();
			expect(paths).not.toContain("/parse");
		},
		{ capabilities: ["connect", "today"] },
	);
});

test("REQ-005 a full create against M6 sends dueDate, dueTime, recurrence, priority and is 201", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await openDialog(page);

		await newTaskDialog(page)
			.getByRole("textbox", { name: "New task", exact: true })
			.pressSequentially(SENTENCE);
		await expect(chipList(page).getByRole("listitem")).toHaveCount(4);

		const requested = createRequest(page);
		await submitButton(page).click();
		const request = await requested;
		expect(request.postDataJSON()).toEqual({
			title: "Pay rent #Home",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
		});
		expect((await request.response())?.status()).toBe(201);
	});
});
