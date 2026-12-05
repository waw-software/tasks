import { expect, type Locator, type Page, test } from "@playwright/test";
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

test('REQ-004 AC-20 the sidebar lists Add task, Inbox, Today, pinned first, a sub-project indented, Archived (1), Labels and "<host> · connected"; the status menu offers Pair a phone and Sign out', async ({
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
					els.map((e) => e.getAttribute("aria-label")),
				),
			)
			.toEqual([
				"Inbox, 0 tasks",
				"Today, 0 tasks",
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

test("REQ-004 AC-20 below 700 px the tab bar has exactly Today and Browse and Browse lists the projects and the status pill", async ({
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
		await expect(tabs).toHaveText(["Today", "Browse"]);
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

test("REQ-005 AC-22 #Nowhere stays text with no chip and saves to Inbox from Today", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedProject(origin, token, { name: "Home", color: "red" });
		await signIn(page, origin, token);
		await expect(sidebarLink(page, "Home, 0 tasks")).toBeVisible();

		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy #Nowhere");
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(chipList(page).locator('li[data-kind="project"]')).toHaveCount(
			0,
		);

		const requested = createRequest(page);
		await submitButton(page).click();
		const body = (await requested).postDataJSON() as Record<string, unknown>;
		expect(body.title).toBe("Buy #Nowhere");
		expect(Object.keys(body)).not.toContain("projectId");

		await expect(sidebarLink(page, "Inbox, 1 task")).toBeVisible();
		await expect(sidebarLink(page, "Home, 0 tasks")).toBeVisible();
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

test("REQ-005 AC-22 an archived #Old stays text", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const old = await seedProject(origin, token, { name: "Old" });
		await api(origin, token, "PATCH", `/projects/${old}`, { archived: true });
		await signIn(page, origin, token);
		await expect(
			sidebar(page).getByRole("button", { name: "Archived (1)", exact: true }),
		).toBeVisible();

		await openQuickAdd(page);
		await quickAddField(page).pressSequentially("Buy #Old");
		await expect(mirrorSpans(page, "project")).toHaveCount(0);
		await expect(chipList(page).locator('li[data-kind="project"]')).toHaveCount(
			0,
		);

		const requested = createRequest(page);
		await submitButton(page).click();
		const body = (await requested).postDataJSON() as Record<string, unknown>;
		expect(body.title).toBe("Buy #Old");
		expect(Object.keys(body)).not.toContain("projectId");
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
