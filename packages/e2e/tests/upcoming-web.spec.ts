import { expect, type Locator, type Page, test } from "@playwright/test";
import { withSetupServer } from "./support/setup.ts";

// Upcoming on the web client (M9 P7) against a real server. The page's clock is pinned to a
// Sunday, so the first page is Monday 23 to Sunday 29 November 2026 with no dimmed day; the
// server needs no clock for Upcoming (the client sends its own local dates).

const DESKTOP = { width: 1440, height: 900 } as const;
const MIDDLE = { width: 800, height: 900 } as const;
const NARROW = { width: 390, height: 844 } as const;

const SUNDAY = "2026-11-22T12:00:00Z";
const WEDNESDAY = "2026-11-25T12:00:00Z";

const MON = "2026-11-23";
const TUE = "2026-11-24";
const WED = "2026-11-25";
const THU = "2026-11-26";
const FRI = "2026-11-27";
const NEXT_MON = "2026-11-30";

const MOVE_FAILED =
	"Couldn't move the task. Check the connection and try again.";
const FAILED = "Something went wrong. Try again.";
const DRAG_HINT = "Drag a task to another day to reschedule it.";

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 120_000 });

// A trace, screenshot or video would keep a live token or cookie on disk. No assertion
// compares a token or cookie value directly either: a failure would print it.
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

/** Sets the viewport, pins the clock when given, opens the web client and submits the token. */
async function signIn(
	page: Page,
	origin: string,
	token: string,
	options: { size?: { width: number; height: number }; now?: string } = {},
): Promise<void> {
	await page.setViewportSize(options.size ?? DESKTOP);
	if (options.now !== undefined) {
		await page.clock.setFixedTime(new Date(options.now));
	}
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
	method: "GET" | "POST" | "PATCH",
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

type Seeded = Record<
	"invoice" | "report" | "carService" | "dentist" | "gift",
	string
>;

/** Mon 23: two (one timed, one weekly on Monday), Tue 24: one at 10:30, Wed: none, Thu 26 and Fri 27: one each. */
async function seedWeek(origin: string, token: string): Promise<Seeded> {
	const create = async (task: Record<string, unknown>) =>
		(await api<{ id: string }>(origin, token, "POST", "/tasks", task)).id;
	return {
		invoice: await create({
			title: "Send the invoice",
			dueDate: MON,
			dueTime: "09:00",
		}),
		report: await create({
			title: "Weekly report",
			dueDate: MON,
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
		}),
		carService: await create({
			title: "Book the car service",
			dueDate: TUE,
			dueTime: "10:30",
		}),
		dentist: await create({ title: "Call the dentist", dueDate: THU }),
		gift: await create({ title: "Buy a gift", dueDate: FRI }),
	};
}

type TaskFields = { dueDate: string | null; dueTime: string | null };

function taskOf(
	origin: string,
	token: string,
	id: string,
): Promise<TaskFields> {
	return api<TaskFields>(origin, token, "GET", `/tasks/${id}`);
}

function todayHeading(page: Page) {
	return page.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function upcomingHeading(page: Page) {
	return page.getByRole("heading", {
		level: 2,
		name: "Upcoming",
		exact: true,
	});
}

function sidebar(page: Page) {
	return page.getByRole("navigation", { name: "Sidebar" });
}

function tabBar(page: Page) {
	return page.getByRole("navigation", { name: "Main", exact: true });
}

/** The wide view's column of a day. */
function column(page: Page, date: string): Locator {
	return page.locator(`[data-part="column"][data-date="${date}"]`);
}

/** The wide view's card of a task inside a column. */
function card(page: Page, date: string, title: string): Locator {
	return column(page, date)
		.locator('[data-part="card"]')
		.filter({ has: page.getByRole("button", { name: title, exact: true }) });
}

function checkbox(scope: Page | Locator, title: string): Locator {
	return scope.getByRole("checkbox", { name: title, exact: true });
}

/** The narrow view's row of a task, found through its checkbox. */
function rowOf(page: Page, title: string): Locator {
	return page
		.locator('[data-part="row"]')
		.filter({ has: checkbox(page, title) });
}

/** Records the page's `/upcoming` requests as "from=<date>&days=<n>", and its task PATCHes. */
function record(page: Page) {
	const upcoming: string[] = [];
	const patches: { path: string; body: unknown }[] = [];
	const all: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		all.push(url.pathname);
		if (url.pathname === "/upcoming") upcoming.push(url.search.slice(1));
		if (request.method() === "PATCH" && /^\/tasks\/[^/]+$/.test(url.pathname)) {
			patches.push({ path: url.pathname, body: request.postDataJSON() });
		}
	});
	return { upcoming, patches, all };
}

