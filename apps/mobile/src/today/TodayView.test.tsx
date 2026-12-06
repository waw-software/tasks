import {
	act,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type { TodayData, TodaySnapshot } from "@waw/api-contract/today";
import { AccessibilityInfo, Animated } from "react-native";
import { TodayView, type TodayViewProps } from "./TodayView";
import {
	allDoneData,
	emptyData,
	fixtureTask,
	mixedData,
	projectsData,
	readySnapshot,
} from "./today-fixtures";

type EndCallback = (result: { finished: boolean }) => void;

let callbacks: EndCallback[] = [];
let timing: jest.SpyInstance;

beforeEach(() => {
	// Restoring the mocks leaves the preset's own mock as the last case set it.
	jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
	callbacks = [];
	// The animation never runs: the tests end it by calling the callback.
	timing = jest.spyOn(Animated, "timing").mockImplementation(
		() =>
			({
				start(callback: EndCallback) {
					callbacks.push(callback);
				},
				stop: jest.fn(),
				reset: jest.fn(),
			}) as unknown as Animated.CompositeAnimation,
	);
});

afterEach(() => {
	jest.restoreAllMocks();
});

const noTasks = { tasks: [], count: 0 };

function viewProps(
	snapshot: TodaySnapshot,
	props: Partial<TodayViewProps> = {},
) {
	return {
		snapshot,
		showCompleted: false,
		onShowCompleted: jest.fn(),
		onToggle: jest.fn(),
		onRetry: jest.fn(),
		...props,
	};
}

async function renderView(
	snapshot: TodaySnapshot,
	props: Partial<TodayViewProps> = {},
) {
	const all = viewProps(snapshot, props);
	const view = await render(<TodayView {...all} />);
	return { rerender: view.rerender, unmount: view.unmount, props: all };
}

function heading(name: string) {
	return screen.getByRole("header", { name });
}

/** Every string on the screen, in the order it is drawn. */
function textOrder(): string[] {
	const strings: string[] = [];
	const walk = (node: unknown) => {
		if (typeof node === "string") {
			strings.push(node);
			return;
		}
		const { children } = node as { children: unknown[] | null };
		for (const child of children ?? []) walk(child);
	};
	walk(screen.toJSON());
	return strings;
}

function precedes(first: string, second: string): boolean {
	const strings = textOrder();
	const from = strings.indexOf(first);
	const to = strings.indexOf(second);
	if (from < 0 || to < 0) throw new Error(`no text ${first} or ${second}`);
	return from < to;
}

function subtitle() {
	return screen.getByTestId("today-subtitle");
}

function rowOf(title: string) {
	const row = screen
		.getAllByTestId("task-row")
		.find((other) => within(other).queryByRole("checkbox", { name: title }));
	if (row === undefined) throw new Error(`no row for ${title}`);
	return row;
}

test.each<TodaySnapshot>([
	{ status: "loading" },
	{ status: "error", error: "unauthorized" },
])("REQ-004 loading shows Today and Loading… ($status)", async (snapshot) => {
	await renderView(snapshot);

	expect(heading("Today")).toBeOnTheScreen();
	expect(screen.getByText("Loading…")).toBeOnTheScreen();
	expect(screen.queryByTestId("banner-warning")).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});

test("REQ-004 unreachable shows 'The server did not answer. Try again.' with Retry calling onRetry", async () => {
	const { props } = await renderView({
		status: "error",
		error: "unreachable",
	});

	expect(
		within(screen.getByTestId("banner-warning")).getByText(
			"The server did not answer. Try again.",
		),
	).toBeOnTheScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test("REQ-004 another load error shows 'Something went wrong. Try again.' with Retry", async () => {
	const { props } = await renderView({
		status: "error",
		error: "invalid-response",
	});

	expect(
		within(screen.getByTestId("banner-warning")).getByText(
			"Something went wrong. Try again.",
		),
	).toBeOnTheScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 toggleFailed shows the banner above the lists", async () => {
	const { props } = await renderView(
		readySnapshot(mixedData, { toggleFailed: true }),
	);

	expect(
		within(screen.getByTestId("banner-warning")).getByText(
			"Something went wrong. Try again.",
		),
	).toBeOnTheScreen();
	expect(precedes("Something went wrong. Try again.", "OVERDUE")).toBe(true);
	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 AC-15 OVERDUE precedes TODAY and the P1 row is first", async () => {
	await renderView(readySnapshot(mixedData));

	expect(heading("OVERDUE")).toBeOnTheScreen();
	expect(heading("TODAY")).toBeOnTheScreen();
	expect(precedes("OVERDUE", "TODAY")).toBe(true);
	expect(
		screen.getAllByRole("checkbox").map((box) => box.props.accessibilityLabel),
	).toEqual([
		"Send the invoice to the client",
		"Pay rent",
		"Review the pull request",
		"Buy milk",
		"Call the dentist",
	]);
	expect(
		within(rowOf("Send the invoice to the client")).getByTestId("task-meta"),
	).toHaveTextContent("P1 · Fri");
	expect(screen.queryByRole("header", { name: "TOMORROW" })).toBeNull();
});

test("REQ-004 AC-15 progress 2 of 7 done and subtitle 'Sun 22 Nov · 5 tasks left'", async () => {
	await renderView(readySnapshot(mixedData));

	expect(screen.getByRole("progressbar")).toHaveAccessibilityValue({
		min: 0,
		max: 7,
		now: 2,
	});
	expect(screen.getByText("2 of 7 done")).toBeOnTheScreen();
	expect(subtitle()).toHaveTextContent("Sun 22 Nov · 5 tasks left");
});

test("subtitle '1 task left'", async () => {
	await renderView(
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

	expect(subtitle()).toHaveTextContent("Sun 22 Nov · 1 task left");
});

test("REQ-004 AC-16 all-done card with 'Tomorrow starts with two tasks.' and TOMORROW rows", async () => {
	const { props } = await renderView(readySnapshot(allDoneData));

	expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
	expect(
		screen.getByText("You closed everything on the list."),
	).toBeOnTheScreen();
	expect(screen.getByText("Tomorrow starts with two tasks.")).toBeOnTheScreen();
	expect(heading("TOMORROW")).toBeOnTheScreen();
	expect(screen.getByText("Send the weekly report")).toBeOnTheScreen();
	expect(screen.getByText("Electricity bill")).toBeOnTheScreen();
	expect(
		within(screen.getByTestId("group-tomorrow")).getAllByTestId("tomorrow-row"),
	).toHaveLength(2);
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	expect(subtitle()).toHaveTextContent("Sun 22 Nov · all done");
	await fireEvent.press(screen.getByRole("button", { name: "Show completed" }));
	expect(props.onShowCompleted).toHaveBeenCalledTimes(1);
	expect(props.onShowCompleted).toHaveBeenCalledWith(true);
});

test("REQ-004 AC-16 empty tomorrow: no sentence, no TOMORROW", async () => {
	await renderView(readySnapshot({ ...allDoneData, tomorrow: noTasks }));

	expect(screen.queryByText(/Tomorrow starts/)).toBeNull();
	expect(screen.queryByRole("header", { name: "TOMORROW" })).toBeNull();
	expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
});

test("REQ-004 AC-16 empty: 'Nothing planned for today', no progress bar, subtitle without a count", async () => {
	await renderView(readySnapshot(emptyData));

	expect(screen.getByText("Nothing planned for today")).toBeOnTheScreen();
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(subtitle()).toHaveTextContent("Sun 22 Nov");
});

test("REQ-004 checking a row calls onToggle(id, true)", async () => {
	const { props } = await renderView(readySnapshot(mixedData));

	await fireEvent.press(screen.getByRole("checkbox", { name: "Pay rent" }));

	expect(props.onToggle).toHaveBeenCalledTimes(1);
	expect(props.onToggle).toHaveBeenCalledWith(
		"00000000-0000-4000-8000-000000000002",
		true,
	);
});

test("REQ-004 Show/Hide toggles the completed rows; unchecking one calls onToggle(id, false)", async () => {
	const { props, rerender } = await renderView(readySnapshot(mixedData));
	const checked = () => screen.queryAllByRole("checkbox", { checked: true });

	expect(checked()).toHaveLength(0);
	await fireEvent.press(
		screen.getByRole("button", { name: "2 completed today · Show" }),
	);
	expect(props.onShowCompleted).toHaveBeenLastCalledWith(true);

	await rerender(<TodayView {...props} showCompleted />);

	const hide = screen.getByRole("button", { name: "2 completed today · Hide" });
	expect(checked()).toHaveLength(2);
	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Water the plants" }),
	);
	expect(props.onToggle).toHaveBeenCalledTimes(1);
	expect(props.onToggle).toHaveBeenCalledWith(
		"00000000-0000-4000-8000-000000000006",
		false,
	);
	await fireEvent.press(hide);
	expect(props.onShowCompleted).toHaveBeenLastCalledWith(false);
});

test("no completed toggle at 0", async () => {
	await renderView(
		readySnapshot({
			...mixedData,
			completed: noTasks,
			progress: { done: 0, total: 5, left: 5 },
		}),
	);

	expect(screen.queryByRole("button", { name: /completed today/ })).toBeNull();
});

test("a group with count 502 and 500 rows ends with 'and 2 more'", async () => {
	const tasks = Array.from({ length: 500 }, (_, index) =>
		fixtureTask({
			id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
			title: `Task ${index}`,
		}),
	);
	await renderView(
		readySnapshot({
			...emptyData,
			today: { tasks, count: 502 },
			progress: { done: 0, total: 502, left: 502 },
		}),
	);

	const last = screen.getByTestId("group-today").children.at(-1);
	if (last === undefined || typeof last === "string") {
		throw new Error("group-today does not end with an element");
	}
	expect(last.props.testID).toBe("today-more");
	expect(last).toHaveTextContent("and 2 more");
});

test("REQ-002 AC-10 a P4 row shows no marker", async () => {
	await renderView(readySnapshot(mixedData));

	const plain = rowOf("Buy milk");
	expect(within(plain).queryByText(/P4/)).toBeNull();
	expect(within(plain).queryByTestId("task-meta")).toBeNull();
	expect(
		within(rowOf("Review the pull request")).getByTestId("task-meta"),
	).toHaveTextContent("P2");
});

test("REQ-010 AC-34 Plan the week is not rendered without onPlanWeek", async () => {
	for (const data of [allDoneData, emptyData, mixedData]) {
		const { unmount } = await renderView(readySnapshot(data));

		expect(heading("Today")).toBeOnTheScreen();
		expect(screen.queryByText("Plan the week")).toBeNull();
		expect(screen.queryByRole("button", { name: "Plan the week" })).toBeNull();
		await unmount();
	}
});

test("REQ-004 AC-16 the all-done card shows Plan the week, which calls onPlanWeek", async () => {
	const onPlanWeek = jest.fn();
	const { props } = await renderView(readySnapshot(allDoneData), {
		onPlanWeek,
	});

	const plan = screen.getByRole("button", { name: "Plan the week" });
	expect(precedes("You closed everything on the list.", "Plan the week")).toBe(
		true,
	);
	expect(onPlanWeek).not.toHaveBeenCalled();
	await fireEvent.press(plan);

	expect(onPlanWeek).toHaveBeenCalledTimes(1);
	expect(props.onShowCompleted).not.toHaveBeenCalled();
	// The card keeps its other controls.
	expect(
		screen.getByRole("button", { name: "Show completed" }),
	).toBeOnTheScreen();
});

test("REQ-004 AC-16 Plan the week shows only on the all-done card", async () => {
	const shown: Record<string, boolean> = {};
	for (const [name, data] of [
		["all done", allDoneData],
		["empty", emptyData],
		["mixed", mixedData],
	] as const) {
		const { unmount } = await renderView(readySnapshot(data), {
			onPlanWeek: jest.fn(),
		});

		shown[name] = screen.queryByText("Plan the week") !== null;
		await unmount();
	}

	expect(shown).toEqual({ "all done": true, empty: false, mixed: false });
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

// The leaving copy is hidden from accessibility, so the queries must ask for it.
const hidden = { includeHiddenElements: true };

function leavingRows(
	queries: Pick<typeof screen, "queryAllByTestId"> = screen,
) {
	return queries.queryAllByTestId(/^leaving-/, hidden);
}

function onlyLeaving() {
	const [row, ...others] = leavingRows();
	if (row === undefined || others.length > 0) {
		throw new Error(`${leavingRows().length} leaving rows`);
	}
	return row;
}

function finishAnimations() {
	return act(() => {
		for (const callback of callbacks) callback({ finished: true });
	});
}

function payRentInTodayGroup() {
	return within(screen.getByTestId("group-today")).queryByRole("checkbox", {
		name: "Pay rent",
	});
}

/** The mixed list, then the read of it with Pay rent just completed. */
async function movePayRent(props: Partial<TodayViewProps> = {}) {
	const view = await renderView(readySnapshot(mixedData), props);
	await view.rerender(
		<TodayView
			{...view.props}
			snapshot={readySnapshot(payRentMoved(), { justMoved: PAY_RENT_ID })}
		/>,
	);
	return view;
}

test("REQ-004 the moving row animates out", async () => {
	await movePayRent();

	const row = onlyLeaving();
	expect(within(row).getByText("Pay rent", hidden)).toBeTruthy();
	expect(row.props.accessibilityElementsHidden).toBe(true);
	expect(row.props.pointerEvents).toBe("none");
	expect(leavingRows(within(screen.getByTestId("group-today")))).toHaveLength(
		1,
	);
	expect(screen.queryByRole("checkbox", { name: "Pay rent" })).toBeNull();

	await finishAnimations();

	expect(leavingRows()).toHaveLength(0);
});

test("REQ-004 the same justMoved does not animate again", async () => {
	const { props, rerender } = await movePayRent();
	onlyLeaving();
	await finishAnimations();

	await rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(payRentMoved(), { justMoved: PAY_RENT_ID })}
		/>,
	);

	expect(leavingRows()).toHaveLength(0);
});

test("REQ-004 the moving row keeps animating after the read clears justMoved", async () => {
	const { props, rerender } = await movePayRent();
	onlyLeaving();

	await rerender(
		<TodayView {...props} snapshot={readySnapshot(payRentMoved())} />,
	);

	expect(within(onlyLeaving()).getByText("Pay rent", hidden)).toBeTruthy();

	await finishAnimations();

	expect(leavingRows()).toHaveLength(0);
});

test("REQ-004 a rolled-back move drops the copy", async () => {
	const { props, rerender } = await movePayRent();
	onlyLeaving();

	await rerender(<TodayView {...props} snapshot={readySnapshot(mixedData)} />);

	expect(leavingRows()).toHaveLength(0);
	expect(screen.getByRole("checkbox", { name: "Pay rent" })).toBeOnTheScreen();

	// A later read without the row does not bring the dropped copy back.
	await rerender(
		<TodayView {...props} snapshot={readySnapshot(payRentMoved())} />,
	);

	expect(leavingRows()).toHaveLength(0);
});

test("REQ-004 the last open task animates out into the all-done state", async () => {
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
	const { props, rerender } = await renderView(readySnapshot(before));

	await rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(after, { justMoved: PAY_RENT_ID })}
		/>,
	);

	expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
	expect(within(onlyLeaving()).getByText("Pay rent", hidden)).toBeTruthy();

	await finishAnimations();

	expect(leavingRows()).toHaveLength(0);
	expect(screen.queryByTestId("group-today", hidden)).toBeNull();
});

test("the moving row has no transition under prefers-reduced-motion", async () => {
	jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);

	await movePayRent({ showCompleted: true });

	expect(leavingRows()).toHaveLength(0);
	expect(payRentInTodayGroup()).toBeNull();
	expect(
		within(screen.getByTestId("group-completed")).getByRole("checkbox", {
			name: "Pay rent",
			checked: true,
		}),
	).toBeOnTheScreen();
	expect(
		screen.getByRole("button", { name: "3 completed today · Hide" }),
	).toBeOnTheScreen();
});

