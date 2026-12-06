import { expect, type Locator, type Page, test } from "@playwright/test";
import { Client } from "pg";
import { withSetupServer } from "./support/setup.ts";

const SENTENCE = "Pay rent every 1st at 9:00 p1 #Home @money";
const HINT_WITH_PROJECTS =
	"Type it the way you say it: dates, p1 to p4, #project, @label.";
const PROJECT_GONE =
	"Couldn't add the task. The project is no longer available.";

const DESKTOP = { width: 1440, height: 900 } as const;
const NARROW = { width: 390, height: 844 } as const;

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

/** Creates a project as the owner and returns its id. */
async function seedProject(
	origin: string,
	token: string,
	project: {
		name: string;
		color?: string;
		pinned?: boolean;
		parentId?: string;
	},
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

/** Creates a section of a project and returns its id. */
async function seedSection(
	origin: string,
	token: string,
	projectId: string,
	name: string,
): Promise<string> {
	const created = await api<{ id: string }>(
		origin,
		token,
		"POST",
		"/sections",
		{ projectId, name },
	);
	return created.id;
}

/** Creates a task as the owner and returns its id. */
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

/** Creates a label as the owner; the server gives it the next hue. */
async function seedLabel(
	origin: string,
	token: string,
	name: string,
): Promise<void> {
	await api(origin, token, "POST", "/labels", { name });
}

type TaskPlace = {
	project: { id: string } | null;
	sectionId: string | null;
};

async function placeOf(
	origin: string,
	token: string,
	id: string,
): Promise<TaskPlace> {
	return api<TaskPlace>(origin, token, "GET", `/tasks/${id}`);
}

function todayHeading(page: Page) {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function sidebar(page: Page) {
	return page.getByRole("navigation", { name: "Sidebar" });
}

/** A sidebar link by its counted name, for example "Home, 4 tasks". */
function sidebarLink(page: Page, name: string) {
	return sidebar(page).getByRole("link", { name, exact: true });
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

function quickAddField(page: Page) {
	return newTaskDialog(page).getByRole("textbox", {
		name: "New task",
		exact: true,
	});
}

/** The chips of the "Understood as" list, in order. */
function chipList(page: Page) {
	return newTaskDialog(page).getByRole("list", { name: "Understood as" });
}

/** The highlighted spans of the mirror behind the field (aria-hidden: found by attribute). */
function mirrorSpans(page: Page, kind: string) {
	return newTaskDialog(page).locator(
		`[data-part="mirror"] [data-kind="${kind}"]`,
	);
}

function createRequest(page: Page) {
	return page.waitForRequest(
		(request) =>
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/tasks",
	);
}

/** Opens quick add with the shell's "Add task" button, on the view the page shows. */
async function openQuickAdd(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Add task", exact: true }).click();
	await expect(newTaskDialog(page)).toBeVisible();
	await expect(quickAddField(page)).toBeFocused();
}

/** The row of a task in any list, found through its checkbox. */
function rowOf(page: Page, title: string): Locator {
	return page
		.locator('[data-part="row"]')
		.filter({ has: page.getByRole("checkbox", { name: title, exact: true }) });
}

/** The group headers of a project view, in order, as "<name> <count>". */
function groupHeaders(page: Page): Locator {
	return page.locator("section[data-group] h2");
}

function projectHeading(page: Page, name: string) {
	return page.getByRole("heading", { level: 2, name, exact: true });
}

/** A sidebar link by the name its counted label starts with, whatever the count is. */
function navLink(page: Page, name: string): Locator {
	return sidebar(page).locator(`a[aria-label^="${name},"]`);
}

/** Runs one statement on its own connection; seeds only, never the behaviour under test. */
async function sql(
	databaseUrl: string,
	text: string,
	params: unknown[] = [],
): Promise<void> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		await client.query(text, params);
	} finally {
		await client.end();
	}
}

/** The HTTP status of a GET as the owner. */
async function statusOf(
	origin: string,
	token: string,
	path: string,
): Promise<number> {
	const response = await fetch(`${origin}${path}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	return response.status;
}

/** The task's own open button inside its list row. */
function openButton(page: Page, title: string): Locator {
	return rowOf(page, title).getByRole("button", { name: title, exact: true });
}

/** The panel's Name field (project and label panels). */
function nameField(page: Page): Locator {
	return page.getByLabel("Name", { exact: true });
}

test("REQ-002 AC-06 a task added from Today without a project is in Inbox: sidebar Inbox 1, header 1 to sort", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(sidebarLink(page, "Inbox, 0 tasks")).toBeVisible();

		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy milk");
		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toEqual({ title: "Buy milk" });
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(sidebarLink(page, "Inbox, 1 task")).toBeVisible();
		await sidebarLink(page, "Inbox, 1 task").click();
		await expect(
			page.getByRole("heading", { level: 2, name: "Inbox", exact: true }),
		).toBeVisible();
		await expect(page.getByText("1 to sort", { exact: true })).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Buy milk", exact: true }),
		).toBeVisible();
	});
});

test("REQ-002 AC-07 Home shows Bills 2, Repairs 1, No section 1 last; Add section adds Errands; rename and delete a section", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const bills = await seedSection(origin, token, home, "Bills");
		const repairs = await seedSection(origin, token, home, "Repairs");
		await seedTask(origin, token, {
			title: "Rent",
			projectId: home,
			sectionId: bills,
		});
		await seedTask(origin, token, {
			title: "Power",
			projectId: home,
			sectionId: bills,
		});
		await seedTask(origin, token, {
			title: "Roof",
			projectId: home,
			sectionId: repairs,
		});
		await seedTask(origin, token, { title: "Garden", projectId: home });
		await signIn(page, origin, token);

		await sidebarLink(page, "Home, 4 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(groupHeaders(page)).toHaveText([
			"Bills 2",
			"Repairs 1",
			"No section 1",
		]);

		await page
			.getByRole("button", { name: "Add section", exact: true })
			.click();
		await page.getByLabel("Section name", { exact: true }).fill("Errands");
		await page.getByLabel("Section name", { exact: true }).press("Enter");
		await expect(groupHeaders(page)).toHaveText([
			"Bills 2",
			"Repairs 1",
			"Errands 0",
			"No section 1",
		]);

		await page
			.getByRole("button", {
				name: "Section actions for Repairs",
				exact: true,
			})
			.click();
		await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
		await page.getByLabel("Section name", { exact: true }).fill("Fixes");
		await page.getByRole("button", { name: "Rename", exact: true }).click();
		await expect(groupHeaders(page)).toHaveText([
			"Bills 2",
			"Fixes 1",
			"Errands 0",
			"No section 1",
		]);

		await page
			.getByRole("button", { name: "Section actions for Bills", exact: true })
			.click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		const confirm = page.getByRole("dialog", {
			name: "Delete section “Bills”? Its 2 tasks will be deleted.",
			exact: true,
		});
		await expect(confirm).toBeVisible();
		await confirm.getByRole("button", { name: "Delete", exact: true }).click();

		await expect(confirm).toHaveCount(0);
		await expect(groupHeaders(page)).toHaveText([
			"Fixes 1",
			"Errands 0",
			"No section 1",
		]);
		await expect(
			page.getByRole("checkbox", { name: "Rent", exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("checkbox", { name: "Power", exact: true }),
		).toHaveCount(0);
		await expect(sidebarLink(page, "Home, 2 tasks")).toBeVisible();
	});
});

test("REQ-002 AC-07 a project without sections shows a plain list without No section", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await seedTask(origin, token, { title: "Rent", projectId: home });
		await seedTask(origin, token, { title: "Garden", projectId: home });
		await signIn(page, origin, token);

		await sidebarLink(page, "Home, 2 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Rent", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Garden", exact: true }),
		).toBeVisible();
		await expect(groupHeaders(page)).toHaveCount(0);
		await expect(page.getByText("No section", { exact: true })).toHaveCount(0);
	});
});

test("REQ-002 AC-12 Move an Inbox task with two subtasks to Home / Bills: Inbox 3→2, Home 5→6; the breadcrumb moves it back to Inbox", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const bills = await seedSection(origin, token, home, "Bills");
		for (const title of ["Home 1", "Home 2", "Home 3", "Home 4", "Home 5"]) {
			await seedTask(origin, token, { title, projectId: home });
		}
		const parent = await seedTask(origin, token, { title: "Pack boxes" });
		const tape = await seedTask(origin, token, {
			title: "Tape boxes",
			parentId: parent,
		});
		const label = await seedTask(origin, token, {
			title: "Label boxes",
			parentId: parent,
		});
		await seedTask(origin, token, { title: "Call bank" });
		await seedTask(origin, token, { title: "Buy stamps" });
		await signIn(page, origin, token);

		await expect(sidebarLink(page, "Inbox, 3 tasks")).toBeVisible();
		await expect(sidebarLink(page, "Home, 5 tasks")).toBeVisible();
		await sidebarLink(page, "Inbox, 3 tasks").click();
		const inboxRow = page.locator('[data-part="inbox-rows"] > div').filter({
			has: page.getByRole("checkbox", { name: "Pack boxes", exact: true }),
		});
		await expect(inboxRow).toBeVisible();
		await inboxRow.getByRole("button", { name: "Move", exact: true }).click();

		const picker = page.getByRole("dialog", { name: "Move to", exact: true });
		await expect(picker).toBeVisible();
		await expect(
			picker.getByRole("button", { name: "Home", exact: true }),
		).toBeVisible();
		await picker.getByRole("button", { name: "Bills", exact: true }).click();

		await expect(sidebarLink(page, "Inbox, 2 tasks")).toBeVisible();
		await expect(sidebarLink(page, "Home, 6 tasks")).toBeVisible();
		for (const id of [parent, tape, label]) {
			const place = await placeOf(origin, token, id);
			expect(place.project?.id).toBe(home);
			expect(place.sectionId).toBe(bills);
		}

		await sidebarLink(page, "Home, 6 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await rowOf(page, "Pack boxes")
			.getByRole("button", { name: "Pack boxes", exact: true })
			.click();
		const breadcrumb = page.getByRole("button", {
			name: "Home / Bills",
			exact: true,
		});
		await expect(breadcrumb).toBeVisible();
		await breadcrumb.click();
		const backPicker = page.getByRole("dialog", {
			name: "Move to",
			exact: true,
		});
		await expect(backPicker).toBeVisible();
		await backPicker
			.getByRole("button", { name: "Inbox", exact: true })
			.click();

		await expect(sidebarLink(page, "Inbox, 3 tasks")).toBeVisible();
		await expect(sidebarLink(page, "Home, 5 tasks")).toBeVisible();
		const back = await placeOf(origin, token, parent);
		expect(back.project).toBeNull();
		expect(back.sectionId).toBeNull();
	});
});

test('REQ-004 AC-20 the sidebar lists Add task, Inbox, Today, Upcoming, pinned first, a sub-project indented, Archived (1), Labels and "<host> · connected"; the status menu offers Pair a phone and Sign out', async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedLabel(origin, token, "money");
		// Created first and unpinned, so that only the pin puts Zeta before it.
		const alpha = await seedProject(origin, token, { name: "Alpha" });
		await seedProject(origin, token, {
			name: "Alpha sub",
			parentId: alpha,
		});
		await seedProject(origin, token, { name: "Zeta", pinned: true });
		const old = await seedProject(origin, token, { name: "Old" });
		await api(origin, token, "PATCH", `/projects/${old}`, { archived: true });
		await signIn(page, origin, token);

		await expect(todayHeading(page)).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Add task", exact: true }),
		).toBeVisible();
		const links = sidebar(page).locator("a.waw-sidebar-link");
		await expect
			.poll(() =>
				links.evaluateAll((els) =>
					els.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()),
				),
			)
			.toEqual([
				"Inbox, 0 tasks",
				"Today, 0 tasks",
				"Upcoming",
				"Search",
				"Zeta, 0 tasks",
				"Alpha, 0 tasks",
				"Alpha sub, 0 tasks",
			]);
		await expect(sidebarLink(page, "Alpha sub, 0 tasks")).toHaveAttribute(
			"data-depth",
			"1",
		);
		await expect(sidebarLink(page, "Alpha, 0 tasks")).toHaveAttribute(
			"data-depth",
			"0",
		);
		await expect(
			sidebar(page).getByRole("button", { name: "Archived (1)", exact: true }),
		).toBeVisible();
		await expect(
			sidebar(page).getByRole("button", { name: "@money", exact: true }),
		).toBeVisible();

		const status = page.getByRole("button", { name: / · connected$/ });
		await expect(status).toBeVisible();
		await status.click();
		await expect(
			page.getByRole("button", { name: "Pair a phone", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Sign out", exact: true }),
		).toBeVisible();
	});
});

test("REQ-004 AC-20 below 700 px the tab bar has exactly Today, Upcoming and Browse and Browse lists the projects and the status pill", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedProject(origin, token, { name: "Zeta", pinned: true });
		await seedProject(origin, token, { name: "Alpha" });
		await signIn(page, origin, token, NARROW);

		const tabs = page
			.getByRole("navigation", { name: "Main", exact: true })
			.getByRole("button");
		await expect(tabs).toHaveText(["Today", "Upcoming", "Search", "Browse"]);
		await expect(sidebar(page)).toHaveCount(0);

		await tabs.filter({ hasText: "Browse" }).click();
		await expect(
			page.getByRole("heading", { level: 2, name: "Browse", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Inbox, 0 tasks", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Zeta, 0 tasks", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Alpha, 0 tasks", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: / · connected$/ }),
		).toBeVisible();
	});
});

test("REQ-005 AC-21 AC-22 AC-23 quick add #Home highlights red, shows the chip Home and saves into Home titled Pay rent", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await seedLabel(origin, token, "money");
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		// The nav list names Home before the field can match it.
		await expect(sidebarLink(page, "Home, 0 tasks")).toBeVisible();

		await openQuickAdd(page);
		await quickAddField(page).pressSequentially(SENTENCE);

		await expect(mirrorSpans(page, "project")).toHaveCount(1);
		await expect(mirrorSpans(page, "project")).toHaveText("#Home");
		await expect(mirrorSpans(page, "project")).toHaveAttribute(
			"data-color",
			"red",
		);
		const chip = chipList(page).locator('li[data-kind="project"]');
		await expect(chip).toHaveCount(1);
		await expect(chip).toHaveText("Home");
		await expect(chip).toHaveAttribute("data-color", "red");
		await expect(
			newTaskDialog(page).getByText(HINT_WITH_PROJECTS, { exact: true }),
		).toBeVisible();

		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toMatchObject({
			title: "Pay rent",
			projectId: home,
		});
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(sidebarLink(page, "Home, 1 task")).toBeVisible();
		await sidebarLink(page, "Home, 1 task").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Pay rent", exact: true }),
		).toBeVisible();
	});
});

test("REQ-005 AC-21 AC-22 #Nowhere stays text with no chip and saves into the open project Home", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await signIn(page, origin, token);

		await sidebarLink(page, "Home, 0 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		expect(new URL(page.url()).hash).toBe(`#/project/${home}`);
		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy #Nowhere");
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(chipList(page).locator('li[data-kind="project"]')).toHaveCount(
			0,
		);

		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Buy #Nowhere",
			projectId: home,
		});
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Buy #Nowhere", exact: true }),
		).toBeVisible();
		await expect(sidebarLink(page, "Home, 1 task")).toBeVisible();
	});
});

