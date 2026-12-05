// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type {
	HighlightSegment,
	LabelCountView,
	ManualFields,
	QuickAddChip,
} from "@waw/api-contract/today";
import { useState } from "react";
import {
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	Text,
	TextInput,
	View,
} from "react-native";
import {
	readWithTheFile,
	recordReads,
} from "../test-support/react-native-reads";
import {
	type QuickAddDetailProps,
	QuickAddSheet,
	type QuickAddSheetProps,
} from "./QuickAddSheet";

// What the first render reads from react-native, loaded with the file rather than in the
// first test (seconds on a cold, loaded runner). The first test lists any export missing
// here.
void [
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	Text,
	TextInput,
	View,
];

const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";

const M6_SEGMENTS: HighlightSegment[] = [
	{ text: "Pay rent ", kind: null },
	{ text: "every 1st", kind: "recurrence" },
	{ text: " ", kind: null },
	{ text: "at 9:00", kind: "time" },
	{ text: " ", kind: null },
	{ text: "p1", kind: "priority" },
	{ text: " #Home @money", kind: null },
];

const M6_CHIPS: QuickAddChip[] = [
	{ kind: "recurrence", text: "Every month on the 1st" },
	{ kind: "time", text: "09:00" },
	{ kind: "priority", text: "Priority 1", priority: 1 },
];

const PLAIN_SEGMENTS: HighlightSegment[] = [{ text: SAMPLE, kind: null }];

const HINT = "Type it the way you say it: dates, p1 to p4.";

async function renderSheet(over: Partial<QuickAddSheetProps> = {}) {
	const callbacks = {
		onTextChange: jest.fn(),
		onManualChange: jest.fn(),
		onSubmit: jest.fn(),
		onCancel: jest.fn(),
	};
	await render(
		<QuickAddSheet
			open
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			manual={{}}
			showTime
			today="2026-11-22"
			hintText={HINT}
			pending={false}
			{...callbacks}
			{...over}
		/>,
	);
	return callbacks;
}

const KNOWN_LABELS: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-000000000101",
		name: "money",
		color: "green",
		openTasks: 2,
	},
	{
		id: "00000000-0000-4000-8000-000000000102",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
];

function Harness({
	initial,
	recorded,
	detail,
}: {
	initial: ManualFields;
	recorded: ManualFields[];
	detail?: QuickAddDetailProps;
}) {
	const [manual, setManual] = useState<ManualFields>(initial);
	return (
		<QuickAddSheet
			open
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			manual={manual}
			onManualChange={(next) => {
				recorded.push(next);
				setManual(next);
			}}
			showTime
			today="2026-11-22"
			hintText={HINT}
			pending={false}
			onTextChange={jest.fn()}
			onSubmit={jest.fn()}
			onCancel={jest.fn()}
			{...(detail === undefined ? {} : { detail })}
		/>
	);
}

async function renderHarness(
	initial: ManualFields = {},
	detail?: QuickAddDetailProps,
) {
	const recorded: ManualFields[] = [];
	await render(
		<Harness
			initial={initial}
			recorded={recorded}
			{...(detail === undefined ? {} : { detail })}
		/>,
	);
	return recorded;
}

function input() {
	return screen.getByLabelText("New task");
}

function segments() {
	return screen.queryAllByTestId(/^segment-/);
}

const DATE_RADIOS = [
	"Today",
	"Tomorrow",
	"This weekend",
	"Next week",
	"No date",
];
const PRIORITY_RADIOS = ["P1", "P2", "P3", "P4"];
const SHEET_BUTTONS = ["Add task", "Close sheet", "Set date", "Set priority"];

// The pickers are plain containers (not accessibility elements), found by label.
function dueGroup() {
	const group = screen.getByLabelText("Due date");
	expect(group.props.accessibilityRole).toBe("radiogroup");
	return group;
}

function priorityGroup() {
	const group = screen.getByLabelText("Priority");
	expect(group.props.accessibilityRole).toBe("radiogroup");
	return group;
}

// Exactly these radios: the count matches and each name is found.
function expectRadios(group: ReturnType<typeof dueGroup>, names: string[]) {
	expect(within(group).getAllByRole("radio")).toHaveLength(names.length);
	for (const name of names) {
		expect(within(group).getByRole("radio", { name })).toBeOnTheScreen();
	}
}

