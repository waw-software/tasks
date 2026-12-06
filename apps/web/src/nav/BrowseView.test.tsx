import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { NavSnapshot } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { FILTER_IDS, galleryFilters } from "../search/search-fixtures.ts";
import { galleryLabels } from "../task-detail/task-detail-fixtures.ts";
import { galleryProjectList, PROJECT_IDS } from "../today/today-fixtures.ts";
import { BrowseView } from "./BrowseView.tsx";

afterEach(() => {
	cleanup();
});

const snapshot: NavSnapshot = {
	status: { host: "home-server", state: "connected" },
	projects: galleryProjectList,
	labels: galleryLabels,
};

const STATUS = "home-server · connected";

function render_(props: Partial<Parameters<typeof BrowseView>[0]> = {}) {
	const all = {
		snapshot,
		statusExpanded: false,
		onStatus: vi.fn(),
		...props,
	};
	return { ...render(<BrowseView {...all} />), props: all };
}

test("REQ-004 AC-20 Browse lists Inbox 3, projects pinned first with a sub-project indented, Archived (1), labels and the status pill", () => {
	render_();

	expect(
		screen.getByRole("heading", { level: 2, name: "Browse" }),
	).toBeTruthy();
	expect(
		screen.getByRole("link", { name: "Inbox, 3 tasks" }).getAttribute("href"),
	).toBe("#/inbox");

	const projects = [
		["Personal, 4 tasks", PROJECT_IDS.personal, "0"],
		["Home, 5 tasks", PROJECT_IDS.home, "0"],
		["Garden, 1 task", PROJECT_IDS.garden, "1"],
		["Work, 9 tasks", PROJECT_IDS.work, "0"],
	] as const;
	const links = projects.map(([name]) => screen.getByRole("link", { name }));
	for (const [index, [, id, depth]] of projects.entries()) {
		expect(links[index]?.getAttribute("href")).toBe(`#/project/${id}`);
		expect(links[index]?.getAttribute("data-depth")).toBe(depth);
	}
	for (let index = 1; index < links.length; index += 1) {
		const before = links[index - 1] as HTMLElement;
		const after = links[index] as HTMLElement;
		expect(
			before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
		).not.toBe(0);
	}

	const archived = screen.getByRole("button", { name: "Archived (1)" });
	expect(archived.getAttribute("aria-expanded")).toBe("false");
	expect(screen.queryByRole("link", { name: "Old, 2 tasks" })).toBeNull();
	fireEvent.click(archived);
	expect(
		screen.getByRole("link", { name: "Old, 2 tasks" }).getAttribute("href"),
	).toBe(`#/project/${PROJECT_IDS.old}`);

	for (const name of ["@money", "@calls", "@waiting", "@errands"]) {
		expect(screen.getByText(name)).toBeTruthy();
	}
	expect(screen.queryByText(/Filters/i)).toBeNull();
	expect(screen.getByRole("button", { name: STATUS })).toBeTruthy();
});

test("REQ-004 AC-20 FILTERS lists each filter with its count", () => {
	render_({ filters: galleryFilters });

	expect(
		screen.getByRole("heading", { level: 3, name: "Filters" }),
	).toBeTruthy();
	const first = screen.getByRole("link", { name: "Priority 1, 3 tasks" });
	expect(first.getAttribute("href")).toBe(`#/filter/${FILTER_IDS.p1}`);
	expect(within(first).getByText("Priority 1")).toBeTruthy();
	expect(within(first).getByText("3")).toBeTruthy();
	expect(
		screen
			.getByRole("link", { name: "This week at work, 5 tasks" })
			.getAttribute("href"),
	).toBe(`#/filter/${FILTER_IDS.week}`);
	expect(screen.queryByText("No filters yet")).toBeNull();
});

test("REQ-004 AC-20 FILTERS reads No filters yet for [], only the heading for null, and is absent when undefined", () => {
	const { props, rerender } = render_({ filters: [] });
	expect(
		screen.getByRole("heading", { level: 3, name: "Filters" }),
	).toBeTruthy();
	expect(screen.getByText("No filters yet")).toBeTruthy();

	rerender(<BrowseView {...props} filters={null} />);
	expect(
		screen.getByRole("heading", { level: 3, name: "Filters" }),
	).toBeTruthy();
	expect(screen.queryByText("No filters yet")).toBeNull();
	expect(screen.queryByRole("link", { name: /Priority 1/ })).toBeNull();

	rerender(<BrowseView {...props} filters={undefined} />);
	expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
	expect(screen.queryByText("No filters yet")).toBeNull();
});

test("REQ-004 AC-20 the status pill opens the server menu", () => {
	const { props, rerender } = render_();

	const pill = screen.getByRole("button", { name: STATUS });
	expect(pill.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(pill);
	expect(props.onStatus).toHaveBeenCalledTimes(1);

	rerender(<BrowseView {...props} statusExpanded />);
	expect(
		screen.getByRole("button", { name: STATUS }).getAttribute("aria-expanded"),
	).toBe("true");
});

test("REQ-004 New project and label buttons appear only with their handlers", () => {
	const onNewProject = vi.fn();
	const onEditLabel = vi.fn();
	const { props, rerender } = render_();

	expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
	expect(screen.queryByRole("button", { name: "@money" })).toBeNull();
	expect(screen.queryByRole("link", { name: "@money" })).toBeNull();

	rerender(
		<BrowseView
			{...props}
			onNewProject={onNewProject}
			onEditLabel={onEditLabel}
		/>,
	);
	fireEvent.click(screen.getByRole("button", { name: "New project" }));
	expect(onNewProject).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByRole("button", { name: "@money" }));
	expect(onEditLabel.mock.calls).toEqual([[galleryLabels[0]?.id]]);
});
