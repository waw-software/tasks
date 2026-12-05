// Projects on the desktop (M8 P13) against a real server: the sidebar with counts and the
// server status, Move from the Inbox, quick add with #Home through the desktop shortcut, the
// Inbox route after a reload, and the AC-34 list for a server that advertises only
// ['connect','today','quick-add','task-detail'], through a recording proxy in front of the
// server (method, path and top-level body keys only: never a header or a value).

import { expect, test } from "@playwright/test";
import { Client } from "pg";
import type { ElectronApplication, Locator, Page } from "playwright";
import { type Defer, withCleanup } from "../src/cleanup.ts";
import {
	type RecordedRequest,
	startRequestRecorder,
} from "../src/request-recorder.ts";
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

const SENTENCE = "Pay rent every 1st at 9:00 p1 #Home @money";
const SHORTCUT_SENTENCE =
	"The shortcut works from any app while WAW Tasks is running.";
const HINT_WITH_PROJECTS = `Type it the way you say it: dates, p1 to p4, #project, @label. ${SHORTCUT_SENTENCE}`;
const HINT_WITHOUT_PROJECTS = `Type it the way you say it: dates, p1 to p4, @label. ${SHORTCUT_SENTENCE}`;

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

/** The project id and the title of every task whose title matches the SQL pattern. */
async function taskRows(
	databaseUrl: string,
	pattern: string,
): Promise<{ title: string; project_id: string | null }[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<{
			title: string;
			project_id: string | null;
		}>(
			"select title, project_id from tasks where title like $1 and deleted_at is null order by title",
			[pattern],
		);
		return rows;
	} finally {
		await client.end();
	}
}

/** The hash of the page's address. */
function hashOf(win: Page): Promise<string> {
	return win.evaluate(() => location.hash);
}

/** The "host:port" the shell prints for the server. */
function hostOf(origin: string): string {
	return new URL(origin).host;
}

/** The shortcut press: the main process listens for this app event. */
async function emitQuickAdd(app: ElectronApplication): Promise<void> {
	await app.evaluate(({ app: electronApp }) => {
		electronApp.emit("waw-quick-add");
	});
}

function todayHeading(win: Page): Locator {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
}

function inboxHeading(win: Page): Locator {
	return win.getByRole("heading", { level: 2, name: "Inbox", exact: true });
}

function sidebar(win: Page): Locator {
	return win.getByRole("navigation", { name: "Sidebar", exact: true });
}

function newTaskDialog(win: Page): Locator {
	return win.getByRole("dialog", { name: "New task" });
}

function field(win: Page): Locator {
	return newTaskDialog(win).getByRole("textbox", {
		name: "New task",
		exact: true,
	});
}

/** The dialog's own submit; the shell has an "Add task" button of the same name. */
function submitButton(win: Page): Locator {
	return newTaskDialog(win).getByRole("button", {
		name: "Add task",
		exact: true,
	});
}

function addTaskButton(win: Page): Locator {
	return win.getByRole("button", { name: "Add task", exact: true });
}

/** The chips of the "Understood as" list. */
function chipList(win: Page): Locator {
	return newTaskDialog(win).getByRole("list", { name: "Understood as" });
}

/** The highlighted spans of the mirror behind the field (aria-hidden: found by attribute). */
function mirrorSpans(win: Page, kind: string): Locator {
	return newTaskDialog(win).locator(
		`[data-part="mirror"] [data-kind="${kind}"]`,
	);
}

/** The row of a Today task, found through its checkbox. */
function todayRow(win: Page, title: string): Locator {
	return win
		.locator('section[data-group="today"] [data-part="row"]')
		.filter({ has: win.getByRole("checkbox", { name: title, exact: true }) });
}

/** The row's title as a button (it is one only when the detail can be opened). */
function titleButton(win: Page, title: string): Locator {
	return todayRow(win, title).getByRole("button", {
		name: title,
		exact: true,
	});
}

/** The detail panel, an <aside> named by the title. */
function panelOf(win: Page, title: string): Locator {
	return win.getByRole("complementary", { name: title, exact: true });
}

/** The recorded requests with this method whose path matches. */
function recorded(
	requests: readonly RecordedRequest[],
	method: string,
	path: RegExp,
): RecordedRequest[] {
	return requests.filter(
		(request) => request.method === method && path.test(request.path),
	);
}

