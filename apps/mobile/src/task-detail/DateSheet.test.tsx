import { fireEvent, render, screen } from "@testing-library/react-native";
import { DateSheet, type DateSheetProps } from "./DateSheet";

async function renderSheet(over: Partial<DateSheetProps> = {}) {
	const callbacks = {
		onRepeat: jest.fn(),
		onSet: jest.fn(),
		onClose: jest.fn(),
	};
	await render(
		<DateSheet
			open
			today="2026-11-22"
			dueDate="2026-11-23"
			dueTime="10:00"
			ruleText="Never"
			{...callbacks}
			{...over}
		/>,
	);
	return callbacks;
}

function sheet(over: Partial<DateSheetProps> = {}) {
	return (
		<DateSheet
			open
			today="2026-11-22"
			dueDate="2026-11-23"
			dueTime="10:00"
			ruleText="Never"
			onRepeat={jest.fn()}
			onSet={jest.fn()}
			onClose={jest.fn()}
			{...over}
		/>
	);
}

const button = (name: string) => screen.getByRole("button", { name });

// True when both nodes are in the tree and `a` comes before `b`.
function order(a: unknown, b: unknown) {
	const nodes = screen.container.queryAll(() => true);
	const first = nodes.indexOf(a as never);
	const second = nodes.indexOf(b as never);
	return first >= 0 && second >= 0 && first < second;
}

describe("DateSheet", () => {
	it("the Set for button reads 'Set for Mon 23 Nov'", async () => {
		await renderSheet();

		expect(button("Set for Mon 23 Nov")).toBeTruthy();
		expect(screen.getByText("Due date")).toBeTruthy();
	});

	it("REQ-002 AC-11 Set for sends the picked day and keeps the time", async () => {
		const { onSet } = await renderSheet();

		await fireEvent.press(button("Wed 25 Nov 2026"));
		await fireEvent.press(button("Set for Wed 25 Nov"));

		expect(onSet).toHaveBeenCalledTimes(1);
		expect(onSet).toHaveBeenCalledWith("2026-11-25", "10:00");
	});

	it("REQ-002 AC-11 clearing the time sends null and keeps the date", async () => {
		const { onSet } = await renderSheet();

		await fireEvent.changeText(screen.getByLabelText("Time"), "");
		await fireEvent.press(button("Set for Mon 23 Nov"));

		expect(onSet).toHaveBeenCalledTimes(1);
		expect(onSet).toHaveBeenCalledWith("2026-11-23", null);
	});

	it("No date sets null at once", async () => {
		const { onSet, onRepeat, onClose } = await renderSheet();

		expect(
			order(button("No date"), screen.getByRole("radio", { name: "Today" })),
		).toBe(true);
		await fireEvent.press(button("No date"));

		expect(onSet).toHaveBeenCalledTimes(1);
		expect(onSet).toHaveBeenCalledWith(null, null);
		expect(onRepeat).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("the sheet has no No date radio", async () => {
		await renderSheet();

		expect(screen.queryByRole("radio", { name: "No date" })).toBeNull();
		expect(button("No date")).toBeTruthy();
	});

	it("the Repeat row shows ruleText and calls onRepeat with the draft", async () => {
		const { onRepeat, onSet } = await renderSheet();

		await fireEvent.press(button("Wed 25 Nov 2026"));
		await fireEvent.press(button("Repeat Never"));

		expect(onRepeat).toHaveBeenCalledTimes(1);
		expect(onRepeat).toHaveBeenCalledWith("2026-11-25", "10:00");
		expect(onSet).not.toHaveBeenCalled();
	});

	it("an invalid time disables Set for", async () => {
		const { onSet } = await renderSheet();

		await fireEvent.changeText(screen.getByLabelText("Time"), "25:00");

		expect(button("Set for Mon 23 Nov")).toBeDisabled();
		await fireEvent.press(button("Set for Mon 23 Nov"));
		expect(onSet).not.toHaveBeenCalled();
	});

	it("with no date the button reads Pick a date and is disabled", async () => {
		const { onSet } = await renderSheet({ dueDate: null, dueTime: null });

		expect(button("Pick a date")).toBeDisabled();
		await fireEvent.press(button("Pick a date"));
		expect(onSet).not.toHaveBeenCalled();
	});

	it("the calendar opens on the due date's month, else today's", async () => {
		const { unmount } = await render(
			<DateSheet
				open
				today="2026-11-22"
				dueDate="2027-01-05"
				dueTime={null}
				ruleText="Never"
				onRepeat={jest.fn()}
				onSet={jest.fn()}
				onClose={jest.fn()}
			/>,
		);
		expect(screen.getByText("January 2027")).toBeTruthy();
		await unmount();

		await renderSheet({ dueDate: null, dueTime: null });
		expect(screen.getByText("November 2026")).toBeTruthy();
	});

	it("Close sheet calls onClose and not onSet", async () => {
		const { onClose, onSet } = await renderSheet();

		await fireEvent.press(button("Close sheet"));

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onSet).not.toHaveBeenCalled();
	});

	it("reopening the sheet starts from the given date, not the cancelled draft", async () => {
		const { rerender } = await render(sheet({ open: true }));
		await fireEvent.press(button("Wed 25 Nov 2026"));
		expect(button("Set for Wed 25 Nov")).toBeTruthy();

		await rerender(sheet({ open: false }));
		await rerender(sheet({ open: true }));

		expect(button("Set for Mon 23 Nov")).toBeTruthy();
	});

	it("reopening with a new due date shows it", async () => {
		const { rerender } = await render(sheet({ open: true }));

		await rerender(sheet({ open: false }));
		await rerender(sheet({ open: true, dueDate: "2027-01-05" }));

		expect(button("Set for Tue 5 Jan 2027")).toBeTruthy();
		expect(screen.getByText("January 2027")).toBeTruthy();
	});

	it("no reminders", async () => {
		await renderSheet();

		expect(screen.queryByText(/remind/i)).toBeNull();
	});
});
