import { expect, type Locator, type Page, test } from "@playwright/test";
import { withSetupServer } from "./support/setup.ts";

const TODAY = "2026-11-22";
const SENTENCE = "Pay rent every 1st at 9:00 p1 #Home @money";
const HINT = "Type it the way you say it: dates, p1 to p4.";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
// The page's clock is pinned in each test, so the client's today is Sun 22 Nov 2026.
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

/** A request with the Bearer token; a JSON content type only when it has a body. */
function api(
	origin: string,
	path: string,
	token: string,
	method: "GET" | "POST",
	body?: unknown,
): Promise<Response> {
	const headers = { authorization: `Bearer ${token}` };
	return fetch(
		`${origin}${path}`,
		body === undefined
			? { method, headers }
			: {
					method,
					headers: { ...headers, "content-type": "application/json" },
					body: JSON.stringify(body),
				},
	);
}

/** Creates a task and returns its id. */
async function createTask(
	origin: string,
	token: string,
	task: Record<string, unknown>,
): Promise<string> {
	const response = await api(origin, "/tasks", token, "POST", task);
	expect(response.status).toBe(201);
	const { id } = (await response.json()) as { id: string };
	return id;
}

/** The label "money" and the task "Pay rent" of the fixed data; returns the task's id. */
async function seedPayRent(
	origin: string,
	token: string,
	subtasks: readonly string[] = [],
): Promise<string> {
	const label = await api(origin, "/labels", token, "POST", { name: "money" });
	expect(label.status).toBe(201);
	const id = await createTask(origin, token, {
		title: "Pay rent",
		description: "Landlord, flat 4",
		dueDate: TODAY,
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		priority: 1,
		labels: ["money"],
	});
	for (const title of subtasks) {
		await createTask(origin, token, { title, parentId: id });
	}
	return id;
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

/** Pins the clock, sets the viewport, opens the web client and submits the token on Connect. */
async function signIn(
	page: Page,
	origin: string,
	token: string,
	size: { width: number; height: number },
): Promise<void> {
	await page.clock.setFixedTime(new Date("2026-11-22T12:00:00Z"));
	await page.setViewportSize(size);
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

const DESKTOP = { width: 1440, height: 900 };
const NARROW = { width: 900, height: 800 };
const PHONE = { width: 390, height: 844 };

function todayHeading(page: Page): Locator {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function group(
	page: Page,
	name: "overdue" | "today" | "completed" | "tomorrow",
): Locator {
	return page.locator(`section[data-group="${name}"]`);
}

/** The row of a Today task, found through its checkbox. */
function todayRow(page: Page, title: string): Locator {
	return group(page, "today")
		.locator('[data-part="row"]')
		.filter({ has: page.getByRole("checkbox", { name: title, exact: true }) });
}

/** The row's title as a button (it is one only when the detail can be opened). */
function titleButton(page: Page, title: string): Locator {
	return todayRow(page, title).getByRole("button", {
		name: title,
		exact: true,
	});
}

/** The detail panel, an <aside> named by the title. */
function panelOf(page: Page, title: string): Locator {
	return page.getByRole("complementary", { name: title, exact: true });
}

function completedToggle(page: Page): Locator {
	return page.locator('button[data-part="completed-toggle"]');
}

function newTaskDialog(page: Page): Locator {
	return page.getByRole("dialog", { name: "New task" });
}

function chipList(page: Page): Locator {
	return newTaskDialog(page).getByRole("list", { name: "Understood as" });
}

/** The highlighted spans of the quick-add mirror (aria-hidden: found by attribute). */
function mirrorSpans(page: Page, kind: string): Locator {
	return newTaskDialog(page).locator(
		`[data-part="mirror"] [data-kind="${kind}"]`,
	);
}

function completeResponse(page: Page, action: "complete" | "uncomplete") {
	const path = new RegExp(`^/tasks/[^/]+/${action}$`);
	return page.waitForResponse(
		(response) =>
			path.test(new URL(response.url()).pathname) && response.status() === 200,
	);
}

type Recorded = { method: string; path: string; body: string | null };

/** Records every request of the page: method, path and raw body (never a header). */
function record(page: Page): Recorded[] {
	const requests: Recorded[] = [];
	page.on("request", (request) => {
		requests.push({
			method: request.method(),
			path: new URL(request.url()).pathname,
			body: request.postData(),
		});
	});
	return requests;
}

test("REQ-003 AC-13 at 1440 open Pay rent from Today, see the panel, complete it, see 'Next on Tue 1 Dec', uncheck it in 'completed today'", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedPayRent(origin, token);
		// A second open task keeps Today out of the all-done state, so the toggle shows.
		await createTask(origin, token, { title: "Water plants", dueDate: TODAY });
		await signIn(page, origin, token, DESKTOP);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		const panel = panelOf(page, "Pay rent");
		await expect(panel).toBeVisible();
		await expect(todayRow(page, "Pay rent")).toHaveAttribute(
			"aria-current",
			"true",
		);
		// Beside the list, not over it.
		const listBox = await page.locator("section[data-today]").boundingBox();
		const panelBox = await panel.boundingBox();
		if (listBox === null || panelBox === null) {
			throw new Error("The list or the panel has no box");
		}
		expect(listBox.x + listBox.width).toBeLessThanOrEqual(panelBox.x + 1);

		const completed = completeResponse(page, "complete");
		await panel
			.getByRole("checkbox", { name: "Completed", exact: true })
			.click();
		const reply = (await (await completed).json()) as {
			nextOccurrence: { id: string } | null;
		};
		const nextId = reply.nextOccurrence?.id;
		if (nextId === undefined) {
			throw new Error("The complete reply has no next occurrence");
		}
		await expect(
			panel.getByText("Next on Tue 1 Dec", { exact: true }),
		).toBeVisible();

		await expect(completedToggle(page)).toHaveText("1 completed today · Show");
		await completedToggle(page).click();
		const uncompleted = completeResponse(page, "uncomplete");
		await group(page, "completed")
			.locator('input[type="checkbox"][aria-label="Pay rent"]')
			.click();
		await uncompleted;

		await expect(todayRow(page, "Pay rent")).toBeVisible();
		const next = await api(
			origin,
			`/tasks/${nextId}?date=${TODAY}`,
			token,
			"GET",
		);
		expect(next.status).toBe(404);
	});
});