test("REQ-005 AC-21 quick add opened from Home's view saves into Home", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await signIn(page, origin, token);

		await sidebarLink(page, "Home, 0 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy milk");

		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Buy milk",
			projectId: home,
		});
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Buy milk", exact: true }),
		).toBeVisible();
		await expect(sidebarLink(page, "Home, 1 task")).toBeVisible();
	});
});

test("REQ-005 AC-21 AC-22 an archived #Old stays text and saves into the open project Home", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const old = await seedProject(origin, token, { name: "Old" });
		await api(origin, token, "PATCH", `/projects/${old}`, { archived: true });
		await signIn(page, origin, token);
		await expect(
			sidebar(page).getByRole("button", { name: "Archived (1)", exact: true }),
		).toBeVisible();

		await sidebarLink(page, "Home, 0 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Call #Old");
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(chipList(page).locator('li[data-kind="project"]')).toHaveCount(
			0,
		);

		const requested = createRequest(page);
		await submitButton(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Call #Old",
			projectId: home,
		});
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(
			page.getByRole("checkbox", { name: "Call #Old", exact: true }),
		).toBeVisible();
	});
});

test('REQ-005 a project deleted meanwhile refuses the add with "Couldn\'t add the task. The project is no longer available." and keeps the text', async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await signIn(page, origin, token);

		await sidebarLink(page, "Home, 0 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy milk");

		await api(origin, token, "DELETE", `/projects/${home}`);
		await submitButton(page).click();

		await expect(
			newTaskDialog(page).getByText(PROJECT_GONE, { exact: true }),
		).toBeVisible();
		await expect(quickAddField(page)).toHaveValue("Buy milk");
		await expect(newTaskDialog(page)).toBeVisible();
	});
});

