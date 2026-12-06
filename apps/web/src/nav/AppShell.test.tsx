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
	FiltersBridge,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
	WebConnectAdapter,
} from "@waw/api-contract/connect";
import type {
	FilterSummaryView,
	LabelCountView,
	NewTaskInput,
	ParseView,
	ProjectListView,
} from "@waw/api-contract/today";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { ConnectFlow } from "../connect/ConnectFlow.tsx";
import { filterWith, weekTasksReply } from "../filters/filters-fixtures.ts";
import {
	FILTER_IDS,
	galleryFilters,
	searchReply,
} from "../search/search-fixtures.ts";
import {
	archivedTasksFixture,
	galleryLabels,
	homeTasksFixture,
	inboxFixture,
	sectionPages,
} from "../task-detail/task-detail-fixtures.ts";
import {
	allDoneData,
	FIXTURE_DATE,
	fixtureTask,
	galleryProjectList,
	PROJECT_IDS,
	projectsData,
} from "../today/today-fixtures.ts";
import { weekReply } from "../upcoming/upcoming-fixtures.ts";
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

function fakeProjects(
	list: ProjectsBridge["list"],
	extra: Partial<ProjectsBridge> = {},
): ProjectsBridge {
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
		...extra,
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
	expect(screen.getByRole("button", { name: "@money" })).toBeTruthy();
	expect(screen.queryByRole("link", { name: "@money" })).toBeNull();
	expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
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

function fakeUpcoming() {
	return {
		week: vi.fn<UpcomingBridge["week"]>(async (query) => ok(weekReply(query))),
	};
}

test("REQ-004 AC-20 ≥700 px the sidebar lists Inbox, Today, Upcoming without a count", async () => {
	stubViewport(1440);
	const upcoming = fakeUpcoming();
	await show(props(scriptedList(ok(galleryProjectList)), { upcoming }));

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	// By accessible name: Sidebar sets no aria-label on a link without a count.
	const link = sidebar.getByRole("link", { name: "Upcoming" });
	expect(sidebar.getAllByRole("link").slice(0, 3)).toEqual([
		sidebar.getByRole("link", { name: "Inbox, 3 tasks" }),
		sidebar.getByRole("link", { name: "Today, 5 tasks" }),
		link,
	]);
	expect(link.textContent).toBe("Upcoming");
	expect(link.getAttribute("href")).toBe("#/upcoming");
	expect(link.getAttribute("aria-current")).toBeNull();
	expect(upcoming.week).not.toHaveBeenCalled();

	await act(async () => {
		fireEvent.click(link);
	});

	expect(window.location.hash).toBe("#/upcoming");
	expect(
		await screen.findByRole("heading", { level: 2, name: "Upcoming" }),
	).toBeTruthy();
	expect(
		sidebar
			.getByRole("link", { name: "Upcoming" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(
		sidebar
			.getByRole("link", { name: "Today, 5 tasks" })
			.getAttribute("aria-current"),
	).toBeNull();
	await waitFor(() => expect(upcoming.week).toHaveBeenCalled());
});

test("REQ-004 AC-20 <700 px the tab bar has Today, Upcoming, Browse", async () => {
	stubViewport(390);
	const upcoming = fakeUpcoming();
	await show(props(scriptedList(ok(galleryProjectList)), { upcoming }));

	const main = screen.getByRole("navigation", { name: "Main" });
	expect(
		Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
	).toEqual(["Today", "Upcoming", "Browse"]);

	await act(async () => {
		fireEvent.click(within(main).getByRole("button", { name: "Upcoming" }));
	});

	expect(window.location.hash).toBe("#/upcoming");
	expect(
		await screen.findByRole("heading", { level: 2, name: "Upcoming" }),
	).toBeTruthy();
	expect(
		within(screen.getByRole("navigation", { name: "Main" }))
			.getByRole("button", { name: "Upcoming" })
			.getAttribute("aria-current"),
	).toBe("page");
	await waitFor(() => expect(upcoming.week).toHaveBeenCalled());
});

test.each([
	["the server lacks the capability", "capability"],
	["the shell has no upcoming bridge", "bridge"],
] as const)(
	"REQ-010 AC-34 without upcoming: no row, tab bar Today and Browse, #/upcoming shows Today and no week request (%s)",
	async (_name, missing) => {
		const upcoming = fakeUpcoming();
		const extra: Partial<AppShellProps> =
			missing === "capability"
				? { upcoming, hasCapability: (name) => name !== "upcoming" }
				: { upcoming: null };

		stubViewport(1440);
		window.location.hash = "#/upcoming";
		// Control: with the bridge and the capability the same route lists Upcoming.
		await show(props(scriptedList(ok(galleryProjectList)), { upcoming }));
		expect(screen.getByRole("link", { name: "Upcoming" })).toBeTruthy();
		cleanup();
		upcoming.week.mockClear();

		await show(props(scriptedList(ok(galleryProjectList)), extra));

		const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
		expect(sidebar.queryByRole("link", { name: "Upcoming" })).toBeNull();
		expect(
			await screen.findByRole("heading", { level: 2, name: "Today" }),
		).toBeTruthy();
		expect(screen.queryByRole("heading", { name: "Upcoming" })).toBeNull();
		cleanup();

		stubViewport(390);
		await show(props(scriptedList(ok(galleryProjectList)), extra));

		const main = screen.getByRole("navigation", { name: "Main" });
		expect(
			Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
		).toEqual(["Today", "Browse"]);
		expect(
			await screen.findByRole("heading", { level: 2, name: "Today" }),
		).toBeTruthy();
		expect(upcoming.week).not.toHaveBeenCalled();
	},
);

test("REQ-004 AC-16 Plan the week opens #/upcoming", async () => {
	stubViewport(1440);
	const upcoming = fakeUpcoming();
	const tasks: TasksBridge = {
		...fakeTasks(),
		today: async (query) => ok({ ...allDoneData, date: query.date }),
	};
	await show(props(scriptedList(ok(galleryProjectList)), { upcoming, tasks }));

	await act(async () => {
		fireEvent.click(
			await screen.findByRole("button", { name: "Plan the week" }),
		);
	});

	expect(window.location.hash).toBe("#/upcoming");
	expect(
		await screen.findByRole("heading", { level: 2, name: "Upcoming" }),
	).toBeTruthy();
	await waitFor(() => expect(upcoming.week).toHaveBeenCalled());
});

test("REQ-004 an unauthorized week read calls the shell's onUnauthorized", async () => {
	stubViewport(1440);
	window.location.hash = "#/upcoming";
	const upcoming = {
		week: vi.fn<UpcomingBridge["week"]>(async () => ({
			ok: false,
			error: "unauthorized",
		})),
	};
	const onUnauthorized = vi.fn(async () => {});
	await show(
		props(scriptedList(ok(galleryProjectList)), { upcoming, onUnauthorized }),
	);

	await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
	expect(upcoming.week).toHaveBeenCalled();
});

function fakeFilters(
	list?: FiltersBridge["list"],
	over: Partial<FiltersBridge> = {},
) {
	return {
		search: vi.fn<FiltersBridge["search"]>(async (query) =>
			ok(searchReply(query)),
		),
		list: vi.fn<FiltersBridge["list"]>(
			list ?? (async () => ok(galleryFilters)),
		),
		tasks: vi.fn<FiltersBridge["tasks"]>(over.tasks ?? never),
		create: vi.fn<FiltersBridge["create"]>(over.create ?? never),
		update: vi.fn<FiltersBridge["update"]>(over.update ?? never),
	};
}

test("REQ-004 AC-20 ≥700 px the sidebar lists Inbox, Today, Upcoming, Search and the Filters group with counts", async () => {
	stubViewport(1440);
	const filters = fakeFilters();
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			upcoming: fakeUpcoming(),
			filters,
		}),
	);

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	const search = sidebar.getByRole("link", { name: "Search" });
	expect(sidebar.getAllByRole("link").slice(0, 4)).toEqual([
		sidebar.getByRole("link", { name: "Inbox, 3 tasks" }),
		sidebar.getByRole("link", { name: "Today, 5 tasks" }),
		sidebar.getByRole("link", { name: "Upcoming" }),
		search,
	]);
	expect(search.textContent).toBe("Search");
	expect(search.getAttribute("href")).toBe("#/search");
	expect(search.getAttribute("aria-label")).toBeNull();
	expect(sidebar.getByRole("heading", { name: "Filters" })).toBeTruthy();
	const first = await sidebar.findByRole("link", {
		name: "Priority 1, 3 tasks",
	});
	expect(first.getAttribute("href")).toBe(`#/filter/${FILTER_IDS.p1}`);
	expect(
		sidebar
			.getByRole("link", { name: "This week at work, 5 tasks" })
			.getAttribute("href"),
	).toBe(`#/filter/${FILTER_IDS.week}`);
	expect(filters.search).not.toHaveBeenCalled();

	await act(async () => {
		fireEvent.click(search);
	});

	expect(window.location.hash).toBe("#/search");
	expect(screen.getByRole("searchbox", { name: "Search tasks" })).toBeTruthy();
	expect(
		sidebar.getByRole("link", { name: "Search" }).getAttribute("aria-current"),
	).toBe("page");
});

test("REQ-004 AC-20 with filters and none saved the group reads No filters yet", async () => {
	stubViewport(1440);
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			filters: fakeFilters(async () => ok([])),
		}),
	);

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(await sidebar.findByText("No filters yet")).toBeTruthy();
	expect(sidebar.getByRole("heading", { name: "Filters" })).toBeTruthy();
});

