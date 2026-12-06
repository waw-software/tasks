import { expect, type Locator, type Page, test } from "@playwright/test";
import { withSetupServer } from "./support/setup.ts";

const DESKTOP = { width: 1440, height: 900 } as const;
const NARROW = { width: 390, height: 844 } as const;
const M9_CAPABILITIES = [
	"connect",
	"today",
	"quick-add",
	"task-detail",
	"projects",
	"upcoming",
];
const IDLE_TEXT = "Type to search your tasks, or pick a condition.";
const NAME_TAKEN = "A filter with this name exists";
const LIMIT_TEXT = "A server holds at most 200 filters.";
const GONE_TEXT = "This filter no longer exists.";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 120_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
// The page's clock is pinned in each test, so the client's today is 2026-12-01 (a Tuesday).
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

/** Sets the viewport, pins the clock, opens the web client and submits the token on Connect. */
async function signIn(
	page: Page,
	origin: string,
	token: string,
	size: { width: number; height: number } = DESKTOP,
): Promise<void> {
	await page.setViewportSize(size);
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

/** A request with the Bearer token; returns the parsed JSON body, or undefined for an empty one. */
async function api<T = unknown>(
	origin: string,
	token: string,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
): Promise<T> {
	const headers: Record<string, string> = { authorization: `Bearer ${token}` };
	if (body !== undefined) headers["content-type"] = "application/json";
	const response = await fetch(`${origin}${path}`, {
		method,
		headers,
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	expect(response.ok, `${method} ${path} answered ${response.status}`).toBe(
		true,
	);
	const text = await response.text();
	return (text === "" ? undefined : JSON.parse(text)) as T;
}

async function seedProject(
	origin: string,
	token: string,
	project: { name: string; color?: string },
): Promise<string> {
	const created = await api<{ id: string }>(
		origin,
		token,
		"POST",
		"/projects",
		project,
	);
	return created.id;
}

async function seedTask(
	origin: string,
	token: string,
	task: Record<string, unknown>,
): Promise<string> {
	const created = await api<{ id: string }>(
		origin,
		token,
		"POST",
		"/tasks",
		task,
	);
	return created.id;
}

async function seedLabel(
	origin: string,
	token: string,
	name: string,
): Promise<string> {
	const created = await api<{ id: string }>(origin, token, "POST", "/labels", {
		name,
	});
	return created.id;
}

async function seedFilter(
	origin: string,
	token: string,
	name: string,
	conditions: Record<string, unknown>,
): Promise<string> {
	const created = await api<{ id: string }>(origin, token, "POST", "/filters", {
		name,
		conditions,
	});
	return created.id;
}

function sidebar(page: Page) {
	return page.getByRole("navigation", { name: "Sidebar" });
}

function mainTabs(page: Page) {
	return page
		.getByRole("navigation", { name: "Main", exact: true })
		.getByRole("button");
}

function todayHeading(page: Page) {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

/** A sidebar link by its counted name, for example "Home, 4 tasks". */
function sidebarLink(page: Page, name: string) {
	return sidebar(page).getByRole("link", { name, exact: true });
}

/** The labels of the sidebar's links, in order: the counted name or the text. */
function sidebarLinks(page: Page): Locator {
	return sidebar(page).locator("a.waw-sidebar-link");
}

function searchField(page: Page): Locator {
	return page.getByRole("searchbox", { name: "Search tasks", exact: true });
}

function checkbox(page: Page, title: string): Locator {
	return page.getByRole("checkbox", { name: title, exact: true });
}

/** The row of a task in any list, found through its checkbox. */
function rowOf(page: Page, title: string): Locator {
	return page
		.locator('[data-part="row"]')
		.filter({ has: checkbox(page, title) });
}

function chip(page: Page, name: string): Locator {
	return page.getByRole("button", { name, exact: true });
}

function nameField(page: Page): Locator {
	return page.getByLabel("Name", { exact: true });
}

function filterHeading(page: Page, name: string): Locator {
	return page.getByRole("heading", { level: 2, name, exact: true });
}

async function openSearchFromSidebar(page: Page): Promise<void> {
	await sidebar(page)
		.getByRole("link", { name: "Search", exact: true })
		.click();
	await expect(searchField(page)).toBeVisible();
}

/** Types a search text and waits for the answer of the one request it sends. */
async function searchFor(page: Page, text: string): Promise<void> {
	const answered = page.waitForResponse(
		(response) =>
			response.request().method() === "POST" &&
			new URL(response.url()).pathname === "/search",
	);
	await searchField(page).fill(text);
	await answered;
}

function hash(page: Page): string {
	return new URL(page.url()).hash;
}

test("REQ-004 AC-19 text matching on a real server", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedTask(origin, token, { title: "Pay rent" });
		await seedTask(origin, token, { title: "Renew the rental insurance" });
		await seedTask(origin, token, {
			title: "Call the bank",
			description: "about the rent",
		});
		const errands = await seedTask(origin, token, { title: "Errands" });
		await seedTask(origin, token, { title: "Rent a van", parentId: errands });
		const garage = await seedTask(origin, token, { title: "Garage" });
		const bike = await seedTask(origin, token, {
			title: "rent bike",
			parentId: garage,
		});
		await api(origin, token, "DELETE", `/tasks/${bike}`);
		await seedTask(origin, token, { title: "Café visit" });
		await seedTask(origin, token, { title: "Flat 50%" });
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await openSearchFromSidebar(page);

		const rows = page.getByRole("checkbox");
		const rentFour = async () => {
			await expect(rows).toHaveCount(4);
			for (const title of [
				"Pay rent",
				"Renew the rental insurance",
				"Call the bank",
				"Errands",
			]) {
				await expect(checkbox(page, title)).toBeVisible();
			}
			// Never a subtask row, never a deleted one, never Garage.
			for (const title of ["Rent a van", "rent bike", "Garage"]) {
				await expect(checkbox(page, title)).toHaveCount(0);
			}
		};

		await searchFor(page, "rent");
		await rentFour();

		await searchFor(page, "RENT");
		await rentFour();

		await searchFor(page, " rent ");
		await rentFour();

		await searchFor(page, "cafe");
		await expect(rows).toHaveCount(1);
		await expect(checkbox(page, "Café visit")).toBeVisible();

		await searchFor(page, "rent pay");
		await expect(rows).toHaveCount(1);
		await expect(checkbox(page, "Pay rent")).toBeVisible();

		await searchFor(page, "50%");
		await expect(rows).toHaveCount(1);
		await expect(checkbox(page, "Flat 50%")).toBeVisible();

		await searchFor(page, "5_");
		await expect(rows).toHaveCount(0);
		await expect(
			page.getByText("No tasks match.", { exact: true }),
		).toBeVisible();

		await searchFor(page, "r");
		await expect(rows).toHaveCount(5);
		for (const title of [
			"Pay rent",
			"Renew the rental insurance",
			"Call the bank",
			"Errands",
			"Garage",
		]) {
			await expect(checkbox(page, title)).toBeVisible();
		}
		await expect(checkbox(page, "Café visit")).toHaveCount(0);
		await expect(checkbox(page, "Flat 50%")).toHaveCount(0);
	});
});

test("AC-19 chip pickers: a sheet at 390 and a popover at 1440", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, { name: "Home" });
		await seedLabel(origin, token, "money");
		await seedTask(origin, token, {
			title: "Alpha task",
			projectId: home,
			priority: 1,
			labels: ["money"],
			dueDate: "2026-12-01",
		});
		await seedTask(origin, token, { title: "Beta task", priority: 2 });
		await seedTask(origin, token, { title: "Gamma task", priority: 3 });
		await seedTask(origin, token, {
			title: "Delta task",
			projectId: home,
			priority: 4,
		});
		await signIn(page, origin, token, NARROW);
		await expect(todayHeading(page)).toBeVisible();
		await mainTabs(page).filter({ hasText: "Search" }).click();
		await expect(searchField(page)).toBeVisible();

		// 390: a sheet, with Any first.
		await chip(page, "Project").click();
		const sheet = page.getByRole("dialog");
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole("radio").first()).toBeChecked();
		await expect(sheet.locator("label").first()).toHaveText("Any");
		await sheet.getByText("Home", { exact: true }).click();
		await expect(chip(page, "Project: Home")).toBeVisible();
		await expect(checkbox(page, "Alpha task")).toBeVisible();
		await expect(checkbox(page, "Delta task")).toBeVisible();
		await expect(checkbox(page, "Beta task")).toHaveCount(0);

		// The chosen value is ticked on reopening; Any clears the chip.
		await chip(page, "Project: Home").click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await expect(
			page
				.getByRole("dialog")
				.getByRole("radio", { name: "Home", exact: true }),
		).toBeChecked();
		await page.getByRole("dialog").getByText("Any", { exact: true }).click();
		await expect(chip(page, "Project")).toBeVisible();
		await expect(page.getByRole("dialog")).toHaveCount(0);

		// 1440: a popover named after the chip.
		await page.setViewportSize(DESKTOP);
		await expect(sidebar(page)).toBeVisible();
		await openSearchFromSidebar(page);
		await chip(page, "Project").click();
		const popover = page.getByRole("dialog", { name: "Project", exact: true });
		await expect(popover).toBeVisible();
		expect(await popover.getAttribute("aria-modal")).not.toBe("true");
		await expect(popover.getByRole("radio").first()).toBeChecked();
		await expect(popover.locator("label").first()).toHaveText("Any");
		await popover.getByText("Home", { exact: true }).click();
		await expect(chip(page, "Project: Home")).toBeVisible();
		await expect(popover).toHaveCount(0);
		await chip(page, "Project: Home").click();
		await expect(
			page
				.getByRole("dialog", { name: "Project", exact: true })
				.getByRole("radio", { name: "Home", exact: true }),
		).toBeChecked();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);

		// Priority P1 or P2 narrows within Home to Alpha only (AND).
		await chip(page, "Priority").click();
		await page
			.getByRole("dialog", { name: "Priority", exact: true })
			.getByText("Priority 1 or 2", { exact: true })
			.click();
		await expect(chip(page, "Priority: P1 or P2")).toBeVisible();
		await expect(checkbox(page, "Alpha task")).toBeVisible();
		await expect(page.getByRole("checkbox")).toHaveCount(1);

		// Any clears Project and Priority.
		await chip(page, "Project: Home").click();
		await page
			.getByRole("dialog", { name: "Project", exact: true })
			.getByText("Any", { exact: true })
			.click();
		await expect(chip(page, "Project")).toBeVisible();
		await expect(checkbox(page, "Beta task")).toBeVisible();
		await expect(checkbox(page, "Gamma task")).toHaveCount(0);
		await chip(page, "Priority: P1 or P2").click();
		await page
			.getByRole("dialog", { name: "Priority", exact: true })
			.getByText("Any", { exact: true })
			.click();
		await expect(chip(page, "Priority")).toBeVisible();
		// Nothing is set any more: Search is idle.
		await expect(page.getByText(IDLE_TEXT, { exact: true })).toBeVisible();
		await expect(page.getByRole("checkbox")).toHaveCount(0);

		// Label @money.
		await chip(page, "Label").click();
		await page
			.getByRole("dialog", { name: "Label", exact: true })
			.getByText("@money", { exact: true })
			.click();
		await expect(chip(page, "Label: @money")).toBeVisible();
		await expect(checkbox(page, "Alpha task")).toBeVisible();
		await expect(page.getByRole("checkbox")).toHaveCount(1);
		await chip(page, "Label: @money").click();
		await page
			.getByRole("dialog", { name: "Label", exact: true })
			.getByText("Any", { exact: true })
			.click();
		await expect(page.getByText(IDLE_TEXT, { exact: true })).toBeVisible();
		await expect(page.getByRole("checkbox")).toHaveCount(0);

		// Due Today.
		await chip(page, "Date").click();
		await page
			.getByRole("dialog", { name: "Date", exact: true })
			.getByText("Today", { exact: true })
			.click();
		await expect(chip(page, "Date: Today")).toBeVisible();
		await expect(checkbox(page, "Alpha task")).toBeVisible();
		await expect(page.getByRole("checkbox")).toHaveCount(1);
	});
});