test("REQ-004 AC-20 desktop sidebar lists Inbox, Today, Home with its count and the server status", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const home = await seed(origin, owner, "/projects", { name: "Home" });
			await seed(origin, owner, "/tasks", {
				title: "Pay rent",
				projectId: home,
			});
			await seed(origin, owner, "/tasks", {
				title: "Fix tap",
				projectId: home,
			});
			await seed(origin, owner, "/tasks", { title: "Buy stamps" });
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			const nav = sidebar(win);
			await expect(nav).toBeVisible();
			await expect(
				nav.getByRole("link", { name: "Inbox, 1 task", exact: true }),
			).toBeVisible();
			await expect(
				nav.getByRole("link", { name: "Today, 0 tasks", exact: true }),
			).toBeVisible();
			await expect(
				nav.getByRole("link", { name: "Home, 2 tasks", exact: true }),
			).toBeVisible();
			await expect(
				// The status button follows the nav element, so it is found from the window.
				win.getByRole("button", {
					name: `${hostOf(origin)} · connected`,
					exact: true,
				}),
			).toBeVisible();
		}),
	);
});

test("REQ-002 AC-12 desktop Move an Inbox task to Home changes the counts", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const home = await seed(origin, owner, "/projects", { name: "Home" });
			await seed(origin, owner, "/tasks", {
				title: "Pay rent",
				projectId: home,
			});
			await seed(origin, owner, "/tasks", {
				title: "Fix tap",
				projectId: home,
			});
			await seed(origin, owner, "/tasks", { title: "Buy stamps" });
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			const nav = sidebar(win);
			await nav
				.getByRole("link", { name: "Inbox, 1 task", exact: true })
				.click();
			await expect(inboxHeading(win)).toBeVisible();
			await win.getByRole("button", { name: "Move", exact: true }).click();
			const picker = win.getByRole("dialog", { name: "Move to", exact: true });
			await expect(picker).toBeVisible();
			await picker.getByRole("button", { name: "Home", exact: true }).click();

			await expect(
				nav.getByRole("link", { name: "Inbox, 0 tasks", exact: true }),
			).toBeVisible();
			await expect(
				nav.getByRole("link", { name: "Home, 3 tasks", exact: true }),
			).toBeVisible();
			await expect
				.poll(() => taskRows(databaseUrl, "Buy stamps"))
				.toEqual([{ title: "Buy stamps", project_id: home }]);
		}),
	);
});

test("REQ-005 AC-21 AC-22 AC-23 desktop quick add #Home highlights red, shows the chip Home and saves into Home", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const home = await seed(origin, owner, "/projects", { name: "Home" });
			const { launch } = await launched(defer, origin);
			const { app, win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await emitQuickAdd(app);
			await expect(newTaskDialog(win)).toBeVisible();
			await expect(field(win)).toBeFocused();
			await field(win).pressSequentially(SENTENCE);

			const mirror = newTaskDialog(win).locator(
				'[data-part="mirror"] [data-kind="project"][data-color="red"]',
			);
			await expect(mirror).toHaveCount(1);
			await expect(mirror).toHaveText("#Home");
			const chip = chipList(win).locator(
				'li[data-kind="project"][data-color="red"]',
			);
			await expect(chip).toHaveCount(1);
			await expect(chip).toHaveText("Home");
			await expect(
				newTaskDialog(win).getByText(HINT_WITH_PROJECTS, { exact: true }),
			).toBeVisible();

			await submitButton(win).click();
			await expect(newTaskDialog(win)).toHaveCount(0);
			await expect
				.poll(() => taskRows(databaseUrl, "Pay rent%"))
				.toEqual([{ title: "Pay rent", project_id: home }]);
		}),
	);
});

test("REQ-004 desktop #/inbox stays Inbox after a reload", async () => {
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			await seed(origin, owner, "/tasks", { title: "Buy stamps" });
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			await sidebar(win)
				.getByRole("link", { name: "Inbox, 1 task", exact: true })
				.click();
			await expect(inboxHeading(win)).toBeVisible();
			await expect.poll(() => hashOf(win)).toBe("#/inbox");

			await win.reload();

			await expect(inboxHeading(win)).toBeVisible();
			expect(await hashOf(win)).toBe("#/inbox");
		}),
	);
});

