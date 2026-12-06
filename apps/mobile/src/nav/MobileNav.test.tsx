// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type {
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	createSearchStore,
	type InboxView,
	type ProjectTasksView,
} from "@waw/api-contract/today";
import { Text, View } from "react-native";
import { SearchScreen } from "../search/SearchScreen";
import {
	browseFilters,
	fakeSearchPort,
	manualClock,
	rentResult,
} from "../search/search-fixtures";
import {
	archivedTasksFixture,
	homeRef,
	homeTasksFixture,
} from "../task-detail/task-detail-fixtures";
import {
	inboxData,
	navLabels,
	navList,
	navSnapshot,
} from "../today/today-fixtures";
import { MobileNav, type MobileNavProps, navTabs } from "./MobileNav";

type Nav = MobileNavProps["nav"];

function fakes(
	changes = 0,
	reply: ConnectResult<InboxView> = { ok: true, value: inboxData },
	projectReply: ConnectResult<ProjectTasksView> = {
		ok: true,
		value: homeTasksFixture,
	},
) {
	const inbox = jest.fn(async (): Promise<ConnectResult<InboxView>> => reply);
	const projectTasks = jest.fn(
		async (_id: string): Promise<ConnectResult<ProjectTasksView>> =>
			projectReply,
	);
	const refresh = jest.fn();
	const reportFailure = jest.fn();
	const nav: Nav = { snapshot: navSnapshot, refresh, reportFailure };
	const props: MobileNavProps = {
		nav,
		projects: {
			inbox,
			tasks: projectTasks,
		} as unknown as ProjectsBridge,
		tasks: {} as unknown as TasksBridge,
		today: (
			<View testID="today">
				<Text>Today content</Text>
			</View>
		),
		shell: {
			limited: false,
			persisted: true,
			onSignOut: jest.fn(),
			signOutPending: false,
			onCheckAgain: jest.fn(),
		},
		onAdd: jest.fn(),
		changes,
		onChanged: jest.fn(),
		completionDate: () => "2026-11-22",
		onUnauthorized: jest.fn(async () => {}),
	};
	return { inbox, projectTasks, refresh, props };
}

async function renderNav(changes = 0) {
	const given = fakes(changes);
	const view = await render(<MobileNav {...given.props} />);
	await act(async () => {});
	return { ...given, view };
}

async function press(name: string) {
	await fireEvent.press(screen.getByRole("button", { name }));
	await act(async () => {});
}

const addButton = () => screen.queryByRole("button", { name: "Add task" });

/** The tab buttons on the screen, in the order they are drawn. */
function tabNames() {
	return screen
		.getAllByRole("button")
		.map((node) => node.props.accessibilityLabel)
		.filter(
			(name) =>
				name === "Today" ||
				name === "Upcoming" ||
				name === "Search" ||
				name === "Browse",
		);
}

const upcomingScreen = (
	<View testID="upcoming">
		<Text>Upcoming content</Text>
	</View>
);

async function renderWithUpcoming() {
	const given = fakes();
	const props: MobileNavProps = { ...given.props, upcoming: upcomingScreen };
	await render(<MobileNav {...props} />);
	await act(async () => {});
}

test("REQ-004 AC-20 the tab bar has Today, Upcoming, Browse with upcoming", async () => {
	await renderWithUpcoming();

	expect(navTabs(true, false)).toEqual(["today", "upcoming", "browse"]);
	expect(tabNames()).toEqual(["Today", "Upcoming", "Browse"]);
	expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
	expect(screen.getByTestId("today")).toBeOnTheScreen();
	expect(screen.queryByTestId("upcoming")).toBeNull();

	await press("Upcoming");

	expect(screen.getByTestId("upcoming")).toBeOnTheScreen();
	expect(screen.queryByTestId("today")).toBeNull();
	expect(screen.getByRole("button", { name: "Upcoming" })).toBeSelected();
	expect(addButton()).toBeOnTheScreen();

	await press("Browse");

	expect(screen.queryByTestId("upcoming")).toBeNull();
	expect(addButton()).toBeNull();

	await press("Today");

	expect(screen.getByTestId("today")).toBeOnTheScreen();
});

type Drawn = { type?: string; children?: Drawn[] | string[] | null };

/** How many scroll views are drawn. */
function scrollViews(node: unknown = screen.toJSON()): number {
	if (node === null || typeof node === "string") return 0;
	if (Array.isArray(node)) {
		return node.reduce((sum: number, child) => sum + scrollViews(child), 0);
	}
	const { type, children } = node as Drawn;
	return (type === "RCTScrollView" ? 1 : 0) + scrollViews(children ?? []);
}

test("REQ-004 AC-18 the Upcoming tab is not inside a ScrollView; Today still is", async () => {
	await renderWithUpcoming();

	expect(scrollViews()).toBe(1);

	await press("Upcoming");

	expect(screen.getByTestId("upcoming")).toBeOnTheScreen();
	expect(scrollViews()).toBe(0);

	await press("Browse");

	expect(scrollViews()).toBeGreaterThanOrEqual(1);

	await press("Upcoming");
	await press("Today");

	expect(scrollViews()).toBe(1);
});