test("REQ-004 Search states", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedTask(origin, token, { title: "Pay rent" });
		await seedTask(origin, token, { title: "Renew the rental insurance" });
		await seedTask(origin, token, { title: "Call the bank" });
		const searchPosts: number[] = [];
		page.on("response", (response) => {
			if (
				response.request().method() === "POST" &&
				new URL(response.url()).pathname === "/search"
			) {
				searchPosts.push(response.status());
			}
		});
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await openSearchFromSidebar(page);

		// Nothing set: the idle line and no request.
		await expect(page.getByText(IDLE_TEXT, { exact: true })).toBeVisible();
		expect(searchPosts).toEqual([]);

		// Typing at 50 ms a key sends one request, after the last key.
		await searchField(page).click();
		await page.keyboard.type("rent", { delay: 50 });
		await expect(checkbox(page, "Pay rent")).toBeVisible();
		await expect(checkbox(page, "Renew the rental insurance")).toBeVisible();
		await expect(checkbox(page, "Call the bank")).toHaveCount(0);
		expect(searchPosts).toEqual([200]);

		// No match: the line and the card with Save as filter.
		await searchField(page).fill("zzzz");
		await expect(
			page.getByText("No tasks match.", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Save as filter", exact: true }),
		).toBeVisible();

		// Checking a row strikes it through in place.
		await searchField(page).fill("rent");
		const payRent = checkbox(page, "Pay rent");
		await expect(payRent).toBeVisible();
		await expect(
			rowOf(page, "Pay rent").getByRole("button", {
				name: "Pay rent",
				exact: true,
			}),
		).toHaveCSS("text-decoration-line", "none");
		await payRent.check();
		await expect(payRent).toBeChecked();
		await expect(
			rowOf(page, "Pay rent").getByRole("button", {
				name: "Pay rent",
				exact: true,
			}),
		).toHaveCSS("text-decoration-line", "line-through");
	});
});

