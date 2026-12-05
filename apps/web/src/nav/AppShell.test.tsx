import {
	act,
	cleanup,
	fireEvent,
	render,
	renderHook,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type {
	ConnectionView,
	ConnectResult,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	WebConnectAdapter,
} from "@waw/api-contract/connect";
import type { ProjectListView } from "@waw/api-contract/today";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { ConnectFlow } from "../connect/ConnectFlow.tsx";
import {
	archivedTasksFixture,
	galleryLabels,
	homeTasksFixture,
	inboxFixture,
	sectionPages,
} from "../task-detail/task-detail-fixtures.ts";
import {
	FIXTURE_DATE,
	fixtureTask,
	galleryProjectList,
	PROJECT_IDS,
	projectsData,
} from "../today/today-fixtures.ts";
import { AppShell, type AppShellProps } from "./AppShell.tsx";
import { type Nav, useNav } from "./useNav.ts";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

// jsdom has no modal dialog methods.
beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function showModal() {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function close() {
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	window.location.hash = "";
});

// Answers the "(width < Npx)" queries as a viewport of the given width would.
function stubViewport(width: number) {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: width < Number(/\d+/.exec(query)?.[0]),
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
}

const STATUS = "home-server · connected";

type ListReply = Awaited<ReturnType<ProjectsBridge["list"]>>;

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function fakeProjects(list: ProjectsBridge["list"]): ProjectsBridge {
	const unscripted = () => Promise.reject(new Error("unscripted"));
	return {
		list,
		sections: unscripted,
		tasks: unscripted,
		cascade: unscripted,
		inbox: unscripted,
		create: unscripted,
		update: unscripted,
		remove: unscripted,
		createSection: unscripted,
		renameSection: unscripted,
		removeSection: unscripted,
		move: unscripted,
		updateLabel: unscripted,
		removeLabel: unscripted,
	};
}

/** `list` answers its replies in order, then repeats the last one. */
function scriptedList(...replies: ListReply[]) {
	let next = 0;
	return vi.fn<ProjectsBridge["list"]>(async () => {
		const reply = replies[Math.min(next, replies.length - 1)];
		next += 1;
		if (reply === undefined) throw new Error("no reply scripted");
		return reply;
	});
}

const never = () => new Promise<never>(() => {});

function fakeTasks(): TasksBridge {
	return {
		today: async (query) => ok({ ...projectsData, date: query.date }),
		setCompleted: async (id) =>
			ok(
				fixtureTask({
					id,
					title: "Pay rent",
					completedAt: "2026-11-22T10:00:00.000Z",
				}),
			),
		parse: never,
		cancelParse: async () => {},
		create: never,
	};
}

function fakeDetail(): TaskDetailBridge {
	return {
		get: never,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ok(galleryLabels),
		createLabel: never,
	};
}

function props(
	list: ProjectsBridge["list"],
	extra: Partial<AppShellProps> = {},
): AppShellProps {
	const pairing: PairingBridge = { issue: never };
	return {
		tasks: fakeTasks(),
		detail: { bridge: fakeDetail(), today: () => FIXTURE_DATE },
		projects: fakeProjects(list),
		host: "home-server",
		today: () => FIXTURE_DATE,
		hasCapability: () => true,
		quickAdd: { requests: { subscribe: () => () => {} }, open: vi.fn() },
		pairing,
		onUnauthorized: async () => {},
		onSignOut: vi.fn(),
		signOutPending: false,
		limited: false,
		onCheckAgain: vi.fn(),
		...extra,
	};
}

async function show(all: AppShellProps) {
	await act(async () => {
		render(<AppShell {...all} />);
	});
}

function names(elements: HTMLElement[]) {
	return elements.map((element) => element.getAttribute("aria-label"));
}

test("REQ-004 AC-20 ≥700 px shows the sidebar with Inbox 3, Today 5, Home 5 … pinned first, Archived (1), the status 'home-server · connected'", async () => {
	stubViewport(1440);
	await show(props(scriptedList(ok(galleryProjectList))));

	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(names(sidebar.getAllByRole("link"))).toEqual([
		"Inbox, 3 tasks",
		"Today, 5 tasks",
		"Personal, 4 tasks",
		"Home, 5 tasks",
		"Garden, 1 task",
		"Work, 9 tasks",
	]);
	expect(
		sidebar.getByRole("link", { name: "Inbox, 3 tasks" }).getAttribute("href"),
	).toBe("#/inbox");
	expect(
		sidebar
			.getByRole("link", { name: "Today, 5 tasks" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(
		sidebar
			.getByRole("link", { name: "Garden, 1 task" })
			.getAttribute("data-depth"),
	).toBe("1");
	expect(
		sidebar
			.getByRole("link", { name: "Home, 5 tasks" })
			.getAttribute("data-depth"),
	).toBe("0");

	const archived = screen.getByRole("button", { name: "Archived (1)" });
	expect(archived.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(archived);
	expect(screen.getByRole("link", { name: "Old, 2 tasks" })).toBeTruthy();

	expect(screen.getByRole("button", { name: STATUS })).toBeTruthy();
	expect(screen.queryByText("Upcoming")).toBeNull();
	expect(screen.queryByText("Filters")).toBeNull();
	expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
	expect(
		screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent),
	).toEqual(["WAW Tasks"]);
	expect(screen.getAllByRole("main")).toHaveLength(1);
	expect(screen.getByText("@money")).toBeTruthy();
	expect(screen.queryByRole("button", { name: "@money" })).toBeNull();
	expect(screen.queryByRole("link", { name: "@money" })).toBeNull();
	expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
});

test("REQ-004 AC-20 <700 px shows a tab bar with exactly Today and Browse", async () => {
	stubViewport(390);
	await show(props(scriptedList(ok(galleryProjectList))));

	const main = screen.getByRole("navigation", { name: "Main" });
	expect(
		Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
	).toEqual(["Today", "Browse"]);
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
	expect(screen.queryByRole("navigation", { name: "Sidebar" })).toBeNull();
	expect(
		screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent),
	).toEqual(["WAW Tasks"]);

	await act(async () => {
		fireEvent.click(within(main).getByRole("button", { name: "Browse" }));
	});

	expect(window.location.hash).toBe("#/browse");
	expect(
		await screen.findByRole("heading", { level: 2, name: "Browse" }),
	).toBeTruthy();
	expect(await screen.findByRole("button", { name: STATUS })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
});

test("REQ-004 AC-20 the status menu has Pair a phone and Sign out", async () => {
	stubViewport(1440);
	const all = props(scriptedList(ok(galleryProjectList)));
	await show(all);

	const status = screen.getByRole("button", { name: STATUS });
	expect(status.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(status);

	expect(status.getAttribute("aria-expanded")).toBe("true");
	expect(screen.getByRole("button", { name: "Pair a phone" })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
	expect(all.onSignOut).toHaveBeenCalledTimes(1);
	cleanup();

	await show(props(scriptedList(ok(galleryProjectList)), { pairing: null }));
	fireEvent.click(screen.getByRole("button", { name: STATUS }));
	expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Pair a phone" })).toBeNull();
});

test("REQ-004 AC-20 the status button closes its open menu, and a press outside closes it", async () => {
	stubViewport(1440);
	await show(props(scriptedList(ok(galleryProjectList))));

	// A real press: pointer down, mouse down, then the click.
	const press = (element: HTMLElement) => {
		fireEvent.pointerDown(element);
		fireEvent.mouseDown(element);
		fireEvent.click(element);
	};
	const status = screen.getByRole("button", { name: STATUS });

	press(status);
	expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
	expect(status.getAttribute("aria-expanded")).toBe("true");

	press(status);
	expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
	expect(status.getAttribute("aria-expanded")).toBe("false");

	press(status);
	expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
	// The menu listens for outside clicks from the next task on.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	press(screen.getByRole("heading", { level: 2, name: "Today" }));
	expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
	expect(status.getAttribute("aria-expanded")).toBe("false");
});

test("REQ-004 AC-20 one native click on the status row opens the menu and it stays open", async () => {
	stubViewport(1440);
	await show(props(scriptedList(ok(galleryProjectList))));
	const flags = globalThis as {
		IS_REACT_ACT_ENVIRONMENT?: boolean | undefined;
	};
	const before = flags.IS_REACT_ACT_ENVIRONMENT;
	const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
	// Outside act React runs the effects before the click reaches the document, as in a browser.
	flags.IS_REACT_ACT_ENVIRONMENT = false;
	// A script-dispatched event has no microtask checkpoint between listeners, a native one has:
	// flushSync on the way to the document runs the effects React has pending, as that checkpoint does.
	const checkpoint = () => flushSync(() => {});
	document.body.addEventListener("click", checkpoint);
	try {
		screen
			.getByRole("button", { name: STATUS })
			.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await tick();
		await tick();
		expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
	} finally {
		document.body.removeEventListener("click", checkpoint);
		flags.IS_REACT_ACT_ENVIRONMENT = before;
	}
});

test("REQ-010 AC-34 without projects renders the M7 Shell with no sidebar, tab bar or hash change", async () => {
	stubViewport(1440);
	const origin = "https://tasks.example.com";
	const view: ConnectionView = {
		serverUrl: origin,
		health: {
			apiVersion: 1,
			capabilities: ["connect", "today", "quick-add", "task-detail"],
		},
		persisted: true,
		limitedAccepted: true,
	};
	const adapter: WebConnectAdapter = {
		load: async () => ok(view),
		submit: never,
		recheck: never,
		acknowledgeLimited: never,
		signOut: never,
	};
	const calls: string[] = [];
	const recording = fakeProjects(async () => {
		calls.push("list");
		return ok(galleryProjectList);
	});
	for (const name of Object.keys(recording)) {
		const original = recording[name as keyof ProjectsBridge] as (
			...args: never[]
		) => unknown;
		(recording as Record<string, unknown>)[name] = (...args: never[]) => {
			calls.push(name);
			return original(...args);
		};
	}

	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={fakeTasks()}
				taskDetail={null}
				pairing={null}
				projects={recording}
			/>,
		);
	});

	expect(
		screen.getByRole("heading", { level: 1, name: "WAW Tasks" }),
	).toBeTruthy();
	expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
	expect(screen.queryByRole("navigation", { name: "Sidebar" })).toBeNull();
	expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add task" }));
	});
	expect(screen.getByRole("dialog", { name: "New task" })).toBeTruthy();
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
	});

	expect(window.location.hash).toBe("");
	expect(calls).toEqual([]);
});