function expectButtons(names: string[]) {
	expect(screen.getAllByRole("button")).toHaveLength(names.length);
	for (const name of names) {
		expect(screen.getByRole("button", { name })).toBeOnTheScreen();
	}
}

describe("QuickAddSheet", () => {
	// This must stay the first test of the file: it records the file's first render.
	it("REQ-005 AC-22: the first render reads no react-native export that the file did not load", async () => {
		const readInRender = new Set<string>();
		recordReads(readInRender);
		try {
			await renderSheet({ text: SAMPLE, segments: M6_SEGMENTS });
			expect(segments()).toHaveLength(3);
		} finally {
			recordReads(null);
		}

		// The probe sees the render's reads at all (it would pass vacuously otherwise).
		expect(readInRender).toContain("View");
		expect(
			[...readInRender].filter((name) => !readWithTheFile.has(name)),
		).toEqual([]);
	});

	it("REQ-005 AC-22 segments paint in their styles", async () => {
		await renderSheet({ text: SAMPLE, segments: M6_SEGMENTS });

		const painted = segments();
		expect(painted.map((node) => node.props.testID)).toEqual([
			"segment-recurrence",
			"segment-time",
			"segment-priority",
		]);
		expect(painted[0]).toHaveTextContent("every 1st");
		expect(painted[1]).toHaveTextContent("at 9:00");
		expect(painted[2]).toHaveTextContent("p1");
		expect(painted[0]).toHaveStyle({
			backgroundColor: "#F6F5F2",
			color: "#171717",
		});
		expect(painted[1]).toHaveStyle({
			backgroundColor: "#F6F5F2",
			color: "#171717",
		});
		expect(painted[2]).toHaveStyle({
			backgroundColor: "#FCEBEE",
			color: "#8C1427",
		});
		expect(input()).toHaveTextContent(SAMPLE, { exact: true });
		expect(input().props.value).toBeUndefined();
		for (const node of painted) {
			expect(node).not.toHaveTextContent("#Home");
			expect(node).not.toHaveTextContent("@money");
		}
	});

	it.each([
		["p1", "#FCEBEE", "#8C1427"],
		["p2", "#FBF3E2", "#8A5A00"],
		["p3", "#EAF1FB", "#1F5FBF"],
		["p4", "#F6F5F2", "#5C5C5C"],
		["P1", "#FCEBEE", "#8C1427"],
	])(
		"REQ-005 AC-22 each priority uses its ink on its tint (%s)",
		async (token, backgroundColor, color) => {
			await renderSheet({
				text: `a ${token}`,
				segments: [
					{ text: "a ", kind: null },
					{ text: token, kind: "priority" },
				],
			});

			const painted = segments();
			expect(painted).toHaveLength(1);
			expect(painted[0]).toHaveStyle({ backgroundColor, color });
		},
	);

	it("REQ-005 AC-22 segments of another text are not painted", async () => {
		await renderSheet({
			text: "Pay rent every 2nd",
			segments: [
				{ text: "Pay rent ", kind: null },
				{ text: "every 1st", kind: "recurrence" },
			],
		});

		expect(segments()).toHaveLength(0);
		expect(input()).toHaveTextContent("Pay rent every 2nd", { exact: true });
	});

	it("REQ-005 AC-22 label segments are not painted without task-detail", async () => {
		await renderSheet({
			text: "x @money",
			segments: [
				{ text: "x ", kind: null },
				{ text: "@money", kind: "label" },
			],
		});

		expect(segments()).toHaveLength(0);
	});

	it("REQ-005 AC-22 #Home is highlighted with the red marker; #Nowhere is plain", async () => {
		await renderSheet({
			text: "x #Home #Nowhere",
			segments: [
				{ text: "x ", kind: null },
				{ text: "#Home", kind: "project", color: "red" },
				{ text: " ", kind: null },
				{ text: "#Nowhere", kind: "project" },
			],
		});

		const painted = screen.queryAllByTestId("segment-project");
		expect(painted).toHaveLength(1);
		expect(painted[0]).toHaveTextContent("#Home");
		expect(painted[0]).toHaveStyle({ color: "#D4213D" });
		expect(input()).toHaveTextContent("x #Home #Nowhere", { exact: true });
	});

	it("REQ-005 AC-23 the chip 'Home' has the marker", async () => {
		await renderSheet({
			text: "x #Home",
			segments: [
				{ text: "x ", kind: null },
				{ text: "#Home", kind: "project", color: "red" },
			],
			chips: [{ kind: "project", text: "Home", color: "red" }],
		});

		const chip = screen.getByTestId("chip-project");
		expect(chip).toHaveTextContent("Home");
		expect(
			within(chip).getByTestId("marker-red", { includeHiddenElements: true }),
		).toBeOnTheScreen();
	});

	it("REQ-005 AC-23 chips in order", async () => {
		await renderSheet({
			text: SAMPLE,
			segments: M6_SEGMENTS,
			chips: M6_CHIPS,
		});

		const list = screen.getByLabelText("Understood as");
		expect(list.props.accessibilityRole).toBe("list");
		const chips = within(list).getAllByTestId(/^chip-/);
		expect(chips.map((chip) => chip.props.testID)).toEqual([
			"chip-recurrence",
			"chip-time",
			"chip-priority",
		]);
		expect(chips[0]).toHaveTextContent("Every month on the 1st");
		expect(chips[1]).toHaveTextContent("09:00");
		expect(chips[2]).toHaveTextContent("Priority 1");
		expect(screen.getByTestId("chip-priority")).toHaveStyle({
			backgroundColor: "#FCEBEE",
		});
		expect(
			within(screen.getByTestId("chip-priority")).getByText("Priority 1"),
		).toHaveStyle({ color: "#8C1427" });
		expect(screen.getByText("UNDERSTOOD AS")).toBeOnTheScreen();
	});

	it("REQ-010 AC-34 without quick-add no highlights, chips or time field", async () => {
		await renderSheet({
			text: SAMPLE,
			segments: PLAIN_SEGMENTS,
			chips: [],
			showTime: false,
		});

		expect(segments()).toHaveLength(0);
		expect(input()).toHaveTextContent(SAMPLE, { exact: true });
		expect(screen.queryByLabelText("Understood as")).not.toBeOnTheScreen();
		expect(screen.queryByText("UNDERSTOOD AS")).not.toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		expectRadios(dueGroup(), DATE_RADIOS);
		expect(screen.queryByLabelText("Time")).not.toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Set priority" }));
		expectRadios(priorityGroup(), PRIORITY_RADIOS);
	});

	it("REQ-005 AC-24 Tomorrow + 09:00 + P2 set manual values", async () => {
		const recorded = await renderHarness();

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		expectRadios(dueGroup(), DATE_RADIOS);
		await fireEvent.press(screen.getByRole("radio", { name: "Tomorrow" }));
		expect(screen.getByRole("radio", { name: "Tomorrow" })).toBeChecked();
		await fireEvent.changeText(screen.getByLabelText("Time"), "09:00");
		await fireEvent.press(screen.getByRole("button", { name: "Set priority" }));
		expectRadios(priorityGroup(), PRIORITY_RADIOS);
		await fireEvent.press(screen.getByRole("radio", { name: "P2" }));

		expect(recorded.at(-1)).toEqual({
			dueDate: "2026-11-23",
			dueTime: "09:00",
			priority: 2,
		});
		expect(screen.getByRole("radio", { name: "P2" })).toBeChecked();
	});

	it.each([
		["Today", "2026-11-22", "2026-11-22"],
		["Tomorrow", "2026-11-22", "2026-11-23"],
		["This weekend", "2026-11-22", "2026-11-28"],
		["Next week", "2026-11-22", "2026-11-23"],
		["This weekend", "2026-11-28", "2026-11-28"],
		["Next week", "2026-11-28", "2026-11-30"],
		["Next week", "2026-11-23", "2026-11-30"],
	])(
		"REQ-005 AC-24 date shortcuts follow the parser rules (%s from %s)",
		async (label, today, expected) => {
			const { onManualChange } = await renderSheet({ today });

			await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
			await fireEvent.press(screen.getByRole("radio", { name: label }));

			expect(onManualChange).toHaveBeenLastCalledWith({ dueDate: expected });
		},
	);

	it("REQ-005 AC-24 the date shortcuts show their details", async () => {
		await renderSheet({ today: "2026-11-22" });

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		const group = dueGroup();

		expectRadios(group, DATE_RADIOS);
		expect(within(group).getByText("Sun")).toBeOnTheScreen();
		expect(within(group).getByText("Mon")).toBeOnTheScreen();
		expect(within(group).getByText("Sat")).toBeOnTheScreen();
		expect(within(group).getByText("23 Nov")).toBeOnTheScreen();
	});

	it("REQ-005 AC-24 an invalid time blocks Add task until it is valid or cleared", async () => {
		const { onSubmit } = await renderSheet({
			manual: { dueDate: "2026-11-23", dueTime: "09:00" },
		});
		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		const add = () => screen.getByRole("button", { name: "Add task" });
		const time = () => screen.getByLabelText("Time");

		await fireEvent.changeText(time(), "25:00");

		expect(add()).toBeDisabled();
		await fireEvent(input(), "submitEditing");
		await fireEvent.press(add());
		expect(onSubmit).not.toHaveBeenCalled();

		await fireEvent.changeText(time(), "10:00");
		expect(add()).toBeEnabled();

		await fireEvent.changeText(time(), "25:00");
		expect(add()).toBeDisabled();

		await fireEvent.changeText(time(), "");
		expect(add()).toBeEnabled();

		await fireEvent.changeText(time(), "25:00");
		expect(add()).toBeDisabled();
		await fireEvent.press(screen.getByRole("button", { name: "Set priority" }));
		expect(add()).toBeEnabled();
	});

	it("REQ-005 AC-24 the parsed time is the placeholder until the time is cleared", async () => {
		const openDate = () =>
			fireEvent.press(screen.getByRole("button", { name: "Set date" }));

		const parsed = await render(
			<QuickAddSheetWith manual={{}} chips={M6_CHIPS} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time").props.placeholder).toBe("09:00");
		await parsed.unmount();

		const cleared = await render(
			<QuickAddSheetWith manual={{ dueTime: "none" }} chips={M6_CHIPS} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time").props.placeholder).toBe("HH:MM");
		await cleared.unmount();

		await render(
			<QuickAddSheetWith manual={{ dueDate: "2026-11-23" }} chips={[]} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time").props.placeholder).toBe("HH:MM");
	});

	it("REQ-005 AC-24 an invalid time shows an error and returns to the kept time when editing ends", async () => {
		const { onManualChange } = await renderSheet({
			manual: { dueDate: "2026-11-23", dueTime: "09:00" },
		});
		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		const time = () => screen.getByLabelText("Time");
		expect(screen.queryByText("Enter a time as HH:MM.")).not.toBeOnTheScreen();

		await fireEvent.changeText(time(), "25:00");

		expect(screen.getByText("Enter a time as HH:MM.")).toBeOnTheScreen();

		await fireEvent(time(), "endEditing");

		expect(time().props.value).toBe("09:00");
		expect(screen.queryByText("Enter a time as HH:MM.")).not.toBeOnTheScreen();
		expect(onManualChange).not.toHaveBeenCalled();
	});

	it("REQ-005 AC-24 only the pressed shortcut is checked when two give the same date", async () => {
		const recorded = await renderHarness();
		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		const checked = () =>
			within(dueGroup())
				.getAllByRole("radio")
				.filter((radio) => radio.props.accessibilityState?.checked === true);

		await fireEvent.press(screen.getByRole("radio", { name: "Next week" }));

		expect(recorded.at(-1)?.dueDate).toBe("2026-11-23");
		expect(checked()).toHaveLength(1);
		expect(screen.getByRole("radio", { name: "Next week" })).toBeChecked();

		await fireEvent.press(screen.getByRole("radio", { name: "Tomorrow" }));

		expect(recorded.at(-1)?.dueDate).toBe("2026-11-23");
		expect(checked()).toHaveLength(1);
		expect(screen.getByRole("radio", { name: "Tomorrow" })).toBeChecked();
	});

	it("REQ-005 AC-24 No date removes the date and its time", async () => {
		const recorded = await renderHarness({
			dueDate: "2026-11-23",
			dueTime: "09:00",
			priority: 2,
		});

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		await fireEvent.press(screen.getByRole("radio", { name: "No date" }));

		expect(recorded.at(-1)).toEqual({ dueDate: "none", priority: 2 });
	});

	it("REQ-005 AC-24 clearing the time gives dueTime none and an invalid time is not set", async () => {
		const manual: ManualFields = { dueDate: "2026-11-23", dueTime: "09:00" };
		const { onManualChange } = await renderSheet({ manual });
		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		const time = screen.getByLabelText("Time");

		await fireEvent.changeText(time, "25:00");
		await fireEvent.changeText(time, "9:6");
		await fireEvent.changeText(time, "ab");
		expect(onManualChange).not.toHaveBeenCalled();

		await fireEvent.changeText(time, "9:05");
		expect(onManualChange).toHaveBeenLastCalledWith({
			dueDate: "2026-11-23",
			dueTime: "09:05",
		});

		await fireEvent.changeText(time, "");
		expect(onManualChange).toHaveBeenLastCalledWith({
			dueDate: "2026-11-23",
			dueTime: "none",
		});
		expect(onManualChange).toHaveBeenCalledTimes(2);
	});

	it("REQ-005 AC-24 the time field is disabled until a date is set", async () => {
		const openDate = () =>
			fireEvent.press(screen.getByRole("button", { name: "Set date" }));

		const { unmount: unmountEmpty } = await render(
			<QuickAddSheetWith manual={{}} chips={[]} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time")).toBeDisabled();
		await unmountEmpty();

		const { unmount: unmountDated } = await render(
			<QuickAddSheetWith manual={{ dueDate: "2026-11-23" }} chips={[]} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time")).toBeEnabled();
		await unmountDated();

		const { unmount: unmountParsed } = await render(
			<QuickAddSheetWith manual={{}} chips={M6_CHIPS} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time")).toBeEnabled();
		await unmountParsed();

		await render(
			<QuickAddSheetWith manual={{ dueDate: "none" }} chips={M6_CHIPS} />,
		);
		await openDate();
		expect(screen.getByLabelText("Time")).toBeDisabled();
	});

	it("the date and priority buttons open one picker at a time", async () => {
		await renderSheet();
		const setDate = () => screen.getByRole("button", { name: "Set date" });
		const setPriority = () =>
			screen.getByRole("button", { name: "Set priority" });

		expectButtons(SHEET_BUTTONS);
		await fireEvent.press(setDate());
		expect(setDate().props.accessibilityState).toMatchObject({
			expanded: true,
		});
		expect(dueGroup()).toBeOnTheScreen();

		await fireEvent.press(setPriority());
		expect(screen.queryByLabelText("Due date")).not.toBeOnTheScreen();
		expect(priorityGroup()).toBeOnTheScreen();
		expect(setDate().props.accessibilityState).toMatchObject({
			expanded: false,
		});

		await fireEvent.press(setPriority());
		expect(screen.queryByLabelText("Due date")).not.toBeOnTheScreen();
		expect(screen.queryByLabelText("Priority")).not.toBeOnTheScreen();
		expectButtons(SHEET_BUTTONS);
	});

	it("Close sheet and escape cancel", async () => {
		const { onCancel, onSubmit } = await renderSheet();

		await fireEvent.press(screen.getByRole("button", { name: "Close sheet" }));
		expect(onCancel).toHaveBeenCalledTimes(1);

		await fireEvent(screen.getByTestId("sheet-surface"), "accessibilityEscape");
		expect(onCancel).toHaveBeenCalledTimes(2);

		expect(
			screen.queryByRole("button", { name: "Cancel" }),
		).not.toBeOnTheScreen();
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it("a closed sheet shows no header", async () => {
		await renderSheet({ open: false });

		expect(screen.queryByText("New task")).not.toBeOnTheScreen();
	});

	it("an empty title disables Add task", async () => {
		const empty = await renderSheet({
			text: "   ",
			segments: [{ text: "   ", kind: null }],
		});
		expect(screen.getByRole("button", { name: "Add task" })).toBeDisabled();
		await fireEvent(input(), "submitEditing");
		expect(empty.onSubmit).not.toHaveBeenCalled();
	});

	it("a pending sheet disables Add task", async () => {
		const pending = await renderSheet({ pending: true });
		expect(screen.getByRole("button", { name: "Add task" })).toBeDisabled();
		await fireEvent(input(), "submitEditing");
		expect(pending.onSubmit).not.toHaveBeenCalled();
	});

	it("a title that differs from its segments still submits", async () => {
		const stale = await renderSheet({
			text: "Buy milk now",
			segments: [{ text: "Buy milk", kind: null }],
		});
		expect(screen.getByRole("button", { name: "Add task" })).toBeEnabled();
		await fireEvent(input(), "submitEditing");
		expect(stale.onSubmit).toHaveBeenCalledTimes(1);
	});

	it("a ready sheet submits from the button and from the keyboard", async () => {
		const ready = await renderSheet();
		const add = screen.getByRole("button", { name: "Add task" });
		expect(add).toBeEnabled();

		await fireEvent.press(add);
		await fireEvent(input(), "submitEditing");

		expect(ready.onSubmit).toHaveBeenCalledTimes(2);
	});

	it("REQ-005 typing reports the text; a pasted line break becomes a space", async () => {
		const { onTextChange } = await renderSheet();

		await fireEvent.changeText(input(), "Buy milk now");
		expect(onTextChange).toHaveBeenLastCalledWith("Buy milk now");

		await fireEvent.changeText(input(), "Buy\nmilk\r\nnow");
		expect(onTextChange).toHaveBeenLastCalledWith("Buy milk  now");
	});

	it("the hint, the shortcut badge and an error show as given", async () => {
		const { unmount } = await render(
			<QuickAddSheetWith
				manual={{}}
				chips={[]}
				shortcutBadge="Ctrl or Cmd + Shift + A"
				error="Could not add the task."
			/>,
		);
		expect(screen.getByText(HINT)).toBeOnTheScreen();
		expect(screen.getByText("Ctrl or Cmd + Shift + A")).toBeOnTheScreen();
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Could not add the task.",
		);
		await unmount();

		await renderSheet();
		expect(screen.queryByText("Ctrl or Cmd + Shift + A")).not.toBeOnTheScreen();
		expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
	});

	describe("M7 carry-over with task-detail", () => {
		const LABEL_TEXT = "x @money @zzz";
		const LABEL_SEGMENTS: HighlightSegment[] = [
			{ text: "x ", kind: null },
			{ text: "@money", kind: "label" },
			{ text: " ", kind: null },
			{ text: "@zzz", kind: "label" },
		];
		const LABEL_CHIPS: QuickAddChip[] = [
			{ kind: "label", text: "@money" },
			{ kind: "label", text: "@zzz" },
		];
		const GREEN = { backgroundColor: "#EEF6F1", color: "#1B6943" };
		const BLUE = { backgroundColor: "#EAF1FB", color: "#1F5FBF" };

		it("REQ-005 AC-22 @money paints in its label's colours, an unknown label in the next hue", async () => {
			await renderSheet({
				text: LABEL_TEXT,
				segments: LABEL_SEGMENTS,
				chips: LABEL_CHIPS,
				detail: { labels: [KNOWN_LABELS[0] as LabelCountView] },
			});

			const painted = screen.queryAllByTestId("segment-label");
			expect(painted).toHaveLength(2);
			expect(painted[0]).toHaveTextContent("@money");
			expect(painted[0]).toHaveStyle(GREEN);
			expect(painted[1]).toHaveTextContent("@zzz");
			expect(painted[1]).toHaveStyle(BLUE);

			const chips = screen.getAllByTestId("chip-label");
			expect(chips).toHaveLength(2);
			expect(chips[0]).toHaveStyle({ backgroundColor: GREEN.backgroundColor });
			expect(within(chips[0] as never).getByText("@money")).toHaveStyle({
				color: GREEN.color,
			});
			expect(chips[1]).toHaveStyle({ backgroundColor: BLUE.backgroundColor });
			expect(within(chips[1] as never).getByText("@zzz")).toHaveStyle({
				color: BLUE.color,
			});
		});

		it("REQ-005 AC-24 Set labels adds 'calls' to the manual labels", async () => {
			const recorded = await renderHarness({}, { labels: KNOWN_LABELS });

			await fireEvent.press(screen.getByRole("button", { name: "Set labels" }));
			await fireEvent.press(screen.getByRole("radio", { name: "P2" }));
			await fireEvent.press(
				screen.getByRole("checkbox", { name: "@calls, 3 tasks" }),
			);
			await fireEvent.changeText(
				screen.getByLabelText("Find or create a label"),
				"bills",
			);
			await fireEvent.press(screen.getByRole("button", { name: "New label" }));

			// Two labels are known, so the local row takes the third hue (amber).
			expect(
				screen.getByRole("checkbox", { name: "@bills, 0 tasks" }),
			).toBeChecked();
			expect(screen.getByText("@bills")).toHaveStyle({ color: "#8A5A00" });

			await fireEvent.press(screen.getByRole("button", { name: "Done" }));

			expect(recorded.at(-1)).toEqual({
				priority: 2,
				labels: ["calls", "bills"],
			});
			expect(
				screen.queryByRole("header", { name: "Priority and labels" }),
			).toBeNull();
		});

		it("REQ-005 AC-24 the date picker has the month calendar and a Repeat row whose choice is kept", async () => {
			const recorded = await renderHarness({}, { labels: KNOWN_LABELS });

			await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
			await fireEvent.press(
				screen.getByRole("button", { name: "Mon 23 Nov 2026" }),
			);
			await fireEvent.press(screen.getByRole("button", { name: /^Repeat/ }));
			await fireEvent.press(screen.getByRole("radio", { name: "Every day" }));
			await fireEvent.press(screen.getByRole("button", { name: "Done" }));

			expect(recorded.at(-1)).toEqual({
				dueDate: "2026-11-23",
				recurrence: "FREQ=DAILY",
			});
			expect(
				screen.getByRole("button", { name: "Repeat Every day" }),
			).toBeOnTheScreen();
		});

		it("REQ-005 AC-24 the Repeat screen starts from the parsed date and rule", async () => {
			await renderSheet({
				today: "2026-11-22",
				chips: [
					{ kind: "date", text: "Fri 1 Jan" },
					{ kind: "recurrence", text: "Every month on the 1st" },
				],
				detail: { labels: KNOWN_LABELS },
				parsed: {
					dueDate: "2027-01-01",
					dueTime: "09:00",
					recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				},
			});

			await fireEvent.press(screen.getByRole("button", { name: "Set date" }));

			expect(
				screen.getByRole("button", { name: "Fri 1 Jan 2027" }),
			).toBeOnTheScreen();
			expect(
				screen.queryByRole("button", { name: "Mon 23 Nov 2026" }),
			).toBeNull();

			await fireEvent.press(
				screen.getByRole("button", { name: "Repeat Every month on the 1st" }),
			);

			expect(
				screen.getByRole("radio", { name: "Every month on the 1st" }),
			).toBeChecked();
		});

		it("REQ-005 AC-24 No date keeps the manual labels and drops the repeat", async () => {
			const recorded = await renderHarness(
				{
					dueDate: "2026-11-23",
					dueTime: "10:00",
					recurrence: "FREQ=DAILY",
					labels: ["calls"],
					priority: 2,
				},
				{ labels: KNOWN_LABELS },
			);

			await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
			await fireEvent.press(screen.getByRole("button", { name: "No date" }));

			expect(recorded.at(-1)).toStrictEqual({
				dueDate: "none",
				labels: ["calls"],
				priority: 2,
			});
		});

		it.each([
			["with task-detail", true],
			["without task-detail", false],
		] as const)(
			"REQ-010 AC-34 %s: Set labels, the calendar, the Repeat row and the label paint come only with task-detail",
			async (_name, withDetail) => {
				await renderSheet({
					text: LABEL_TEXT,
					segments: LABEL_SEGMENTS,
					...(withDetail ? { detail: { labels: KNOWN_LABELS } } : {}),
				});

				expect(screen.queryAllByTestId("segment-label")).toHaveLength(
					withDetail ? 2 : 0,
				);
				expect(
					screen.queryAllByRole("button", { name: "Set labels" }),
				).toHaveLength(withDetail ? 1 : 0);

				await fireEvent.press(screen.getByRole("button", { name: "Set date" }));

				expect(
					screen.queryAllByRole("button", { name: "Next month" }),
				).toHaveLength(withDetail ? 1 : 0);
				expect(
					screen.queryAllByRole("button", { name: /^Repeat/ }),
				).toHaveLength(withDetail ? 1 : 0);
				if (!withDetail) {
					expectRadios(dueGroup(), DATE_RADIOS);
					expectButtons(SHEET_BUTTONS);
				}
			},
		);
	});
});

function QuickAddSheetWith(
	over: Pick<QuickAddSheetProps, "manual" | "chips"> &
		Partial<QuickAddSheetProps>,
) {
	return (
		<QuickAddSheet
			open
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			showTime
			today="2026-11-22"
			hintText={HINT}
			pending={false}
			onTextChange={jest.fn()}
			onManualChange={jest.fn()}
			onSubmit={jest.fn()}
			onCancel={jest.fn()}
			{...over}
		/>
	);
}