test("REQ-006 AC-26 save as filter at 1440", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedTask(origin, token, { title: "Pay rent" });
		await seedTask(origin, token, { title: "Renew the rental insurance" });
		await seedTask(origin, token, { title: "Call the bank", priority: 1 });
		await seedFilter(origin, token, "Banking", { text: "bank" });
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await openSearchFromSidebar(page);
		await searchFor(page, "rent");
		await expect(checkbox(page, "Pay rent")).toBeVisible();

		await page
			.getByRole("button", { name: "Save as filter", exact: true })
			.click();
		const panelTitle = page.getByRole("heading", {
			level: 1,
			name: "Save as filter",
			exact: true,
		});
		await expect(panelTitle).toBeVisible();
		await expect(nameField(page)).toHaveValue("rent");
		await expect(page.getByLabel("Text has", { exact: true })).toHaveValue(
			"rent",
		);
		await expect(
			page.getByText("Matches 2 open tasks now.", { exact: true }),
		).toBeVisible();
		// The bot note shows only on a server with mcp: this one has none.
		await expect(page.getByText(/Bots see saved filters too/)).toHaveCount(0);

		// The count follows a condition change.
		await page.getByLabel("Text has", { exact: true }).fill("rental");
		await expect(
			page.getByText("Matches 1 open task now.", { exact: true }),
		).toBeVisible();
		await page.getByLabel("Text has", { exact: true }).fill("rent");
		await expect(
			page.getByText("Matches 2 open tasks now.", { exact: true }),
		).toBeVisible();

		// Save is disabled with an empty name.
		const save = page.getByRole("button", { name: "Save filter", exact: true });
		await expect(save).toBeEnabled();
		await nameField(page).fill("");
		await expect(save).toBeDisabled();

		// A duplicate name, ignoring case.
		await nameField(page).fill("BANKING");
		await save.click();
		await expect(page.getByText(NAME_TAKEN, { exact: true })).toBeVisible();
		await expect(panelTitle).toBeVisible();

		// Saving opens the filter view and lists it with its count.
		await nameField(page).fill("rent");
		await save.click();
		await expect(filterHeading(page, "rent")).toBeVisible();
		expect(hash(page)).toMatch(/^#\/filter\/.+/);
		await expect(page.getByText("2 tasks", { exact: true })).toBeVisible();
		await expect(sidebarLink(page, "rent, 2 tasks")).toBeVisible();
		await expect(sidebarLink(page, "Banking, 1 task")).toBeVisible();
		await expect(panelTitle).toHaveCount(0);
		await expect(page.getByText(/Bots see saved filters too/)).toHaveCount(0);
	});
});