/** Drags a card with the mouse to the middle of another column: the 6 px threshold is passed on the way. */
async function dragCard(
	page: Page,
	from: { date: string; title: string },
	toDate: string,
): Promise<void> {
	const source = await card(page, from.date, from.title).boundingBox();
	const target = await column(page, toDate).boundingBox();
	if (source === null || target === null) throw new Error("nothing to drag");
	const start = {
		x: source.x + source.width * 0.7,
		y: source.y + source.height / 2,
	};
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + 12, start.y + 4, { steps: 3 });
	await page.mouse.move(target.x + target.width / 2, target.y + 40, {
		steps: 12,
	});
	await page.mouse.up();
}

function newTaskDialog(page: Page) {
	return page.getByRole("dialog", { name: "New task" });
}

function quickAddField(page: Page) {
	return newTaskDialog(page).getByRole("textbox", {
		name: "New task",
		exact: true,
	});
}

function chipList(page: Page) {
	return newTaskDialog(page).getByRole("list", { name: "Understood as" });
}

function createRequest(page: Page) {
	return page.waitForRequest(
		(request) =>
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/tasks",
	);
}

function dialogSubmit(page: Page) {
	return newTaskDialog(page).getByRole("button", {
		name: "Add task",
		exact: true,
	});
}

test("REQ-004 AC-17 AC-18 at 1440 the week is seven columns in one row: Tomorrow on Mon 23, Nothing planned on Wed 25 and Sat 28", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		const requests = record(page);
		await signIn(page, origin, token, { now: SUNDAY });
		await expect(upcomingHeading(page)).toHaveCount(0);

		await sidebar(page).getByRole("link", { name: "Upcoming" }).click();
		await expect(upcomingHeading(page)).toBeVisible();
		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();

		await expect(page.locator('[data-part="column"]')).toHaveCount(7);
		await expect(column(page, MON).getByText("Tomorrow")).toBeVisible();
		await expect(column(page, TUE).getByText("Tomorrow")).toHaveCount(0);
		await expect(card(page, MON, "Send the invoice")).toBeVisible();
		await expect(card(page, MON, "Weekly report")).toBeVisible();
		await expect(card(page, TUE, "Book the car service")).toBeVisible();
		await expect(card(page, THU, "Call the dentist")).toBeVisible();
		await expect(column(page, WED).getByText("Nothing planned")).toBeVisible();
		await expect(
			column(page, "2026-11-28").getByText("Nothing planned"),
		).toBeVisible();

		// One row: the seven columns share the same top edge.
		const tops = await page
			.locator('[data-part="column"]')
			.evaluateAll((columns) =>
				columns.map((element) =>
					Math.round(element.getBoundingClientRect().top),
				),
			);
		expect(new Set(tops).size).toBe(1);
		expect(requests.upcoming).toContain("from=2026-11-23&days=7");
	});
});

test("REQ-004 AC-18 at 800 the seven columns wrap into more than one row", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { size: MIDDLE, now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);

		await expect(upcomingHeading(page)).toBeVisible();
		await expect(page.locator('[data-part="column"]')).toHaveCount(7);
		const tops = await page
			.locator('[data-part="column"]')
			.evaluateAll((columns) =>
				columns.map((element) =>
					Math.round(element.getBoundingClientRect().top),
				),
			);
		expect(new Set(tops).size).toBeGreaterThan(1);
		await expect(page.getByRole("checkbox")).toHaveCount(5);
	});
});

