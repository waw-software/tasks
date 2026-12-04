// The desktop task detail (P11) and the P12 quick-add labels against a real server. The
// first journey creates the task through the desktop quick add with a painted label, then
// opens, completes and deletes it. The second proves the whole AC-34 list for a server that
// advertises only ['connect','today','quick-add'], through a recording proxy in front of
// the server (method, path and top-level body keys only: never a header or a value).

import { expect, test } from "@playwright/test";
import { Client } from "pg";
import type { Locator, Page } from "playwright";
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
const HINT_DESKTOP =
	"Type it the way you say it: dates, p1 to p4. The shortcut works from any app while WAW Tasks is running.";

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

/** A request with the Bearer token straight to the server; a JSON type only with a body. */
function api(
	origin: string,
	path: string,
	token: string,
	body: unknown,
): Promise<Response> {
	return fetch(`${origin}${path}`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
	});
}

/** Creates a task straight on the server and returns its id. */
async function createTask(
	origin: string,
	token: string,
	task: Record<string, unknown>,
): Promise<string> {
	const response = await api(origin, "/tasks", token, task);
	expect(response.status).toBe(201);
	const { id } = (await response.json()) as { id: string };
	return id;
}

type OpenNext = {
	id: string;
	due_date: string | null;
	subtasks: number;
	labels: string[];
};

/** The open, not deleted task with this title and its open subtasks and labels; null while there is none. */
async function openTask(
	databaseUrl: string,
	title: string,
	dueDate: string,
): Promise<OpenNext | null> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<{ id: string; due_date: string }>(
			"select id, due_date::text as due_date from tasks where title = $1 and due_date = $2 and completed_at is null and deleted_at is null and parent_id is null",
			[title, dueDate],
		);
		const row = rows[0];
		if (row === undefined) {
			return null;
		}
		const subtasks = await client.query<{ n: string }>(
			"select count(*) as n from tasks where parent_id = $1 and completed_at is null and deleted_at is null",
			[row.id],
		);
		const labels = await client.query<{ name: string }>(
			"select l.name from task_labels tl join labels l on l.id = tl.label_id where tl.task_id = $1 order by lower(l.name)",
			[row.id],
		);
		return {
			id: row.id,
			due_date: row.due_date,
			subtasks: Number(subtasks.rows[0]?.n ?? 0),
			labels: labels.rows.map((label) => label.name),
		};
	} finally {
		await client.end();
	}
}

/** The id of the completed top-level task with this title; null while there is none. */
async function completedTaskId(
	databaseUrl: string,
	title: string,
): Promise<string | null> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<{ id: string }>(
			"select id from tasks where title = $1 and completed_at is not null and parent_id is null",
			[title],
		);
		return rows[0]?.id ?? null;
	} finally {
		await client.end();
	}
}

/** Whether the task and each of its subtasks have deleted_at set. */
async function deletedState(
	databaseUrl: string,
	id: string,
): Promise<{ task: boolean; subtasks: number; deletedSubtasks: number }> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const task = await client.query<{ deleted: boolean }>(
			"select deleted_at is not null as deleted from tasks where id = $1",
			[id],
		);
		const subtasks = await client.query<{ total: string; deleted: string }>(
			"select count(*) as total, count(deleted_at) as deleted from tasks where parent_id = $1",
			[id],
		);
		return {
			task: task.rows[0]?.deleted === true,
			subtasks: Number(subtasks.rows[0]?.total ?? 0),
			deletedSubtasks: Number(subtasks.rows[0]?.deleted ?? 0),
		};
	} finally {
		await client.end();
	}
}