test("REQ-004 AC-20 <700 px the tab bar has Today, Upcoming, Search, Browse", async () => {
	stubViewport(390);
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			upcoming: fakeUpcoming(),
			filters: fakeFilters(),
		}),
	);

	const main = screen.getByRole("navigation", { name: "Main" });
	expect(
		Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
	).toEqual(["Today", "Upcoming", "Search", "Browse"]);

	await act(async () => {
		fireEvent.click(within(main).getByRole("button", { name: "Search" }));
	});

	expect(window.location.hash).toBe("#/search");
	expect(
		await screen.findByRole("heading", { level: 2, name: "Search" }),
	).toBeTruthy();
	expect(
		within(screen.getByRole("navigation", { name: "Main" }))
			.getByRole("button", { name: "Search" })
			.getAttribute("aria-current"),
	).toBe("page");
	// Search keeps the floating Add task button, as every narrow screen but Browse.
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
});

test("REQ-010 AC-34 without filters: no Search row or tab, no Filters group, #/search shows Today and no /search or /filters request", async () => {
	const filters = fakeFilters();
	const extra: Partial<AppShellProps> = {
		upcoming: fakeUpcoming(),
		filters,
		hasCapability: (name) => name !== "filters",
	};
	stubViewport(1440);
	window.location.hash = "#/search";
	// Control: with the capability the same route is Search.
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			upcoming: fakeUpcoming(),
			filters,
		}),
	);
	expect(screen.getByRole("searchbox", { name: "Search tasks" })).toBeTruthy();
	cleanup();
	filters.search.mockClear();
	filters.list.mockClear();

	await show(props(scriptedList(ok(galleryProjectList)), extra));

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(sidebar.getByRole("link", { name: "Upcoming" })).toBeTruthy();
	expect(sidebar.queryByRole("link", { name: "Search" })).toBeNull();
	expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
	expect(
		await screen.findByRole("heading", { level: 2, name: "Today" }),
	).toBeTruthy();
	expect(screen.queryByRole("searchbox", { name: "Search tasks" })).toBeNull();
	// Past the 250 ms search debounce: still no request.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 300));
	});
	expect(filters.search).not.toHaveBeenCalled();
	expect(filters.list).not.toHaveBeenCalled();
	expect(screen.queryByRole("searchbox", { name: "Search tasks" })).toBeNull();
	expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeTruthy();
	cleanup();

	stubViewport(390);
	await show(props(scriptedList(ok(galleryProjectList)), extra));

	const main = screen.getByRole("navigation", { name: "Main" });
	expect(
		Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
	).toEqual(["Today", "Upcoming", "Browse"]);
	expect(
		await screen.findByRole("heading", { level: 2, name: "Today" }),
	).toBeTruthy();
	expect(filters.search).not.toHaveBeenCalled();
	expect(filters.list).not.toHaveBeenCalled();
});