test("REQ-004 AC-17 AC-18 at 390 the strip and the day list: Mon 23 Nov · Tomorrow, Wed 25 Nov · Nothing planned, the month label", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await expect(todayHeading(page)).toBeVisible();

		await tabBar(page).getByRole("button", { name: "Upcoming" }).click();
		await expect(upcomingHeading(page)).toBeVisible();

		await expect(page.locator('[data-part="column"]')).toHaveCount(0);
		await expect(page.getByText("November", { exact: true })).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Monday 23 November" }),
		).toHaveAttribute("aria-pressed", "true");
		await expect(
			page.getByRole("heading", { name: "Mon 23 Nov · Tomorrow" }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Tue 24 Nov", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Wed 25 Nov · Nothing planned" }),
		).toBeVisible();
		await expect(checkbox(page, "Send the invoice")).toBeVisible();

		// Tapping a day presses it.
		await page.getByRole("button", { name: "Thursday 26 November" }).click();
		await expect(
			page.getByRole("button", { name: "Thursday 26 November" }),
		).toHaveAttribute("aria-pressed", "true");
		await expect(
			page.getByRole("button", { name: "Monday 23 November" }),
		).toHaveAttribute("aria-pressed", "false");
	});
});

test("REQ-004 AC-18 paging: Previous week is disabled on the first page; Next week shows 30 November to 6 December, This week returns", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await api(origin, token, "POST", "/tasks", {
			title: "Plan the offsite",
			dueDate: NEXT_MON,
		});
		const requests = record(page);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(upcomingHeading(page)).toBeVisible();

		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Previous week" }),
		).toBeDisabled();

		await page.getByRole("button", { name: "Next week" }).click();
		await expect(
			page.getByText("30 November to 6 December · 1 task"),
		).toBeVisible();
		await expect(card(page, NEXT_MON, "Plan the offsite")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Previous week" }),
		).toBeEnabled();
		expect(requests.upcoming).toContain("from=2026-11-30&days=7");

		await page.getByRole("button", { name: "This week" }).click();
		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Previous week" }),
		).toBeDisabled();
	});
});

test("REQ-004 AC-18 on Wednesday 25 Nov the request is from=2026-11-26&days=4 and Mon to Wed are dimmed with no tasks, no Nothing planned and no Add task", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		const requests = record(page);
		await signIn(page, origin, token, { now: WEDNESDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(upcomingHeading(page)).toBeVisible();

		await expect(card(page, THU, "Call the dentist")).toBeVisible();
		for (const date of [MON, TUE, WED]) {
			const dimmed = column(page, date);
			await expect(dimmed.getByRole("heading")).toBeVisible();
			await expect(dimmed.getByRole("checkbox")).toHaveCount(0);
			await expect(dimmed.getByText("Nothing planned")).toHaveCount(0);
			await expect(
				dimmed.getByRole("button", { name: "Add task" }),
			).toHaveCount(0);
		}
		await expect(checkbox(page, "Book the car service")).toHaveCount(0);
		// The columns only: the sidebar has an Add task button of its own at 1440.
		await expect(
			page
				.locator('[data-part="column"]')
				.getByRole("button", { name: "Add task", exact: true }),
		).toHaveCount(4);
		expect(requests.upcoming).toEqual(["from=2026-11-26&days=4"]);
	});
});

test("REQ-004 AC-13 checking a card strikes it through in place, the count drops by one, it stays after the re-read, Next week then This week drops it, unchecking restores it", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();

		const gift = card(page, FRI, "Buy a gift");
		const completed = page.waitForResponse(
			(response) =>
				response.request().method() === "POST" &&
				/^\/tasks\/[^/]+\/complete$/.test(new URL(response.url()).pathname),
		);
		// The re-read that follows the completion no longer lists the task.
		const reread = page.waitForResponse(
			(response) =>
				response.request().method() === "GET" &&
				new URL(response.url()).pathname === "/upcoming",
		);
		await checkbox(gift, "Buy a gift").click();
		await completed;
		await reread;
		await expect(checkbox(gift, "Buy a gift")).toBeChecked();
		await expect(
			gift.getByRole("button", { name: "Buy a gift", exact: true }),
		).toHaveCSS("text-decoration-line", "line-through");
		// The count has dropped, and the row stays in its column after the re-read.
		await expect(page.getByText("23 to 29 November · 4 tasks")).toBeVisible();
		await expect(card(page, FRI, "Buy a gift")).toBeVisible();
		await expect(checkbox(gift, "Buy a gift")).toBeChecked();

		// Unchecking restores the row and the count.
		await checkbox(gift, "Buy a gift").click();
		await expect(checkbox(gift, "Buy a gift")).not.toBeChecked();
		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();

		// Checked again, then a week change drops the checked row.
		await checkbox(gift, "Buy a gift").click();
		await expect(checkbox(gift, "Buy a gift")).toBeChecked();
		await page.getByRole("button", { name: "Next week" }).click();
		await expect(
			page.getByText("30 November to 6 December · 0 tasks"),
		).toBeVisible();
		await page.getByRole("button", { name: "This week" }).click();
		await expect(page.getByText("23 to 29 November · 4 tasks")).toBeVisible();
		await expect(card(page, FRI, "Buy a gift")).toHaveCount(0);
	});
});