function todayHeading(win: Page): Locator {
	return win.getByRole("heading", { level: 2, name: "Today", exact: true });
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

test("REQ-003 AC-13 open, complete, next on; REQ-002 AC-08 subtasks; delete", async () => {
	await withSetupServer(({ origin, setupCode, databaseUrl }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const label = await api(origin, "/labels", owner, { name: "money" });
			expect(label.status).toBe(201);
			// A second open task keeps Today out of the all-done state.
			await createTask(origin, owner, {
				title: "Water plants",
				dueDate: localDate(new Date(), zone),
			});
			const { launch } = await launched(defer, origin);
			const { win } = await launch();
			await connect(win, origin, owner);
			await expect(todayHeading(win)).toBeVisible();

			// Created through the desktop quick add; the first new hue is green.
			await addTaskButton(win).click();
			await expect(newTaskDialog(win)).toBeVisible();
			await expect(field(win)).toBeFocused();
			await field(win).pressSequentially(
				"Pay rent every day at 9:00 p1 @money",
			);
			await expect(mirrorSpans(win, "label")).toHaveCount(1);
			await expect(mirrorSpans(win, "label")).toHaveText("@money");
			await expect(mirrorSpans(win, "label")).toHaveAttribute(
				"data-color",
				"green",
			);
			const chip = chipList(win).locator('li[data-kind="label"]');
			await expect(chip).toHaveText("@money");
			await expect(chip).toHaveAttribute("data-color", "green");
			await submitButton(win).click();
			await expect(newTaskDialog(win)).toHaveCount(0);
			await expect(todayRow(win, "Pay rent")).toContainText("@money");

			// Open it: the panel, the row selected.
			await titleButton(win, "Pay rent").click();
			const panel = panelOf(win, "Pay rent");
			await expect(panel).toBeVisible();
			await expect(todayRow(win, "Pay rent")).toHaveAttribute(
				"aria-current",
				"true",
			);

			// Three subtasks, one checked.
			await panel
				.getByRole("button", { name: "Add subtask", exact: true })
				.click();
			const subtaskField = panel.getByRole("textbox", {
				name: "New subtask",
				exact: true,
			});
			for (const title of ["Call landlord", "Send receipt", "Book repair"]) {
				await subtaskField.fill(title);
				await subtaskField.press("Enter");
				await expect(
					panel.getByRole("checkbox", { name: title, exact: true }),
				).toBeVisible();
			}
			await subtaskField.press("Escape");
			await panel
				.getByRole("checkbox", { name: "Call landlord", exact: true })
				.click();
			await expect(
				panel.getByRole("heading", { name: "SUBTASKS · 1 OF 3", exact: true }),
			).toBeVisible();
			await expect(todayRow(win, "Pay rent")).toContainText("1 of 3 subtasks");

			// Complete it: "every day" makes the next occurrence tomorrow, whether the
			// first one was today or earlier (the later of the due date and today).
			await panel
				.getByRole("checkbox", { name: "Completed", exact: true })
				.click();
			await expect(
				panel.getByText(/^Next on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/),
			).toBeVisible();

			const tomorrow = localDate(new Date(Date.now() + 24 * 3_600_000), zone);
			await expect
				.poll(() => openTask(databaseUrl, "Pay rent", tomorrow))
				.toMatchObject({ due_date: tomorrow, subtasks: 3, labels: ["money"] });
			const next = await openTask(databaseUrl, "Pay rent", tomorrow);
			if (next === null) {
				throw new Error("The next Pay rent row disappeared");
			}
			// The Tomorrow preview rows cannot be opened, so the delete runs on the
			// completed original, whose panel is still open.
			const originalId = await completedTaskId(databaseUrl, "Pay rent");
			if (originalId === null) {
				throw new Error("The completed Pay rent row is missing");
			}
			expect(originalId).not.toBe(next.id);

			await expect(panel).toBeVisible();
			await panel
				.getByRole("button", { name: "More actions", exact: true })
				.click();
			await panel
				.getByRole("menuitem", { name: "Delete task", exact: true })
				.click();
			const dialog = win.getByRole("dialog", { name: "Delete “Pay rent”?" });
			await expect(dialog).toBeVisible();
			await expect(
				dialog.getByText("Its 3 subtasks are deleted with it.", {
					exact: true,
				}),
			).toBeVisible();
			await dialog.getByRole("button", { name: "Delete", exact: true }).click();

			await expect(panelOf(win, "Pay rent")).toHaveCount(0);
			await expect
				.poll(() => deletedState(databaseUrl, originalId))
				.toEqual({ task: true, subtasks: 3, deletedSubtasks: 3 });
			// The next occurrence is a task of its own: it stays open, with its subtasks.
			expect(await deletedState(databaseUrl, next.id)).toEqual({
				task: false,
				subtasks: 3,
				deletedSubtasks: 0,
			});
		}),
	);
});