test("REQ-010 AC-34 without upcoming the tab bar has Today and Browse", async () => {
	await renderNav();

	expect(navTabs(false, false)).toEqual(["today", "browse"]);
	expect(tabNames()).toEqual(["Today", "Browse"]);
	for (const other of ["Upcoming", "Search"]) {
		expect(screen.queryByRole("button", { name: other })).toBeNull();
	}
	expect(addButton()).toBeOnTheScreen();
	expect(screen.getByTestId("today")).toBeOnTheScreen();
});

test("REQ-004 back pops Inbox to Browse", async () => {
	const { inbox } = await renderNav();
	await press("Browse");
	expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();

	await press("Inbox");

	expect(inbox).toHaveBeenCalled();
	expect(screen.getByRole("header", { name: "Inbox" })).toBeOnTheScreen();
	expect(screen.getByText("3 to sort")).toBeOnTheScreen();

	await press("Back");

	expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
	expect(screen.queryByRole("header", { name: "Inbox" })).toBeNull();
});

test("REQ-004 AC-20 Browse refreshes the nav when shown and after a change", async () => {
	const given = fakes();
	const view = await render(<MobileNav {...given.props} />);
	await act(async () => {});
	// Once on mount: the status is known before Browse is opened.
	expect(given.refresh).toHaveBeenCalledTimes(1);

	await press("Browse");
	expect(given.refresh).toHaveBeenCalledTimes(2);

	await view.rerender(<MobileNav {...given.props} changes={1} />);
	await act(async () => {});
	expect(given.refresh).toHaveBeenCalledTimes(3);

	await press("Today");
	expect(given.refresh).toHaveBeenCalledTimes(3);

	await view.rerender(<MobileNav {...given.props} changes={2} />);
	await act(async () => {});
	expect(given.refresh).toHaveBeenCalledTimes(4);
});

test("REQ-004 AC-20 an unreachable Inbox load reports not reachable", async () => {
	const given = fakes(0, { ok: false, error: "unreachable" });
	await render(<MobileNav {...given.props} />);
	await act(async () => {});
	await press("Browse");
	const refreshes = given.refresh.mock.calls.length;
	expect(given.props.nav.reportFailure).not.toHaveBeenCalled();

	await press("Inbox");

	expect(given.props.nav.reportFailure).toHaveBeenCalledWith("unreachable");
	expect(given.refresh.mock.calls.length).toBeGreaterThan(refreshes);
});

test("REQ-004 the add button shows on Today and Inbox, not on Browse", async () => {
	const { props } = await renderNav();
	expect(addButton()).toBeOnTheScreen();

	await press("Browse");
	expect(addButton()).toBeNull();

	await press("Inbox");
	expect(addButton()).toBeOnTheScreen();

	await fireEvent.press(screen.getByRole("button", { name: "Add task" }));
	expect(props.onAdd).toHaveBeenCalledTimes(1);

	await press("Back");
	expect(addButton()).toBeNull();
});

test("REQ-004 a project row in Browse opens the project screen and Back pops to Browse", async () => {
	const { projectTasks } = await renderNav();
	await press("Browse");

	await press("Home");

	expect(projectTasks).toHaveBeenCalledWith(homeRef.id);
	expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
	expect(screen.queryByRole("header", { name: "Browse" })).toBeNull();
	expect(screen.getByText("5 tasks")).toBeOnTheScreen();

	await press("Back");

	expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
	expect(screen.queryByRole("header", { name: "Home" })).toBeNull();
});

test("REQ-004 AC-20 an unreachable project load reports not reachable", async () => {
	const given = fakes(0, undefined, { ok: false, error: "unreachable" });
	await render(<MobileNav {...given.props} />);
	await act(async () => {});
	await press("Browse");
	const refreshes = given.refresh.mock.calls.length;
	expect(given.props.nav.reportFailure).not.toHaveBeenCalled();

	await press("Home");

	expect(given.props.nav.reportFailure).toHaveBeenCalledWith("unreachable");
	expect(given.refresh.mock.calls.length).toBeGreaterThan(refreshes);
});

test("REQ-004 the add button shows on a live project's screen and not on an archived one", async () => {
	const given = fakes();
	const props: MobileNavProps = { ...given.props, place: { current: null } };
	await render(<MobileNav {...props} />);
	await act(async () => {});
	await press("Browse");
	await press("Home");

	expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
	expect(addButton()).toBeOnTheScreen();

	await press("Back");
	given.projectTasks.mockResolvedValue({
		ok: true,
		value: archivedTasksFixture,
	});
	await press("Archived (1)");
	await press("Old");

	expect(screen.getByRole("header", { name: "Old" })).toBeOnTheScreen();
	expect(addButton()).toBeNull();
});