test("REQ-004 AC-13 completing a weekly task shows its next occurrence on Mon 30 Nov in the next week", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, MON, "Weekly report")).toBeVisible();

		await checkbox(card(page, MON, "Weekly report"), "Weekly report").click();
		await expect(
			checkbox(card(page, MON, "Weekly report"), "Weekly report"),
		).toBeChecked();

		await page.getByRole("button", { name: "Next week" }).click();
		await expect(card(page, NEXT_MON, "Weekly report")).toBeVisible();
		await expect(checkbox(page, "Weekly report")).not.toBeChecked();
	});
});

test("REQ-004 a failed complete restores the row and shows Something went wrong. Try again.", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, FRI, "Buy a gift")).toBeVisible();

		await page.route(
			(url) => /^\/tasks\/[^/]+\/complete$/.test(url.pathname),
			(route) =>
				route.fulfill({
					status: 500,
					contentType: "application/json",
					body: JSON.stringify({ error: "failed" }),
				}),
		);
		await checkbox(page, "Buy a gift").click();

		await expect(page.getByText(FAILED)).toBeVisible();
		await expect(checkbox(page, "Buy a gift")).not.toBeChecked();
		await expect(page.getByText("23 to 29 November · 5 tasks")).toBeVisible();
	});
});

test("REQ-003 dragging Book the car service from Tue to Thu moves it, keeps 10:30 and survives a reload; a click opens no detail", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		const requests = record(page);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, TUE, "Book the car service")).toBeVisible();
		await expect(page.getByText(DRAG_HINT)).toBeVisible();

		const patched = page.waitForResponse(
			(response) =>
				response.request().method() === "PATCH" &&
				/^\/tasks\/[^/]+$/.test(new URL(response.url()).pathname),
		);
		await dragCard(page, { date: TUE, title: "Book the car service" }, THU);

		expect((await patched).status()).toBe(200);
		await expect(card(page, THU, "Book the car service")).toBeVisible();
		await expect(card(page, TUE, "Book the car service")).toHaveCount(0);
		await expect(page.getByRole("complementary")).toHaveCount(0);
		await expect.poll(() => requests.patches.length).toBe(1);
		expect(requests.patches[0]?.body).toEqual({ dueDate: THU });
		expect(await taskOf(origin, token, seeded.carService)).toMatchObject({
			dueDate: THU,
			dueTime: "10:30",
		});

		await page.reload();
		await expect(upcomingHeading(page)).toBeVisible();
		await expect(card(page, THU, "Book the car service")).toBeVisible();
		await expect(card(page, TUE, "Book the car service")).toHaveCount(0);
	});
});

test("REQ-003 dragging a weekly-on-Monday task to Wed lands it on the next Monday with Moved to Mon 30 Nov", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, MON, "Weekly report")).toBeVisible();

		await dragCard(page, { date: MON, title: "Weekly report" }, WED);

		await expect(page.getByText("Moved to Mon 30 Nov")).toBeVisible();
		await expect(card(page, MON, "Weekly report")).toHaveCount(0);
		await expect(card(page, WED, "Weekly report")).toHaveCount(0);
		expect(await taskOf(origin, token, seeded.report)).toMatchObject({
			dueDate: NEXT_MON,
		});
	});
});