test("REQ-006 AC-26 the 201st filter is refused", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedTask(origin, token, { title: "Pay rent" });
		for (let n = 1; n <= 200; n += 1) {
			await seedFilter(origin, token, `Filter ${n}`, { priority: "p1" });
		}
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await openSearchFromSidebar(page);
		await searchFor(page, "rent");
		await expect(checkbox(page, "Pay rent")).toBeVisible();

		await page
			.getByRole("button", { name: "Save as filter", exact: true })
			.click();
		await expect(nameField(page)).toHaveValue("rent");
		await page
			.getByRole("button", { name: "Save filter", exact: true })
			.click();

		await expect(page.getByText(LIMIT_TEXT, { exact: true })).toBeVisible();
		await expect(
			page.getByRole("heading", {
				level: 1,
				name: "Save as filter",
				exact: true,
			}),
		).toBeVisible();
		expect(hash(page)).toBe("#/search");
	});
});

test("REQ-004 filter view and Edit filter", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, { name: "Home" });
		await seedTask(origin, token, { title: "Pay rent", projectId: home });
		await seedTask(origin, token, { title: "Renew the rental insurance" });
		const done = await seedTask(origin, token, { title: "Old rent" });
		await api(origin, token, "POST", `/tasks/${done}/complete`);
		await seedTask(origin, token, { title: "Call the bank" });
		const rentId = await seedFilter(origin, token, "Rent", { text: "rent" });
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(sidebarLink(page, "Rent, 2 tasks")).toBeVisible();

		// 1440: the view.
		await sidebarLink(page, "Rent, 2 tasks").click();
		await expect(filterHeading(page, "Rent")).toBeVisible();
		expect(hash(page)).toBe(`#/filter/${rentId}`);
		await expect(page.getByText("2 tasks", { exact: true })).toBeVisible();
		await expect(checkbox(page, "Pay rent")).toBeVisible();
		await expect(checkbox(page, "Renew the rental insurance")).toBeVisible();
		await expect(checkbox(page, "Old rent")).toHaveCount(0);
		await page
			.getByRole("button", { name: "1 completed · Show", exact: true })
			.click();
		await expect(checkbox(page, "Old rent")).toBeVisible();

		// Checking keeps the row, struck through, until a reload.
		await checkbox(page, "Pay rent").check();
		await expect(checkbox(page, "Pay rent")).toBeChecked();
		await expect(
			rowOf(page, "Pay rent").getByRole("button", {
				name: "Pay rent",
				exact: true,
			}),
		).toHaveCSS("text-decoration-line", "line-through");
		await expect(sidebarLink(page, "Rent, 1 task")).toBeVisible();

		// The pencil opens the panel; a rename and a condition change re-read the view.
		await page
			.getByRole("button", { name: "Edit filter", exact: true })
			.click();
		await expect(
			page.getByRole("heading", { level: 1, name: "Edit filter", exact: true }),
		).toBeVisible();
		await expect(nameField(page)).toHaveValue("Rent");
		await nameField(page).fill("Rental");
		await page.getByLabel("Text has", { exact: true }).fill("bank");
		await page
			.getByRole("button", { name: "Save filter", exact: true })
			.click();
		await expect(filterHeading(page, "Rental")).toBeVisible();
		await expect(checkbox(page, "Call the bank")).toBeVisible();
		await expect(checkbox(page, "Renew the rental insurance")).toHaveCount(0);
		await expect(page.getByText("1 task", { exact: true })).toBeVisible();
		await expect(sidebarLink(page, "Rental, 1 task")).toBeVisible();
		await expect(sidebarLink(page, "Rent, 1 task")).toHaveCount(0);

		// Quick add from the view lands in Inbox.
		await page.getByRole("button", { name: "Add task", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "New task" });
		await expect(dialog).toBeVisible();
		await dialog
			.getByRole("textbox", { name: "New task", exact: true })
			.pressSequentially("Buy stamps");
		await dialog.getByRole("button", { name: "Add task", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect
			.poll(async () => {
				const list = await api<{ tasks: { title: string }[] }>(
					origin,
					token,
					"GET",
					"/inbox",
				);
				return list.tasks.map((task) => task.title);
			})
			.toContain("Buy stamps");

		// An unknown id.
		await page.evaluate((value) => {
			window.location.hash = value;
		}, "#/filter/00000000-0000-4000-8000-000000000001");
		await expect(page.getByText(GONE_TEXT, { exact: true })).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Edit filter", exact: true }),
		).toHaveCount(0);

		// 390: the view, and Edit filter as a full screen.
		await page.setViewportSize(NARROW);
		await page.evaluate((value) => {
			window.location.hash = value;
		}, `#/filter/${rentId}`);
		await expect(filterHeading(page, "Rental")).toBeVisible();
		await expect(page.getByText("1 task", { exact: true })).toBeVisible();
		await expect(checkbox(page, "Call the bank")).toBeVisible();
		await page
			.getByRole("button", { name: "Edit filter", exact: true })
			.click();
		await expect(
			page.getByRole("heading", { level: 1, name: "Edit filter", exact: true }),
		).toBeVisible();
		await expect(nameField(page)).toHaveValue("Rental");
		await nameField(page).fill("Rent again");
		await page.getByLabel("Text has", { exact: true }).fill("rent");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(filterHeading(page, "Rent again")).toBeVisible();
		await expect(page.getByText("1 task", { exact: true })).toBeVisible();
		await expect(checkbox(page, "Renew the rental insurance")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "2 completed · Show", exact: true }),
		).toBeVisible();
		await page.setViewportSize(DESKTOP);
		await expect(sidebarLink(page, "Rent again, 1 task")).toBeVisible();
	});
});

