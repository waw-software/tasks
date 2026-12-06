import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { weekPage } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { UPCOMING_TODAY } from "./upcoming-fixtures.ts";
import { WeekStrip, type WeekStripProps } from "./WeekStrip.tsx";

afterEach(cleanup);

const FIRST_PAGE = weekPage("2026-11-23", UPCOMING_TODAY);
const SECOND_PAGE = weekPage("2026-11-30", UPCOMING_TODAY);

function renderStrip(props: Partial<WeekStripProps> = {}) {
	const all: WeekStripProps = {
		page: FIRST_PAGE,
		pressed: "2026-11-23",
		onScrollTo: vi.fn(),
		onPage: vi.fn(),
		...props,
	};
	return { ...render(<WeekStrip {...all} />), props: all };
}

const day = (name: string) =>
	screen.getByRole<HTMLButtonElement>("button", { name });

test("REQ-004 AC-18 tapping Thu 26 presses it and calls onScrollTo", () => {
	const { props, rerender } = renderStrip();

	expect(day("Monday 23 November").getAttribute("aria-pressed")).toBe("true");
	expect(day("Thursday 26 November").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);

	fireEvent.click(day("Thursday 26 November"));

	expect(props.onScrollTo).toHaveBeenCalledExactlyOnceWith("2026-11-26");
	rerender(<WeekStrip {...props} pressed="2026-11-26" />);
	expect(day("Thursday 26 November").getAttribute("aria-pressed")).toBe("true");
	expect(day("Monday 23 November").getAttribute("aria-pressed")).toBe("false");
});

test("REQ-004 AC-18 past days are disabled and do not scroll", () => {
	// Wednesday 25 November: Mon 23 to Wed 25 are before tomorrow.
	const { props } = renderStrip({
		page: weekPage("2026-11-23", "2026-11-25"),
		pressed: "2026-11-26",
	});

	for (const name of [
		"Monday 23 November",
		"Tuesday 24 November",
		"Wednesday 25 November",
	]) {
		expect(day(name).disabled).toBe(true);
	}
	expect(day("Thursday 26 November").disabled).toBe(false);
	fireEvent.click(day("Monday 23 November"));
	expect(props.onScrollTo).not.toHaveBeenCalled();
});

test("REQ-004 AC-18 Previous week and Next week buttons page", () => {
	const first = renderStrip();
	expect(day("Previous week").disabled).toBe(true);
	fireEvent.click(day("Next week"));
	expect(first.props.onPage).toHaveBeenCalledExactlyOnceWith("next");
	cleanup();

	const second = renderStrip({ page: SECOND_PAGE, pressed: "2026-11-30" });
	expect(day("Previous week").disabled).toBe(false);
	fireEvent.click(day("Previous week"));
	expect(second.props.onPage).toHaveBeenCalledExactlyOnceWith("previous");
});

test("REQ-004 AC-18 Next week is disabled on the last page", () => {
	renderStrip({
		page: weekPage("9999-12-27", "2026-11-22"),
		pressed: "9999-12-27",
	});

	expect(day("Next week").disabled).toBe(true);
	expect(day("Previous week").disabled).toBe(false);
});

test("REQ-004 AC-18 a swipe of -60 px pages to the next week, a swipe of 60 px to the previous", () => {
	const { props } = renderStrip({ page: SECOND_PAGE, pressed: "2026-11-30" });
	const target = day("Thursday 3 December");

	fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 10 }] });
	fireEvent.touchEnd(target, {
		changedTouches: [{ clientX: 140, clientY: 12 }],
	});
	expect(props.onPage).toHaveBeenLastCalledWith("next");

	fireEvent.touchStart(target, { touches: [{ clientX: 140, clientY: 10 }] });
	fireEvent.touchEnd(target, {
		changedTouches: [{ clientX: 200, clientY: 12 }],
	});
	expect(props.onPage).toHaveBeenLastCalledWith("previous");
	expect(props.onPage).toHaveBeenCalledTimes(2);

	// A short or a mostly vertical movement does not page.
	fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 10 }] });
	fireEvent.touchEnd(target, {
		changedTouches: [{ clientX: 170, clientY: 12 }],
	});
	fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 10 }] });
	fireEvent.touchEnd(target, {
		changedTouches: [{ clientX: 140, clientY: 200 }],
	});
	expect(props.onPage).toHaveBeenCalledTimes(2);
});