test.each([
	{ answer: "on", reply: () => Promise.resolve(true) },
	{ answer: "still pending", reply: () => new Promise<boolean>(() => {}) },
])(
	"REQ-004 with reduce motion on, no animation is configured (the answer is $answer)",
	async ({ reply }) => {
		jest
			.mocked(AccessibilityInfo.isReduceMotionEnabled)
			.mockImplementation(reply);

		await movePayRent();

		expect(timing).not.toHaveBeenCalled();
		expect(leavingRows()).toHaveLength(0);
		expect(payRentInTodayGroup()).toBeNull();
	},
);

test("REQ-004 unchecking a completed row animates it out of the expanded group", async () => {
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
	const { props, rerender } = await renderView(readySnapshot(mixedData), {
		showCompleted: true,
	});

	await rerender(
		<TodayView
			{...props}
			snapshot={readySnapshot(after, { justMoved: WATER_ID })}
		/>,
	);

	expect(
		within(onlyLeaving()).getByText("Water the plants", hidden),
	).toBeTruthy();
	expect(
		leavingRows(within(screen.getByTestId("group-completed"))),
	).toHaveLength(1);
});

test("REQ-005 AC-23 a today row shows its time and recurrence", async () => {
	await renderView(
		readySnapshot({
			...emptyData,
			overdue: {
				tasks: [
					mixedData.overdue.tasks[0] as (typeof mixedData.today.tasks)[0],
				],
				count: 1,
			},
			today: {
				tasks: [
					fixtureTask({
						id: "00000000-0000-4000-8000-000000000031",
						title: "Rent day",
						dueTime: "09:00",
						recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
					}),
					fixtureTask({
						id: "00000000-0000-4000-8000-000000000032",
						title: "Plain today",
					}),
				],
				count: 2,
			},
			progress: { done: 0, total: 3, left: 3 },
		}),
	);

	expect(within(rowOf("Rent day")).getByTestId("task-meta")).toHaveTextContent(
		"09:00 · Every month on the 1st",
	);
	expect(
		within(rowOf("Send the invoice to the client")).getByTestId("task-meta"),
	).toHaveTextContent("P1 · Fri");
	expect(within(rowOf("Plain today")).queryByTestId("task-meta")).toBeNull();
});

