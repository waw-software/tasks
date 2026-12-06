// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type { NavSnapshot } from "@waw/api-contract/today";
import { browseFilters } from "../search/search-fixtures";
import { NAV_HOST, navLabels, navSnapshot } from "../today/today-fixtures";
import { BrowseScreen, type BrowseScreenProps } from "./BrowseScreen";

function screenProps(
	props: Partial<BrowseScreenProps> = {},
): BrowseScreenProps {
	return {
		snapshot: navSnapshot,
		onOpenInbox: jest.fn(),
		onRetry: jest.fn(),
		onSignOut: jest.fn(),
		signOutPending: false,
		...props,
	};
}

async function renderBrowse(props: Partial<BrowseScreenProps> = {}) {
	const all = screenProps(props);
	await render(<BrowseScreen {...all} />);
	return all;
}

function pill(state: string) {
	return screen.getByRole("button", { name: `${NAV_HOST} · ${state}` });
}

test("REQ-004 AC-20 Browse lists Inbox 3, projects pinned first with sub-projects indented, Archived (1), labels, the status pill; the menu has Sign out", async () => {
	const props = await renderBrowse();

	expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
	expect(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent(
		/^Inbox\s*3$/,
	);

	const rows = screen.getAllByTestId(/^project-(row|subrow)$/);
	expect(rows.map((row) => row.props.testID)).toEqual([
		"project-row",
		"project-subrow",
		"project-row",
		"project-row",
	]);
	expect(
		rows.map(
			(row) =>
				within(row).getByText(/^(Home|Bills|Work|Personal)$/).props.children,
		),
	).toEqual(["Home", "Bills", "Work", "Personal"]);
	expect(screen.queryByText("Old")).toBeNull();
	expect(
		screen.getByRole("button", { name: "Archived (1)" }),
	).toBeOnTheScreen();
	for (const label of ["@money", "@calls", "@waiting", "@errands"]) {
		expect(screen.getByText(label)).toBeOnTheScreen();
	}

	await fireEvent.press(pill("connected"));

	expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeOnTheScreen();
	expect(screen.queryByText("Pair a phone")).toBeNull();
	await fireEvent.press(screen.getByRole("menuitem", { name: "Sign out" }));
	expect(props.onSignOut).toHaveBeenCalledTimes(1);
});

test("REQ-004 AC-20 the pill reads not reachable and Archived (1) expands", async () => {
	const snapshot: NavSnapshot = {
		...navSnapshot,
		status: { host: NAV_HOST, state: "not-reachable" },
	};
	await renderBrowse({ snapshot });

	expect(pill("not reachable")).toBeOnTheScreen();
	expect(screen.queryByText("Old")).toBeNull();

	await fireEvent.press(screen.getByRole("button", { name: "Archived (1)" }));

	expect(screen.getByText("Old")).toBeOnTheScreen();
});

test("REQ-007 AC-28 Sign out is disabled while pending and Pair a phone shows only when given", async () => {
	const onPairPhone = jest.fn();
	const props = await renderBrowse({ signOutPending: true, onPairPhone });

	await fireEvent.press(pill("connected"));

	const signOut = screen.getByRole("menuitem", { name: "Sign out" });
	expect(signOut.props.accessibilityState).toMatchObject({ disabled: true });
	await fireEvent.press(signOut);
	expect(props.onSignOut).not.toHaveBeenCalled();

	await fireEvent.press(screen.getByRole("menuitem", { name: "Pair a phone" }));
	expect(onPairPhone).toHaveBeenCalledTimes(1);
});

test("REQ-004 New project and label presses only with their props", async () => {
	const view = await render(<BrowseScreen {...screenProps()} />);

	expect(screen.queryByText("New project")).toBeNull();
	expect(screen.queryByRole("button", { name: "@money" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Home" })).toBeNull();

	const onNewProject = jest.fn();
	const onEditLabel = jest.fn();
	await view.rerender(
		<BrowseScreen {...screenProps({ onNewProject, onEditLabel })} />,
	);

	await fireEvent.press(screen.getByRole("button", { name: "New project" }));
	expect(onNewProject).toHaveBeenCalledTimes(1);

	await fireEvent.press(screen.getByRole("button", { name: "@money" }));
	expect(onEditLabel).toHaveBeenCalledWith(navLabels[0]?.id);
});

test("REQ-004 a list not loaded yet shows Loading…, and not reachable shows Retry", async () => {
	const loading: NavSnapshot = {
		status: { host: NAV_HOST, state: "unknown" },
		projects: null,
		labels: [],
	};
	const view = await render(
		<BrowseScreen {...screenProps({ snapshot: loading })} />,
	);

	expect(screen.getByText("Loading…")).toBeOnTheScreen();

	const props = screenProps({
		snapshot: {
			status: { host: NAV_HOST, state: "not-reachable" },
			projects: null,
			labels: [],
		},
	});
	await view.rerender(<BrowseScreen {...props} />);

	expect(
		screen.getByText("The server did not answer. Try again."),
	).toBeOnTheScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 AC-20 FILTERS lists each filter with its count, and a tap opens it (when onOpenFilter is given)", async () => {
	const onOpenFilter = jest.fn();
	const view = await render(
		<BrowseScreen {...screenProps({ filters: browseFilters, onOpenFilter })} />,
	);

	expect(screen.getByRole("header", { name: "FILTERS" })).toBeOnTheScreen();
	const first = screen.getByRole("button", { name: "Priority 1" });
	expect(within(first).getByText("3")).toBeOnTheScreen();
	const second = screen.getByRole("button", { name: "This week at work" });
	expect(within(second).getByText("5")).toBeOnTheScreen();

	await fireEvent.press(second);
	expect(onOpenFilter).toHaveBeenCalledTimes(1);
	expect(onOpenFilter).toHaveBeenCalledWith(browseFilters[1]?.id);

	await view.rerender(
		<BrowseScreen {...screenProps({ filters: browseFilters })} />,
	);
	expect(screen.queryByRole("button", { name: "Priority 1" })).toBeNull();
	expect(screen.getByText("Priority 1")).toBeOnTheScreen();

	await view.rerender(<BrowseScreen {...screenProps()} />);
	expect(screen.queryByRole("header", { name: "FILTERS" })).toBeNull();

	await view.rerender(<BrowseScreen {...screenProps({ filters: [] })} />);
	expect(screen.getByRole("header", { name: "FILTERS" })).toBeOnTheScreen();
	expect(screen.getByText("No filters yet")).toBeOnTheScreen();
});
