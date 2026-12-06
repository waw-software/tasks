import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TodayData, TodaySnapshot } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { TodayView, type TodayViewProps } from "./TodayView.tsx";
import {
	allDoneData,
	emptyData,
	fixtureTask,
	mixedData,
	projectsData,
	readySnapshot,
} from "./today-fixtures.ts";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const noTasks = { tasks: [], count: 0 };

function viewProps(
	snapshot: TodaySnapshot,
	props: Partial<TodayViewProps> = {},
) {
	return {
		snapshot,
		showCompleted: false,
		onShowCompleted: vi.fn(),
		onToggle: vi.fn(),
		onRetry: vi.fn(),
		...props,
	};
}

function renderView(
	snapshot: TodaySnapshot,
	props: Partial<TodayViewProps> = {},
) {
	const all = viewProps(snapshot, props);
	return { ...render(<TodayView {...all} />), props: all };
}

function heading(name: string): HTMLElement {
	return screen.getByRole("heading", { name });
}

function precedes(first: Node, second: Node): boolean {
	return (
		(first.compareDocumentPosition(second) &
			Node.DOCUMENT_POSITION_FOLLOWING) !==
		0
	);
}

function subtitle(container: HTMLElement): string | null | undefined {
	return container.querySelector('[data-part="subtitle"]')?.textContent;
}

function rowOf(title: string): HTMLElement {
	const row = screen
		.getByRole("checkbox", { name: title })
		.closest<HTMLElement>('[data-part="row"]');
	if (row === null) throw new Error(`no row for ${title}`);
	return row;
}

test.each<TodaySnapshot>([
	{ status: "loading" },
	{ status: "error", error: "unauthorized" },
])("REQ-004 loading shows Today and Loading… ($status)", (snapshot) => {
	renderView(snapshot);

	expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeTruthy();
	expect(screen.getByText("Loading…")).toBeTruthy();
	expect(screen.queryByRole("status")).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});

