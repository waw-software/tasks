import {
	act,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type {
	ConnectResult,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import type { TaskView, UpcomingView } from "@waw/api-contract/today";
import { AccessibilityInfo, SectionList, StyleSheet } from "react-native";
import { type UpcomingActions, UpcomingScreen } from "./UpcomingScreen";
import {
	BILL_ID,
	nextUpcomingWeek,
	REPORT_ID,
	touchEvent,
	UPCOMING_NOW,
	upcomingTask,
	upcomingWeek,
} from "./upcoming-fixtures";

const FAILED = "Something went wrong. Try again.";
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;

type WeekAnswer = (query: {
	from: string;
	days: number;
}) => ConnectResult<UpcomingView>;
type SetCompletedAnswer = TasksBridge["setCompleted"];

const answerWeek: WeekAnswer = ({ from }) => ({
	ok: true,
	value: from === nextUpcomingWeek.from ? nextUpcomingWeek : upcomingWeek,
});

const answerTask: SetCompletedAnswer = async (id, completed) => ({
	ok: true,
	value: upcomingTask({
		id,
		title: "Answered",
		dueDate: "2026-11-23",
		completedAt: completed ? "2026-11-22T12:00:00.000Z" : null,
	}),
});

/** The week after Electricity bill was completed: the server lists open tasks only. */
const weekWithoutBill: UpcomingView = {
	...upcomingWeek,
	days: upcomingWeek.days.map((day) => ({
		...day,
		tasks: day.tasks.filter((task) => task.id !== BILL_ID),
		count: day.tasks.filter((task) => task.id !== BILL_ID).length,
	})),
};

/** `answers` can be replaced during a test. */
function fakes() {
	const answers: { week: WeekAnswer; setCompleted: SetCompletedAnswer } = {
		week: answerWeek,
		setCompleted: answerTask,
	};
	const week = jest.fn<
		ReturnType<UpcomingBridge["week"]>,
		Parameters<UpcomingBridge["week"]>
	>(async (query) => answers.week(query));
	const setCompleted = jest.fn<
		ReturnType<SetCompletedAnswer>,
		Parameters<SetCompletedAnswer>
	>((id, completed, date) => answers.setCompleted(id, completed, date));
	const upcoming: UpcomingBridge = { week };
	const tasks = { setCompleted } as unknown as TasksBridge;
	return { upcoming, tasks, week, setCompleted, answers };
}

beforeEach(() => {
	// The system time is Sunday 2026-11-22: the first page is 23 to 29 November.
	jest.useFakeTimers({
		doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
	});
	jest.setSystemTime(new Date(UPCOMING_NOW));
	jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
});

afterEach(() => {
	jest.useRealTimers();
	jest.restoreAllMocks();
});

async function mount(
	given: ReturnType<typeof fakes>,
	onUnauthorized: () => Promise<void> = async () => {},
	onOpen: (id: string) => void = () => {},
) {
	await render(
		<UpcomingScreen
			upcoming={given.upcoming}
			tasks={given.tasks}
			onUnauthorized={onUnauthorized}
			detail={{ completionDate: () => "2026-11-22", onOpen }}
			projectMarkers
		/>,
	);
	await act(async () => {});
}

async function check(name: string) {
	await fireEvent.press(screen.getByRole("checkbox", { name }));
	await act(async () => {});
}

const titles = () =>
	screen.getAllByRole("checkbox").map((box) => box.props.accessibilityLabel);

type Drawn = { props?: Record<string, unknown>; children?: unknown[] | null };

/** Every string below a node, in the order it is drawn. */
function textOf(node: unknown): string {
	if (typeof node === "string") return node;
	return ((node as Drawn).children ?? []).map(textOf).join("");
}

/** The label of the first checkbox below a node. */
function checkboxLabel(node: unknown): string | null {
	if (typeof node === "string") return null;
	const { props, children } = node as Drawn;
	if (props?.accessibilityRole === "checkbox") {
		return String(props.accessibilityLabel);
	}
	for (const child of children ?? []) {
		const found = checkboxLabel(child);
		if (found !== null) return found;
	}
	return null;
}

/**
 * The task titles under each header, as drawn: a header and the rows up to the next header.
 * Keys are the headers in drawing order.
 */
function sections(): Record<string, string[]> {
	const found: Record<string, string[]> = {};
	let current: string[] = [];
	const walk = (node: unknown) => {
		if (typeof node === "string") return;
		const { props, children } = node as Drawn;
		if (props?.accessibilityRole === "header") {
			current = [];
			found[textOf(node)] = current;
			return;
		}
		if (props?.testID === "task-row") {
			const title = checkboxLabel(node);
			if (title !== null) current.push(title);
			return;
		}
		for (const child of children ?? []) walk(child);
	};
	walk(screen.toJSON());
	return found;
}

function rowOf(title: string) {
	const row = screen
		.getAllByTestId("task-row")
		.find((other) => within(other).queryByRole("checkbox", { name: title }));
	if (row === undefined) throw new Error(`no row for ${title}`);
	return row;
}

test("REQ-004 AC-17 the list shows Mon 23 Nov · Tomorrow, Tue 24 Nov, Wed 25 Nov · Nothing planned, Thu 26 Nov …", async () => {
	const given = fakes();

	await mount(given);

	expect(given.week.mock.calls).toEqual([[{ from: "2026-11-23", days: 7 }]]);
	expect(screen.getByRole("header", { name: "Upcoming" })).toBeOnTheScreen();
	expect(screen.getByText("November")).toBeOnTheScreen();
	// Each task sits under its own day, and an empty day has no row.
	const drawn = sections();
	expect(Object.keys(drawn).slice(0, 5)).toEqual([
		"Upcoming",
		"Mon 23 Nov · Tomorrow",
		"Tue 24 Nov",
		"Wed 25 Nov · Nothing planned",
		"Thu 26 Nov",
	]);
	expect(drawn).toMatchObject({
		"Mon 23 Nov · Tomorrow": ["Send the weekly report", "Electricity bill"],
		"Tue 24 Nov": ["Book the car service"],
		"Wed 25 Nov · Nothing planned": [],
		"Thu 26 Nov": ["Prepare the release notes"],
	});
	expect(titles()).toEqual([
		"Send the weekly report",
		"Electricity bill",
		"Book the car service",
		"Prepare the release notes",
	]);
	expect(
		within(rowOf("Send the weekly report")).getByTestId("task-meta"),
	).toHaveTextContent(/P2.*10:00/);
	expect(
		within(
			within(rowOf("Send the weekly report")).getByTestId("task-project"),
		).getByText("Work"),
	).toBeOnTheScreen();
});

test("REQ-004 AC-18 the strip shows Mo 23 … Su 29 with Mo 23 pressed", async () => {
	await mount(fakes());

	const strip = within(screen.getByTestId("week-strip"));
	expect(
		strip
			.getAllByRole("button")
			.map((button) => button.props.accessibilityLabel),
	).toEqual(
		expect.arrayContaining([
			"Monday 23 November",
			"Tuesday 24 November",
			"Wednesday 25 November",
			"Thursday 26 November",
			"Friday 27 November",
			"Saturday 28 November",
			"Sunday 29 November",
		]),
	);
	for (const text of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) {
		expect(strip.getByText(text)).toBeOnTheScreen();
	}
	expect(strip.getByText("23")).toBeOnTheScreen();
	expect(strip.getByText("29")).toBeOnTheScreen();
	expect(strip.queryByText("22")).toBeNull();
	expect(
		strip
			.getAllByRole("button")
			.filter((button) => button.props.accessibilityState?.selected === true),
	).toEqual([strip.getByRole("button", { name: "Monday 23 November" })]);
	expect(
		strip.getByRole("button", { name: "Monday 23 November" }),
	).toBeEnabled();
});

test("REQ-004 AC-18 tapping Thu 26 on the strip scrolls the list to its header and presses it", async () => {
	const scrollTo = jest
		.spyOn(SectionList.prototype, "scrollToLocation")
		.mockImplementation(() => {});
	await mount(fakes());

	await fireEvent.press(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	);
	await act(async () => {});

	expect(scrollTo).toHaveBeenCalledWith(
		expect.objectContaining({ sectionIndex: 3, itemIndex: 0 }),
	);
	expect(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	).toBeSelected();
	expect(
		screen.getByRole("button", { name: "Monday 23 November" }),
	).not.toBeSelected();
});

const stripOf = () => within(screen.getByTestId("week-strip"));

/** What shows for 30 November to 6 December. */
function expectSecondWeek() {
	expect(screen.getByText("Nov – Dec")).toBeOnTheScreen();
	expect(screen.queryByText("November")).toBeNull();
	const drawn = sections();
	expect(drawn).toMatchObject({
		"Mon 30 Nov": ["Renew the passport"],
		"Tue 1 Dec · Nothing planned": [],
	});
	expect(Object.keys(drawn)).not.toContain("Mon 23 Nov · Tomorrow");
	expect(titles()).toEqual(["Renew the passport", "Pay the insurance"]);
	expect(
		stripOf().getByRole("button", { name: "Monday 30 November" }),
	).toBeSelected();
	expect(
		stripOf().queryByRole("button", { name: "Monday 23 November" }),
	).toBeNull();
	expect(stripOf().getByText("30")).toBeOnTheScreen();
	expect(stripOf().queryByText("23")).toBeNull();
}

/** What shows for 23 to 29 November, Monday pressed. */
function expectFirstWeek() {
	expect(screen.getByText("November")).toBeOnTheScreen();
	expect(Object.keys(sections())).toContain("Mon 23 Nov · Tomorrow");
	expect(titles()).toEqual([
		"Send the weekly report",
		"Electricity bill",
		"Book the car service",
		"Prepare the release notes",
	]);
	expect(
		stripOf().getByRole("button", { name: "Monday 23 November" }),
	).toBeSelected();
}

test("REQ-004 AC-18 Previous week is disabled on the first page; Next week shows 30 November – 6 December and Previous week returns", async () => {
	const given = fakes();
	await mount(given);
	const previous = () => screen.getByRole("button", { name: "Previous week" });
	expect(previous()).toBeDisabled();
	expect(screen.getByRole("button", { name: "Next week" })).toBeEnabled();
	await fireEvent.press(previous());
	await act(async () => {});
	expect(given.week).toHaveBeenCalledTimes(1);
	expectFirstWeek();

	await fireEvent.press(screen.getByRole("button", { name: "Next week" }));
	await act(async () => {});

	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-30", days: 7 });
	expectSecondWeek();
	expect(previous()).toBeEnabled();

	await fireEvent.press(previous());
	await act(async () => {});

	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-23", days: 7 });
	expectFirstWeek();
	expect(previous()).toBeDisabled();
});

test("REQ-004 AC-18 a swipe of dx -60 on the strip shows the next week and dx 60 returns", async () => {
	const given = fakes();
	await mount(given);
	const swipe = async (dx: number) => {
		const strip = screen.getByTestId("week-strip");
		const to = 200 + dx;
		await fireEvent(
			strip,
			"responderGrant",
			touchEvent(200, 40, 200, 40, true, 10),
		);
		await fireEvent(
			strip,
			"responderMove",
			touchEvent(200, 40, to, 42, true, 100),
		);
		await fireEvent(
			strip,
			"responderRelease",
			touchEvent(200, 40, to, 42, false, 100),
		);
		await act(async () => {});
	};

	await swipe(-60);

	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-30", days: 7 });
	expectSecondWeek();

	await swipe(-20);
	expectSecondWeek();

	await swipe(60);

	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-23", days: 7 });
	expectFirstWeek();

	// The first page has no week before it: a swipe back stays.
	await swipe(60);

	expect(given.week).toHaveBeenCalledTimes(3);
	expectFirstWeek();
});

test("REQ-004 AC-18 a scroll that makes another day the first visible one presses that day", async () => {
	const scrollTo = jest
		.spyOn(SectionList.prototype, "scrollToLocation")
		.mockImplementation(() => {});
	// The list's props are read as it renders: the viewability callback is not on a host element.
	type Section = { data: unknown[] };
	type ListProps = {
		sections: Section[];
		onViewableItemsChanged(info: {
			viewableItems: unknown[];
			changed: unknown[];
		}): void;
	};
	let rendered: ListProps | null = null;
	const render = SectionList.prototype.render;
	jest.spyOn(SectionList.prototype, "render").mockImplementation(function (
		this: SectionList<unknown>,
	) {
		rendered = this.props as unknown as ListProps;
		return render.call(this);
	});
	await mount(fakes());
	const list = rendered as ListProps | null;
	if (list === null) throw new Error("the SectionList did not render");
	const sectionsOfList = list.sections;
	/** The viewability report of a list whose first visible section is the one at `index`. */
	const scrollTop = async (index: number) => {
		const section = sectionsOfList[index] as Section;
		await act(async () => {
			// The latest render's callback, as the list would call it.
			(rendered as ListProps | null)?.onViewableItemsChanged({
				viewableItems: [
					{
						item: section.data[0] ?? section,
						section,
						index: section.data.length === 0 ? null : 0,
						key: `s${index}`,
						isViewable: true,
					},
				],
				changed: [],
			});
		});
	};

	await scrollTop(3);

	expect(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	).toBeSelected();
	expect(
		screen.getByRole("button", { name: "Monday 23 November" }),
	).not.toBeSelected();

	await scrollTop(1);

	expect(
		screen.getByRole("button", { name: "Tuesday 24 November" }),
	).toBeSelected();
	expect(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	).not.toBeSelected();
	// The scroll moves the strip; the strip does not scroll the list back.
	expect(scrollTo).not.toHaveBeenCalled();
});

test("REQ-004 a checked row stays struck through", async () => {
	const given = fakes();
	await mount(given);
	given.answers.week = () => ({ ok: true, value: weekWithoutBill });

	await check("Electricity bill");

	expect(given.setCompleted).toHaveBeenCalledTimes(1);
	expect(given.setCompleted).toHaveBeenCalledWith(BILL_ID, true, "2026-11-22");
	// The re-read no longer lists it; it stays on screen, checked and struck through.
	expect(given.week).toHaveBeenCalledTimes(2);
	const box = screen.getByRole("checkbox", {
		name: "Electricity bill",
		checked: true,
	});
	expect(box).toBeOnTheScreen();
	expect(
		StyleSheet.flatten(screen.getByText("Electricity bill").props.style),
	).toMatchObject({ textDecorationLine: "line-through" });
	expect(titles()).toEqual([
		"Send the weekly report",
		"Electricity bill",
		"Book the car service",
		"Prepare the release notes",
	]);
});

test("REQ-004 the toggle failure banner", async () => {
	const given = fakes();
	await mount(given);
	given.answers.setCompleted = async () => ({
		ok: false,
		error: "unreachable",
	});

	await check("Electricity bill");

	expect(
		within(screen.getByTestId("banner-warning")).getByText(FAILED),
	).toBeOnTheScreen();
	expect(
		screen.getByRole("checkbox", { name: "Electricity bill", checked: false }),
	).toBeOnTheScreen();
	expect(
		StyleSheet.flatten(screen.getByText("Electricity bill").props.style),
	).not.toMatchObject({ textDecorationLine: "line-through" });

	const reads = given.week.mock.calls.length;
	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	await act(async () => {});

	expect(given.week.mock.calls.length).toBeGreaterThan(reads);
	expect(screen.queryByTestId("banner-warning")).toBeNull();
});

test("REQ-004 tapping a row opens the detail", async () => {
	const onOpen = jest.fn<void, [string]>();
	await mount(fakes(), async () => {}, onOpen);

	await fireEvent.press(
		screen.getByRole("button", { name: "Send the weekly report" }),
	);

	expect(onOpen).toHaveBeenCalledTimes(1);
	expect(onOpen).toHaveBeenCalledWith(REPORT_ID);
});

test("REQ-004 an unauthorized toggle calls onUnauthorized", async () => {
	const given = fakes();
	const onUnauthorized = jest.fn(async () => {});
	await mount(given, onUnauthorized);
	given.answers.setCompleted = async (): Promise<ConnectResult<TaskView>> =>
		UNAUTHORIZED;

	await check("Electricity bill");

	expect(onUnauthorized).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("checkbox")).toBeNull();
});

type RenderedList = {
	props: { onScrollToIndexFailed?: (info: ScrollFailure) => void };
	_wrapperListRef: {
		_onViewableItemsChanged(info: {
			viewableItems: unknown[];
			changed: unknown[];
		}): void;
	};
};
type ScrollFailure = {
	index: number;
	highestMeasuredFrameIndex: number;
	averageItemLength: number;
};

/** The SectionList instance the screen renders, read as it renders. */
function captureList() {
	const found: { list: RenderedList | null } = { list: null };
	const render = SectionList.prototype.render;
	jest.spyOn(SectionList.prototype, "render").mockImplementation(function (
		this: SectionList<unknown>,
	) {
		found.list = this as unknown as RenderedList;
		return render.call(this);
	});
	return () => {
		if (found.list === null) throw new Error("the SectionList did not render");
		return found.list;
	};
}

test("REQ-004 AC-18 a visible empty day's header presses its day without crashing", async () => {
	const list = captureList();
	await mount(fakes());

	// The list's own conversion of a visible header: the item is the section, at flat index 7
	// (Monday: header, 2 rows, footer; Tuesday: header, 1 row, footer; Wednesday's header).
	const wednesday = (
		list().props as unknown as {
			sections: { date: string }[];
		}
	).sections[2];
	await act(async () => {
		list()._wrapperListRef._onViewableItemsChanged({
			viewableItems: [
				{ item: wednesday, index: 7, key: "x", isViewable: true },
			],
			changed: [],
		});
	});

	expect(
		screen.getByRole("button", { name: "Wednesday 25 November" }),
	).toBeSelected();
});

test("REQ-004 AC-18 tapping a day beyond the rendered rows still scrolls to it", async () => {
	const scrollTo = jest.fn();
	jest
		.spyOn(SectionList.prototype, "getScrollResponder")
		.mockReturnValue({ scrollTo } as never);
	const scrollToLocation = jest
		.spyOn(SectionList.prototype, "scrollToLocation")
		.mockImplementation(() => {});
	const list = captureList();
	const given = fakes();
	const crowded: UpcomingView = {
		...upcomingWeek,
		days: upcomingWeek.days.map((day, index) =>
			index === 0
				? {
						...day,
						count: 70,
						tasks: Array.from({ length: 70 }, (_, n) =>
							upcomingTask({
								id: `00000000-0000-4000-8000-00000000${String(n).padStart(4, "0")}`,
								title: `Crowded ${n}`,
								dueDate: "2026-11-23",
							}),
						),
					}
				: day,
		),
	};
	given.answers.week = () => ({ ok: true, value: crowded });
	await mount(given);

	await fireEvent.press(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	);
	expect(scrollToLocation).toHaveBeenCalledTimes(1);
	await act(async () => {
		list().props.onScrollToIndexFailed?.({
			index: 80,
			highestMeasuredFrameIndex: 40,
			averageItemLength: 50,
		});
	});

	expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 4000 }));
	await act(async () => {
		jest.advanceTimersByTime(100);
	});
	expect(scrollToLocation).toHaveBeenCalledTimes(2);
	expect(scrollToLocation).toHaveBeenLastCalledWith(
		expect.objectContaining({ sectionIndex: 3, itemIndex: 0 }),
	);
});

