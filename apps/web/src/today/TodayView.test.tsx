import type { TodaySnapshot } from "@waw/api-contract/today";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TodayView, type TodayViewProps } from "./TodayView.tsx";
import {
	allDoneData,
	emptyData,
	fixtureTask,
	mixedData,
	readySnapshot,
} from "./today-fixtures.ts";

afterEach(() => {
	cleanup();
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

test("Plan the week is not rendered", () => {
	for (const data of [allDoneData, emptyData, mixedData]) {
		renderView(readySnapshot(data));

		expect(screen.queryByText("Plan the week")).toBeNull();
		cleanup();
	}
});

test("REQ-004 AC-16 the empty card shows TOMORROW when tomorrow has tasks", () => {
	renderView(readySnapshot({ ...emptyData, tomorrow: mixedData.tomorrow }));

	expect(screen.getByText("Nothing planned for today")).toBeTruthy();
	expect(heading("TOMORROW")).toBeTruthy();
	expect(screen.queryByText(/Tomorrow starts/)).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});
