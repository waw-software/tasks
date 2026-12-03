import type { ManualFields } from "@waw/api-contract/today";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { DuePicker, type ParsedManual } from "./DuePicker.tsx";

const none: ParsedManual = { dueDate: null, dueTime: null, priority: null };
const names = ["Today", "Tomorrow", "This weekend", "Next week", "No date"];
let records: ManualFields[] = [];

beforeEach(() => {
	records = [];
});
afterEach(cleanup);

function Harness(props: {
	today?: string;
	initial: ManualFields;
	parsed?: ParsedManual;
	showTime?: boolean;
}) {
	const [manual, setManual] = useState<ManualFields>(props.initial);
	return (
		<DuePicker
			today={props.today ?? "2026-11-22"}
			manual={manual}
			parsed={props.parsed ?? none}
			showTime={props.showTime ?? true}
			onManualChange={(m) => {
				records.push(m);
				setManual(m);
			}}
		/>
	);
}

const radio = (name: string) =>
	screen.getByRole<HTMLInputElement>("radio", { name });
const time = () => screen.getByLabelText<HTMLInputElement>("Time");
const status = () => screen.getByRole("status").textContent;
const checkedNames = () => names.filter((n) => radio(n).checked);

test.each([
	["2026-11-22", "Today", "2026-11-22"],
	["2026-11-22", "Tomorrow", "2026-11-23"],
	["2026-11-22", "This weekend", "2026-11-28"],
	["2026-11-22", "Next week", "2026-11-23"],
	["2026-11-28", "This weekend", "2026-11-28"],
	["2026-11-28", "Next week", "2026-11-30"],
	["2026-11-23", "This weekend", "2026-11-28"],
	["2026-11-23", "Next week", "2026-11-30"],
	["2026-12-31", "Tomorrow", "2027-01-01"],
	["2026-12-31", "This weekend", "2027-01-02"],
	["2026-12-31", "Next week", "2027-01-04"],
])(
	"REQ-005 AC-24 This weekend and Next week follow the parser rules (%s %s)",
	(today, name, expected) => {
		render(<Harness today={today} initial={{}} />);
		fireEvent.click(radio(name));
		expect(records.at(-1)).toStrictEqual({ dueDate: expected });
	},
);

test("REQ-005 AC-24 choosing a date keeps the time and priority", () => {
	render(<Harness initial={{ dueTime: "10:00", priority: 3 }} />);
	fireEvent.click(radio("Tomorrow"));
	expect(records.at(-1)).toStrictEqual({
		dueTime: "10:00",
		priority: 3,
		dueDate: "2026-11-23",
	});
});

test("REQ-005 AC-24 No date removes a parsed date", () => {
	render(
		<Harness
			initial={{ dueTime: "10:00", priority: 2 }}
			parsed={{ dueDate: "2026-12-01", dueTime: "09:00", priority: null }}
		/>,
	);
	expect(checkedNames()).toStrictEqual([]);
	expect(status()).toBe("Due Tue 1 Dec");
	expect(time().disabled).toBe(false);
	expect(time().value).toBe("10:00");
	fireEvent.click(radio("No date"));
	expect(records.at(-1)).toStrictEqual({ dueDate: "none", priority: 2 });
	expect(checkedNames()).toStrictEqual(["No date"]);
	expect(time().disabled).toBe(true);
	expect(time().value).toBe("");
	expect(status()).toBe("No date");
});

test("REQ-005 AC-24 No date can be chosen when only a time was parsed", () => {
	const parsed = { dueDate: null, dueTime: "09:00", priority: null };
	render(<Harness initial={{}} parsed={parsed} />);
	expect(checkedNames()).toStrictEqual([]);
	expect(time().disabled).toBe(true);
	expect(time().value).toBe("");
	expect(status()).toBe("No date");
	fireEvent.click(radio("No date"));
	expect(records.at(-1)).toStrictEqual({ dueDate: "none" });
	cleanup();
	render(<Harness initial={{}} parsed={parsed} />);
	fireEvent.click(radio("Tomorrow"));
	expect(records.at(-1)).toStrictEqual({ dueDate: "2026-11-23" });
	expect(time().disabled).toBe(false);
	expect(time().value).toBe("09:00");
});

test("REQ-005 AC-24 clearing the time gives dueTime none", () => {
	render(
		<Harness
			initial={{}}
			parsed={{ dueDate: "2026-12-01", dueTime: "09:00", priority: null }}
		/>,
	);
	expect(time().value).toBe("09:00");
	fireEvent.change(time(), { target: { value: "" } });
	expect(records.at(-1)).toStrictEqual({ dueTime: "none" });
	expect(time().value).toBe("");
	fireEvent.change(time(), { target: { value: "18:30" } });
	expect(records.at(-1)).toStrictEqual({ dueTime: "18:30" });
});

test.each<[ManualFields, ParsedManual, boolean, string]>([
	[{}, none, true, ""],
	[{ dueDate: "2026-11-23" }, none, false, ""],
	[{}, { dueDate: "2026-12-01", dueTime: null, priority: null }, false, ""],
	[
		{ dueDate: "none" },
		{ dueDate: "2026-12-01", dueTime: "09:00", priority: null },
		true,
		"",
	],
	[{}, { dueDate: null, dueTime: "09:00", priority: null }, true, ""],
])(
	"REQ-005 AC-24 the time field is disabled without a date (%j %j)",
	(initial, parsed, disabled, value) => {
		render(<Harness initial={initial} parsed={parsed} />);
		expect(time().disabled).toBe(disabled);
		expect(time().value).toBe(value);
	},
);

const parsedTomorrow = {
	dueDate: "2026-11-23",
	dueTime: "09:00",
	priority: null,
};

test.each<[ManualFields, ParsedManual, string[], string, string]>([
	[{}, parsedTomorrow, ["Tomorrow"], "Due Tomorrow", "09:00"],
	[
		{ dueDate: "2026-11-28", dueTime: "07:15" },
		parsedTomorrow,
		["This weekend"],
		"Due Sat 28 Nov",
		"07:15",
	],
	[
		{},
		{ dueDate: "2026-12-01", dueTime: null, priority: null },
		[],
		"Due Tue 1 Dec",
		"",
	],
	[{}, none, [], "No date", ""],
	[{ dueDate: "2027-01-04" }, none, [], "Due Mon 4 Jan 2027", ""],
])(
	"REQ-005 AC-24 the picker shows the effective date, manual over parsed (%j)",
	(initial, parsed, checked, label, value) => {
		render(<Harness initial={initial} parsed={parsed} />);
		expect(checkedNames()).toStrictEqual(checked);
		expect(status()).toBe(label);
		expect(time().value).toBe(value);
	},
);

test("REQ-010 AC-34 without showTime no time field", () => {
	render(<Harness initial={{ dueDate: "2026-11-23" }} showTime={false} />);
	expect(screen.queryByLabelText("Time")).toBeNull();
	expect(checkedNames()).toStrictEqual(["Tomorrow"]);
	expect(screen.getAllByRole("radio")).toHaveLength(5);
});

test("a shortcut past 9999-12-31 is disabled", () => {
	render(<Harness today="9999-12-31" initial={{}} />);
	expect(names.map((n) => radio(n).disabled)).toStrictEqual([
		false,
		true,
		true,
		true,
		false,
	]);
});
