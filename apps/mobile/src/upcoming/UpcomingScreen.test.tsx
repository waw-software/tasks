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
import { UpcomingScreen } from "./UpcomingScreen";
import {
	BILL_ID,
	REPORT_ID,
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

const answerWeek: WeekAnswer = () => ({ ok: true, value: upcomingWeek });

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

/** The position of each named day header among all headers: the names must come in this order. */
function headerPositions(names: string[]): number[] {
	const headers = screen.getAllByRole("header");
	return names.map((name) =>
		headers.indexOf(screen.getByRole("header", { name })),
	);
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
	const positions = headerPositions([
		"Mon 23 Nov · Tomorrow",
		"Tue 24 Nov",
		"Wed 25 Nov · Nothing planned",
		"Thu 26 Nov",
	]);
	expect(positions.every((position) => position >= 0)).toBe(true);
	expect([...positions].sort((a, b) => a - b)).toEqual(positions);
	// A day with tasks has no "Nothing planned".
	expect(screen.queryByText(/Tue 24 Nov · /)).toBeNull();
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