test("REQ-004 AC-20 a completion on Today refreshes the filter counts", async () => {
	stubViewport(1440);
	const list = vi
		.fn<FiltersBridge["list"]>()
		.mockResolvedValueOnce(ok(galleryFilters))
		.mockResolvedValue(
			ok(
				galleryFilters.map((filter, index) =>
					index === 0 ? { ...filter, count: 2 } : filter,
				),
			),
		);
	await show(
		props(scriptedList(ok(galleryProjectList)), {
			filters: fakeFilters(list),
		}),
	);
	expect(
		await screen.findByRole("link", { name: "Priority 1, 3 tasks" }),
	).toBeTruthy();
	expect(list).toHaveBeenCalledTimes(1);

	await act(async () => {
		fireEvent.click(await screen.findByRole("checkbox", { name: "Pay rent" }));
	});

	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	expect(
		await screen.findByRole("link", { name: "Priority 1, 2 tasks" }),
	).toBeTruthy();
});

test("REQ-004 AC-19 the search text survives leaving and returning to #/search", async () => {
	stubViewport(1440);
	await show(
		props(scriptedList(ok(galleryProjectList)), { filters: fakeFilters() }),
	);
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));

	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Search" }));
	});
	const box = screen.getByRole<HTMLInputElement>("searchbox", {
		name: "Search tasks",
	});
	fireEvent.change(box, { target: { value: "rent" } });
	expect(box.value).toBe("rent");
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Priority" }));
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("radio", { name: "Priority 1" }));
	});
	expect(screen.getByRole("button", { name: "Priority: P1" })).toBeTruthy();

	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Today, 5 tasks" }));
	});
	expect(window.location.hash).toBe("#/today");
	expect(
		screen.getByRole<HTMLInputElement>("searchbox", { name: "Search tasks" })
			.value,
	).toBe("");

	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Search" }));
	});
	expect(window.location.hash).toBe("#/search");
	expect(
		screen.getByRole<HTMLInputElement>("searchbox", { name: "Search tasks" })
			.value,
	).toBe("rent");
	expect(screen.getByRole("button", { name: "Priority: P1" })).toBeTruthy();
});

test("REQ-004 #/filter/<uuid> shows the filter view and the sidebar marks it", async () => {
	stubViewport(1440);
	window.location.hash = `#/filter/${FILTER_IDS.week}`;
	const filters = fakeFilters(undefined, {
		tasks: async () => ok(weekTasksReply),
	});
	await show(props(scriptedList(ok(galleryProjectList)), { filters }));

	expect(
		await screen.findByRole("heading", { level: 2, name: "This week at work" }),
	).toBeTruthy();
	expect(filters.tasks).toHaveBeenCalledWith(FILTER_IDS.week, FIXTURE_DATE);
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(
		(
			await sidebar.findByRole("link", { name: "This week at work, 5 tasks" })
		).getAttribute("aria-current"),
	).toBe("page");
	expect(
		sidebar
			.getByRole("link", { name: "Today, 5 tasks" })
			.getAttribute("aria-current"),
	).toBeNull();
	expect(screen.queryByRole("heading", { level: 2, name: "Today" })).toBeNull();
});

function typeInto(field: HTMLElement, text: string) {
	fireEvent.change(field, { target: { value: text } });
}

test("REQ-004 AC-20 Enter in the Today header field opens #/search with the text", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	await show(
		props(scriptedList(ok(galleryProjectList)), { filters: fakeFilters() }),
	);

	const field = screen.getByRole("searchbox", { name: "Search tasks" });
	typeInto(field, "rent");
	await act(async () => {
		fireEvent.keyDown(field, { key: "Enter" });
	});

	expect(window.location.hash).toBe("#/search");
	expect(
		screen.getByRole<HTMLInputElement>("searchbox", { name: "Search tasks" })
			.value,
	).toBe("rent");
});