test("REQ-004 renamed, archived and deleted targets", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, { name: "Home" });
		await seedLabel(origin, token, "money");
		await seedTask(origin, token, {
			title: "Pay rent",
			projectId: home,
			labels: ["money"],
		});
		await seedTask(origin, token, { title: "Water plants", projectId: home });
		const inHome = await seedFilter(origin, token, "In Home", {
			project: home,
		});
		const moneyFilter = await seedFilter(origin, token, "Money", {
			label: (
				await api<{ labels: { id: string; name: string }[] }>(
					origin,
					token,
					"GET",
					"/labels",
				)
			).labels.find((label) => label.name === "money")?.id,
		});
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(sidebarLink(page, "In Home, 2 tasks")).toBeVisible();
		await expect(sidebarLink(page, "Money, 1 task")).toBeVisible();

		// Renaming Home renames the chip.
		await sidebarLink(page, "Home, 2 tasks").click();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await nameField(page).fill("House");
		await page
			.getByRole("button", { name: "Save changes", exact: true })
			.click();
		await expect(sidebarLink(page, "House, 2 tasks")).toBeVisible();
		await openSearchFromSidebar(page);
		await chip(page, "Project").click();
		await page
			.getByRole("dialog", { name: "Project", exact: true })
			.getByText("House", { exact: true })
			.click();
		await expect(chip(page, "Project: House")).toBeVisible();

		// Archiving it makes the filter match 0 and the editor name it; unarchiving restores.
		await sidebarLink(page, "House, 2 tasks").click();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		await expect(sidebarLink(page, "In Home, 0 tasks")).toBeVisible();
		await sidebarLink(page, "In Home, 0 tasks").click();
		await expect(filterHeading(page, "In Home")).toBeVisible();
		await expect(page.getByText("0 tasks", { exact: true })).toBeVisible();
		await page
			.getByRole("button", { name: "Edit filter", exact: true })
			.click();
		await expect(page.getByLabel("Project is", { exact: true })).toContainText(
			"Archived project",
		);
		await page
			.getByRole("button", { name: "Close panel", exact: true })
			.click();
		await sidebar(page)
			.getByRole("button", { name: "Archived (1)", exact: true })
			.click();
		await sidebar(page)
			.getByRole("link", { name: /^House/ })
			.click();
		await page.getByRole("button", { name: "Unarchive", exact: true }).click();
		await expect(sidebarLink(page, "In Home, 2 tasks")).toBeVisible();

		// Deleting the project through the UI: 0 tasks and "Deleted project".
		await sidebarLink(page, "House, 2 tasks").click();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Delete project", exact: true })
			.click();
		await page
			.getByRole("dialog", { name: /^Delete “House”\?/ })
			.getByRole("button", { name: "Delete", exact: true })
			.click();
		await expect(todayHeading(page)).toBeVisible();
		await expect(sidebarLink(page, "In Home, 0 tasks")).toBeVisible();
		await sidebarLink(page, "In Home, 0 tasks").click();
		await expect(filterHeading(page, "In Home")).toBeVisible();
		expect(hash(page)).toBe(`#/filter/${inHome}`);
		await expect(page.getByText("0 tasks", { exact: true })).toBeVisible();
		await page
			.getByRole("button", { name: "Edit filter", exact: true })
			.click();
		await expect(page.getByLabel("Project is", { exact: true })).toContainText(
			"Deleted project",
		);
		await page
			.getByRole("button", { name: "Close panel", exact: true })
			.click();

		// Deleting the label shows "Deleted label" and matches 0.
		await sidebar(page)
			.getByRole("button", { name: "@money", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Delete label", exact: true })
			.click();
		await page
			.getByRole("dialog", { name: /^Delete @money\?/ })
			.getByRole("button", { name: "Delete", exact: true })
			.click();
		await expect(
			sidebar(page).getByRole("button", { name: "@money", exact: true }),
		).toHaveCount(0);
		await expect(sidebarLink(page, "Money, 0 tasks")).toBeVisible();
		await sidebarLink(page, "Money, 0 tasks").click();
		await expect(filterHeading(page, "Money")).toBeVisible();
		expect(hash(page)).toBe(`#/filter/${moneyFilter}`);
		await expect(page.getByText("0 tasks", { exact: true })).toBeVisible();
		await page
			.getByRole("button", { name: "Edit filter", exact: true })
			.click();
		await expect(page.getByLabel("Label is", { exact: true })).toContainText(
			"Deleted label",
		);
	});
});

