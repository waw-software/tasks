import { fireEvent, render, screen } from "@testing-library/react-native";
import { type WeekPage, weekPage } from "@waw/api-contract/today";
import { touchEvent } from "./upcoming-fixtures";
import { WeekStrip, type WeekStripProps } from "./WeekStrip";

const TODAY = "2026-11-22"; // a Sunday: the first page is 23 to 29 November

const firstPage = weekPage("2026-11-23", TODAY);
const laterPage = weekPage("2026-11-30", TODAY);
// Wednesday: Monday to Wednesday are past.
const midWeekPage = weekPage("2026-11-23", "2026-11-25");

// The strip holds the seven day buttons and the swipe; the Previous and Next week
// buttons belong to the header of UpcomingView (UpcomingScreen.test.tsx).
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

/** Puts a finger down at the start, moves it to the end and lets go. */
async function drag(from: [number, number], to: [number, number]) {
	const strip = screen.getByTestId("week-strip");
	const [x, y] = from;
	const [toX, toY] = to;
	await fireEvent(strip, "responderGrant", touchEvent(x, y, x, y, true, 10));
	await fireEvent(
		strip,
		"responderMove",
		touchEvent(x, y, toX, toY, true, 100),
	);
	await fireEvent(
		strip,
		"responderRelease",
		touchEvent(x, y, toX, toY, false, 100),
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

test("REQ-004 AC-18 a swipe that starts on a day button pages the week", async () => {
	const props = await renderStrip(firstPage);
	const strip = screen.getByTestId("week-strip");
	const capture = (strip.props as Record<string, unknown>)
		.onMoveShouldSetResponderCapture as
		| ((event: unknown) => boolean)
		| undefined;

	// A tap's small move stays with the button; a horizontal move is taken from it.
	expect(capture?.(touchEvent(200, 40, 195, 40, true, 5))).toBe(false);
	expect(capture?.(touchEvent(200, 40, 140, 42, true, 6))).toBe(true);

	await drag([200, 40], [140, 42]);

	expect(props.onNextWeek).toHaveBeenCalledTimes(1);
});