test("REQ-002 Edit project of a project gone from the list returns to Browse", async () => {
	const given = fakes();
	const view = await render(<MobileNav {...given.props} />);
	await act(async () => {});
	await press("Browse");
	await press("Home");
	await press("Edit project");
	expect(screen.queryByRole("button", { name: "Browse" })).toBeNull();

	const without = {
		...navSnapshot,
		projects: navSnapshot.projects && {
			...navSnapshot.projects,
			projects: navSnapshot.projects.projects.filter(
				(p) => p.id !== homeRef.id,
			),
		},
	};
	await view.rerender(
		<MobileNav
			{...given.props}
			nav={{ ...given.props.nav, snapshot: without }}
		/>,
	);
	await act(async () => {});

	expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
	expect(screen.getByRole("button", { name: "Today" })).toBeOnTheScreen();
	expect(screen.getByRole("button", { name: "Browse" })).toBeOnTheScreen();
	expect(screen.queryByText("Edit project")).toBeNull();
});

test("REQ-002 the delete label dev action confirms only the label it names", async () => {
	const given = fakes();
	const removeLabel = jest.fn(async () => ({ ok: true as const, value: null }));
	const actions: NonNullable<MobileNavProps["actions"]> = { current: null };
	const props: MobileNavProps = {
		...given.props,
		projects: {
			...given.props.projects,
			removeLabel,
			updateLabel: jest.fn(),
		} as unknown as ProjectsBridge,
		labels: async () => ({ ok: true, value: navSnapshot.labels }),
		actions,
	};
	await render(<MobileNav {...props} />);
	await act(async () => {});

	await act(async () => {
		actions.current?.deleteLabel("calls");
	});
	await act(async () => {
		actions.current?.deleteLabel("money");
	});
	await act(async () => {});

	expect(removeLabel).not.toHaveBeenCalled();
});

test("REQ-004 Today stays mounted under Browse", async () => {
	await renderNav();
	expect(screen.getByTestId("today")).toBeOnTheScreen();

	await press("Browse");

	expect(screen.queryByTestId("today")).toBeNull();
	expect(
		screen.getByTestId("today", { includeHiddenElements: true }),
	).toBeTruthy();

	await press("Today");

	expect(screen.getByTestId("today")).toBeOnTheScreen();
});

const searchScreen = <View testID="search" />;

test("REQ-004 AC-20 the tab bar has Today, Upcoming, Search, Browse with filters", async () => {
	const given = fakes();
	const props: MobileNavProps = {
		...given.props,
		upcoming: upcomingScreen,
		search: searchScreen,
		filters: browseFilters,
	};
	await render(<MobileNav {...props} />);
	await act(async () => {});

	expect(navTabs(true, true)).toEqual([
		"today",
		"upcoming",
		"search",
		"browse",
	]);
	expect(tabNames()).toEqual(["Today", "Upcoming", "Search", "Browse"]);

	await press("Search");

	expect(screen.getByTestId("search")).toBeOnTheScreen();
	expect(screen.getByRole("button", { name: "Search" })).toBeSelected();
	expect(addButton()).toBeOnTheScreen();

	await press("Browse");

	expect(screen.getByText("FILTERS")).toBeOnTheScreen();
	const first = screen.getByText("Priority 1");
	const second = screen.getByText("This week at work");
	expect(first.parent && within(first.parent).getByText("3")).toBeTruthy();
	expect(second.parent && within(second.parent).getByText("5")).toBeTruthy();
});

test("REQ-010 AC-34 without filters the tab bar is Today, Upcoming, Browse", async () => {
	const given = fakes();
	const props: MobileNavProps = { ...given.props, upcoming: upcomingScreen };
	await render(<MobileNav {...props} />);
	await act(async () => {});

	expect(tabNames()).toEqual(["Today", "Upcoming", "Browse"]);
	expect(screen.queryByRole("button", { name: "Search" })).toBeNull();

	await press("Browse");

	expect(screen.queryByText("FILTERS")).toBeNull();
	expect(screen.queryByRole("header", { name: "FILTERS" })).toBeNull();
});

test("REQ-004 the search text and chips survive a tab change", async () => {
	const store = createSearchStore(
		fakeSearchPort({ ok: true, value: rentResult }).port,
		manualClock().clock,
	);
	const given = fakes();
	const props: MobileNavProps = {
		...given.props,
		upcoming: upcomingScreen,
		filters: browseFilters,
		search: (
			<SearchScreen
				store={store}
				list={navList}
				labels={navLabels}
				clock={manualClock().clock}
				onOpenTask={jest.fn()}
			/>
		),
	};
	await render(<MobileNav {...props} />);
	await act(async () => {});
	await press("Search");

	await fireEvent.changeText(screen.getByLabelText("Search tasks"), "rent");
	await press("Project");
	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	await act(async () => {});
	await press("Today");
	await press("Search");

	expect(screen.getByLabelText("Search tasks").props.value).toBe("rent");
	expect(
		screen.getByRole("button", { name: "Project: Home" }),
	).toBeOnTheScreen();
});