test("/ focuses Search outside a field and types / inside one", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const rig = editRig();
	await show({ ...rig.all, filters: fakeFilters() });

	const header = screen.getByRole("searchbox", { name: "Search tasks" });
	let notPrevented = true;
	await act(async () => {
		notPrevented = fireEvent.keyDown(document.body, { key: "/" });
	});
	expect(notPrevented).toBe(false);
	expect(document.activeElement).toBe(header);
	expect(window.location.hash).toBe("#/today");

	notPrevented = false;
	await act(async () => {
		notPrevented = fireEvent.keyDown(header, { key: "/" });
	});
	expect(notPrevented).toBe(true);
	expect(document.activeElement).toBe(header);
	expect(window.location.hash).toBe("#/today");
	cleanup();

	window.location.hash = "#/inbox";
	await show({ ...rig.all, filters: fakeFilters() });
	await screen.findByRole("heading", { level: 2, name: "Inbox" });
	await act(async () => {
		notPrevented = fireEvent.keyDown(document.body, { key: "/" });
	});

	expect(notPrevented).toBe(false);
	expect(window.location.hash).toBe("#/search");
	await waitFor(() =>
		expect(document.activeElement).toBe(
			screen.getByRole("searchbox", { name: "Search tasks" }),
		),
	);
});

test("Show tasks opens Search with Label: @money", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	await show({ ...editRig().all, filters: fakeFilters() });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "@money" }));
	});
	expect(
		screen.getByRole("heading", { level: 1, name: "Edit label" }),
	).toBeTruthy();
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Show tasks" }));
	});

	expect(screen.queryByRole("heading", { name: "Edit label" })).toBeNull();
	expect(window.location.hash).toBe("#/search");
	expect(screen.getByRole("button", { name: "Label: @money" })).toBeTruthy();
});

async function startSaveAsFilter(tab: "sidebar" | "tabs") {
	await act(async () => {
		fireEvent.click(
			tab === "sidebar"
				? within(screen.getByRole("navigation", { name: "Sidebar" })).getByRole(
						"link",
						{ name: "Search" },
					)
				: within(screen.getByRole("navigation", { name: "Main" })).getByRole(
						"button",
						{ name: "Search" },
					),
		);
	});
	typeInto(screen.getByRole("searchbox", { name: "Search tasks" }), "rent");
	// The debounced search has answered once its result rows show.
	await screen.findByText("Renew the rental insurance");
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Save as filter" }));
	});
}

test("REQ-006 AC-26 Save as filter opens the panel at 1440 and New filter at 390", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	await show(
		props(scriptedList(ok(galleryProjectList)), { filters: fakeFilters() }),
	);
	await startSaveAsFilter("sidebar");

	expect(
		screen.getByRole("heading", { level: 1, name: "Save as filter" }),
	).toBeTruthy();
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value,
	).toBe("rent");
	cleanup();

	stubViewport(390);
	window.location.hash = "#/today";
	await show(
		props(scriptedList(ok(galleryProjectList)), { filters: fakeFilters() }),
	);
	await startSaveAsFilter("tabs");

	expect(
		screen.getByRole("heading", { level: 1, name: "New filter" }),
	).toBeTruthy();
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value,
	).toBe("rent");
});

test("REQ-006 AC-26 Save as filter opens the editor while the project list failed", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	await show(
		props(scriptedList({ ok: false, error: "unreachable" }), {
			filters: fakeFilters(),
		}),
	);
	await startSaveAsFilter("sidebar");

	expect(
		screen.getByRole("heading", { level: 1, name: "Save as filter" }),
	).toBeTruthy();
});

const NEW_FILTER_ID = "00000000-0000-4000-8000-0000000000f3";

test("saving a new filter opens #/filter/<id> and the sidebar lists it", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const created = filterWith({ id: NEW_FILTER_ID, name: "rent" });
	const listed: FilterSummaryView = {
		id: NEW_FILTER_ID,
		name: "rent",
		conditions: { priority: "p1" },
		unknownKeys: [],
		createdAt: "2026-11-22T08:00:00.000Z",
		project: null,
		label: null,
		count: 2,
	};
	const list = vi
		.fn<FiltersBridge["list"]>()
		.mockResolvedValueOnce(ok(galleryFilters))
		.mockResolvedValue(ok([...galleryFilters, listed]));
	const filters = fakeFilters(list, {
		create: async () => ok(created),
		tasks: async () => ok({ ...weekTasksReply, filter: created }),
	});
	await show(props(scriptedList(ok(galleryProjectList)), { filters }));
	await startSaveAsFilter("sidebar");

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
	});

	expect(filters.create).toHaveBeenCalledTimes(1);
	await waitFor(() =>
		expect(window.location.hash).toBe(`#/filter/${NEW_FILTER_ID}`),
	);
	expect(screen.queryByRole("heading", { name: "Save as filter" })).toBeNull();
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(
		(await sidebar.findByRole("link", { name: "rent, 2 tasks" })).getAttribute(
			"href",
		),
	).toBe(`#/filter/${NEW_FILTER_ID}`);
});

test("the pencil opens Edit filter and saving re-reads the view and the counts", async () => {
	stubViewport(1440);
	window.location.hash = `#/filter/${FILTER_IDS.week}`;
	const renamed = filterWith({ name: "Work this week" });
	const filters = fakeFilters(undefined, {
		tasks: async () => ok(weekTasksReply),
		update: async () => ok(renamed),
	});
	await show(props(scriptedList(ok(galleryProjectList)), { filters }));
	await screen.findByRole("heading", { level: 2, name: "This week at work" });
	expect(filters.tasks).toHaveBeenCalledTimes(1);
	await waitFor(() => expect(filters.list).toHaveBeenCalledTimes(1));

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit filter" }));
	});
	expect(
		screen.getByRole("heading", { level: 1, name: "Edit filter" }),
	).toBeTruthy();
	typeInto(screen.getByRole("textbox", { name: "Name" }), "Work this week");
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
	});

	expect(filters.update).toHaveBeenCalledTimes(1);
	await waitFor(() => expect(filters.tasks).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(filters.list).toHaveBeenCalledTimes(2));
	expect(screen.queryByRole("heading", { name: "Edit filter" })).toBeNull();
});

