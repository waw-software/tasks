import {
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { MonthCalendar } from "./MonthCalendar";

function Harness(props: {
	month: string;
	selected?: string | null;
	today?: string;
	onSelect?: (date: string) => void;
	onMonthChange?: (month: string) => void;
}) {
	const [month, setMonth] = useState(props.month);
	return (
		<MonthCalendar
			month={month}
			selected={props.selected ?? null}
			today={props.today ?? "2026-11-22"}
			onSelect={props.onSelect ?? jest.fn()}
			onMonthChange={(next) => {
				props.onMonthChange?.(next);
				setMonth(next);
			}}
		/>
	);
}

const button = (name: string) => screen.getByRole("button", { name });

describe("MonthCalendar", () => {
	it("Next month shows December 2026", async () => {
		const onMonthChange = jest.fn();
		await render(<Harness month="2026-11" onMonthChange={onMonthChange} />);

		await fireEvent.press(button("Next month"));

		expect(onMonthChange).toHaveBeenCalledTimes(1);
		expect(onMonthChange).toHaveBeenCalledWith("2026-12");
		expect(screen.getByText("December 2026")).toBeTruthy();
		expect(button("Tue 1 Dec 2026")).toBeTruthy();
	});

	it("Previous month from January 2027 gives 2026-12", async () => {
		const onMonthChange = jest.fn();
		await render(<Harness month="2027-01" onMonthChange={onMonthChange} />);

		await fireEvent.press(button("Previous month"));

		expect(onMonthChange).toHaveBeenCalledTimes(1);
		expect(onMonthChange).toHaveBeenCalledWith("2026-12");
		expect(screen.getByText("December 2026")).toBeTruthy();
	});

	it("the week starts on Monday: November 2026's first row holds only Sun 1 Nov 2026", async () => {
		await render(<Harness month="2026-11" />);

		const first = within(screen.getByTestId("calendar-week-0"));
		expect(first.getAllByRole("button")).toHaveLength(1);
		expect(first.getByRole("button", { name: "Sun 1 Nov 2026" })).toBeTruthy();
		const second = within(screen.getByTestId("calendar-week-1"));
		expect(second.getAllByRole("button")).toHaveLength(7);
		expect(second.getByRole("button", { name: "Mon 2 Nov 2026" })).toBeTruthy();
	});

	it("February 2027 is padded to six rows", async () => {
		await render(<Harness month="2027-02" />);

		expect(screen.getAllByTestId(/^calendar-week-/)).toHaveLength(6);
		expect(button("Sun 28 Feb 2027")).toBeTruthy();
		expect(screen.queryByRole("button", { name: /29 Feb/ })).toBeNull();
	});

	it("REQ-003 February 2028 has 29 days", async () => {
		await render(<Harness month="2028-02" />);

		expect(button("Tue 29 Feb 2028")).toBeTruthy();
		expect(screen.queryByRole("button", { name: /30 Feb/ })).toBeNull();
	});

	it("pressing a day calls onSelect with its date", async () => {
		const onSelect = jest.fn();
		await render(<Harness month="2026-11" onSelect={onSelect} />);

		await fireEvent.press(button("Mon 23 Nov 2026"));

		expect(onSelect).toHaveBeenCalledTimes(1);
		expect(onSelect).toHaveBeenCalledWith("2026-11-23");
	});

	it("today outlined, selected filled", async () => {
		await render(
			<Harness month="2026-11" today="2026-11-22" selected="2026-11-23" />,
		);

		expect(button("Sun 22 Nov 2026")).toHaveStyle({
			borderColor: theme.color.ink,
		});
		const selected = button("Mon 23 Nov 2026");
		expect(selected.props.accessibilityState).toMatchObject({ selected: true });
		expect(selected).toHaveStyle({ backgroundColor: theme.color.ink });
		expect(button("Tue 24 Nov 2026").props.accessibilityState).toMatchObject({
			selected: false,
		});
	});

	it("months stop at 0001-01 and 9999-12", async () => {
		const { unmount } = await render(<Harness month="0001-01" />);
		expect(button("Previous month").props.accessibilityState).toMatchObject({
			disabled: true,
		});
		expect(button("Next month").props.accessibilityState).toMatchObject({
			disabled: false,
		});
		await unmount();

		await render(<Harness month="9999-12" />);
		expect(button("Next month").props.accessibilityState).toMatchObject({
			disabled: true,
		});
		expect(button("Previous month").props.accessibilityState).toMatchObject({
			disabled: false,
		});
	});
});