test("REQ-004 unreachable shows 'The server did not answer. Try again.' with Retry calling onRetry", () => {
	const { props } = renderView({ status: "error", error: "unreachable" });

	expect(
		screen.getByText("The server did not answer. Try again."),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test("REQ-004 another load error shows 'Something went wrong. Try again.' with Retry", () => {
	const { props } = renderView({ status: "error", error: "invalid-response" });

	expect(screen.getByText("Something went wrong. Try again.")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 toggleFailed shows the banner above the lists", () => {
	const { props } = renderView(
		readySnapshot(mixedData, { toggleFailed: true }),
	);

	const banner = screen.getByText("Something went wrong. Try again.");
	expect(precedes(banner, heading("OVERDUE"))).toBe(true);
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 AC-15 OVERDUE precedes TODAY and the P1 row is first", () => {
	renderView(readySnapshot(mixedData));

	expect(precedes(heading("OVERDUE"), heading("TODAY"))).toBe(true);
	expect(
		screen
			.getAllByRole("checkbox")
			.map((box) => box.getAttribute("aria-label")),
	).toEqual([
		"Send the invoice to the client",
		"Pay rent",
		"Review the pull request",
		"Buy milk",
		"Call the dentist",
	]);
	expect(
		rowOf("Send the invoice to the client").querySelector('[data-part="meta"]')
			?.textContent,
	).toBe("P1 · Fri");
	expect(screen.queryByRole("heading", { name: "TOMORROW" })).toBeNull();
});

test("REQ-005 AC-23 a today row shows its time and recurrence", () => {
	const scheduled = fixtureTask({
		id: "00000000-0000-4000-8000-0000000000b1",
		title: "Pay the landlord",
		priority: 1,
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	});
	renderView(
		readySnapshot({
			...emptyData,
			today: { tasks: [scheduled], count: 1 },
			progress: { done: 0, total: 1, left: 1 },
		}),
	);

	expect(
		rowOf("Pay the landlord").querySelector('[data-part="meta"]')?.textContent,
	).toBe("P1 · 09:00 · Every month on the 1st");
});

test("REQ-004 AC-15 progress 2 of 7 done and subtitle 'Sun 22 Nov · 5 tasks left'", () => {
	const { container } = renderView(readySnapshot(mixedData));

	const bar = screen.getByRole("progressbar");
	expect(bar.getAttribute("aria-valuenow")).toBe("2");
	expect(bar.getAttribute("aria-valuemax")).toBe("7");
	expect(screen.getByText("2 of 7 done")).toBeTruthy();
	expect(subtitle(container)).toBe("Sun 22 Nov · 5 tasks left");
});

test("subtitle '1 task left'", () => {
	const { container } = renderView(
		readySnapshot({
			...emptyData,
			today: {
				tasks: [
					fixtureTask({
						id: "00000000-0000-4000-8000-000000000002",
						title: "Pay rent",
					}),
				],
				count: 1,
			},
			progress: { done: 0, total: 1, left: 1 },
		}),
	);

	expect(subtitle(container)).toBe("Sun 22 Nov · 1 task left");
});

test("REQ-004 AC-16 all-done card with 'Tomorrow starts with two tasks.' and TOMORROW rows", () => {
	const { container, props } = renderView(readySnapshot(allDoneData));

	expect(screen.getByText("Nothing left for today")).toBeTruthy();
	expect(screen.getByText("You closed everything on the list.")).toBeTruthy();
	expect(screen.getByText("Tomorrow starts with two tasks.")).toBeTruthy();
	expect(heading("TOMORROW")).toBeTruthy();
	expect(screen.getByText("Send the weekly report")).toBeTruthy();
	expect(screen.getByText("Electricity bill")).toBeTruthy();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	expect(subtitle(container)).toBe("Sun 22 Nov · all done");
	fireEvent.click(screen.getByRole("button", { name: "Show completed" }));
	expect(props.onShowCompleted).toHaveBeenCalledExactlyOnceWith(true);
});

test("REQ-004 AC-16 empty tomorrow: no sentence, no TOMORROW", () => {
	renderView(readySnapshot({ ...allDoneData, tomorrow: noTasks }));

	expect(screen.queryByText(/Tomorrow starts/)).toBeNull();
	expect(screen.queryByRole("heading", { name: "TOMORROW" })).toBeNull();
	expect(screen.getByText("Nothing left for today")).toBeTruthy();
});

test("REQ-004 AC-16 empty: 'Nothing planned for today', no progress bar, subtitle without a count", () => {
	const { container } = renderView(readySnapshot(emptyData));

	expect(screen.getByText("Nothing planned for today")).toBeTruthy();
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(subtitle(container)).toBe("Sun 22 Nov");
});

test("REQ-004 checking a row calls onToggle(id, true)", () => {
	const { props } = renderView(readySnapshot(mixedData));

	fireEvent.click(screen.getByRole("checkbox", { name: "Pay rent" }));

	expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(
		"00000000-0000-4000-8000-000000000002",
		true,
	);
});

test("REQ-004 Show/Hide toggles the completed rows; unchecking one calls onToggle(id, false)", () => {
	const { props, rerender } = renderView(readySnapshot(mixedData));
	const checked = () => screen.queryAllByRole("checkbox", { checked: true });

	expect(checked()).toHaveLength(0);
	fireEvent.click(
		screen.getByRole("button", { name: "2 completed today · Show" }),
	);
	expect(props.onShowCompleted).toHaveBeenLastCalledWith(true);

	rerender(<TodayView {...props} showCompleted />);

	const hide = screen.getByRole("button", { name: "2 completed today · Hide" });
	expect(checked()).toHaveLength(2);
	fireEvent.click(screen.getByRole("checkbox", { name: "Water the plants" }));
	expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(
		"00000000-0000-4000-8000-000000000006",
		false,
	);
	fireEvent.click(hide);
	expect(props.onShowCompleted).toHaveBeenLastCalledWith(false);
});

test("no completed toggle at 0", () => {
	renderView(
		readySnapshot({
			...mixedData,
			completed: noTasks,
			progress: { done: 0, total: 5, left: 5 },
		}),
	);

	expect(screen.queryByRole("button", { name: /completed today/ })).toBeNull();
});

test("a group with count 502 and 500 rows ends with 'and 2 more'", () => {
	const tasks = Array.from({ length: 500 }, (_, index) =>
		fixtureTask({
			id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
			title: `Task ${index}`,
		}),
	);
	const { container } = renderView(
		readySnapshot({
			...emptyData,
			today: { tasks, count: 502 },
			progress: { done: 0, total: 502, left: 502 },
		}),
	);

	expect(
		container.querySelector('[data-group="today"]')?.lastElementChild
			?.textContent,
	).toBe("and 2 more");
});

test("REQ-002 AC-10 a P4 row shows no marker", () => {
	renderView(readySnapshot(mixedData));

	const plain = rowOf("Buy milk");
	expect(plain.textContent).not.toMatch(/P4/);
	expect(plain.querySelector('[data-part="meta"]')).toBeNull();
	expect(rowOf("Review the pull request").textContent).toContain("P2");
});

test("REQ-002 AC-08 rows show '0 of 2 subtasks' and label chips", () => {
	const withExtras = fixtureTask({
		id: "00000000-0000-4000-8000-0000000000c1",
		title: "Pay rent",
		subtasks: { done: 0, total: 2 },
		labels: [
			{
				id: "00000000-0000-4000-8000-0000000000a1",
				name: "money",
				color: "green",
			},
		],
	});
	renderView(
		readySnapshot({
			...emptyData,
			today: { tasks: [withExtras], count: 1 },
			progress: { done: 0, total: 1, left: 1 },
		}),
	);

	const row = rowOf("Pay rent");
	expect(row.textContent).toContain("0 of 2 subtasks");
	expect(row.textContent).toContain("@money");
});

test("REQ-003 with onOpen a row title opens the task and the open row is selected; completed rows open too", () => {
	const onOpen = vi.fn();
	const { props, rerender } = renderView(readySnapshot(mixedData), {
		onOpen,
		openId: PAY_RENT_ID,
	});
	const { onOpen: _kept, openId: _open, ...withoutOpen } = props;

	expect(rowOf("Pay rent").getAttribute("aria-current")).toBe("true");
	expect(rowOf("Buy milk").getAttribute("aria-current")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Buy milk" }));
	expect(onOpen).toHaveBeenCalledExactlyOnceWith(
		"00000000-0000-4000-8000-000000000004",
	);

	rerender(<TodayView {...props} showCompleted />);
	fireEvent.click(screen.getByRole("button", { name: "Water the plants" }));
	expect(onOpen).toHaveBeenLastCalledWith(WATER_ID);
	expect(onOpen).toHaveBeenCalledTimes(2);

	rerender(<TodayView {...withoutOpen} showCompleted />);
	expect(screen.queryByRole("button", { name: "Pay rent" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Water the plants" })).toBeNull();
});

test("REQ-004 AC-16 Plan the week shows on the all-done card only with onPlanWeek", () => {
	for (const data of [allDoneData, emptyData, mixedData]) {
		renderView(readySnapshot(data));

		expect(screen.queryByText("Plan the week")).toBeNull();
		cleanup();
	}

	for (const data of [emptyData, mixedData]) {
		renderView(readySnapshot(data), { onPlanWeek: vi.fn() });

		expect(screen.queryByText("Plan the week")).toBeNull();
		cleanup();
	}

	const onPlanWeek = vi.fn();
	renderView(readySnapshot(allDoneData), { onPlanWeek });

	fireEvent.click(screen.getByRole("button", { name: "Plan the week" }));
	expect(onPlanWeek).toHaveBeenCalledTimes(1);
});

test("REQ-004 the header field shows only with onSearch", () => {
	const onSearch = vi.fn();
	renderView(readySnapshot(mixedData), { onSearch });

	const field = screen.getByRole<HTMLInputElement>("searchbox", {
		name: "Search tasks",
	});
	expect(field.getAttribute("placeholder")).toBe("Search");

	fireEvent.change(field, { target: { value: "  " } });
	fireEvent.keyDown(field, { key: "Enter" });
	expect(onSearch).not.toHaveBeenCalled();

	fireEvent.change(field, { target: { value: "rent" } });
	fireEvent.keyDown(field, { key: "Enter" });
	expect(onSearch).toHaveBeenCalledTimes(1);
	expect(onSearch).toHaveBeenCalledWith("rent");
	cleanup();

	renderView(readySnapshot(mixedData));
	expect(screen.queryByRole("searchbox")).toBeNull();
});

const PAY_RENT_ID = "00000000-0000-4000-8000-000000000002";
const WATER_ID = "00000000-0000-4000-8000-000000000006";

const payRent = fixtureTask({
	id: PAY_RENT_ID,
	title: "Pay rent",
	priority: 1,
});
const payRentDone = { ...payRent, completedAt: "2026-11-22T10:00:00.000Z" };

function payRentMoved(): TodayData {
	return {
		...mixedData,
		today: {
			tasks: mixedData.today.tasks.filter((task) => task.id !== PAY_RENT_ID),
			count: 3,
		},
		completed: {
			tasks: [payRentDone, ...mixedData.completed.tasks],
			count: 3,
		},
		progress: { done: 3, total: 7, left: 4 },
	};
}

function leavingRows(container: HTMLElement): Element[] {
	return [...container.querySelectorAll("[data-leaving]")];
}

function onlyLeaving(container: HTMLElement): Element {
	const [row, ...others] = leavingRows(container);
	if (row === undefined || others.length > 0) {
		throw new Error(`${leavingRows(container).length} leaving rows`);
	}
	return row;
}

/** The mixed list, then the read of it with Pay rent just completed. */
function movePayRent() {
	const view = renderView(readySnapshot(mixedData));
	view.rerender(
		<TodayView
			{...view.props}
			snapshot={readySnapshot(payRentMoved(), { justMoved: PAY_RENT_ID })}
		/>,
	);
	return view;
}

test("REQ-004 the moving row animates out", () => {
	const { container } = movePayRent();

	const row = onlyLeaving(container);
	expect(row.textContent).toContain("Pay rent");
	expect(row.getAttribute("aria-hidden")).toBe("true");
	expect(row.hasAttribute("inert")).toBe(true);
	expect(row.closest('[data-group="today"]')).not.toBeNull();
	expect(screen.queryByRole("checkbox", { name: "Pay rent" })).toBeNull();

	fireEvent.animationEnd(row);

	expect(leavingRows(container)).toHaveLength(0);
});

test("REQ-004 the same justMoved does not animate again", () => {
	const { container, props, rerender } = movePayRent();
	fireEvent.animationEnd(onlyLeaving(container));

	rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(payRentMoved(), { justMoved: PAY_RENT_ID })}
		/>,
	);

	expect(leavingRows(container)).toHaveLength(0);
});

test("REQ-004 the moving row keeps animating after the read clears justMoved", () => {
	const { container, props, rerender } = movePayRent();
	onlyLeaving(container);

	rerender(<TodayView {...props} snapshot={readySnapshot(payRentMoved())} />);

	const row = onlyLeaving(container);
	expect(row.textContent).toContain("Pay rent");

	fireEvent.animationEnd(row);

	expect(leavingRows(container)).toHaveLength(0);
});

test("REQ-004 a rolled-back move drops the copy", () => {
	const { container, props, rerender } = movePayRent();

	rerender(<TodayView {...props} snapshot={readySnapshot(mixedData)} />);

	expect(leavingRows(container)).toHaveLength(0);
	expect(screen.getByRole("checkbox", { name: "Pay rent" })).toBeTruthy();

	// A later read without the row does not bring the dropped copy back.
	rerender(<TodayView {...props} snapshot={readySnapshot(payRentMoved())} />);

	expect(leavingRows(container)).toHaveLength(0);
});

test("REQ-004 the last open task animates out into the all-done state", () => {
	const earlier = mixedData.completed.tasks.slice(0, 1);
	const before: TodayData = {
		...emptyData,
		today: { tasks: [payRent], count: 1 },
		completed: { tasks: earlier, count: 1 },
		progress: { done: 1, total: 2, left: 1 },
	};
	const after: TodayData = {
		...emptyData,
		completed: { tasks: [payRentDone, ...earlier], count: 2 },
		progress: { done: 2, total: 2, left: 0 },
	};
	const { container, props, rerender } = renderView(readySnapshot(before));

	rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(after, { justMoved: PAY_RENT_ID })}
		/>,
	);

	expect(screen.getByText("Nothing left for today")).toBeTruthy();
	expect(onlyLeaving(container).textContent).toContain("Pay rent");

	fireEvent.animationEnd(onlyLeaving(container));

	expect(container.querySelector('[data-group="today"]')).toBeNull();
});

test("the moving row has no transition under prefers-reduced-motion", () => {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: query === "(prefers-reduced-motion: reduce)",
		media: query,
		addEventListener() {},
		removeEventListener() {},
	}));

	const { container } = movePayRent();

	expect(leavingRows(container)).toHaveLength(0);
	expect(
		container.querySelector(
			'[data-group="today"] input[aria-label="Pay rent"]',
		),
	).toBeNull();
});

test("REQ-004 unchecking a completed row animates it out of the expanded group", () => {
	const [water, train] = mixedData.completed.tasks;
	if (water === undefined || train === undefined) throw new Error("fixture");
	const after: TodayData = {
		...mixedData,
		today: {
			tasks: [...mixedData.today.tasks, { ...water, completedAt: null }],
			count: 5,
		},
		completed: { tasks: [train], count: 1 },
		progress: { done: 1, total: 7, left: 6 },
	};
	const { container, props, rerender } = renderView(readySnapshot(mixedData), {
		showCompleted: true,
	});

	rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(after, { justMoved: WATER_ID })}
		/>,
	);

	const row = onlyLeaving(container);
	expect(row.textContent).toContain("Water the plants");
	expect(row.closest('[data-group="completed"]')).not.toBeNull();
});

test("REQ-004 AC-15 a project task row shows Home with the red marker; an Inbox task none", () => {
	renderView(readySnapshot(projectsData), {
		showCompleted: true,
		projectMarkers: true,
	});

	const project = rowOf("Pay rent").querySelector('[data-part="project"]');
	expect(project?.textContent).toBe("Home");
	expect(
		project?.querySelector("[data-color]")?.getAttribute("data-color"),
	).toBe("red");
	expect(
		rowOf("Water the plants").querySelector('[data-part="project"]'),
	).toBeNull();
});

test("REQ-010 AC-34 without projectMarkers a task with a project shows no project marker", () => {
	renderView(readySnapshot(projectsData), { showCompleted: true });

	expect(rowOf("Pay rent").querySelector('[data-part="project"]')).toBeNull();
});

test("REQ-004 AC-16 the empty card shows TOMORROW when tomorrow has tasks", () => {
	renderView(readySnapshot({ ...emptyData, tomorrow: mixedData.tomorrow }));

	expect(screen.getByText("Nothing planned for today")).toBeTruthy();
	expect(heading("TOMORROW")).toBeTruthy();
	expect(screen.queryByText(/Tomorrow starts/)).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});