test("REQ-002 AC-08 AC-09 add three subtasks, check one, the row shows 1 of 3; a subtask has no Add subtask", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedPayRent(origin, token);
		await signIn(page, origin, token, DESKTOP);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		const panel = panelOf(page, "Pay rent");
		await expect(panel).toBeVisible();

		const titles = ["Call landlord", "Send receipt", "Book repair"];
		await panel
			.getByRole("button", { name: "Add subtask", exact: true })
			.click();
		const field = panel.getByRole("textbox", {
			name: "New subtask",
			exact: true,
		});
		for (const title of titles) {
			await field.fill(title);
			await field.press("Enter");
			await expect(
				panel.getByRole("checkbox", { name: title, exact: true }),
			).toBeVisible();
		}
		// Escape closes the field only; the panel stays.
		await field.press("Escape");
		await expect(panel).toBeVisible();

		await panel
			.getByRole("checkbox", { name: "Call landlord", exact: true })
			.click();
		await expect(
			panel.getByRole("heading", { name: "SUBTASKS · 1 OF 3", exact: true }),
		).toBeVisible();
		await expect(todayRow(page, "Pay rent")).toContainText("1 of 3 subtasks");

		await expect(
			panel.getByRole("button", { name: "Add subtask", exact: true }),
		).toHaveCount(1);
		// A subtask is not a task row: no button of its title in Today, and its title opens
		// only the rename field, never a second detail.
		await expect(
			group(page, "today").getByRole("button", {
				name: "Send receipt",
				exact: true,
			}),
		).toHaveCount(0);
		await panel
			.getByRole("button", { name: "Send receipt", exact: true })
			.click();
		await expect(
			panel.getByRole("textbox", { name: "Subtask title", exact: true }),
		).toBeVisible();
		await expect(panelOf(page, "Send receipt")).toHaveCount(0);
		await expect(page.getByRole("complementary")).toHaveCount(1);
	});
});