test("REQ-010 AC-34 without filters no header field and / does nothing", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const filters = fakeFilters();
	// Control: with the capability the same shell has the header field.
	await show({ ...editRig().all, filters });
	expect(screen.getByRole("searchbox", { name: "Search tasks" })).toBeTruthy();
	cleanup();
	filters.list.mockClear();

	await show({
		...editRig().all,
		filters,
		hasCapability: (name) => name !== "filters",
	});

	expect(screen.queryByRole("searchbox")).toBeNull();
	let notPrevented = false;
	await act(async () => {
		notPrevented = fireEvent.keyDown(document.body, { key: "/" });
	});
	expect(notPrevented).toBe(true);
	expect(window.location.hash).toBe("#/today");

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "@money" }));
	});
	expect(
		screen.getByRole("heading", { level: 1, name: "Edit label" }),
	).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Show tasks" })).toBeNull();
	expect(filters.list).not.toHaveBeenCalled();
});

test("REQ-004 AC-20 a shell that gains the filters capability loads the filters", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const filters = fakeFilters();
	const without = props(scriptedList(ok(galleryProjectList)), {
		filters,
		hasCapability: (name) => name !== "filters",
	});
	let view: ReturnType<typeof render> | undefined;
	await act(async () => {
		view = render(<AppShell {...without} />);
	});

	expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
	expect(filters.list).not.toHaveBeenCalled();

	await act(async () => {
		view?.rerender(<AppShell {...without} hasCapability={() => true} />);
	});

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(
		await sidebar.findByRole("link", { name: "Priority 1, 3 tasks" }),
	).toBeTruthy();
	expect(filters.list).toHaveBeenCalled();
});

test("REQ-004 returning to Search re-reads an active search", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const filters = fakeFilters();
	await show(props(scriptedList(ok(galleryProjectList)), { filters }));
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Search" }));
	});
	fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), {
		target: { value: "rent" },
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 300));
	});
	await waitFor(() => expect(filters.search).toHaveBeenCalledTimes(1));
	const first = filters.search.mock.calls[0]?.[0];

	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Today, 5 tasks" }));
	});
	await act(async () => {
		fireEvent.click(sidebar.getByRole("link", { name: "Search" }));
	});

	await waitFor(() => expect(filters.search).toHaveBeenCalledTimes(2));
	expect(filters.search.mock.calls[1]?.[0]).toEqual(first);
	expect(
		screen.getByRole<HTMLInputElement>("searchbox", { name: "Search tasks" })
			.value,
	).toBe("rent");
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

const QUICK_SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";

function parseView(text: string, over: Partial<ParseView> = {}): ParseView {
	return {
		text,
		title: text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
		...over,
	};
}

function sampleParse(): ParseView {
	return parseView(QUICK_SAMPLE, {
		title: "Pay rent #Home @money",
		dueDate: FIXTURE_DATE,
		dueTime: "09:00",
		recurrence: {
			rule: "FREQ=MONTHLY;BYMONTHDAY=1",
			text: "Every month on the 1st",
		},
		priority: 1,
		project: "Home",
		labels: ["money"],
		tokens: [
			{ kind: "recurrence", start: 9, end: 18 },
			{ kind: "time", start: 19, end: 26 },
			{ kind: "priority", start: 27, end: 29 },
			{ kind: "project", start: 30, end: 35 },
			{ kind: "label", start: 36, end: 42 },
		],
	});
}

/** The project routes with a tasks fake that parses by script and records every create input. */
function quickAddRoutes() {
	const creates: NewTaskInput[] = [];
	const tasks: TasksBridge = {
		...fakeTasks(),
		parse: async (body) =>
			ok(body.text === QUICK_SAMPLE ? sampleParse() : parseView(body.text)),
		create: async (input) => {
			creates.push(input);
			return ok(fixtureTask({ id: "created-1", title: input.title }));
		},
	};
	// Like the ConnectFlow emitter: a request with no listener is kept for the next one.
	const listeners = new Set<() => void>();
	let pending = false;
	const emit = () => {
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
	const all = {
		...projectRoutes(),
		tasks,
		quickAdd: { requests, open: emit },
	};
	return { all, creates, emit };
}

async function typeInQuickAdd(text: string) {
	const dialog = await screen.findByRole("dialog", { name: "New task" });
	await act(async () => {
		fireEvent.change(
			within(dialog).getByRole("textbox", { name: "New task" }),
			{
				target: { value: text },
			},
		);
	});
	return dialog;
}

async function addInQuickAdd(dialog: HTMLElement) {
	await act(async () => {
		fireEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
	});
}

test("REQ-005 AC-21 the sidebar Add task on a project view opens quick add there and saves into that project", async () => {
	stubViewport(1440);
	window.location.hash = `#/project/${PROJECT_IDS.home}`;
	const { all, creates } = quickAddRoutes();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add task" }));
	});
	const dialog = await typeInQuickAdd("Buy milk");

	expect(window.location.hash).toBe(`#/project/${PROJECT_IDS.home}`);
	await addInQuickAdd(dialog);
	await waitFor(() => expect(creates).toHaveLength(1));
	expect(creates).toEqual([{ title: "Buy milk", projectId: PROJECT_IDS.home }]);
	expect(window.location.hash).toBe(`#/project/${PROJECT_IDS.home}`);
});

