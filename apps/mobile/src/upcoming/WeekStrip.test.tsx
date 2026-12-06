import { fireEvent, render, screen } from "@testing-library/react-native";
import { type WeekPage, weekPage } from "@waw/api-contract/today";
import { WeekStrip, type WeekStripProps } from "./WeekStrip";

const TODAY = "2026-11-22"; // a Sunday: the first page is 23 to 29 November

const firstPage = weekPage("2026-11-23", TODAY);
const laterPage = weekPage("2026-11-30", TODAY);
// Wednesday: Monday to Wednesday are past.
const midWeekPage = weekPage("2026-11-23", "2026-11-25");

function stripProps(
	page: WeekPage,
	props: Partial<WeekStripProps> = {},
): WeekStripProps {
	return {
		page,
		pressed: page.days.find((day) => day.state === "open")?.date ?? null,
		onPressDay: jest.fn(),
		onPreviousWeek: jest.fn(),
		onNextWeek: jest.fn(),
		...props,
	};
}

async function renderStrip(
	page: WeekPage,
	props: Partial<WeekStripProps> = {},
) {
	const all = stripProps(page, props);
	await render(<WeekStrip {...all} />);
	return all;
}

const dayButton = (name: string) => screen.getByRole("button", { name });

/** A touch history the way React Native's responder system builds it. */
function touches(
	startX: number,
	startY: number,
	x: number,
	y: number,
	active: boolean,
	at: number,
) {
	return {
		touchHistory: {
			indexOfSingleActiveTouch: 0,
			mostRecentTimeStamp: at,
			numberActiveTouches: active ? 1 : 0,
			touchBank: [
				{
					touchActive: active,
					startPageX: startX,
					startPageY: startY,
					startTimeStamp: 0,
					currentPageX: x,
					currentPageY: y,
					currentTimeStamp: at,
					previousPageX: startX,
					previousPageY: startY,
					previousTimeStamp: 0,
				},
			],
		},
		nativeEvent: { changedTouches: [], touches: [], pageX: x, pageY: y },
		persist: () => {},
	};
}

/** Puts a finger down at the start, moves it to the end and lets go. */
async function drag(from: [number, number], to: [number, number]) {
	const strip = screen.getByTestId("week-strip");
	const [x, y] = from;
	const [toX, toY] = to;
	await fireEvent(strip, "responderGrant", touches(x, y, x, y, true, 10));
	await fireEvent(strip, "responderMove", touches(x, y, toX, toY, true, 100));
	await fireEvent(
		strip,
		"responderRelease",
		touches(x, y, toX, toY, false, 100),
	);
}

test("REQ-004 AC-18 tapping a day presses it and scrolls", async () => {
	const props = await renderStrip(firstPage, { pressed: "2026-11-23" });

	expect(
		screen
			.getAllByRole("button")
			.filter((button) => button.props.accessibilityState?.selected === true),
	).toEqual([dayButton("Monday 23 November")]);
	expect(screen.getByText("Mo")).toBeOnTheScreen();
	expect(screen.getByText("23")).toBeOnTheScreen();
	expect(screen.getByText("Su")).toBeOnTheScreen();
	expect(screen.getByText("29")).toBeOnTheScreen();

	await fireEvent.press(dayButton("Thursday 26 November"));

	expect(props.onPressDay).toHaveBeenCalledTimes(1);
	expect(props.onPressDay).toHaveBeenCalledWith("2026-11-26");
});

test("REQ-004 AC-18 the pressed day follows the pressed prop", async () => {
	const props = stripProps(firstPage, { pressed: "2026-11-23" });
	const view = await render(<WeekStrip {...props} />);

	await view.rerender(<WeekStrip {...props} pressed="2026-11-26" />);

	expect(dayButton("Thursday 26 November")).toBeSelected();
	expect(dayButton("Monday 23 November")).not.toBeSelected();
});

test("past days are disabled", async () => {
	const props = await renderStrip(midWeekPage, { pressed: "2026-11-26" });

	for (const name of [
		"Monday 23 November",
		"Tuesday 24 November",
		"Wednesday 25 November",
	]) {
		expect(dayButton(name)).toBeDisabled();
		await fireEvent.press(dayButton(name));
	}
	expect(dayButton("Thursday 26 November")).toBeEnabled();
	expect(props.onPressDay).not.toHaveBeenCalled();
});

test("Previous week disabled on the first page; Next week pages", async () => {
	const props = await renderStrip(firstPage);

	expect(dayButton("Previous week")).toBeDisabled();
	await fireEvent.press(dayButton("Previous week"));
	expect(props.onPreviousWeek).not.toHaveBeenCalled();

	await fireEvent.press(dayButton("Next week"));
	expect(props.onNextWeek).toHaveBeenCalledTimes(1);
	expect(props.onPreviousWeek).not.toHaveBeenCalled();
});

test("Previous week pages back from a later week", async () => {
	const props = await renderStrip(laterPage);

	expect(dayButton("Previous week")).toBeEnabled();
	await fireEvent.press(dayButton("Previous week"));

	expect(props.onPreviousWeek).toHaveBeenCalledTimes(1);
});

test("a release with dx -60 pages to the next week", async () => {
	const props = await renderStrip(firstPage);

	await drag([200, 40], [140, 42]);

	expect(props.onNextWeek).toHaveBeenCalledTimes(1);
	expect(props.onPreviousWeek).not.toHaveBeenCalled();
});

test("a release with dx 60 pages to the previous week", async () => {
	const props = await renderStrip(laterPage);

	await drag([140, 40], [200, 38]);

	expect(props.onPreviousWeek).toHaveBeenCalledTimes(1);
	expect(props.onNextWeek).not.toHaveBeenCalled();
});

test("a short or a vertical release does not page", async () => {
	const props = await renderStrip(laterPage);

	await drag([200, 40], [180, 40]);
	await drag([200, 40], [130, 200]);

	expect(props.onNextWeek).not.toHaveBeenCalled();
	expect(props.onPreviousWeek).not.toHaveBeenCalled();
});