test("REQ-002 AC-10 AC-11 edit panel: P2, a calendar day, 10:00, Repeat every week on Monday, two labels incl. a new one; Done; the row updates", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const id = await seedPayRent(origin, token);
		await signIn(page, origin, token, DESKTOP);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		const panel = panelOf(page, "Pay rent");
		await expect(panel).toBeVisible();

		const patches: { path: string; body: Record<string, unknown> }[] = [];
		page.on("request", (request) => {
			const path = new URL(request.url()).pathname;
			if (request.method() === "PATCH" && path === `/tasks/${id}`) {
				patches.push({
					path,
					body: request.postDataJSON() as Record<string, unknown>,
				});
			}
		});

		await panel.getByRole("button", { name: /^Due/ }).click();
		await panel.getByRole("radio", { name: "P2", exact: true }).check();
		await panel
			.getByRole("button", { name: "Mon 23 Nov 2026", exact: true })
			.click();
		await panel.getByLabel("Time", { exact: true }).fill("10:00");

		await panel.getByRole("button", { name: /^Repeat/ }).click();
		await panel.getByRole("radio", { name: /^Every week on Monday/ }).check();
		await panel.getByRole("button", { name: "Done", exact: true }).click();

		await panel.getByRole("button", { name: "New label", exact: true }).click();
		await panel
			.getByRole("searchbox", { name: "Find or create a label", exact: true })
			.fill("errands");
		await panel.getByRole("button", { name: "New label", exact: true }).click();
		await panel.getByRole("button", { name: "Done", exact: true }).click();
		await expect(
			panel.getByRole("button", { name: "@money", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await expect(
			panel.getByRole("button", { name: "@errands", exact: true }),
		).toHaveAttribute("aria-pressed", "true");

		await panel.getByRole("button", { name: "Done", exact: true }).click();

		// The panel is back on the detail with the saved values.
		await expect(
			panel.getByRole("button", { name: /^Priority/ }),
		).toContainText("Priority 2");
		await expect(panel.getByRole("button", { name: /^Due/ })).toContainText(
			"10:00",
		);
		await expect(panel.getByRole("button", { name: /^Labels/ })).toContainText(
			"@money",
		);
		await expect(panel.getByRole("button", { name: /^Labels/ })).toContainText(
			"@errands",
		);
		expect(patches).toHaveLength(1);
		const body = patches[0]?.body ?? {};
		expect(Object.keys(body).sort()).toEqual([
			"dueDate",
			"dueTime",
			"labels",
			"priority",
			"recurrence",
		]);
		expect(body.priority).toBe(2);
		expect(body.dueDate).toBe("2026-11-23");
		expect(body.dueTime).toBe("10:00");
		expect(body.recurrence).toBe("FREQ=WEEKLY;BYDAY=MO");
		expect(body.labels).toEqual(expect.arrayContaining(["money", "errands"]));

		// Mon 23 Nov is tomorrow: the row leaves the Today list for the TOMORROW preview,
		// which shows the title and "P2" only.
		await expect(group(page, "today")).toHaveCount(0);
		await expect(group(page, "tomorrow")).toContainText("Pay rent");
		await expect(group(page, "tomorrow")).toContainText("P2");

		// On the day itself the row shows the new priority, time and labels.
		await page.clock.setFixedTime(new Date("2026-11-23T12:00:00Z"));
		await page.reload();
		await expect(todayHeading(page)).toBeVisible();
		const row = todayRow(page, "Pay rent");
		await expect(row).toContainText("P2");
		await expect(row).toContainText("10:00");
		await expect(row).toContainText("@money");
		await expect(row).toContainText("@errands");
	});
});

test("REQ-002 delete with the confirm naming the subtasks", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const id = await seedPayRent(origin, token, [
			"Call landlord",
			"Send receipt",
			"Book repair",
		]);
		await signIn(page, origin, token, DESKTOP);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		const panel = panelOf(page, "Pay rent");
		await expect(panel).toBeVisible();

		await panel
			.getByRole("button", { name: "More actions", exact: true })
			.click();
		await panel
			.getByRole("menuitem", { name: "Delete task", exact: true })
			.click();
		const dialog = page.getByRole("dialog", { name: "Delete “Pay rent”?" });
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByText("Its 3 subtasks are deleted with it.", { exact: true }),
		).toBeVisible();
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();

		await expect(panel).toHaveCount(0);
		await expect(
			page.getByRole("checkbox", { name: "Pay rent", exact: true }),
		).toHaveCount(0);
		const gone = await api(origin, `/tasks/${id}`, token, "GET");
		expect(gone.status).toBe(404);
	});
});

test("at 900 the panel is an overlay: Esc closes", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedPayRent(origin, token);
		await signIn(page, origin, token, NARROW);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		const overlay = page.locator("dialog[open]").filter({
			has: panelOf(page, "Pay rent"),
		});
		await expect(overlay).toBeVisible();

		await page.keyboard.press("Escape");

		await expect(page.locator("dialog[open]")).toHaveCount(0);
		await expect(panelOf(page, "Pay rent")).toHaveCount(0);
		await expect(todayHeading(page)).toBeVisible();
		await expect(titleButton(page, "Pay rent")).toBeVisible();
	});
});