test("REQ-005 AC-21 on Inbox quick add opens there and saves without projectId", async () => {
	stubViewport(1440);
	window.location.hash = "#/inbox";
	const { all, creates } = quickAddRoutes();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Inbox" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add task" }));
	});
	const dialog = await typeInQuickAdd("Buy milk");

	expect(window.location.hash).toBe("#/inbox");
	await addInQuickAdd(dialog);
	await waitFor(() => expect(creates).toHaveLength(1));
	expect(creates).toEqual([{ title: "Buy milk" }]);
	expect("projectId" in (creates[0] ?? {})).toBe(false);
});

test("REQ-005 below 700 px Inbox and project views show the add button; Today keeps it; narrow Browse has none", async () => {
	stubViewport(390);
	for (const [hash, heading] of [
		["#/inbox", "Inbox"],
		[`#/project/${PROJECT_IDS.home}`, "Home"],
		["#/today", "Today"],
	] as const) {
		window.location.hash = hash;
		const { all } = quickAddRoutes();
		await show(all);
		await screen.findByRole("heading", { level: 2, name: heading });
		const main = screen.getByRole("navigation", { name: "Main" });
		expect(
			Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
		).toEqual(["Today", "Browse"]);
		expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Add task" }));
		});

		expect(
			await screen.findByRole("dialog", { name: "New task" }),
		).toBeTruthy();
		expect(window.location.hash).toBe(hash);
		cleanup();
	}

	window.location.hash = "#/browse";
	const { all } = quickAddRoutes();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Browse" });
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
});

test("REQ-005 AC-21 an archived project view saves without projectId", async () => {
	stubViewport(390);
	window.location.hash = `#/project/${PROJECT_IDS.old}`;
	const { all, creates } = quickAddRoutes();
	await show(all);
	await screen.findByText("This project is archived.");

	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(1);
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add task" }));
	});
	const dialog = await typeInQuickAdd("Buy milk");

	expect(window.location.hash).toBe(`#/project/${PROJECT_IDS.old}`);
	await addInQuickAdd(dialog);
	await waitFor(() => expect(creates).toHaveLength(1));
	expect(creates).toEqual([{ title: "Buy milk" }]);
	expect("projectId" in (creates[0] ?? {})).toBe(false);
});

test("REQ-005 AC-22 AC-23 quick add on Today matches #Home from the sidebar list", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const { all, creates } = quickAddRoutes();
	await show(all);

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add task" }));
	});
	const dialog = await typeInQuickAdd(QUICK_SAMPLE);

	await waitFor(() =>
		expect(
			dialog.querySelector('li[data-kind="project"][data-color="red"]')
				?.textContent,
		).toBe("Home"),
	);
	const mirror = dialog.querySelector(
		'span[data-kind="project"][data-color="red"]',
	);
	expect(mirror?.textContent).toBe("#Home");
	expect(
		mirror?.querySelector('span[aria-hidden="true"][data-color="red"]'),
	).not.toBeNull();
	await addInQuickAdd(dialog);
	await waitFor(() => expect(creates).toHaveLength(1));
	expect(creates[0]?.title).toBe("Pay rent");
	expect(creates[0]?.projectId).toBe(PROJECT_IDS.home);
});

test("REQ-005 a desktop quick-add request on a project view opens quick add there", async () => {
	stubViewport(1440);
	window.location.hash = `#/project/${PROJECT_IDS.home}`;
	const { all, emit } = quickAddRoutes();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();

	await act(async () => {
		emit();
	});

	expect(await screen.findByRole("dialog", { name: "New task" })).toBeTruthy();
	expect(window.location.hash).toBe(`#/project/${PROJECT_IDS.home}`);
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

const NEW_PROJECT_ID = "00000000-0000-4000-8000-0000000000d1";
function homeProject(): ProjectListView["projects"][number] {
	const project = galleryProjectList.projects[0];
	if (project === undefined) throw new Error("the gallery list lost Home");
	return project;
}
const homeView = homeProject();

/** A shell whose bridges answer what the P12 panels need; the writes are `vi.fn`s. */
function editRig(
	extra: Partial<ProjectsBridge> = {},
	tasksFor: ProjectsBridge["tasks"] = async (id) =>
		ok(id === PROJECT_IDS.old ? archivedTasksFixture : homeTasksFixture),
) {
	const list = scriptedList(ok(galleryProjectList));
	const tasks = vi.fn<ProjectsBridge["tasks"]>(tasksFor);
	const projects: ProjectsBridge = fakeProjects(list, {
		inbox: async () => ok(inboxFixture),
		tasks,
		sections: async () => ok(sectionPages[0] as never),
		move: never,
		create: vi.fn<ProjectsBridge["create"]>(async () => ok(homeView)),
		update: vi.fn<ProjectsBridge["update"]>(async () => ok(homeView)),
		remove: vi.fn<ProjectsBridge["remove"]>(async () => ok(null)),
		cascade: vi.fn<ProjectsBridge["cascade"]>(async () =>
			ok({ tasks: 5, sections: 2, subProjects: 1 }),
		),
		updateLabel: vi.fn<ProjectsBridge["updateLabel"]>(never),
		removeLabel: vi.fn<ProjectsBridge["removeLabel"]>(never),
		...extra,
	});
	return { all: props(list, { projects }), projects, list, tasks };
}

const HOME_HASH = `#/project/${PROJECT_IDS.home}`;

test("REQ-004 AC-20 ≥700 px New project opens the New project panel beside the content; a label chip opens Edit label", async () => {
	stubViewport(1440);
	const { all } = editRig();
	await show(all);

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "New project" }));
	});

	expect(
		screen.getByRole("heading", { level: 1, name: "New project" }),
	).toBeTruthy();
	expect(
		screen
			.getByRole("heading", { level: 1, name: "New project" })
			.closest("dialog"),
	).toBeNull();
	expect(screen.getByRole("button", { name: "Add project" })).toBeTruthy();
	expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeTruthy();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
	});
	expect(screen.queryByRole("heading", { name: "New project" })).toBeNull();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "@money" }));
	});

	const title = screen.getByRole("heading", { level: 1, name: "Edit label" });
	expect(title.closest("dialog")).toBeNull();
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value,
	).toBe("money");
	expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeTruthy();
});

