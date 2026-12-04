import { fireEvent, render, screen } from "@testing-library/react-native";
import { RepeatScreen, type RepeatScreenProps } from "./RepeatScreen";

async function renderScreen(over: Partial<RepeatScreenProps> = {}) {
	const onDone = jest.fn();
	const onCancel = jest.fn();
	await render(
		<RepeatScreen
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
	return screen.getByRole("radio", { name });
}

async function choose(name: string) {
	await fireEvent.press(radio(name));
}

function doneButton() {
	return screen.getByRole("button", { name: "Done" });
}

async function done() {
	await fireEvent.press(doneButton());
}

async function every(value: string) {
	await fireEvent.changeText(screen.getByLabelText("Every"), value);
}

const savedMonthly = {
	dueDate: "2026-11-01",
	dueTime: "09:00",
	rule: "FREQ=MONTHLY;BYMONTHDAY=1",
	today: "2026-11-22",
};

test("the screen has a Back button and the Repeat heading", async () => {
	await renderScreen();
	expect(screen.getByRole("button", { name: "Back" })).toBeOnTheScreen();
	expect(screen.getByRole("header", { name: "Repeat" })).toBeOnTheScreen();
	expect(screen.getByRole("header", { name: "REPEAT" })).toBeOnTheScreen();
	expect(screen.getByRole("radiogroup", { name: "REPEAT" })).toBeOnTheScreen();
	expect(screen.queryByText(/remind/i)).toBeNull();
});

test("REQ-003 Every month on the 22nd is offered for 2026-11-22", async () => {
	const { onDone } = await renderScreen();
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
	expect(radio("Never")).toBeChecked();
	await choose("Every month on the 22nd");
	await done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=22");
});

test("the saved rule is checked and Done keeps it", async () => {
	const { onDone } = await renderScreen({
		dueDate: "2026-11-01",
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
	});
	expect(radio("Every month on the 1st")).toBeChecked();
	await done();
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=1");
});

test("Custom every 2 weeks gives FREQ=WEEKLY;INTERVAL=2", async () => {
	const { onDone } = await renderScreen();
	await choose("Custom");
	await every("2");
	await choose("weeks");
	expect(screen.getByText("on Sunday")).toBeOnTheScreen();
	expect(screen.queryByRole("radiogroup", { name: "On" })).toBeNull();
	await done();
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY;INTERVAL=2");
});

test("Custom every 2 months says on the 22nd", async () => {
	await renderScreen();
	await choose("Custom");
	await every("2");
	await choose("months");
	expect(screen.getByText("on the 22nd")).toBeOnTheScreen();
	expect(screen.queryByLabelText("Day")).toBeNull();
});

test("Custom weeks N=1 Weekdays gives BYDAY=MO,TU,WE,TH,FR", async () => {
	const { onDone } = await renderScreen();
	await choose("Custom");
	await every("1");
	await choose("weeks");
	await choose("Weekdays");
	await done();
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
});

test("Custom months N=1 day 31 gives FREQ=MONTHLY;BYMONTHDAY=31", async () => {
	const { onDone } = await renderScreen();
	await choose("Custom");
	await every("1");
	await choose("months");
	await fireEvent.changeText(screen.getByLabelText("Day"), "31");
	await done();
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY;BYMONTHDAY=31");
});

test("Custom 0 or 1000 disables Done", async () => {
	await renderScreen();
	await choose("Custom");
	await every("0");
	expect(doneButton()).toBeDisabled();
	await every("1000");
	expect(doneButton()).toBeDisabled();
	await every("");
	expect(doneButton()).toBeDisabled();
	await every("999");
	expect(doneButton()).toBeEnabled();
});

test("a saved custom rule opens Custom filled", async () => {
	await renderScreen({ rule: "FREQ=DAILY;INTERVAL=3" });
	expect(radio("Custom")).toBeChecked();
	expect(screen.getByLabelText("Every").props.value).toBe("3");
	expect(radio("days")).toBeChecked();
});

test("with no date the options are disabled with Pick a date first.", async () => {
	await renderScreen({ dueDate: null });
	const radios = screen.getAllByRole("radio");
	expect(radios).toHaveLength(5);
	radios.forEach((r) => {
		expect(r).toBeDisabled();
	});
	expect(screen.getByText("Pick a date first.")).toBeOnTheScreen();
});

test("Done without a change keeps a saved plain monthly rule on a clamped date", async () => {
	const { onDone } = await renderScreen({
		dueDate: "2026-02-28",
		rule: "FREQ=MONTHLY",
		today: "2026-02-01",
	});
	await done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=MONTHLY");
});

test("Done without a change keeps a saved plain weekly rule", async () => {
	const { onDone } = await renderScreen({
		dueDate: "2026-11-22",
		rule: "FREQ=WEEKLY",
	});
	await done();
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone).toHaveBeenCalledWith("FREQ=WEEKLY");
});

test("with no date Done is disabled", async () => {
	const { onDone } = await renderScreen({
		dueDate: null,
		rule: "FREQ=DAILY",
	});
	expect(doneButton()).toBeDisabled();
	await fireEvent.press(doneButton());
	expect(onDone).not.toHaveBeenCalled();
});

test("Back calls onCancel and not onDone", async () => {
	const { onDone, onCancel } = await renderScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Back" }));
	expect(onCancel).toHaveBeenCalledTimes(1);
	expect(onDone).not.toHaveBeenCalled();
});

test("REQ-003 AC-13 the line shows the saved next date while the rule is the saved one", async () => {
	await renderScreen({
		dueDate: "2026-11-30",
		dueTime: "09:00",
		rule: "FREQ=MONTHLY",
		today: "2026-11-22",
		nextDueDate: "2026-12-31",
	});
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Thu 31 Dec, 09:00.",
		),
	).toBeOnTheScreen();
	await choose("Every day");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
		),
	).toBeOnTheScreen();
});

test("REQ-003 the line follows an unsaved choice", async () => {
	await renderScreen({ ...savedMonthly, nextDueDate: "2026-12-01" });
	await choose("Every day");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Mon 23 Nov, 09:00.",
		),
	).toBeOnTheScreen();
});

test("a saved next date is not used for another rule", async () => {
	await renderScreen({ ...savedMonthly, nextDueDate: "2030-01-01" });
	await choose("Every week on Sunday");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Sun 29 Nov, 09:00.",
		),
	).toBeOnTheScreen();
});

test("Never shows no line", async () => {
	await renderScreen({ dueTime: "09:00" });
	expect(screen.queryByText(/Next one appears/)).toBeNull();
	await choose("Every week on Sunday");
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Sun 29 Nov, 09:00.",
		),
	).toBeOnTheScreen();
	await choose("Never");
	expect(screen.queryByText(/Next one appears/)).toBeNull();
});