test("REQ-004 AC-15 project marker on rows", async () => {
	const first = await renderView(readySnapshot(projectsData), {
		showCompleted: true,
		projectMarkers: true,
	});

	const invoice = within(rowOf("Send the invoice to the client"));
	expect(
		within(invoice.getByTestId("task-project")).getByText("Work"),
	).toBeOnTheScreen();
	expect(
		invoice.getByTestId("marker-blue", { includeHiddenElements: true }),
	).toBeOnTheScreen();
	const rent = within(rowOf("Pay rent"));
	expect(
		within(rent.getByTestId("task-project")).getByText("Home"),
	).toBeOnTheScreen();
	expect(
		rent.getByTestId("marker-red", { includeHiddenElements: true }),
	).toBeOnTheScreen();
	expect(
		within(rowOf("Book the train")).queryByTestId("task-project"),
	).toBeNull();

	await first.unmount();
	await renderView(readySnapshot(mixedData), {
		showCompleted: true,
		projectMarkers: true,
	});

	expect(screen.queryByTestId("task-project")).toBeNull();
});

test("REQ-010 AC-34 no project marker without projects", async () => {
	await renderView(readySnapshot(projectsData), { showCompleted: true });

	expect(screen.queryByTestId("task-project")).toBeNull();
	expect(rowOf("Send the invoice to the client")).toBeOnTheScreen();
	expect(rowOf("Pay rent")).toBeOnTheScreen();
	expect(rowOf("Book the train")).toBeOnTheScreen();
});

test("REQ-004 AC-16 the empty card shows TOMORROW when tomorrow has tasks", async () => {
	await renderView(
		readySnapshot({ ...emptyData, tomorrow: mixedData.tomorrow }),
	);

	expect(screen.getByText("Nothing planned for today")).toBeOnTheScreen();
	expect(heading("TOMORROW")).toBeOnTheScreen();
	expect(screen.queryByText(/Tomorrow starts/)).toBeNull();
	expect(screen.queryByRole("progressbar")).toBeNull();
});