test('REQ-004 #/project/<id> opens the project and back returns to Today; #/inbox survives a reload; a deleted project\'s URL shows "This project no longer exists."', async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const gone = await seedProject(origin, token, { name: "Gone" });
		await api(origin, token, "DELETE", `/projects/${gone}`);
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		await sidebarLink(page, "Home, 0 tasks").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		expect(new URL(page.url()).hash).toBe(`#/project/${home}`);
		await page.goBack();
		await expect(todayHeading(page)).toBeVisible();
		expect(new URL(page.url()).hash).not.toContain("#/project/");

		await sidebarLink(page, "Inbox, 0 tasks").click();
		const inboxHeading = page.getByRole("heading", {
			level: 2,
			name: "Inbox",
			exact: true,
		});
		await expect(inboxHeading).toBeVisible();
		await page.reload();
		expect(new URL(page.url()).hash).toBe("#/inbox");
		await expect(inboxHeading).toBeVisible();

		await page.evaluate((hash) => {
			window.location.hash = hash;
		}, `#/project/${gone}`);
		await expect(
			page.getByText("This project no longer exists.", { exact: true }),
		).toBeVisible();
	});
});

test('REQ-002 a new project Home is red; "home" is refused with "A project with this name exists"; renaming Home to HOME is allowed; pin moves a project first', async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();

		await page
			.getByRole("button", { name: "New project", exact: true })
			.click();
		await nameField(page).fill("Home");
		await page
			.getByRole("button", { name: "Add project", exact: true })
			.click();
		await expect(sidebarLink(page, "Home, 0 tasks")).toBeVisible();
		await expect(
			sidebarLink(page, "Home, 0 tasks").locator("[data-color]"),
		).toHaveAttribute("data-color", "red");

		await page
			.getByRole("button", { name: "New project", exact: true })
			.click();
		await nameField(page).fill("home");
		await page
			.getByRole("button", { name: "Add project", exact: true })
			.click();
		await expect(
			page.getByText("A project with this name exists", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Close panel", exact: true })
			.click();

		await sidebarLink(page, "Home, 0 tasks").click();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await nameField(page).fill("HOME");
		await page
			.getByRole("button", { name: "Save changes", exact: true })
			.click();
		await expect(sidebarLink(page, "HOME, 0 tasks")).toBeVisible();
		await expect(navLink(page, "Home")).toHaveCount(0);

		await page
			.getByRole("button", { name: "New project", exact: true })
			.click();
		await nameField(page).fill("Work");
		await page
			.getByRole("button", { name: "Add project", exact: true })
			.click();
		await expect(sidebarLink(page, "Work, 0 tasks")).toBeVisible();
		const links = sidebar(page).locator("a.waw-sidebar-link");
		await expect
			.poll(() =>
				links.evaluateAll((els) =>
					els.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()),
				),
			)
			.toEqual([
				"Inbox, 0 tasks",
				"Today, 0 tasks",
				"Upcoming",
				"Search",
				"HOME, 0 tasks",
				"Work, 0 tasks",
			]);

		await sidebarLink(page, "Work, 0 tasks").click();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page
			.getByRole("checkbox", {
				name: "Pin to the top of the sidebar",
				exact: true,
			})
			.check();
		await page
			.getByRole("button", { name: "Save changes", exact: true })
			.click();
		await expect
			.poll(() =>
				links.evaluateAll((els) =>
					els.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()),
				),
			)
			.toEqual([
				"Inbox, 0 tasks",
				"Today, 0 tasks",
				"Upcoming",
				"Search",
				"Work, 0 tasks",
				"HOME, 0 tasks",
			]);
	});
});