test("AC-20 navigation", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, { name: "Home" });
		await seedLabel(origin, token, "money");
		await seedTask(origin, token, {
			title: "Pay rent",
			projectId: home,
			dueDate: "2026-12-01",
			labels: ["money"],
		});
		await seedTask(origin, token, {
			title: "Call the bank",
			dueDate: "2026-12-01",
		});
		const rentId = await seedFilter(origin, token, "Rent", { text: "rent" });
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		// The sidebar: Inbox, Today, Upcoming, Search, the project, then the Filters group.
		await expect
			.poll(() =>
				sidebarLinks(page).evaluateAll((els) =>
					els.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()),
				),
			)
			.toEqual([
				"Inbox, 1 task",
				"Today, 2 tasks",
				"Upcoming",
				"Search",
				"Home, 1 task",
				"Rent, 1 task",
			]);
		await expect(
			sidebar(page).getByText("Filters", { exact: true }),
		).toBeVisible();

		// Counts refresh after a completion made on Today.
		// click, not check: on Today the completed row leaves the list.
		await checkbox(page, "Pay rent").click();
		await expect(sidebarLink(page, "Rent, 0 tasks")).toBeVisible();

		// #/search and #/filter/<id> survive a reload.
		await openSearchFromSidebar(page);
		await page.reload();
		expect(hash(page)).toBe("#/search");
		await expect(searchField(page)).toBeVisible();
		await sidebarLink(page, "Rent, 0 tasks").click();
		await expect(filterHeading(page, "Rent")).toBeVisible();
		await page.reload();
		expect(hash(page)).toBe(`#/filter/${rentId}`);
		await expect(filterHeading(page, "Rent")).toBeVisible();

		// Enter in the Today header field opens Search with that text.
		await sidebarLink(page, "Today, 1 task").click();
		await expect(todayHeading(page)).toBeVisible();
		await searchField(page).fill("bank");
		await searchField(page).press("Enter");
		await expect.poll(() => hash(page)).toBe("#/search");
		await expect(searchField(page)).toHaveValue("bank");
		await expect(checkbox(page, "Call the bank")).toBeVisible();

		// "/" focuses Search outside a field and types "/" inside one.
		await sidebarLink(page, "Inbox, 1 task").click();
		await expect(
			page.getByRole("heading", { level: 2, name: "Inbox", exact: true }),
		).toBeVisible();
		await page.locator("body").press("/");
		await expect.poll(() => hash(page)).toBe("#/search");
		await expect(searchField(page)).toBeFocused();
		await searchField(page).fill("");
		await page.keyboard.type("a/b");
		await expect(searchField(page)).toHaveValue("a/b");
		expect(hash(page)).toBe("#/search");
		await sidebarLink(page, "Today, 1 task").click();
		await expect(todayHeading(page)).toBeVisible();
		await page.locator("body").press("/");
		await expect(searchField(page)).toBeFocused();
		expect(hash(page)).not.toBe("#/search");

		// Edit label "Show tasks" opens Search with the label chip.
		await sidebar(page)
			.getByRole("button", { name: "@money", exact: true })
			.click();
		await page.getByRole("button", { name: "Show tasks", exact: true }).click();
		await expect.poll(() => hash(page)).toBe("#/search");
		await expect(chip(page, "Label: @money")).toBeVisible();
		await expect(
			page.getByRole("heading", { level: 1, name: "Edit label", exact: true }),
		).toHaveCount(0);
	});
});