test("REQ-003 a refused PATCH returns the card to Tue and shows the Move error", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, TUE, "Book the car service")).toBeVisible();

		await page.route(
			(url) => /^\/tasks\/[^/]+$/.test(url.pathname),
			(route) =>
				route.request().method() === "PATCH"
					? route.fulfill({
							status: 500,
							contentType: "application/json",
							body: JSON.stringify({ error: "failed" }),
						})
					: route.fallback(),
		);
		await dragCard(page, { date: TUE, title: "Book the car service" }, THU);

		await expect(page.getByText(MOVE_FAILED)).toBeVisible();
		await expect(card(page, TUE, "Book the car service")).toBeVisible();
		await expect(card(page, THU, "Book the car service")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
		expect(await taskOf(origin, token, seeded.carService)).toMatchObject({
			dueDate: TUE,
		});
	});
});

test("REQ-003 at 390 a mouse drag sends no PATCH and the view shows no drag hint", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		const requests = record(page);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(checkbox(page, "Book the car service")).toBeVisible();
		await expect(page.getByText(DRAG_HINT)).toHaveCount(0);

		const box = await rowOf(page, "Book the car service").boundingBox();
		if (box === null) throw new Error("no row to drag");
		const x = box.x + box.width * 0.6;
		await page.mouse.move(x, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(x, box.y + box.height / 2 + 150, { steps: 10 });
		await page.mouse.up();

		expect(requests.patches).toEqual([]);
		expect(await taskOf(origin, token, seeded.carService)).toMatchObject({
			dueDate: TUE,
		});
	});
});

test("REQ-003 REQ-004 the detail opens from the keyboard over the columns, and its Due date picker moves the task to Fri 27", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, TUE, "Book the car service")).toBeVisible();
		const before = await column(page, MON).boundingBox();

		await card(page, TUE, "Book the car service")
			.getByRole("button", { name: "Book the car service", exact: true })
			.focus();
		await page.keyboard.press("Enter");

		const panel = page.getByRole("complementary", {
			name: "Book the car service",
			exact: true,
		});
		await expect(panel).toBeVisible();
		// An overlay: the columns keep their width instead of making room.
		expect((await column(page, MON).boundingBox())?.width).toBe(before?.width);

		await panel.getByRole("button", { name: /^Due/ }).click();
		await panel
			.getByRole("button", { name: "Fri 27 Nov 2026", exact: true })
			.click();
		await panel.getByRole("button", { name: "Done", exact: true }).click();
		await page
			.getByRole("button", { name: "Close panel", exact: true })
			.click();

		await expect(card(page, FRI, "Book the car service")).toBeVisible();
		await expect(card(page, TUE, "Book the car service")).toHaveCount(0);
		expect(await taskOf(origin, token, seeded.carService)).toMatchObject({
			dueDate: FRI,
			dueTime: "10:30",
		});
	});
});

test("REQ-004 at 390 a row opens the detail full screen", async ({ page }) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);

		await rowOf(page, "Call the dentist")
			.getByRole("button", { name: "Call the dentist", exact: true })
			.click();

		// Full screen, the detail is a section named by the task title, with a Back button.
		const panel = page.getByRole("region", {
			name: "Call the dentist",
			exact: true,
		});
		await expect(panel).toBeVisible();
		await expect(
			panel.getByRole("button", { name: "Back", exact: true }),
		).toBeVisible();
		// The M8 detail fills the shell's content area, which has 20 px of padding on each side.
		await expect(upcomingHeading(page)).toBeHidden();
		const box = await panel.boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(NARROW.width - 2 * 20 - 2);
	});
});

test("REQ-003 a 4 px press on a card opens its detail and sends no PATCH", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		const seeded = await seedWeek(origin, token);
		const requests = record(page);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		const target = card(page, TUE, "Book the car service");
		await expect(target).toBeVisible();

		const box = await target
			.getByRole("button", { name: "Book the car service", exact: true })
			.boundingBox();
		if (box === null) throw new Error("no card to press");
		const at = { x: box.x + 10, y: box.y + box.height / 2 };
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + 4, at.y, { steps: 2 });
		await page.mouse.up();

		await expect(
			page.getByRole("complementary", {
				name: "Book the car service",
				exact: true,
			}),
		).toBeVisible();
		expect(requests.patches).toEqual([]);
		expect(await taskOf(origin, token, seeded.carService)).toMatchObject({
			dueDate: TUE,
		});
	});
});

