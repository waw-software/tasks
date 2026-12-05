// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type {
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { InboxView } from "@waw/api-contract/today";
import { Text, View } from "react-native";
import { inboxData, navSnapshot } from "../today/today-fixtures";
import { MobileNav, type MobileNavProps, NAV_TABS } from "./MobileNav";

type Nav = MobileNavProps["nav"];

function fakes(
	changes = 0,
	reply: ConnectResult<InboxView> = { ok: true, value: inboxData },
) {
	const inbox = jest.fn(async (): Promise<ConnectResult<InboxView>> => reply);
	const refresh = jest.fn();
	const reportFailure = jest.fn();
	const nav: Nav = { snapshot: navSnapshot, refresh, reportFailure };
	const props: MobileNavProps = {
		nav,
		projects: { inbox } as unknown as ProjectsBridge,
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
	return { inbox, refresh, props };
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

test("REQ-004 AC-20 the tab bar shows exactly Today and Browse", async () => {
	await renderNav();

	expect(NAV_TABS).toEqual(["today", "browse"]);
	const names = screen
		.getAllByRole("button")
		.map((node) => node.props.accessibilityLabel)
		.filter((name) => name === "Today" || name === "Browse");
	expect(names).toEqual(["Today", "Browse"]);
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
