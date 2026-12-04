import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { MonthCalendar } from "./MonthCalendar.tsx";

let selections: string[] = [];
let months: string[] = [];

beforeEach(() => {
	selections = [];
	months = [];
});
afterEach(cleanup);

function Harness(props: {
	month: string;
	selected?: string | null;
	today?: string;
}) {
	const [month, setMonth] = useState(props.month);
	return (
		<MonthCalendar
			month={month}
			selected={props.selected ?? null}
			today={props.today ?? "2026-11-22"}
			onSelect={(date) => selections.push(date)}
			onMonthChange={(next) => {
				months.push(next);
				setMonth(next);
			}}
		/>
	);
}

const day = (name: string) => screen.getByRole("button", { name });

test("Next month shows December 2026", () => {
	render(<Harness month="2026-11" />);
	fireEvent.click(screen.getByRole("button", { name: "Next month" }));
	expect(months).toStrictEqual(["2026-12"]);
	expect(screen.getByText("December 2026")).toBeTruthy();
	expect(day("Tue 1 Dec 2026")).toBeTruthy();
	expect(
		screen.getAllByRole("button", {
			name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} Dec 2026$/,
		}),
	).toHaveLength(31);
	cleanup();
	months = [];
	render(<Harness month="2026-11" />);
	fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
	expect(months).toStrictEqual(["2026-10"]);
});

test("today outlined, selected filled", () => {
	render(<Harness month="2026-11" today="2026-11-22" selected="2026-11-23" />);
	expect(day("Sun 22 Nov 2026").getAttribute("aria-current")).toBe("date");
	expect(day("Mon 23 Nov 2026").getAttribute("aria-pressed")).toBe("true");
	const other = day("Tue 24 Nov 2026");
	expect(other.getAttribute("aria-pressed")).toBe("false");
	expect(other.hasAttribute("aria-current")).toBe(false);
	expect(
		screen.getAllByRole("button", {
			name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} Nov 2026$/,
		}),
	).toHaveLength(30);
});

test("clicking a day calls onSelect with its date", () => {
	render(<Harness month="2026-11" />);
	fireEvent.click(day("Tue 24 Nov 2026"));
	expect(selections).toStrictEqual(["2026-11-24"]);
});

test("months stop at 0001-01 and 9999-12", () => {
	const previous = () =>
		screen.getByRole<HTMLButtonElement>("button", { name: "Previous month" });
	const next = () =>
		screen.getByRole<HTMLButtonElement>("button", { name: "Next month" });
	render(<Harness month="0001-01" />);
	expect(previous().disabled).toBe(true);
	cleanup();
	render(<Harness month="9999-12" />);
	expect(next().disabled).toBe(true);
	cleanup();
	render(<Harness month="2026-11" />);
	expect(previous().disabled).toBe(false);
	expect(next().disabled).toBe(false);
});