async function mountWithRefs(given: ReturnType<typeof fakes>) {
	const pressedDay: { current: string | null } = { current: null };
	const actions: { current: UpcomingActions | null } = { current: null };
	const onOpen = jest.fn();
	const view = await render(
		<UpcomingScreen
			upcoming={given.upcoming}
			tasks={given.tasks}
			onUnauthorized={async () => {}}
			detail={{ completionDate: () => "2026-11-22", onOpen }}
			pressedDay={pressedDay}
			actions={actions}
		/>,
	);
	await act(async () => {});
	return { pressedDay, actions, onOpen, view };
}

test("REQ-005 AC-23 the screen reports the pressed day and clears it when it closes", async () => {
	const { pressedDay, actions, view } = await mountWithRefs(fakes());

	expect(pressedDay.current).toBe("2026-11-23");
	await act(async () => {
		expect(actions.current?.press(4)).toBe(true);
	});
	expect(pressedDay.current).toBe("2026-11-26");
	await act(async () => {
		expect(actions.current?.press(8)).toBe(false);
	});
	expect(pressedDay.current).toBe("2026-11-26");

	await view.unmount();

	expect(pressedDay.current).toBeNull();
	expect(actions.current).toBeNull();
});

test("REQ-010 AC-34 the dev actions complete and open the first task and page the week", async () => {
	const given = fakes();
	const { actions, onOpen } = await mountWithRefs(given);

	await act(async () => {
		expect(actions.current?.openFirst()).toBe(true);
	});
	expect(onOpen).toHaveBeenCalledWith(REPORT_ID);
	await act(async () => {
		expect(actions.current?.completeFirst()).toBe(true);
	});
	expect(given.setCompleted).toHaveBeenCalledWith(
		REPORT_ID,
		true,
		expect.any(String),
	);
	await act(async () => {
		expect(actions.current?.nextWeek()).toBe(true);
	});
	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-30", days: 7 });
	await act(async () => {
		expect(actions.current?.thisWeek()).toBe(true);
	});
	expect(given.week).toHaveBeenLastCalledWith({ from: "2026-11-23", days: 7 });
});