test("REQ-010 AC-34 desktop against connect, today, quick-add and task-detail through the request recorder", async () => {
	await withSetupServer(
		({ origin, setupCode, databaseUrl }) =>
			withCleanup(async (defer) => {
				const owner = await claim(origin, setupCode);
				const recorder = await startRequestRecorder(origin);
				defer(() => recorder.close());
				// The seeding goes straight to the server: the recorder sees only the app.
				const home = await seed(origin, owner, "/projects", { name: "Home" });
				await seed(origin, owner, "/labels", { name: "money" });
				const dueDate = localDate(new Date(), zone);
				// One task to complete and one to open: a completed row has no detail to open.
				await seed(origin, owner, "/tasks", {
					title: "Water plants",
					dueDate,
				});
				await seed(origin, owner, "/tasks", {
					title: "Dentist",
					dueDate,
					projectId: home,
				});
				const { launch } = await launched(defer, recorder.url);
				const { win } = await launch();
				await connect(win, recorder.url, owner);
				await expect(heading(win, UPDATE_TITLE)).toBeVisible();
				await win
					.getByRole("button", {
						name: "Continue with limited features",
						exact: true,
					})
					.click();
				await expect(todayHeading(win)).toBeVisible();

				// U1: the plain shell, with Add task and Sign out.
				await expect(sidebar(win)).toHaveCount(0);
				await expect(win.getByRole("navigation", { name: "Main" })).toHaveCount(
					0,
				);
				await expect(addTaskButton(win)).toBeVisible();
				await expect(
					win.getByRole("button", { name: "Sign out", exact: true }),
				).toBeVisible();
				// U2: no Browse and no Inbox entry.
				await expect(
					win.getByRole("link", { name: /^(Browse|Inbox)/ }),
				).toHaveCount(0);
				await expect(
					win.getByRole("button", { name: /^(Browse|Inbox)/ }),
				).toHaveCount(0);

				// U6: no project in the Today rows.
				await expect(todayRow(win, "Dentist")).toBeVisible();
				await expect(
					win.locator('section[data-group="today"] [data-part="project"]'),
				).toHaveCount(0);

				await todayRow(win, "Water plants")
					.getByRole("checkbox", { name: "Water plants", exact: true })
					.click();
				await expect
					.poll(
						() =>
							recorded(
								recorder.requests(),
								"POST",
								/^\/tasks\/[^/]+\/complete$/,
							).length,
					)
					.toBe(1);

				await titleButton(win, "Dentist").click();
				const panel = panelOf(win, "Dentist");
				await expect(panel).toBeVisible();
				// U5: no breadcrumb button (it names the project, or Inbox).
				await expect(
					panel.getByRole("button", { name: /^(Inbox|Home)/ }),
				).toHaveCount(0);

				// One edit through the detail, so R3 has a PATCH to inspect.
				await panel
					.getByRole("button", { name: "Dentist", exact: true })
					.click();
				// The panel is named by its title heading, which holds the field while it is
				// edited: the panel locator stops matching, so the field is found from the window.
				const titleField = win.getByRole("textbox", {
					name: "Title",
					exact: true,
				});
				await titleField.fill("Dentist visit");
				await titleField.press("Enter");
				await expect
					.poll(
						() =>
							recorded(recorder.requests(), "PATCH", /^\/tasks\/[^/]+$/).length,
					)
					.toBeGreaterThanOrEqual(1);

				await addTaskButton(win).click();
				await expect(newTaskDialog(win)).toBeVisible();
				await field(win).pressSequentially(SENTENCE);
				// U3: the label is still painted, the project is not (no mirror span, no chip).
				await expect(mirrorSpans(win, "label")).toHaveCount(1);
				await expect(mirrorSpans(win, "project")).toHaveCount(0);
				await expect(
					chipList(win).locator('li[data-kind="project"]'),
				).toHaveCount(0);
				// U4: the hint has no #project and ends with the shortcut sentence.
				await expect(
					newTaskDialog(win).getByText(HINT_WITHOUT_PROJECTS, { exact: true }),
				).toBeVisible();

				await submitButton(win).click();
				await expect(newTaskDialog(win)).toHaveCount(0);
				// R4: the title keeps "#Home", and no project is set.
				await expect
					.poll(async () =>
						(await taskRows(databaseUrl, "%#Home%")).map((row) => ({
							hasHome: row.title.includes("#Home"),
							project_id: row.project_id,
						})),
					)
					.toEqual([{ hasHome: true, project_id: null }]);

				const requests = recorder.requests();
				// R1: no request under /projects, /sections or /inbox.
				expect(
					requests.filter((request) =>
						/^\/(projects|sections|inbox)(\/|$)/.test(request.path),
					),
				).toEqual([]);
				// R2: no label edit or delete.
				expect(
					requests.filter(
						(request) =>
							["PATCH", "DELETE"].includes(request.method) &&
							/^\/labels\/[^/]+$/.test(request.path),
					),
				).toEqual([]);
				// R3: no create or edit of a task carries a project or a section.
				const writes = requests.filter(
					(request) =>
						(request.method === "POST" && request.path === "/tasks") ||
						(request.method === "PATCH" &&
							/^\/tasks\/[^/]+$/.test(request.path)),
				);
				expect(new Set(writes.map((write) => write.method))).toEqual(
					new Set(["PATCH", "POST"]),
				);
				for (const write of writes) {
					expect(write.bodyKeys).not.toBeNull();
					for (const key of ["projectId", "sectionId"]) {
						expect(write.bodyKeys).not.toContain(key);
					}
				}
				// U7: the hash stays empty.
				expect(await hashOf(win)).toBe("");
			}),
		{ capabilities: ["connect", "today", "quick-add", "task-detail"] },
	);
});