test("REQ-002 AC-15 archiving Home with a sub-project hides both from the sidebar, the Move picker and quick-add matching; Archived (2) lists them read-only; Unarchive restores", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const garden = await seedProject(origin, token, {
			name: "Garden",
			parentId: home,
		});
		await seedTask(origin, token, {
			title: "Pay rent",
			projectId: home,
			dueDate: "2026-12-01",
		});
		await seedTask(origin, token, {
			title: "Water plants",
			projectId: garden,
			dueDate: "2026-12-01",
		});
		await seedTask(origin, token, { title: "Call bank" });
		await signIn(page, origin, token);

		await expect(rowOf(page, "Pay rent")).toBeVisible();
		await expect(rowOf(page, "Water plants")).toBeVisible();
		await navLink(page, "Home").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();

		await expect(navLink(page, "Home")).toHaveCount(0);
		await expect(navLink(page, "Garden")).toHaveCount(0);
		const archivedToggle = sidebar(page).getByRole("button", {
			name: "Archived (2)",
			exact: true,
		});
		await expect(archivedToggle).toBeVisible();

		await navLink(page, "Today").click();
		await expect(todayHeading(page)).toBeVisible();
		await expect(
			page.getByRole("checkbox", { name: "Pay rent", exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("checkbox", { name: "Water plants", exact: true }),
		).toHaveCount(0);

		await navLink(page, "Inbox").click();
		const inboxRow = page.locator('[data-part="inbox-rows"] > div').filter({
			has: page.getByRole("checkbox", { name: "Call bank", exact: true }),
		});
		await inboxRow.getByRole("button", { name: "Move", exact: true }).click();
		const picker = page.getByRole("dialog", { name: "Move to", exact: true });
		await expect(picker.getByRole("button", { name: /^Inbox/ })).toBeVisible();
		await expect(picker.getByRole("button", { name: /^Home/ })).toHaveCount(0);
		await expect(picker.getByRole("button", { name: /^Garden/ })).toHaveCount(
			0,
		);
		// The current row closes the picker without moving anything.
		await picker.getByRole("button", { name: /^Inbox/ }).click();
		await expect(picker).toHaveCount(0);

		await navLink(page, "Today").click();
		await expect(todayHeading(page)).toBeVisible();
		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Call #Home");
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(chipList(page).locator('li[data-kind="project"]')).toHaveCount(
			0,
		);
		const requested = createRequest(page);
		await submitButton(page).click();
		const body = (await requested).postDataJSON() as Record<string, unknown>;
		expect(body.title).toBe("Call #Home");
		expect(Object.keys(body)).not.toContain("projectId");
		await expect(newTaskDialog(page)).toHaveCount(0);

		await archivedToggle.click();
		await expect(navLink(page, "Garden")).toBeVisible();
		await navLink(page, "Home").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await expect(
			page.getByText("This project is archived.", { exact: true }),
		).toBeVisible();
		// Read-only: no Edit project, no Add section.
		await expect(
			page.getByRole("button", { name: "Edit project", exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Add section", exact: true }),
		).toHaveCount(0);
		await page.getByRole("button", { name: "Unarchive", exact: true }).click();

		await expect(archivedToggle).toHaveCount(0);
		await expect(navLink(page, "Home")).toBeVisible();
		await expect(navLink(page, "Garden")).toBeVisible();
		await navLink(page, "Today").click();
		await expect(rowOf(page, "Pay rent")).toBeVisible();
		await expect(rowOf(page, "Water plants")).toBeVisible();
	});
});

test('REQ-002 deleting Home shows the cascade counts and removes its tasks; an empty project reads "Delete “Empty”?"', async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await seedProject(origin, token, { name: "Empty" });
		const bills = await seedSection(origin, token, home, "Bills");
		await seedSection(origin, token, home, "Repairs");
		const ids: string[] = [];
		const first = await seedTask(origin, token, {
			title: "Rent",
			projectId: home,
			sectionId: bills,
		});
		ids.push(first);
		ids.push(
			await seedTask(origin, token, { title: "Tape", parentId: first }),
			await seedTask(origin, token, { title: "Label", parentId: first }),
		);
		for (const title of ["Power", "Roof", "Garden"]) {
			ids.push(await seedTask(origin, token, { title, projectId: home }));
		}
		const done = await seedTask(origin, token, {
			title: "Done",
			projectId: home,
		});
		await api(origin, token, "POST", `/tasks/${done}/complete`);
		ids.push(done);
		const old = await seedProject(origin, token, {
			name: "Old",
			parentId: home,
		});
		await seedSection(origin, token, old, "Archive");
		ids.push(await seedTask(origin, token, { title: "Old 1", projectId: old }));
		const oldDone = await seedTask(origin, token, {
			title: "Old 2",
			projectId: old,
		});
		await api(origin, token, "POST", `/tasks/${oldDone}/complete`);
		ids.push(oldDone);
		await api(origin, token, "PATCH", `/projects/${old}`, { archived: true });
		await signIn(page, origin, token);

		await expect(navLink(page, "Empty")).toBeVisible();
		await navLink(page, "Empty").click();
		await expect(projectHeading(page, "Empty")).toBeVisible();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Delete project", exact: true })
			.click();
		const emptyDialog = page.getByRole("dialog", {
			name: "Delete “Empty”?",
			exact: true,
		});
		await expect(emptyDialog).toBeVisible();
		await expect(
			emptyDialog.getByRole("button", { name: "Delete", exact: true }),
		).toBeEnabled();
		await expect(emptyDialog.locator("p")).toHaveCount(0);
		await emptyDialog
			.getByRole("button", { name: "Cancel", exact: true })
			.click();
		await expect(emptyDialog).toHaveCount(0);

		await navLink(page, "Home").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await page
			.getByRole("button", { name: "Edit project", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Delete project", exact: true })
			.click();
		const dialog = page.getByRole("dialog", {
			name: "Delete “Home”?",
			exact: true,
		});
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByText(
				"Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
				{ exact: true },
			),
		).toBeVisible();
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();

		await expect(todayHeading(page)).toBeVisible();
		await expect(navLink(page, "Home")).toHaveCount(0);
		await expect(navLink(page, "Empty")).toBeVisible();
		for (const id of ids) {
			expect(await statusOf(origin, token, `/tasks/${id}`)).toBe(404);
		}
		await page.evaluate((hash) => {
			window.location.hash = hash;
		}, `#/project/${home}`);
		await expect(
			page.getByText("This project no longer exists.", { exact: true }),
		).toBeVisible();
	});
});