type ScrollingList = {
	props: {
		sections: { date: string }[];
		onLayout?: (event: unknown) => void;
		onScrollBeginDrag?: () => void;
		onMomentumScrollEnd?: () => void;
	};
	_wrapperListRef: {
		_onViewableItemsChanged(info: {
			viewableItems: unknown[];
			changed: unknown[];
		}): void;
	};
};

test("REQ-004 AC-18 a tapped late day stays pressed while the list scrolls to it", async () => {
	jest
		.spyOn(SectionList.prototype, "scrollToLocation")
		.mockImplementation(() => {});
	const captured = captureList();
	const list = () => captured() as unknown as ScrollingList;
	await mount(fakes());
	// The flat index of a day's header: Monday's is 0, Tuesday's 4 (Monday has 2 rows and a footer).
	const HEADER = [0, 4];
	const firstVisible = async (index: number) => {
		const section = list().props.sections[index];
		await act(async () => {
			list()._wrapperListRef._onViewableItemsChanged({
				viewableItems: [
					{ item: section, index: HEADER[index], key: "x", isViewable: true },
				],
				changed: [],
			});
		});
	};
	const thursday = () =>
		screen.getByRole("button", { name: "Thursday 26 November" });

	await fireEvent.press(thursday());
	// The scroll has not reached Thursday: the list still reports Monday first.
	await firstVisible(0);

	expect(thursday()).toBeSelected();

	await act(async () => {
		list().props.onScrollBeginDrag?.();
	});
	await firstVisible(0);

	expect(
		screen.getByRole("button", { name: "Monday 23 November" }),
	).toBeSelected();

	// A tap holds the report only until its scroll ends.
	await fireEvent.press(thursday());
	await firstVisible(1);

	expect(thursday()).toBeSelected();

	await act(async () => {
		list().props.onMomentumScrollEnd?.();
	});
	await firstVisible(1);

	expect(
		screen.getByRole("button", { name: "Tuesday 24 November" }),
	).toBeSelected();
});

test("REQ-004 AC-18 the list has a footer spacer as tall as the list", async () => {
	const captured = captureList();
	const list = () => captured() as unknown as ScrollingList;
	await mount(fakes());

	expect(screen.queryByTestId("upcoming-footer")).toBeNull();

	await act(async () => {
		list().props.onLayout?.({
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 520 } },
		});
	});

	expect(
		StyleSheet.flatten(screen.getByTestId("upcoming-footer").props.style),
	).toMatchObject({ height: 520 });
});