test("REQ-004 AC-20 a New project saved closes the panel, keeps the route and refreshes the sidebar", async () => {
	stubViewport(1440);
	window.location.hash = "#/today";
	const created = { ...homeView, id: NEW_PROJECT_ID, name: "Reading" };
	const list = scriptedList(
		ok(galleryProjectList),
		ok({
			...galleryProjectList,
			projects: [...galleryProjectList.projects, created],
		}),
	);
	const { all, projects } = editRig({
		list,
		create: vi.fn<ProjectsBridge["create"]>(async () => ok(created)),
	});
	await show(all);
	expect(window.location.hash).toBe("#/today");
	expect(list).toHaveBeenCalledTimes(1);
	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(sidebar.queryByRole("link", { name: /^Reading/ })).toBeNull();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "New project" }));
	});
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
		target: { value: "Reading" },
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Add project" }));
	});

	expect(projects.create).toHaveBeenCalledTimes(1);
	expect(vi.mocked(projects.create).mock.calls[0]?.[0]).toMatchObject({
		name: "Reading",
	});
	await waitFor(() =>
		expect(screen.queryByRole("heading", { name: "New project" })).toBeNull(),
	);
	expect(window.location.hash).toBe("#/today");
	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	expect(
		await sidebar.findByRole("link", { name: "Reading, 5 tasks" }),
	).toBeTruthy();
});

test.each([
	["New project", "New project"],
	["@money", "Edit label"],
])(
	"REQ-004 AC-20 at 900 px %s opens its panel inside an open dialog",
	async (button, title) => {
		stubViewport(900);
		const { all } = editRig();
		await show(all);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: button }));
		});

		const dialog = screen
			.getByRole("heading", { level: 1, name: title })
			.closest("dialog");
		expect(dialog?.hasAttribute("open")).toBe(true);
	},
);

test("REQ-004 AC-20 <700 px Browse New project and a label chip open full-screen panels without the tab bar", async () => {
	stubViewport(390);
	window.location.hash = "#/browse";
	const { all } = editRig();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Browse" });
	expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "New project" }));
	});

	expect(
		screen.getByRole("heading", { level: 1, name: "New project" }),
	).toBeTruthy();
	expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Back" }));
	});

	expect(screen.queryByRole("heading", { name: "New project" })).toBeNull();
	expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
	expect(window.location.hash).toBe("#/browse");

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "@money" }));
	});

	expect(
		screen.getByRole("heading", { level: 1, name: "Edit label" }),
	).toBeTruthy();
	expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Back" }));
	});

	expect(screen.queryByRole("heading", { name: "Edit label" })).toBeNull();
	expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
});

test.each([
	["1440", 1440],
	["390", 390],
])(
	"REQ-002 the project header opens Edit project: the Edit project button at 1440, the pencil at 390 (%s)",
	async (_name, width) => {
		stubViewport(width);
		window.location.hash = HOME_HASH;
		const { all } = editRig();
		await show(all);
		await screen.findByRole("heading", { level: 2, name: "Home" });

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
		});

		expect(
			screen.getByRole("heading", { level: 1, name: "Edit project" }),
		).toBeTruthy();
		expect(
			screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value,
		).toBe("Home");
		expect(window.location.hash).toBe(HOME_HASH);
	},
);

test("REQ-002 at 900 px the Edit project panel is inside an open dialog", async () => {
	stubViewport(900);
	window.location.hash = HOME_HASH;
	const { all } = editRig();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
	});

	const dialog = screen
		.getByRole("heading", { level: 1, name: "Edit project" })
		.closest("dialog");
	expect(dialog?.hasAttribute("open")).toBe(true);
	expect(
		within(dialog as HTMLElement).getByRole<HTMLInputElement>("textbox", {
			name: "Name",
		}).value,
	).toBe("Home");
});

test.each([
	["1440", 1440],
	["390", 390],
])(
	"REQ-002 an archived project's view has no Edit project button or pencil (%s)",
	async (_name, width) => {
		stubViewport(width);
		window.location.hash = HOME_HASH;
		await show(editRig().all);
		await screen.findByRole("heading", { level: 2, name: "Home" });
		expect(screen.getByRole("button", { name: "Edit project" })).toBeTruthy();
		cleanup();

		window.location.hash = `#/project/${PROJECT_IDS.old}`;
		await show(editRig().all);
		await screen.findByText("This project is archived.");

		expect(screen.queryByRole("button", { name: "Edit project" })).toBeNull();
	},
);