test("REQ-002 AC-15 Today rows show Home with the red marker for project tasks and nothing for Inbox tasks", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		await seedTask(origin, token, {
			title: "Pay rent",
			projectId: home,
			dueDate: "2026-12-01",
		});
		await seedTask(origin, token, {
			title: "Call bank",
			dueDate: "2026-12-01",
		});
		await signIn(page, origin, token);

		const homeRow = rowOf(page, "Pay rent");
		await expect(homeRow).toBeVisible();
		const marker = homeRow.locator('[data-part="project"]');
		await expect(marker).toHaveText("Home");
		await expect(marker.locator("[data-color]")).toHaveAttribute(
			"data-color",
			"red",
		);
		await expect(rowOf(page, "Call bank")).toBeVisible();
		await expect(
			rowOf(page, "Call bank").locator('[data-part="project"]'),
		).toHaveCount(0);
	});
});

test("REQ-002 Edit label renames money to Money, refuses calls to money, turns it blue, and deletes it from 6 tasks", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode, databaseUrl }) => {
		const token = await claim(origin, setupCode);
		// The server gives the hues in order: money is green, calls is blue.
		await seedLabel(origin, token, "money");
		await seedLabel(origin, token, "calls");
		const ids: string[] = [];
		const open = await seedTask(origin, token, {
			title: "Open 1",
			labels: ["money"],
		});
		ids.push(open);
		for (const title of ["Open 2", "Open 3"]) {
			ids.push(await seedTask(origin, token, { title, labels: ["money"] }));
		}
		const done = await seedTask(origin, token, {
			title: "Done",
			labels: ["money"],
		});
		await api(origin, token, "POST", `/tasks/${done}/complete`);
		ids.push(done);
		// POST /tasks refuses labels on a subtask: attach the label in the database.
		const subtask = await seedTask(origin, token, {
			title: "Sub",
			parentId: open,
		});
		await sql(
			databaseUrl,
			"insert into task_labels (task_id, label_id) select $1, id from labels where name = 'money'",
			[subtask],
		);
		ids.push(subtask);
		const archivedProject = await seedProject(origin, token, { name: "Old" });
		ids.push(
			await seedTask(origin, token, {
				title: "Archived",
				projectId: archivedProject,
				labels: ["money"],
			}),
		);
		await api(origin, token, "PATCH", `/projects/${archivedProject}`, {
			archived: true,
		});
		await signIn(page, origin, token);

		const chip = (name: string) =>
			sidebar(page).getByRole("button", { name, exact: true });
		await chip("@money").click();
		await nameField(page).fill("Money");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(chip("@Money")).toBeVisible();
		await expect(chip("@money")).toHaveCount(0);

		await chip("@calls").click();
		await nameField(page).fill("money");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(
			page.getByText("A label with this name exists", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Close panel", exact: true })
			.click();

		await chip("@Money").click();
		await page.getByRole("radio", { name: "Blue", exact: true }).check();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect
			.poll(async () => {
				const list = await api<{
					labels: { name: string; color: string }[];
				}>(origin, token, "GET", "/labels");
				return list.labels.find((label) => label.name === "Money")?.color;
			})
			.toBe("blue");

		await chip("@Money").click();
		await page
			.getByRole("button", { name: "Delete label", exact: true })
			.click();
		const dialog = page.getByRole("dialog", {
			name: "Delete @Money? It is removed from 6 tasks; the tasks stay.",
			exact: true,
		});
		await expect(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();

		await expect(dialog).toHaveCount(0);
		await expect(chip("@Money")).toHaveCount(0);
		expect(ids).toHaveLength(6);
		for (const id of ids) {
			expect(await statusOf(origin, token, `/tasks/${id}`)).toBe(200);
			const task = await api<{ labels: { name: string }[] }>(
				origin,
				token,
				"GET",
				`/tasks/${id}`,
			);
			expect(task.labels.map((label) => label.name)).not.toContain("Money");
		}
	});
});