test("REQ-004 AC-20 an unreachable refresh shows 'not reachable'", async () => {
	stubViewport(1440);
	await show(props(scriptedList({ ok: false, error: "unreachable" })));

	expect(screen.getByText("home-server · not reachable")).toBeTruthy();
	expect(screen.queryByText(STATUS)).toBeNull();
});

/** A shell whose projects bridge also answers the Inbox, a project's tasks and the sections. */
function projectRoutes(
	tasksFor: ProjectsBridge["tasks"] = async (id) =>
		ok(id === PROJECT_IDS.old ? archivedTasksFixture : homeTasksFixture),
) {
	const projects: ProjectsBridge = {
		...fakeProjects(scriptedList(ok(galleryProjectList))),
		inbox: async () => ok(inboxFixture),
		tasks: tasksFor,
		sections: async () => ok(sectionPages[0] as never),
		move: never,
	};
	return props(projects.list, { projects });
}

test("REQ-004 #/inbox shows Inbox with '3 to sort' and marks Inbox current in the sidebar", async () => {
	stubViewport(1440);
	window.location.hash = "#/inbox";
	await show(projectRoutes());

	expect(
		await screen.findByRole("heading", { level: 2, name: "Inbox" }),
	).toBeTruthy();
	expect(await screen.findByText("3 to sort")).toBeTruthy();
	expect(screen.queryByRole("heading", { level: 2, name: "Today" })).toBeNull();
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(
		sidebar
			.getByRole("link", { name: "Inbox, 3 tasks" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(
		sidebar
			.getByRole("link", { name: "Today, 5 tasks" })
			.getAttribute("aria-current"),
	).toBeNull();
	expect(window.location.hash).toBe("#/inbox");
});

test("REQ-004 #/project/<id> shows the project and marks it current in the sidebar", async () => {
	stubViewport(1440);
	window.location.hash = `#/project/${PROJECT_IDS.home}`;
	await show(projectRoutes());

	expect(
		await screen.findByRole("heading", { level: 2, name: "Home" }),
	).toBeTruthy();
	expect(await screen.findByText("5 tasks")).toBeTruthy();
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(
		sidebar
			.getByRole("link", { name: "Home, 5 tasks" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(window.location.hash).toBe(`#/project/${PROJECT_IDS.home}`);
});

test("REQ-004 a project that is gone shows 'This project no longer exists.' with a link to Today", async () => {
	stubViewport(1440);
	window.location.hash = `#/project/${PROJECT_IDS.home}`;
	await show(projectRoutes(async () => ({ ok: false, error: "not-found" })));

	expect(
		await screen.findByText("This project no longer exists."),
	).toBeTruthy();
	expect(screen.getByRole("link", { name: "Today" }).getAttribute("href")).toBe(
		"#/today",
	);
});

test("REQ-004 under 700 px Inbox and a project mark the Browse tab current", async () => {
	stubViewport(390);
	for (const hash of ["#/inbox", `#/project/${PROJECT_IDS.home}`]) {
		window.location.hash = hash;
		await show(projectRoutes());
		await screen.findByRole("heading", { level: 2, name: /Inbox|Home/ });

		const main = within(screen.getByRole("navigation", { name: "Main" }));
		expect(
			main.getByRole("button", { name: "Browse" }).getAttribute("aria-current"),
		).toBe("page");
		expect(
			main.getByRole("button", { name: "Today" }).getAttribute("aria-current"),
		).toBeNull();
		cleanup();
	}
});

test("REQ-004 the sidebar Add task on Inbox and Project opens quick add on Today; below 700 px Inbox and Project have no add button", async () => {
	stubViewport(1440);
	for (const hash of ["#/inbox", `#/project/${PROJECT_IDS.home}`]) {
		window.location.hash = hash;
		// Like the ConnectFlow emitter: a request with no listener is kept for the next one.
		const listeners = new Set<() => void>();
		let pending = false;
		const open = () => {
			if (listeners.size > 0) for (const l of [...listeners]) l();
			else pending = true;
		};
		const requests = {
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				if (pending) {
					pending = false;
					listener();
				}
				return () => {
					listeners.delete(listener);
				};
			},
		};
		await show({ ...projectRoutes(), quickAdd: { requests, open } });
		await screen.findByRole("heading", { level: 2, name: /Inbox|Home/ });
		expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Add task" }));
		});

		expect(window.location.hash).toBe("#/today");
		expect(
			await screen.findByRole("dialog", { name: "New task" }),
		).toBeTruthy();
		cleanup();
	}

	stubViewport(390);
	for (const hash of ["#/inbox", `#/project/${PROJECT_IDS.home}`]) {
		window.location.hash = hash;
		await show(projectRoutes());
		await screen.findByRole("heading", { level: 2, name: /Inbox|Home/ });
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
		cleanup();
	}
	stubViewport(1440);
	window.location.hash = "#/today";
	await show(projectRoutes());
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
	cleanup();

	stubViewport(390);
	window.location.hash = "#/inbox";
	await show(projectRoutes());
	await screen.findByRole("heading", { level: 2, name: "Inbox" });
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	cleanup();

	window.location.hash = "#/today";
	await show(projectRoutes());
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
	cleanup();

	// Narrow Browse has no add button today (P10) and keeps none.
	window.location.hash = "#/browse";
	await show(projectRoutes());
	await screen.findByRole("heading", { level: 2, name: "Browse" });
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	cleanup();

	// Wide Browse shows Today with its add button.
	stubViewport(1440);
	await show(projectRoutes());
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
});

test("REQ-004 AC-20 a completed Today task refreshes the counts", async () => {
	stubViewport(1440);
	const list = scriptedList(
		ok(galleryProjectList),
		ok({
			...galleryProjectList,
			counts: { inbox: 2, today: 5 },
		} satisfies ProjectListView),
	);
	await show(props(list));
	expect(screen.getByRole("link", { name: "Inbox, 3 tasks" })).toBeTruthy();
	expect(list).toHaveBeenCalledTimes(1);

	await act(async () => {
		fireEvent.click(await screen.findByRole("checkbox", { name: "Pay rent" }));
	});

	expect(
		await screen.findByRole("link", { name: "Inbox, 2 tasks" }),
	).toBeTruthy();
	expect(list).toHaveBeenCalledTimes(2);
});

test("REQ-005 a quick-add request on narrow Browse switches to Today and opens quick add", async () => {
	stubViewport(390);
	window.location.hash = "#/browse";
	// Like the ConnectFlow emitter: a request with no listener is kept for the next one.
	const listeners = new Set<() => void>();
	let pending = false;
	const open = vi.fn(() => {
		if (listeners.size > 0) for (const l of [...listeners]) l();
		else pending = true;
	});
	const hub = {
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			if (pending) {
				pending = false;
				listener();
			}
			return () => {
				listeners.delete(listener);
			};
		},
	};
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			quickAdd: { requests: hub, open },
		}),
	);
	await screen.findByRole("heading", { level: 2, name: "Browse" });
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();

	await act(async () => {
		for (const l of [...listeners]) l();
	});

	expect(window.location.hash).toBe("#/today");
	expect(await screen.findByRole("dialog", { name: "New task" })).toBeTruthy();
});

