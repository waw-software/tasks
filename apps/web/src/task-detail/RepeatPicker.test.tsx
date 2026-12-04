import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { RepeatPicker, type RepeatPickerProps } from "./RepeatPicker.tsx";

afterEach(cleanup);

function renderPicker(over: Partial<RepeatPickerProps> = {}) {
	const onDone = vi.fn();
	const onCancel = vi.fn();
	render(
		<RepeatPicker
			dueDate="2026-11-22"
			dueTime={null}
			rule={null}
			today="2026-11-22"
			onDone={onDone}
			onCancel={onCancel}
			{...over}
		/>,
	);
	return { onDone, onCancel };
}

function radio(name: string) {
	return screen.getByRole("radio", { name }) as HTMLInputElement;
}

function choose(name: string) {
	fireEvent.click(radio(name));
}

function done() {
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
}

function every(value: string) {
	fireEvent.change(screen.getByRole("spinbutton", { name: "Every" }), {
		target: { value },
	});
}

function pick(selectName: string, optionText: string) {
	const select = screen.getByRole("combobox", {
		name: selectName,
	}) as HTMLSelectElement;
	const option = Array.from(select.options).find(
		(o) => o.textContent === optionText,
	);
	if (option === undefined) throw new Error(`no option ${optionText}`);
	fireEvent.change(select, { target: { value: option.value } });
}

test("REQ-003 Every month on the 22nd is offered for 2026-11-22", () => {
	const { onDone } = renderPicker();
	const radios = screen.getAllByRole("radio");
	expect(radios).toHaveLength(5);
	[
		"Never",
		"Every day",
		"Every week on Sunday",
		"Every month on the 22nd",
		"Custom",
	].forEach((name, i) => {
		expect(radio(name)).toBe(radios[i]);
	});
	expect(radio("Never").checked).toBe(true);
	choose("Every month on the 22nd");
	done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=22");
});

test("the screen has a Back button and the Repeat heading", () => {
	renderPicker();
	expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
	expect(
		screen.getByRole("heading", { level: 1, name: "Repeat" }),
	).toBeTruthy();
	expect(screen.getByRole("radiogroup", { name: "Repeat" })).toBeTruthy();
});

test("the saved rule is checked and Done keeps it", () => {
	const { onDone } = renderPicker({
		dueDate: "2026-11-01",
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
	});
	expect(radio("Every month on the 1st").checked).toBe(true);
	done();
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=1");
});

test("Custom every 2 weeks gives FREQ=WEEKLY;INTERVAL=2", () => {
	const { onDone } = renderPicker();
	choose("Custom");
	every("2");
	pick("Unit", "weeks");
	expect(screen.getByText("on Sunday")).toBeTruthy();
	expect(screen.queryByRole("combobox", { name: "On" })).toBeNull();
	done();
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY;INTERVAL=2");
});

test("Custom every 2 months says on the 22nd", () => {
	renderPicker();
	choose("Custom");
	every("2");
	pick("Unit", "months");
	expect(screen.getByText("on the 22nd")).toBeTruthy();
	expect(screen.queryByRole("combobox", { name: "Day" })).toBeNull();
});

test("Custom weeks N=1 Weekdays gives BYDAY=MO,TU,WE,TH,FR", () => {
	const { onDone } = renderPicker();
	choose("Custom");
	every("1");
	pick("Unit", "weeks");
	pick("On", "Weekdays");
	done();
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
});

test("Custom months N=1 day 31 gives FREQ=MONTHLY;BYMONTHDAY=31", () => {
	const { onDone } = renderPicker();
	choose("Custom");
	every("1");
	pick("Unit", "months");
	pick("Day", "31");
	done();
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=31");
});

test("Custom 0 or 1000 disables Done", () => {
	renderPicker();
	choose("Custom");
	const doneButton = screen.getByRole("button", {
		name: "Done",
	}) as HTMLButtonElement;
	every("0");
	expect(doneButton.disabled).toBe(true);
	every("1000");
	expect(doneButton.disabled).toBe(true);
	every("");
	expect(doneButton.disabled).toBe(true);
	every("999");
	expect(doneButton.disabled).toBe(false);
});

test("a saved custom rule opens Custom filled", () => {
	renderPicker({ rule: "FREQ=DAILY;INTERVAL=3" });
	expect(radio("Custom").checked).toBe(true);
	expect(
		(screen.getByRole("spinbutton", { name: "Every" }) as HTMLInputElement)
			.value,
	).toBe("3");
	const unit = screen.getByRole("combobox", {
		name: "Unit",
	}) as HTMLSelectElement;
	expect(unit.selectedOptions[0]?.textContent).toBe("days");
});

test("with no date the options are disabled with Pick a date first.", () => {
	renderPicker({ dueDate: null });
	const radios = screen.getAllByRole("radio") as HTMLInputElement[];
	expect(radios.length).toBeGreaterThan(0);
	expect(radios.every((r) => r.disabled)).toBe(true);
	expect(screen.getByText("Pick a date first.")).toBeTruthy();
});

test("Done without a change keeps a saved plain monthly rule on a clamped date", () => {
	const { onDone } = renderPicker({
		dueDate: "2026-02-28",
		rule: "FREQ=MONTHLY",
		today: "2026-02-01",
	});
	done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY");
});

test("Done without a change keeps a saved plain weekly rule", () => {
	const { onDone } = renderPicker({
		dueDate: "2026-11-22",
		rule: "FREQ=WEEKLY",
	});
	done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY");
});

test("with no date Done is disabled", () => {
	const { onDone } = renderPicker({ dueDate: null, rule: "FREQ=DAILY" });
	const doneButton = screen.getByRole("button", {
		name: "Done",
	}) as HTMLButtonElement;
	expect(doneButton.disabled).toBe(true);
	fireEvent.click(doneButton);
	expect(onDone).not.toHaveBeenCalled();
});

test("Back calls onCancel and not onDone", () => {
	const { onDone, onCancel } = renderPicker();
	fireEvent.click(screen.getByRole("button", { name: "Back" }));
	expect(onCancel).toHaveBeenCalledTimes(1);
	expect(onDone).not.toHaveBeenCalled();
});

test("REQ-003 the line shows the saved next date while the rule is the saved one", () => {
	renderPicker({
		dueDate: "2026-11-01",
		dueTime: "09:00",
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		today: "2026-11-22",
		nextDueDate: "2026-12-01",
	});
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
		),
	).toBeTruthy();
});

test("the line follows an unsaved choice", () => {
	renderPicker({ dueTime: "09:00" });
	expect(screen.queryByText(/Next one appears/)).toBeNull();
	choose("Every week on Sunday");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Sun 29 Nov, 09:00.",
		),
	).toBeTruthy();
	choose("Never");
	expect(screen.queryByText(/Next one appears/)).toBeNull();
});

test("a saved next date is not used for another rule", () => {
	renderPicker({
		dueDate: "2026-11-01",
		dueTime: null,
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		today: "2026-11-22",
		nextDueDate: "2027-03-01",
	});
	choose("Every day");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Mon 23 Nov.",
		),
	).toBeTruthy();
	choose("Every month on the 1st");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Mon 1 Mar 2027.",
		),
	).toBeTruthy();
});
