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

/** Creates a label as the owner; the server gives it the next hue. */
async function seedLabel(
	origin: string,
	token: string,
	name: string,
): Promise<void> {
	const response = await fetch(`${origin}/labels`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({ name }),
	});
	expect(response.status).toBe(201);
}

/** Creates a task as the owner. */
async function seedTask(
	origin: string,
	token: string,
	task: Record<string, unknown>,
): Promise<void> {
	const response = await fetch(`${origin}/tasks`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(task),
	});
	expect(response.status).toBe(201);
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

test("REQ-005 AC-21 AC-22 AC-23 the sample saves the label", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedLabel(origin, token, "money");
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
		// The known label "money" is painted in its own colour (the first hue, green).
		await expect(mirrorSpans(page, "label")).toHaveCount(1);
		await expect(mirrorSpans(page, "label")).toHaveText("@money");
		await expect(mirrorSpans(page, "label")).toHaveAttribute(
			"data-color",
			"green",
		);
		await expect(mirrorSpans(page, "label")).toHaveCSS(
			"background-color",
			"rgb(238, 246, 241)",
		);
		await expect(chipList(page).getByRole("listitem")).toHaveText([
			"Every month on the 1st",
			"09:00",
			"Priority 1",
			"@money",
		]);
		await expect(
			chipList(page).getByRole("listitem").filter({ hasText: "@money" }),
		).toHaveAttribute("data-color", "green");
		await expect(
			newTaskDialog(page).getByText(
				"Type it the way you say it: dates, p1 to p4, #project, @label.",
				{ exact: true },
			),
		).toBeVisible();

		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Pay rent #Home",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
		});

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

test("REQ-005 a full create against M7 sends dueDate, dueTime, recurrence, priority, labels and is 201", async ({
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

test("REQ-005 AC-24 Set labels, a calendar day and Repeat every day are saved", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		// The server gives the hues in order: money is green, calls is blue.
		await seedLabel(origin, token, "money");
		await seedLabel(origin, token, "calls");
		await signIn(page, origin, token);
		await openDialog(page);

		const dialog = newTaskDialog(page);
		await dialog
			.getByRole("textbox", { name: "New task", exact: true })
			.pressSequentially("Water plants");

		await dialog
			.getByRole("button", { name: "Set labels", exact: true })
			.click();
		await dialog.getByRole("checkbox", { name: /^@calls/ }).check();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		const chip = chipList(page).getByRole("listitem").filter({
			hasText: "@calls",
		});
		await expect(chip).toHaveText("@calls");
		await expect(chip).toHaveAttribute("data-color", "blue");

		await dialog.getByRole("button", { name: "Set date", exact: true }).click();
		await dialog
			.getByRole("button", { name: "Mon 7 Dec 2026", exact: true })
			.click();
		await dialog.getByRole("button", { name: /^Repeat/ }).click();
		await dialog.getByRole("radio", { name: "Every day", exact: true }).check();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		await expect(dialog.getByRole("button", { name: /^Repeat/ })).toContainText(
			"Every day",
		);

		const requested = createRequest(page);
		await submitButton(page).click();
		const request = await requested;
		expect(request.postDataJSON()).toEqual({
			title: "Water plants",
			dueDate: "2026-12-07",
			recurrence: "FREQ=DAILY",
			labels: ["calls"],
		});
		expect((await request.response())?.status()).toBe(201);
		await expect(
			page.getByText("Added “Water plants”.", { exact: true }),
		).toBeVisible();
	});
});

