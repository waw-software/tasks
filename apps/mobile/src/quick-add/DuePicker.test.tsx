import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ManualFields } from "@waw/api-contract/today";
import { useState } from "react";
import { DuePicker, dayText } from "./DuePicker";

const SHORTCUTS = ["Today", "Tomorrow", "This weekend", "Next week"];

function Harness(props: {
	initial: ManualFields;
	calendar?: boolean;
	month?: string;
	repeat?: { text: string; onOpen(): void };
	showHeading?: boolean;
	onManualChange?: (manual: ManualFields) => void;
	onMonthChange?: (month: string) => void;
}) {
	const [manual, setManual] = useState<ManualFields>(props.initial);
	const [month, setMonth] = useState(props.month ?? "2026-11");
	return (
		<DuePicker
			today="2026-11-22"
			manual={manual}
			parsedDate={false}
			parsedTime={null}
			showTime
			onTimeInvalidChange={jest.fn()}
			{...(props.calendar === true
				? {
						calendar: {
							month,
							onMonthChange: (next: string) => {
								props.onMonthChange?.(next);
								setMonth(next);
							},
						},
					}
				: {})}
			{...(props.repeat === undefined ? {} : { repeat: props.repeat })}
			{...(props.showHeading === undefined
				? {}
				: { showHeading: props.showHeading })}
			onManualChange={(next) => {
				props.onManualChange?.(next);
				setManual(next);
			}}
		/>
	);
}

const button = (name: string) => screen.getByRole("button", { name });
const day = (name: string) => button(name);

// True when both nodes are in the tree and `a` comes before `b`.
function order(a: unknown, b: unknown) {
	const nodes = screen.container.queryAll(() => true);
	const first = nodes.indexOf(a as never);
	const second = nodes.indexOf(b as never);
	return first >= 0 && second >= 0 && first < second;
}

describe("DuePicker", () => {
	it("the quick-add DuePicker without calendar/repeat renders as in M6", async () => {
		await render(<Harness initial={{}} />);

		expect(screen.getByRole("header", { name: "Due date" })).toBeTruthy();
		const names = screen
			.getAllByRole("radio")
			.map((r) => r.props.accessibilityLabel);
		expect(names).toStrictEqual([...SHORTCUTS, "No date"]);
		expect(screen.queryByRole("button", { name: "Next month" })).toBeNull();
		expect(screen.queryByRole("button", { name: /^Repeat/ })).toBeNull();
		expect(screen.queryByRole("button", { name: "No date" })).toBeNull();
	});

	it("with the calendar No date is a button at the top, not a radio", async () => {
		const onManualChange = jest.fn();
		await render(
			<Harness
				initial={{ dueDate: "2026-11-23", dueTime: "10:00", priority: 2 }}
				calendar
				onManualChange={onManualChange}
			/>,
		);

		expect(screen.queryByRole("radio", { name: "No date" })).toBeNull();
		const names = screen
			.getAllByRole("radio")
			.map((r) => r.props.accessibilityLabel);
		expect(names).toStrictEqual(SHORTCUTS);
		const noDate = button("No date");
		expect(
			order(noDate, screen.getByRole("radiogroup", { name: "Due date" })),
		).toBe(true);
		expect(order(noDate, screen.getByRole("radio", { name: "Today" }))).toBe(
			true,
		);
		expect(order(noDate, button("Previous month"))).toBe(true);

		await fireEvent.press(noDate);

		expect(onManualChange).toHaveBeenCalledTimes(1);
		expect(onManualChange).toHaveBeenCalledWith({
			dueDate: "none",
			priority: 2,
		});
	});

	it("showHeading false hides the Due date header and keeps the No date button", async () => {
		await render(<Harness initial={{}} calendar showHeading={false} />);

		expect(screen.queryByRole("header", { name: "Due date" })).toBeNull();
		expect(button("No date")).toBeTruthy();
		expect(screen.getAllByRole("radio")).toHaveLength(4);
	});

	it("REQ-002 AC-11 picking a calendar day keeps the time", async () => {
		const onManualChange = jest.fn();
		await render(
			<Harness
				initial={{ dueDate: "2026-11-23", dueTime: "10:00", priority: 2 }}
				calendar
				onManualChange={onManualChange}
			/>,
		);

		await fireEvent.press(day("Wed 25 Nov 2026"));

		expect(onManualChange).toHaveBeenCalledTimes(1);
		expect(onManualChange).toHaveBeenCalledWith({
			dueDate: "2026-11-25",
			dueTime: "10:00",
			priority: 2,
		});
		expect(screen.getByLabelText("Time").props.value).toBe("10:00");
	});

	it("the calendar marks the manual date", async () => {
		await render(<Harness initial={{ dueDate: "2026-11-23" }} calendar />);

		expect(day("Mon 23 Nov 2026").props.accessibilityState).toMatchObject({
			selected: true,
		});
		expect(day("Tue 24 Nov 2026").props.accessibilityState).toMatchObject({
			selected: false,
		});
	});

	it("with No date no day is selected", async () => {
		await render(<Harness initial={{ dueDate: "none" }} calendar />);

		const days = screen.getAllByRole("button", {
			name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} Nov 2026$/,
		});
		expect(days).toHaveLength(30);
		for (const one of days) {
			expect(one.props.accessibilityState).toMatchObject({ selected: false });
		}
	});

	it("Next month calls calendar.onMonthChange('2026-12')", async () => {
		const onMonthChange = jest.fn();
		await render(
			<Harness initial={{}} calendar onMonthChange={onMonthChange} />,
		);

		await fireEvent.press(button("Next month"));

		expect(onMonthChange).toHaveBeenCalledTimes(1);
		expect(onMonthChange).toHaveBeenCalledWith("2026-12");
	});

	it("Repeat row shows the text and opens", async () => {
		const onOpen = jest.fn();
		await render(
			<Harness
				initial={{}}
				calendar
				repeat={{ text: "Every month on the 1st", onOpen }}
			/>,
		);

		const row = button("Repeat Every month on the 1st");
		expect(screen.getByText("Every month on the 1st")).toBeTruthy();
		await fireEvent.press(row);

		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	it("REQ-005 AC-24 Tomorrow with the calendar sets 2026-11-23", async () => {
		const onManualChange = jest.fn();
		await render(
			<Harness initial={{}} calendar onManualChange={onManualChange} />,
		);

		await fireEvent.press(screen.getByRole("radio", { name: "Tomorrow" }));

		expect(onManualChange).toHaveBeenCalledWith({ dueDate: "2026-11-23" });
		expect(day("Mon 23 Nov 2026").props.accessibilityState).toMatchObject({
			selected: true,
		});
	});

	it("dayText gives 'Mon 23 Nov' this year and 'Fri 1 Jan 2027' in another", () => {
		expect(dayText("2026-11-23", "2026-11-22")).toBe("Mon 23 Nov");
		expect(dayText("2027-01-01", "2026-11-22")).toBe("Fri 1 Jan 2027");
	});
});