test("REQ-010 AC-34 fixture ['connect','today','quick-add'] through the request recorder", async () => {
	// Positive arm: a full server, the app behind a recorder.
	await withSetupServer(({ origin, setupCode }) =>
		withCleanup(async (defer) => {
			const owner = await claim(origin, setupCode);
			const recorder = await startRequestRecorder(origin);
			defer(() => recorder.close());
			const id = await createTask(origin, owner, {
				title: "Water plants",
				dueDate: localDate(new Date(), zone),
			});
			const { launch } = await launched(defer, recorder.url);
			const { win } = await launch();
			await connect(win, recorder.url, owner);
			await expect(todayHeading(win)).toBeVisible();

			await todayRow(win, "Water plants")
				.getByRole("checkbox", { name: "Water plants", exact: true })
				.click();
			await expect
				.poll(() =>
					recorded(
						recorder.requests(),
						"POST",
						new RegExp(`^/tasks/${id}/complete$`),
					).map((request) => request.bodyKeys),
				)
				.toEqual([["date"]]);

			await addTaskButton(win).click();
			await expect(newTaskDialog(win)).toBeVisible();
			await field(win).pressSequentially(SENTENCE);
			await expect(mirrorSpans(win, "label")).toHaveCount(1);
			await expect(
				newTaskDialog(win).getByRole("button", {
					name: "Set labels",
					exact: true,
				}),
			).toBeVisible();
		}),
	);

	// Fixture arm: the server advertises only connect, today and quick-add.
	await withSetupServer(
		({ origin, setupCode }) =>
			withCleanup(async (defer) => {
				const owner = await claim(origin, setupCode);
				const recorder = await startRequestRecorder(origin);
				defer(() => recorder.close());
				await createTask(origin, owner, {
					title: "Pay rent",
					dueDate: localDate(new Date(), zone),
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

				// U1: the row has no open affordance.
				await expect(todayRow(win, "Pay rent")).toBeVisible();
				await expect(titleButton(win, "Pay rent")).toHaveCount(0);

				await todayRow(win, "Pay rent")
					.getByRole("checkbox", { name: "Pay rent", exact: true })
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

				await addTaskButton(win).click();
				await expect(newTaskDialog(win)).toBeVisible();
				await field(win).pressSequentially(SENTENCE);
				await expect(chipList(win).getByRole("listitem")).toHaveText([
					"Every month on the 1st",
					"09:00",
					"Priority 1",
				]);

				// U2: no @label highlight (the other kinds are still painted).
				await expect(mirrorSpans(win, "recurrence")).toHaveCount(1);
				await expect(mirrorSpans(win, "label")).toHaveCount(0);
				// U3: no label chip (the exact chip list above), and U4: no Set labels.
				await expect(
					chipList(win).locator('li[data-kind="label"]'),
				).toHaveCount(0);
				const dialog = newTaskDialog(win);
				await expect(
					dialog.getByRole("button", { name: "Set labels", exact: true }),
				).toHaveCount(0);
				// U7: the M6 desktop hint.
				await expect(
					dialog.getByText(HINT_DESKTOP, { exact: true }),
				).toBeVisible();

				await dialog
					.getByRole("button", { name: "Set date", exact: true })
					.click();
				await expect(
					dialog.getByRole("radio", { name: "Tomorrow", exact: true }),
				).toBeVisible();
				// U5: no calendar month step. U6: no Repeat button.
				await expect(
					dialog.getByRole("button", { name: "Next month", exact: true }),
				).toHaveCount(0);
				await expect(
					dialog.getByRole("button", { name: /^Repeat/ }),
				).toHaveCount(0);

				await submitButton(win).click();
				await expect
					.poll(() => recorded(recorder.requests(), "POST", /^\/tasks$/).length)
					.toBe(1);

				const requests = recorder.requests();
				// R1: no read, edit or delete of a single task.
				expect(
					requests.filter(
						(request) =>
							["GET", "PATCH", "DELETE"].includes(request.method) &&
							/^\/tasks\/[^/]+$/.test(request.path),
					),
				).toEqual([]);
				// R2: no label request.
				expect(
					requests.filter((request) => request.path.startsWith("/labels")),
				).toEqual([]);
				// R3: the complete request has no body.
				const complete = recorded(
					requests,
					"POST",
					/^\/tasks\/[^/]+\/complete$/,
				);
				expect(complete.map((request) => request.bodyKeys)).toEqual([null]);
				// R4: the create has no labels, description or parentId, and the title keeps its @mention.
				const [create] = recorded(requests, "POST", /^\/tasks$/);
				expect(create?.bodyKeys).not.toBeNull();
				for (const key of ["labels", "description", "parentId"]) {
					expect(create?.bodyKeys).not.toContain(key);
				}
				expect(create?.titleHasAt).toBe(true);
			}),
		{ capabilities: ["connect", "today", "quick-add"] },
	);
});