test("REQ-010 AC-34 fixture without task-detail keeps M6", async ({ page }) => {
	// The positive arm, on a full server: without it the guard below passes on any base.
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await openDialog(page);
		const dialog = newTaskDialog(page);
		await dialog
			.getByRole("textbox", { name: "New task", exact: true })
			.pressSequentially(SENTENCE);
		await expect(mirrorSpans(page, "label")).toHaveCount(1);
		await expect(
			dialog.getByRole("button", { name: "Set labels", exact: true }),
		).toBeVisible();
	});

	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			// The limited server has no labels: only the plain fields are seeded.
			await seedTask(origin, token, {
				title: "Pay rent",
				dueDate: "2026-12-01",
			});
			const requests: { method: string; path: string; body: string | null }[] =
				[];
			page.on("request", (request) => {
				requests.push({
					method: request.method(),
					path: new URL(request.url()).pathname,
					body: request.postData(),
				});
			});
			await signIn(page, origin, token);
			await page
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expect(todayHeading(page)).toBeVisible();
			await expect(
				todayRow(page, "Pay rent").getByRole("checkbox", {
					name: "Pay rent",
					exact: true,
				}),
			).toBeVisible();

			// U1 no open affordance on rows.
			await expect(
				page.getByRole("button", { name: "Pay rent", exact: true }),
			).toHaveCount(0);

			const completed = page.waitForResponse(
				(response) =>
					response.request().method() === "POST" &&
					/^\/tasks\/[^/]+\/complete$/.test(new URL(response.url()).pathname),
			);
			await todayRow(page, "Pay rent")
				.getByRole("checkbox", { name: "Pay rent", exact: true })
				.click();
			await completed;

			await openDialog(page);
			const dialog = newTaskDialog(page);
			await dialog
				.getByRole("textbox", { name: "New task", exact: true })
				.pressSequentially(SENTENCE);

			// U3 no label chip under "Understood as"; the other chips are there.
			await expect(chipList(page).getByRole("listitem")).toHaveText([
				"Every month on the 1st",
				"09:00",
				"Priority 1",
			]);
			await expect(
				chipList(page).getByRole("listitem").filter({ hasText: "@money" }),
			).toHaveCount(0);
			// U2 no @label highlight in the field.
			await expect(mirrorSpans(page, "label")).toHaveCount(0);
			// U4 no label button.
			await expect(
				dialog.getByRole("button", { name: "Set labels", exact: true }),
			).toHaveCount(0);
			// U7 the M6 hint.
			await expect(
				dialog.getByText("Type it the way you say it: dates, p1 to p4.", {
					exact: true,
				}),
			).toBeVisible();

			// U5 no month calendar and U6 no Repeat link in the date picker.
			await dialog
				.getByRole("button", { name: "Set date", exact: true })
				.click();
			await expect(
				dialog.getByRole("radio", { name: "Tomorrow", exact: true }),
			).toBeVisible();
			await expect(
				dialog.getByRole("button", { name: "Next month", exact: true }),
			).toHaveCount(0);
			await expect(dialog.getByRole("button", { name: /^Repeat/ })).toHaveCount(
				0,
			);

			const created = page.waitForResponse(
				(response) =>
					response.request().method() === "POST" &&
					new URL(response.url()).pathname === "/tasks",
			);
			await submitButton(page).click();
			expect((await created).status()).toBe(201);

			const completes = requests.filter(
				(r) => r.method === "POST" && /^\/tasks\/[^/]+\/complete$/.test(r.path),
			);
			const creates = requests.filter(
				(r) => r.method === "POST" && r.path === "/tasks",
			);
			expect(completes).toHaveLength(1);
			expect(creates).toHaveLength(1);

			// R1 no GET, PATCH or DELETE of /tasks/<id>.
			expect(
				requests.filter(
					(r) =>
						["GET", "PATCH", "DELETE"].includes(r.method) &&
						/^\/tasks\/[^/]+$/.test(r.path),
				),
			).toEqual([]);
			// R2 no /labels request.
			expect(requests.filter((r) => r.path.startsWith("/labels"))).toEqual([]);
			// R3 the complete request has no body.
			expect(completes[0]?.body).toBeNull();
			// R4 the create body has none of labels, description, parentId; the title keeps "@money".
			const body = JSON.parse(creates[0]?.body ?? "null") as Record<
				string,
				unknown
			>;
			expect(Object.keys(body)).not.toContain("labels");
			expect(Object.keys(body)).not.toContain("description");
			expect(Object.keys(body)).not.toContain("parentId");
			expect(String(body.title)).toContain("@money");
		},
		{ capabilities: ["connect", "today", "quick-add"] },
	);
});