test("at 390 a full screen with the date sheet and the Repeat and Priority and labels screens", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedPayRent(origin, token);
		await signIn(page, origin, token, PHONE);
		await expect(todayHeading(page)).toBeVisible();

		await titleButton(page, "Pay rent").click();
		await expect(todayHeading(page)).toBeHidden();
		const back = page.getByRole("button", { name: "Back", exact: true });
		await expect(back).toBeVisible();
		const detail = page.getByRole("region", { name: "Pay rent", exact: true });
		await expect(detail).toBeVisible();

		await detail.getByRole("button", { name: /^Due/ }).click();
		const dueSheet = page.getByRole("dialog", { name: "Due date" });
		await expect(dueSheet).toBeVisible();
		await expect(
			dueSheet.getByRole("button", { name: "Next month", exact: true }),
		).toBeVisible();

		await dueSheet.getByRole("button", { name: /^Repeat/ }).click();
		const repeatHeading = page.getByRole("heading", {
			level: 1,
			name: "Repeat",
			exact: true,
		});
		await expect(repeatHeading).toBeVisible();
		// The Repeat screen was opened from the Due sheet: its Back returns to the sheet.
		await page
			.locator("header")
			.filter({ has: repeatHeading })
			.getByRole("button", { name: "Back", exact: true })
			.click();
		await expect(repeatHeading).toHaveCount(0);
		await expect(dueSheet).toBeVisible();

		// Pick "Every day" and press Done: the sheet is shown again with the new rule.
		await dueSheet.getByRole("button", { name: /^Repeat/ }).click();
		await expect(repeatHeading).toBeVisible();
		await page.getByRole("radio", { name: /^Every day/ }).check();
		await page.getByRole("button", { name: "Done", exact: true }).click();
		await expect(repeatHeading).toHaveCount(0);
		await expect(dueSheet).toBeVisible();
		await expect(
			dueSheet.getByRole("button", { name: /^Repeat/ }),
		).toContainText("Every day");

		// "Set for …" saves the date and closes the sheet; the detail shows the rule.
		await dueSheet.getByRole("button", { name: /^Set for/ }).click();
		await expect(dueSheet).toHaveCount(0);
		await expect(detail.getByRole("button", { name: /^Due/ })).toContainText(
			"Every day",
		);

		await detail.getByRole("button", { name: /^Priority/ }).click();
		await expect(
			page.getByRole("heading", { name: "Priority and labels", exact: true }),
		).toBeVisible();
		// The screen's Back returns to the detail; the detail's Back goes to Today.
		await page
			.getByRole("button", { name: "Back", exact: true })
			.last()
			.click();
		await expect(
			page.getByRole("heading", { name: "Priority and labels", exact: true }),
		).toHaveCount(0);
		await expect(detail).toBeVisible();
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(todayHeading(page)).toBeVisible();
		await expect(detail).toHaveCount(0);
	});
});

test("REQ-010 AC-34 capability fixture ['connect','today','quick-add']", async ({
	page,
}) => {
	// The positive arm, on a full server: without it the guard below passes on any base.
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedPayRent(origin, token);
		await signIn(page, origin, token, DESKTOP);
		await expect(todayHeading(page)).toBeVisible();
		await expect(titleButton(page, "Pay rent")).toBeVisible();

		const completeRequest = page.waitForRequest(
			(request) =>
				request.method() === "POST" &&
				/^\/tasks\/[^/]+\/complete$/.test(new URL(request.url()).pathname),
		);
		await todayRow(page, "Pay rent")
			.getByRole("checkbox", { name: "Pay rent", exact: true })
			.click();
		expect((await completeRequest).postDataJSON()).toEqual({ date: TODAY });
	});

	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			// The limited server has no labels: only the plain fields are seeded.
			await createTask(origin, token, { title: "Pay rent", dueDate: TODAY });
			const requests = record(page);
			await signIn(page, origin, token, DESKTOP);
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

			const completed = completeResponse(page, "complete");
			await todayRow(page, "Pay rent")
				.getByRole("checkbox", { name: "Pay rent", exact: true })
				.click();
			await completed;

			await page.getByRole("button", { name: "Add task", exact: true }).click();
			const dialog = newTaskDialog(page);
			await expect(dialog).toBeVisible();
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
			await expect(dialog.getByText(HINT, { exact: true })).toBeVisible();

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
			await dialog
				.getByRole("button", { name: "Add task", exact: true })
				.click();
			expect((await created).status()).toBe(201);

			// The recorder saw the writes of the journey.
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