test("REQ-004 AC-18 at 390 Next week shows the month label Nov – Dec", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(page.getByText("November", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Next week" }).click();

		await expect(page.getByText("Nov – Dec", { exact: true })).toBeVisible();
		await expect(page.getByText("November", { exact: true })).toHaveCount(0);
	});
});

test("REQ-004 REQ-007 AC-28 a refused complete (the device revoked) returns the client to Connect", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, FRI, "Buy a gift")).toBeVisible();

		const current = await page.request.get(`${origin}/tokens/current`);
		expect(current.status()).toBe(200);
		const { id } = (await current.json()) as { id: string };
		const revoked = await fetch(`${origin}/tokens/${id}`, {
			method: "DELETE",
			headers: { authorization: `Bearer ${token}` },
		});
		expect(revoked.status).toBe(204);

		await checkbox(page, "Buy a gift").click();

		await expect(
			page.getByRole("heading", {
				level: 1,
				name: "Connect to your server",
				exact: true,
			}),
		).toBeVisible();
	});
});

test("REQ-005 AC-21 AC-23 Add task in Thu's column opens quick add with the chip Thu 26 Nov; Call Anna saves due Thu 26 Nov in Inbox and appears in that column", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, THU, "Call the dentist")).toBeVisible();

		await column(page, THU).getByRole("button", { name: "Add task" }).click();
		await expect(newTaskDialog(page)).toBeVisible();
		await expect(quickAddField(page)).toBeFocused();
		await quickAddField(page).pressSequentially("Call Anna");
		await expect(chipList(page).getByText("Thu 26 Nov")).toBeVisible();

		const requested = createRequest(page);
		const created = page.waitForResponse(
			(response) =>
				response.request().method() === "POST" &&
				new URL(response.url()).pathname === "/tasks",
		);
		await dialogSubmit(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Call Anna",
			dueDate: THU,
		});
		await expect(newTaskDialog(page)).toHaveCount(0);

		await expect(card(page, THU, "Call Anna")).toBeVisible();
		const { id } = (await (await created).json()) as { id: string };
		expect(
			await api<{ project: unknown; dueDate: string }>(
				origin,
				token,
				"GET",
				`/tasks/${id}`,
			),
		).toMatchObject({ project: null, dueDate: THU });
	});
});

test("REQ-005 AC-21 a typed date wins over the column's day: Call Anna tomorrow saves due Mon 23 Nov", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(card(page, THU, "Call the dentist")).toBeVisible();

		await column(page, THU).getByRole("button", { name: "Add task" }).click();
		await quickAddField(page).pressSequentially("Call Anna tomorrow");
		await expect(chipList(page).getByText("Tomorrow")).toBeVisible();
		await expect(chipList(page).getByText("Thu 26 Nov")).toHaveCount(0);

		const requested = createRequest(page);
		await dialogSubmit(page).click();
		expect((await requested).postDataJSON()).toEqual({
			title: "Call Anna",
			dueDate: MON,
		});
		await expect(card(page, MON, "Call Anna")).toBeVisible();
	});
});

test("REQ-005 AC-23 at 390 the add button uses the pressed day: the first day, then Thu 26 Nov", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await page.goto(`${origin}/#/upcoming`);
		await expect(upcomingHeading(page)).toBeVisible();

		await page.getByRole("button", { name: "Add task", exact: true }).click();
		await quickAddField(page).pressSequentially("Call Anna");
		await expect(chipList(page).getByText("Tomorrow")).toBeVisible();
		await newTaskDialog(page).press("Escape");
		await expect(newTaskDialog(page)).toHaveCount(0);

		await page.getByRole("button", { name: "Thursday 26 November" }).click();
		await page.getByRole("button", { name: "Add task", exact: true }).click();
		await quickAddField(page).pressSequentially("Call Anna");
		await expect(chipList(page).getByText("Thu 26 Nov")).toBeVisible();
	});
});

test("AC-16 Plan the week on the all-done Today card opens Upcoming on its first page", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		// The real day, as the Today journeys: completing the task today is what makes the card all-done.
		const today = new Intl.DateTimeFormat("en-CA", {
			timeZone: "UTC",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(new Date());
		await api(origin, token, "POST", "/tasks", {
			title: "Water plants",
			dueDate: today,
		});
		await signIn(page, origin, token);
		await expect(todayHeading(page)).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Plan the week" }),
		).toHaveCount(0);

		await checkbox(page, "Water plants").click();
		await expect(
			page.getByText("Nothing left for today", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Plan the week" }).click();

		await expect(upcomingHeading(page)).toBeVisible();
		expect(await page.evaluate(() => window.location.hash)).toBe("#/upcoming");
		await expect(
			page.getByRole("button", { name: "Previous week" }),
		).toBeDisabled();
	});
});