test("REQ-002 a saved project edit refreshes the sidebar and re-reads the project view", async () => {
	stubViewport(1440);
	window.location.hash = HOME_HASH;
	const renamed = { ...homeView, name: "Household" };
	let reads = 0;
	const { all, projects, list, tasks } = editRig(
		{
			update: vi.fn<ProjectsBridge["update"]>(async () => ok(renamed)),
		},
		async () => {
			reads += 1;
			return ok({
				...homeTasksFixture,
				project: reads === 1 ? homeView : renamed,
			});
		},
	);
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });
	expect(list).toHaveBeenCalledTimes(1);
	expect(tasks).toHaveBeenCalledTimes(1);

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
	});
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
		target: { value: "Household" },
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
	});

	expect(projects.update).toHaveBeenCalledWith(PROJECT_IDS.home, {
		name: "Household",
	});
	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
	expect(
		await screen.findByRole("heading", { level: 2, name: "Household" }),
	).toBeTruthy();
	expect(screen.queryByRole("heading", { name: "Edit project" })).toBeNull();
});

test("REQ-002 deleting a project from Edit project goes to Today", async () => {
	stubViewport(1440);
	window.location.hash = HOME_HASH;
	const { all, projects, list } = editRig();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
	});
	const confirm = within(
		await screen.findByRole("dialog", { name: "Delete “Home”?" }),
	);
	expect(
		await confirm.findByText(
			"Its 5 tasks, 2 sections and 1 sub-project will be deleted.",
		),
	).toBeTruthy();
	await act(async () => {
		fireEvent.click(confirm.getByRole("button", { name: "Delete" }));
	});

	expect(projects.remove).toHaveBeenCalledWith(PROJECT_IDS.home);
	await waitFor(() => expect(window.location.hash).toBe("#/today"));
	expect(screen.queryByRole("heading", { name: "Edit project" })).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	expect(
		await screen.findByRole("heading", { level: 2, name: "Today" }),
	).toBeTruthy();
});

test("REQ-002 a not-found project delete keeps the confirm open even when the refreshed list no longer has the project", async () => {
	stubViewport(1440);
	window.location.hash = HOME_HASH;
	let removed = false;
	const withoutHome: ProjectListView = {
		...galleryProjectList,
		projects: galleryProjectList.projects.filter(
			(project) => project.id !== PROJECT_IDS.home,
		),
	};
	const list = vi.fn<ProjectsBridge["list"]>(async () =>
		ok(removed ? withoutHome : galleryProjectList),
	);
	const { all, projects } = editRig({
		list,
		remove: vi.fn<ProjectsBridge["remove"]>(async () => {
			removed = true;
			return { ok: false, error: "not-found" };
		}),
	});
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
	});
	const confirm = within(
		await screen.findByRole("dialog", { name: "Delete “Home”?" }),
	);
	expect(
		await confirm.findByText(
			"Its 5 tasks, 2 sections and 1 sub-project will be deleted.",
		),
	).toBeTruthy();
	await act(async () => {
		fireEvent.click(confirm.getByRole("button", { name: "Delete" }));
	});

	expect(projects.remove).toHaveBeenCalledWith(PROJECT_IDS.home);
	await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
	const still = within(screen.getByRole("dialog", { name: "Delete “Home”?" }));
	expect(still.getByRole("alert").textContent).toBe(
		"Couldn't save. Check the connection and try again.",
	);
	expect(
		still.getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled,
	).toBe(false);
	await act(async () => {
		fireEvent.click(still.getByRole("button", { name: "Cancel" }));
	});
	expect(screen.queryByRole("dialog", { name: "Delete “Home”?" })).toBeNull();
});

test("REQ-002 a not-found label delete keeps the confirm open even when the refreshed labels no longer have it", async () => {
	stubViewport(1440);
	let removed = false;
	const money = { ...galleryLabels[0], tasks: 9 } as LabelCountView;
	const labels = vi.fn<TaskDetailBridge["labels"]>(async () =>
		ok(removed ? galleryLabels.slice(1) : [money, ...galleryLabels.slice(1)]),
	);
	const { all } = editRig({
		removeLabel: vi.fn<ProjectsBridge["removeLabel"]>(async () => {
			removed = true;
			return { ok: false, error: "not-found" };
		}),
	});
	await show({
		...all,
		detail: { bridge: { ...fakeDetail(), labels }, today: () => FIXTURE_DATE },
	});

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "@money" }));
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Delete label" }));
	});
	const confirm = within(await screen.findByRole("dialog"));
	expect(
		confirm.getByRole("heading", {
			level: 1,
			name: "Delete @money? It is removed from 9 tasks; the tasks stay.",
		}),
	).toBeTruthy();
	await act(async () => {
		fireEvent.click(confirm.getByRole("button", { name: "Delete" }));
	});

	await waitFor(() => expect(removed).toBe(true));
	const still = within(await screen.findByRole("dialog"));
	expect(still.getByRole("alert").textContent).toContain(
		"Couldn't save. Check the connection and try again.",
	);
	expect(
		still.getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled,
	).toBe(false);
});

test("REQ-002 Escape in the delete confirm inside the 900 px overlay closes only the confirm", async () => {
	stubViewport(900);
	window.location.hash = HOME_HASH;
	const { all } = editRig();
	await show(all);
	await screen.findByRole("heading", { level: 2, name: "Home" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Edit project" }));
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
	});
	await screen.findByRole("dialog", { name: "Delete “Home”?" });

	fireEvent.keyDown(
		screen.getByRole("heading", { level: 1, name: "Delete “Home”?" }),
		{ key: "Escape" },
	);

	expect(screen.queryByRole("heading", { name: "Delete “Home”?" })).toBeNull();
	const panel = screen
		.getByRole("heading", { level: 1, name: "Edit project" })
		.closest("dialog");
	expect(panel?.hasAttribute("open")).toBe(true);
	expect(window.location.hash).toBe(HOME_HASH);
});