test("REQ-010 AC-34 an M9 server: no Search and filters", async ({ page }) => {
	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			await seedLabel(origin, token, "money");
			await seedTask(origin, token, {
				title: "Pay rent",
				dueDate: "2026-12-01",
			});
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
			await expect(
				page.getByText("Search and filters", { exact: true }),
			).toBeVisible();
			await page
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expect(todayHeading(page)).toBeVisible();

			await expect(
				sidebar(page).getByRole("link", { name: "Search", exact: true }),
			).toHaveCount(0);
			await expect(
				sidebar(page).getByText("Filters", { exact: true }),
			).toHaveCount(0);
			await expect(searchField(page)).toHaveCount(0);

			// "/" does nothing.
			await page.locator("body").press("/");
			await expect(todayHeading(page)).toBeVisible();
			expect(hash(page)).not.toContain("search");

			// Edit label has no "Show tasks".
			await sidebar(page)
				.getByRole("button", { name: "@money", exact: true })
				.click();
			await expect(
				page.getByRole("heading", {
					level: 1,
					name: "Edit label",
					exact: true,
				}),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Show tasks", exact: true }),
			).toHaveCount(0);
			await page
				.getByRole("button", { name: "Close panel", exact: true })
				.click();

			await page.setViewportSize(NARROW);
			await expect(mainTabs(page).filter({ hasText: "Search" })).toHaveCount(0);
			await page.setViewportSize(DESKTOP);

			await page.evaluate(() => {
				window.location.hash = "#/search";
			});
			await expect(todayHeading(page)).toBeVisible();

			expect(
				paths.filter(
					(p) => p.startsWith("/search") || p.startsWith("/filters"),
				),
			).toEqual([]);
		},
		{ capabilities: M9_CAPABILITIES },
	);
});