test("REQ-002 the detail breadcrumb reads Home / Bills, Home without a section and Inbox for an Inbox task, and opens Move", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const home = await seedProject(origin, token, {
			name: "Home",
			color: "red",
		});
		const bills = await seedSection(origin, token, home, "Bills");
		await seedTask(origin, token, {
			title: "Task A",
			projectId: home,
			sectionId: bills,
		});
		await seedTask(origin, token, { title: "Task B", projectId: home });
		await seedTask(origin, token, { title: "Task C" });
		await signIn(page, origin, token);

		await navLink(page, "Home").click();
		await expect(projectHeading(page, "Home")).toBeVisible();
		await openButton(page, "Task A").click();
		const withSection = page.getByRole("button", {
			name: "Home / Bills",
			exact: true,
		});
		await expect(withSection).toBeVisible();
		await expect(withSection.locator("[data-color]")).toHaveAttribute(
			"data-color",
			"red",
		);
		await withSection.click();
		const picker = page.getByRole("dialog", { name: "Move to", exact: true });
		await expect(picker).toBeVisible();
		// The current row closes the picker without moving anything.
		await picker.getByRole("button", { name: /^Bills/ }).click();
		await expect(picker).toHaveCount(0);

		await openButton(page, "Task B").click();
		const noSection = page.getByRole("button", { name: "Home", exact: true });
		await expect(noSection).toBeVisible();
		await noSection.click();
		await expect(picker).toBeVisible();
		await picker.getByRole("button", { name: /^Home/ }).click();
		await expect(picker).toHaveCount(0);

		await navLink(page, "Inbox").click();
		await openButton(page, "Task C").click();
		const inbox = page.getByRole("button", { name: "Inbox", exact: true });
		await expect(inbox).toBeVisible();
		await inbox.click();
		await expect(picker).toBeVisible();
	});
});