test("REQ-004 AC-20 on Browse the status menu sits right under the status pill", async () => {
	stubViewport(390);
	window.location.hash = "#/browse";
	await show(props(scriptedList(ok(galleryProjectList))));

	fireEvent.click(await screen.findByRole("button", { name: STATUS }));

	const signOut = screen.getByRole("button", { name: "Sign out" });
	const inbox = screen.getByRole("link", { name: "Inbox, 3 tasks" });
	expect(
		signOut.compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

test("REQ-004 AC-20 a failed Today load refreshes the server status, and a later success after an outage refreshes it again", async () => {
	stubViewport(1440);
	const list = scriptedList(
		ok(galleryProjectList),
		{ ok: false, error: "unreachable" },
		ok(galleryProjectList),
	);
	let todayCalls = 0;
	const tasks: TasksBridge = {
		...fakeTasks(),
		today: async (query) => {
			todayCalls += 1;
			return todayCalls === 1
				? { ok: false, error: "unreachable" }
				: ok({ ...projectsData, date: query.date });
		},
	};
	await show(props(list, { tasks }));

	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	expect(await screen.findByText("home-server · not reachable")).toBeTruthy();

	await act(async () => {
		fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
	});

	await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
	expect(await screen.findByText(STATUS)).toBeTruthy();
});

// Every inner call answers `reply`; `list` and `labels` answer what a refresh needs.
function navRig(reply: unknown) {
	const answer = () => Promise.resolve(reply) as never;
	const tasks: TasksBridge = {
		today: answer,
		parse: answer,
		cancelParse: async () => {},
		create: answer,
		setCompleted: answer,
	};
	const bridge: TaskDetailBridge = {
		get: answer,
		update: answer,
		remove: answer,
		complete: answer,
		addSubtask: answer,
		labels: async () => ok(galleryLabels),
		createLabel: answer,
	};
	const list = scriptedList(ok(galleryProjectList));
	const projects = fakeProjects(list);
	const detail = { bridge, today: () => FIXTURE_DATE };
	const hook = renderHook(() =>
		useNav({
			projects,
			tasks,
			detail,
			host: "home-server",
			today: () => FIXTURE_DATE,
			onUnauthorized: () => {},
		}),
	);
	return { hook, list };
}

const writes: [string, (nav: Nav) => Promise<unknown>][] = [
	["tasks.create", (nav) => nav.tasks.create({ title: "New" } as never)],
	[
		"tasks.setCompleted",
		(nav) => nav.tasks.setCompleted("id", true, "2026-11-22"),
	],
	[
		"detail.update",
		(nav) =>
			nav.detail?.bridge.update("id", { title: "New" }, "2026-11-22") as never,
	],
	["detail.remove", (nav) => nav.detail?.bridge.remove("id") as never],
	[
		"detail.complete",
		(nav) => nav.detail?.bridge.complete("id", true, "2026-11-22") as never,
	],
	[
		"detail.addSubtask",
		(nav) => nav.detail?.bridge.addSubtask("id", "Step") as never,
	],
	[
		"detail.createLabel",
		(nav) => nav.detail?.bridge.createLabel("new") as never,
	],
];

const replies: [string, unknown][] = [
	["success", { ok: true, value: { id: "reply" } }],
	["failure", { ok: false, error: "unreachable" }],
];

describe.each(writes)("REQ-004 AC-20 %s", (_, call) => {
	test.each(replies)(
		"every write through the nav bridges refreshes the counts, after success and after failure: %s",
		async (_outcome, reply) => {
			const { hook, list } = navRig(reply);
			await waitFor(() => expect(list).toHaveBeenCalledTimes(1));

			let returned: unknown;
			await act(async () => {
				returned = await call(hook.result.current);
			});

			expect(returned).toBe(reply);
			await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
		},
	);
});

test("REQ-004 AC-20 reads through the nav bridges do not refresh", async () => {
	const { hook, list } = navRig({ ok: true, value: [] });
	await waitFor(() => expect(list).toHaveBeenCalledTimes(1));

	await act(async () => {
		const { tasks, detail } = hook.result.current;
		await tasks.today({ date: "2026-11-22", tz: "UTC" });
		await tasks.parse({ text: "Buy milk", date: "2026-11-22" });
		await tasks.cancelParse();
		await detail?.bridge.get("id", "2026-11-22");
		await detail?.bridge.labels();
	});

	expect(list).toHaveBeenCalledTimes(1);
});