test("REQ-004 AC-20 the sidebar lists Inbox, Today, Upcoming without a count; #/upcoming survives a reload and back returns to Today", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await seedWeek(origin, token);
		await signIn(page, origin, token, { now: SUNDAY });
		await expect(todayHeading(page)).toBeVisible();

		const links = sidebar(page).getByRole("link");
		await expect(links.nth(0)).toHaveAccessibleName(/^Inbox/);
		await expect(links.nth(1)).toHaveAccessibleName(/^Today/);
		await expect(links.nth(2)).toHaveAccessibleName("Upcoming");

		await links.nth(2).click();
		await expect(upcomingHeading(page)).toBeVisible();
		expect(await page.evaluate(() => window.location.hash)).toBe("#/upcoming");

		await page.reload();
		await expect(upcomingHeading(page)).toBeVisible();

		await page.goBack();
		await expect(todayHeading(page)).toBeVisible();
	});
});

test("REQ-004 AC-20 at 390 the tab bar has Today, Upcoming, Browse", async ({
	page,
}) => {
	await withSetupServer(async ({ origin, setupCode }) => {
		const token = await claim(origin, setupCode);
		await signIn(page, origin, token, { size: NARROW, now: SUNDAY });
		await expect(todayHeading(page)).toBeVisible();

		const tabs = tabBar(page).getByRole("button");
		await expect(tabs).toHaveText(["Today", "Upcoming", "Search", "Browse"]);
		await tabs.nth(1).click();
		await expect(upcomingHeading(page)).toBeVisible();
		await expect(tabs.nth(1)).toHaveAttribute("aria-current", "page");
	});
});

test("REQ-010 AC-34 AC-35 against connect, today, quick-add, task-detail and projects the update screen names Upcoming; after continue there is no Upcoming row, tab or Plan the week, #/upcoming shows Today and no /upcoming request is sent", async ({
	page,
}) => {
	await withSetupServer(
		async ({ origin, setupCode }) => {
			const token = await claim(origin, setupCode);
			// The page's clock is Sunday 22 Nov: the one task due that day is Today's only
			// task, and the week's tasks are in the future, whatever the real date is.
			await api(origin, token, "POST", "/tasks", {
				title: "Water plants",
				dueDate: "2026-11-22",
			});
			await seedWeek(origin, token);
			const requests = record(page);
			await signIn(page, origin, token, { now: SUNDAY });

			await expect(
				page.getByRole("heading", {
					level: 1,
					name: "Your server needs an update",
					exact: true,
				}),
			).toBeVisible();
			await expect(page.getByText("Upcoming").first()).toBeVisible();
			await page
				.getByRole("button", {
					name: "Continue with limited features",
					exact: true,
				})
				.click();
			await expect(todayHeading(page)).toBeVisible();

			// At 1440 the M8 shell has its sidebar, with no Upcoming row.
			await expect(sidebar(page)).toBeVisible();
			await expect(
				sidebar(page).getByRole("link", { name: "Upcoming" }),
			).toHaveCount(0);

			// The last task of Today done: the all-done card has no Plan the week.
			await checkbox(page, "Water plants").click();
			await expect(
				page.getByText("Nothing left for today", { exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Plan the week" }),
			).toHaveCount(0);

			await page.evaluate(() => {
				window.location.hash = "#/upcoming";
			});
			await expect(todayHeading(page)).toBeVisible();
			await expect(upcomingHeading(page)).toHaveCount(0);
			expect(await page.evaluate(() => window.location.hash)).toBe(
				"#/upcoming",
			);

			// At 390 the visible tab bar is exactly Today and Browse.
			await page.setViewportSize(NARROW);
			await expect(tabBar(page).getByRole("button")).toHaveText([
				"Today",
				"Browse",
			]);

			expect(
				requests.all.filter((path) => path.startsWith("/upcoming")),
			).toEqual([]);
		},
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