test("REQ-010 AC-34 against connect, today, quick-add and task-detail the web client makes no M8 request and keeps #Home as text", async ({
	page,
}) => {
	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			// The limited server still serves the M8 routes: with a real Home and label,
			// nothing may match or be requested by the M7 client.
			const home = await seedProject(origin, token, {
				name: "Home",
				color: "red",
			});
			await seedLabel(origin, token, "money");
			await seedTask(origin, token, {
				title: "Seeded",
				dueDate: "2026-12-01",
			});
			// A task of Home: an M8 client would mark its Today row with the project.
			await seedTask(origin, token, {
				title: "Open me",
				dueDate: "2026-12-01",
				projectId: home,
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

			// Complete the seeded task.
			const completed = page.waitForResponse(
				(response) =>
					response.request().method() === "POST" &&
					/^\/tasks\/[^/]+\/complete$/.test(new URL(response.url()).pathname),
			);
			await rowOf(page, "Seeded")
				.getByRole("checkbox", { name: "Seeded", exact: true })
				.click();
			await completed;

			// Open the detail of the other one.
			await openButton(page, "Open me").click();
			await expect(
				page.getByRole("button", { name: "Close panel", exact: true }),
			).toBeVisible();
			// U5 no breadcrumb in the detail header.
			await expect(
				page.getByRole("button", { name: /^(Inbox|Home)( \/ .+)?$/ }),
			).toHaveCount(0);

			// One edit from the detail, so that a PATCH /tasks/<id> exists to check (R3).
			const detailTitle = page
				.getByRole("heading")
				.getByRole("button", { name: "Open me", exact: true });
			await detailTitle.click();
			const patched = page.waitForRequest(
				(request) =>
					request.method() === "PATCH" &&
					/^\/tasks\/[^/]+$/.test(new URL(request.url()).pathname),
			);
			await page
				.getByRole("textbox", { name: "Title", exact: true })
				.fill("Open me now");
			await page
				.getByRole("textbox", { name: "Title", exact: true })
				.press("Enter");
			await patched;
			await expect(rowOf(page, "Open me now")).toBeVisible();
			await page
				.getByRole("button", { name: "Close panel", exact: true })
				.click();

			await openQuickAdd(page);
			await quickAddField(page).pressSequentially(SENTENCE);
			// U3 #Home is not highlighted and has no chip.
			await expect(mirrorSpans(page, "project")).toHaveCount(0);
			await expect(
				chipList(page).locator('li[data-kind="project"]'),
			).toHaveCount(0);
			// U4 the M7 hint.
			await expect(
				newTaskDialog(page).getByText(
					"Type it the way you say it: dates, p1 to p4, @label.",
					{ exact: true },
				),
			).toBeVisible();
			const created = page.waitForResponse(
				(response) =>
					response.request().method() === "POST" &&
					new URL(response.url()).pathname === "/tasks",
			);
			await submitButton(page).click();
			expect((await created).status()).toBe(201);
			await expect(newTaskDialog(page)).toHaveCount(0);

			// R1 no request under /projects, /sections or /inbox.
			expect(
				requests.filter((r) =>
					/^\/(projects|sections|inbox)(\/|$)/.test(r.path),
				),
			).toEqual([]);
			// R2 no PATCH or DELETE of /labels/<id>.
			expect(
				requests.filter(
					(r) =>
						["PATCH", "DELETE"].includes(r.method) &&
						/^\/labels\/[^/]+$/.test(r.path),
				),
			).toEqual([]);
			// R3 no projectId or sectionId in any task create or update.
			const writes = requests.filter(
				(r) =>
					(r.method === "POST" && r.path === "/tasks") ||
					(r.method === "PATCH" && /^\/tasks\/[^/]+$/.test(r.path)),
			);
			expect(
				writes.filter(
					(r) => r.method === "PATCH" && /^\/tasks\/[^/]+$/.test(r.path),
				).length,
			).toBeGreaterThan(0);
			for (const write of writes) {
				const keys = Object.keys(
					JSON.parse(write.body ?? "{}") as Record<string, unknown>,
				);
				expect(keys).not.toContain("projectId");
				expect(keys).not.toContain("sectionId");
			}
			// R4 the create title keeps "#Home".
			const create = requests.find(
				(r) => r.method === "POST" && r.path === "/tasks",
			);
			expect(
				String((JSON.parse(create?.body ?? "{}") as { title?: unknown }).title),
			).toContain("#Home");

			// U1 the M7 top bar: no sidebar, no tab bar.
			await expect(sidebar(page)).toHaveCount(0);
			await expect(
				page.getByRole("navigation", { name: "Main", exact: true }),
			).toHaveCount(0);
			await expect(
				page.getByRole("button", { name: "Add task", exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Sign out", exact: true }),
			).toBeVisible();
			// U2 no Browse, Inbox or project link.
			await expect(
				page.getByRole("link", { name: /^(Browse|Inbox|Home)/ }),
			).toHaveCount(0);
			// U6 no project marker in the Today rows, the row of the Home task included.
			await expect(rowOf(page, "Open me now")).toBeVisible();
			await expect(page.locator('[data-part="project"]')).toHaveCount(0);
			// U7 the hash stays empty.
			expect(await page.evaluate(() => window.location.hash)).toBe("");
		},
		{ capabilities: ["connect", "today", "quick-add", "task-detail"] },
	);
});
