import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FilterViewSnapshot } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { FilterView, type FilterViewProps } from "./FilterView.tsx";
import { FILTER_TODAY, weekTasksReply } from "./filters-fixtures.ts";

afterEach(() => {
	cleanup();
});

const [firstDone] = weekTasksReply.completed.tasks;

function ready(
	over: Partial<Extract<FilterViewSnapshot, { status: "ready" }>> = {},
): FilterViewSnapshot {
	if (firstDone === undefined)
		throw new Error("the fixture has no completed task");
	const completed = [
		firstDone,
		{
			...firstDone,
			id: "00000000-0000-4000-8000-0000000000d2",
			title: "Send the minutes",
		},
		{
			...firstDone,
			id: "00000000-0000-4000-8000-0000000000d3",
			title: "File the receipts",
		},
	];
	return {
		status: "ready",
		filter: weekTasksReply.filter,
		open: weekTasksReply.open.tasks.map((task) => ({
			task,
			checked: false,
			pending: false,
		})),
		openCount: weekTasksReply.open.count,
		completed: completed.map((task) => ({
			task,
			checked: true,
			pending: false,
		})),
		completedCount: 3,
		failure: null,
		...over,
	};
}

function view(
	snapshot: FilterViewSnapshot,
	over: Partial<FilterViewProps> = {},
) {
	const props: FilterViewProps = {
		snapshot,
		narrow: false,
		today: FILTER_TODAY,
		timeZone: "UTC",
		showCompleted: false,
		onShowCompleted: vi.fn(),
		onToggle: vi.fn(),
		onOpen: vi.fn(),
		onEdit: vi.fn(),
		onRetry: vi.fn(),
		...over,
	};
	return { ...render(<FilterView {...props} />), props };
}

test("REQ-004 title, 5 tasks, open rows and 3 completed · Show collapsed", () => {
	const { props } = view(ready());

	expect(
		screen.getByRole("heading", { level: 2, name: "This week at work" }),
	).toBeDefined();
	expect(screen.getByText("5 tasks")).toBeDefined();
	for (const title of [
		"Send the weekly report",
		"Prepare the release notes",
		"Review the pull request",
		"Plan the offsite",
		"Book the venue",
	]) {
		expect(
			screen.getByRole<HTMLInputElement>("checkbox", { name: title }).checked,
		).toBe(false);
	}
	expect(screen.getAllByRole("checkbox")).toHaveLength(5);
	expect(screen.queryByText("Send the agenda")).toBeNull();

	fireEvent.click(screen.getByRole("button", { name: "3 completed · Show" }));

	expect(props.onShowCompleted).toHaveBeenCalledExactlyOnceWith(true);
});

test("a checked row stays struck through", () => {
	const base = ready();
	if (base.status !== "ready") throw new Error("not ready");
	const [first, ...rest] = base.open;
	if (first === undefined) throw new Error("no open row");
	view({ ...base, open: [{ ...first, checked: true }, ...rest] });

	const done = screen.getByRole<HTMLInputElement>("checkbox", {
		name: "Send the weekly report",
	});
	expect(done.checked).toBe(true);
	expect(screen.getByText("Send the weekly report").style.textDecoration).toBe(
		"line-through",
	);
	expect(
		screen.getByText("Prepare the release notes").style.textDecoration,
	).not.toBe("line-through");
});

test("gone shows This filter no longer exists. without the pencil", () => {
	view({ status: "gone" });

	expect(screen.getByText("This filter no longer exists.")).toBeDefined();
	expect(screen.queryByRole("button", { name: "Edit filter" })).toBeNull();
});

test("No tasks match.", () => {
	view(ready({ open: [], openCount: 0, completed: [], completedCount: 0 }));

	expect(screen.getByText("No tasks match.")).toBeDefined();
	expect(screen.getByText("0 tasks")).toBeDefined();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
});

test("reopening the only completed match keeps its row until a reload", () => {
	const base = ready();
	if (base.status !== "ready") throw new Error("not ready");
	const [reopened] = base.completed;
	if (reopened === undefined) throw new Error("no completed row");
	view(
		ready({
			completed: [{ ...reopened, checked: false }],
			completedCount: 0,
		}),
		{ showCompleted: true },
	);

	expect(
		screen.getByRole<HTMLInputElement>("checkbox", { name: "Send the agenda" })
			.checked,
	).toBe(false);
});

test("a failed toggle shows Something went wrong. Try again. with Retry", () => {
	const { props } = view(ready({ failure: "toggle" }));

	expect(screen.getByText("Something went wrong. Try again.")).toBeDefined();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));

	expect(props.onRetry).toHaveBeenCalledOnce();
});
