import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { LabelCountView, ManualFields } from "@waw/api-contract/today";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { LabelPickerProps } from "../task-detail/LabelPicker.tsx";
import { QuickAddView, type QuickAddViewProps } from "./QuickAddView.tsx";
import {
	labelsFixture,
	m6Fixture,
	plainFixture,
	type QuickAddFixture,
	sampleKnownLabels,
	sampleText,
	sampleToday,
} from "./quick-add-fixtures.ts";

afterEach(cleanup);

function renderView(over: Partial<QuickAddViewProps> = {}) {
	const callbacks = {
		onTextChange: vi.fn(),
		onManualChange: vi.fn(),
		onSubmit: vi.fn(),
		onCancel: vi.fn(),
	};
	const { container } = render(
		<QuickAddView
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			manual={{}}
			showTime={true}
			today={sampleToday}
			hintText="Type it the way you say it: dates, p1 to p4."
			pending={false}
			{...callbacks}
			{...over}
		/>,
	);
	return { ...callbacks, container };
}

function Harness({
	onRecord,
	...props
}: Omit<
	QuickAddViewProps,
	"manual" | "onManualChange" | "onTextChange" | "hintText" | "pending"
> & {
	onRecord(manual: ManualFields): void;
}): React.JSX.Element {
	const [manual, setManual] = useState<ManualFields>({});
	return (
		<QuickAddView
			{...props}
			manual={manual}
			onManualChange={(next) => {
				onRecord(next);
				setManual(next);
			}}
			onTextChange={vi.fn()}
			hintText="hint"
			pending={false}
		/>
	);
}

function toggle(name: string): HTMLElement {
	return screen.getByRole("button", { name });
}

function fromFixture(
	fixture: QuickAddFixture,
): Pick<QuickAddViewProps, "text" | "segments" | "chips" | "showTime"> {
	return {
		text: fixture.text,
		segments: fixture.segments,
		chips: fixture.chips,
		showTime: fixture.showTime,
	};
}

function mirrorOf(container: HTMLElement): HTMLElement {
	const mirror = container.querySelector<HTMLElement>(
		'[data-part="mirror"][aria-hidden="true"]',
	);
	if (mirror === null) throw new Error("no mirror");
	return mirror;
}

function textbox() {
	return screen.getByRole("textbox", { name: "New task" });
}

test("REQ-005 AC-22 segments paint in their styles", () => {
	const { container } = renderView(fromFixture(m6Fixture));
	const mirror = mirrorOf(container);
	const spans = Array.from(
		mirror.querySelectorAll<HTMLElement>("span[data-kind]"),
	);
	expect(spans.map((span) => [span.dataset.kind, span.textContent])).toEqual([
		["recurrence", "every 1st"],
		["time", "at 9:00"],
		["priority", "p1"],
	]);
	expect(spans[0]?.style.backgroundColor).toBe("rgb(246, 245, 242)");
	expect(spans[1]?.style.backgroundColor).toBe("rgb(246, 245, 242)");
	expect(spans[0]?.style.color).toBe("rgb(23, 23, 23)");
	expect(spans[1]?.style.color).toBe("rgb(23, 23, 23)");
	expect(spans[2]?.style.backgroundColor).toBe("rgb(252, 235, 238)");
	expect(spans[2]?.style.color).toBe("rgb(140, 20, 39)");
	expect(mirror.textContent).toBe(sampleText);
	for (const span of spans) {
		expect(span.textContent).not.toContain("#Home");
		expect(span.textContent).not.toContain("@money");
	}
});

test("REQ-005 AC-22 #Home is highlighted with the red marker; #Nowhere and a colourless project segment are plain", () => {
	const { container } = renderView({
		text: "Buy #Home #Nowhere #Work",
		segments: [
			{ text: "Buy ", kind: null },
			{ text: "#Home", kind: "project", color: "red" },
			{ text: " #Nowhere ", kind: null },
			{ text: "#Work", kind: "project" },
		],
	});
	const mirror = mirrorOf(container);
	const projects = Array.from(
		mirror.querySelectorAll<HTMLElement>('span[data-kind="project"]'),
	);
	expect(projects).toHaveLength(1);
	expect(projects[0]?.dataset.color).toBe("red");
	expect(projects[0]?.textContent).toBe("#Home");
	const marker = projects[0]?.querySelector<HTMLElement>(
		'span[aria-hidden="true"][data-color="red"]',
	);
	expect(marker).not.toBeNull();
	expect(mirror.textContent).toBe("Buy #Home #Nowhere #Work");
});

test("REQ-005 AC-23 the chip Home has the marker", () => {
	renderView({
		chips: [{ kind: "project", text: "Home", color: "red" }],
	});
	const list = screen.getByRole("list", { name: "Understood as" });
	const chip = list.querySelector<HTMLElement>('li[data-kind="project"]');
	expect(chip?.dataset.color).toBe("red");
	expect(chip?.textContent).toBe("Home");
	expect(
		chip?.querySelector('span[aria-hidden="true"][data-color="red"]'),
	).not.toBeNull();
});

test("REQ-005 AC-23 chips in order", () => {
	renderView(fromFixture(m6Fixture));
	const list = screen.getByRole("list", { name: "Understood as" });
	const items = within(list).getAllByRole("listitem");
	expect(items.map((item) => item.textContent)).toEqual([
		"Every month on the 1st",
		"09:00",
		"Priority 1",
	]);
	expect(items[2]?.getAttribute("data-priority")).toBe("1");
	expect(items[2]?.style.backgroundColor).toBe("rgb(252, 235, 238)");
	expect(items[2]?.style.color).toBe("rgb(140, 20, 39)");
	expect(screen.getByText("UNDERSTOOD AS")).toBeTruthy();
});

test("REQ-010 AC-34 without quick-add no highlights, chips or time field", () => {
	const { container } = renderView(fromFixture(plainFixture));
	const mirror = mirrorOf(container);
	expect(mirror.querySelectorAll("span[data-kind]").length).toBe(0);
	expect(mirror.textContent).toBe(sampleText);
	expect(screen.queryByRole("list", { name: "Understood as" })).toBeNull();
	expect(screen.queryByRole("list")).toBeNull();
	expect(screen.queryByText("UNDERSTOOD AS")).toBeNull();
	expect(screen.queryByLabelText("Time")).toBeNull();
	expect(textbox()).toBeTruthy();
	expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
	expect(screen.getByRole("button", { name: "Add task" })).toBeTruthy();
	fireEvent.click(toggle("Set date"));
	expect(screen.queryByLabelText("Time")).toBeNull();
	expect(screen.getByRole("radio", { name: "Tomorrow" })).toBeTruthy();
	fireEvent.click(toggle("Set priority"));
	expect(screen.getByRole("radio", { name: "P1" })).toBeTruthy();
});

test("REQ-005 AC-24 toggles open and close the pickers", () => {
	const onSubmit = vi.fn();
	const onCancel = vi.fn();
	render(
		<Harness
			onRecord={vi.fn()}
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			showTime={true}
			today={sampleToday}
			onSubmit={onSubmit}
			onCancel={onCancel}
		/>,
	);
	const date = toggle("Set date");
	const priority = toggle("Set priority");
	for (const button of [date, priority]) {
		expect(button.getAttribute("aria-expanded")).toBe("false");
		expect(button.hasAttribute("aria-controls")).toBe(false);
	}
	expect(screen.queryByRole("group", { name: "Due date" })).toBeNull();
	expect(screen.queryByRole("group", { name: "Priority" })).toBeNull();

	fireEvent.click(date);
	expect(date.getAttribute("aria-expanded")).toBe("true");
	const dateId = date.getAttribute("aria-controls");
	if (dateId === null) throw new Error("no aria-controls");
	const datePanel = document.getElementById(dateId);
	if (datePanel === null) throw new Error("no date panel");
	expect(
		within(datePanel).getByRole("radio", { name: "Tomorrow" }),
	).toBeTruthy();
	expect(
		datePanel.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING,
	).not.toBe(0);
	expect(document.activeElement).toBe(
		screen.getByRole("radio", { name: "Today" }),
	);
	expect(screen.queryByRole("group", { name: "Priority" })).toBeNull();

	fireEvent.click(priority);
	expect(date.getAttribute("aria-expanded")).toBe("false");
	expect(date.hasAttribute("aria-controls")).toBe(false);
	expect(priority.getAttribute("aria-expanded")).toBe("true");
	const priorityId = priority.getAttribute("aria-controls");
	if (priorityId === null) throw new Error("no aria-controls");
	const priorityPanel = document.getElementById(priorityId);
	if (priorityPanel === null) throw new Error("no priority panel");
	expect(
		within(priorityPanel).getByRole("group", { name: "Priority" }),
	).toBeTruthy();
	expect(document.activeElement).toBe(
		screen.getByRole("radio", { name: "P1" }),
	);
	expect(screen.queryByRole("group", { name: "Due date" })).toBeNull();

	fireEvent.click(priority);
	expect(date.getAttribute("aria-expanded")).toBe("false");
	expect(priority.getAttribute("aria-expanded")).toBe("false");
	expect(screen.queryByRole("group", { name: "Due date" })).toBeNull();
	expect(screen.queryByRole("group", { name: "Priority" })).toBeNull();

	fireEvent.click(date);
	fireEvent.click(date);
	expect(date.getAttribute("aria-expanded")).toBe("false");
	expect(date.hasAttribute("aria-controls")).toBe(false);
	expect(screen.queryByRole("group", { name: "Due date" })).toBeNull();

	fireEvent.click(date);
	fireEvent.click(screen.getByRole("radio", { name: "This weekend" }));
	fireEvent.click(date);
	fireEvent.click(date);
	expect(document.activeElement).toBe(
		screen.getByRole("radio", { name: "This weekend" }),
	);
	fireEvent.click(date);

	fireEvent.click(priority);
	fireEvent.click(screen.getByRole("radio", { name: "P4" }));
	fireEvent.click(priority);
	expect(priority.hasAttribute("aria-controls")).toBe(false);
	fireEvent.click(priority);
	expect(document.activeElement).toBe(
		screen.getByRole("radio", { name: "P4" }),
	);
	expect(onSubmit).not.toHaveBeenCalled();
	expect(onCancel).not.toHaveBeenCalled();
});

test("REQ-005 AC-24 Tomorrow + 09:00 + P2 set manual values", () => {
	const records: ManualFields[] = [];
	render(
		<Harness
			onRecord={(value) => records.push(value)}
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			showTime={true}
			today="2026-11-22"
			onSubmit={vi.fn()}
			onCancel={vi.fn()}
		/>,
	);
	fireEvent.click(toggle("Set date"));
	expect(screen.getByRole("status").textContent).toBe("No date");
	expect((screen.getByLabelText("Time") as HTMLInputElement).disabled).toBe(
		true,
	);
	fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
	fireEvent.change(screen.getByLabelText("Time"), {
		target: { value: "09:00" },
	});
	fireEvent.click(toggle("Set priority"));
	fireEvent.click(screen.getByRole("radio", { name: "P2" }));
	expect(records[records.length - 1]).toStrictEqual({
		dueDate: "2026-11-23",
		dueTime: "09:00",
		priority: 2,
	});
	expect(
		(screen.getByRole("radio", { name: "P2" }) as HTMLInputElement).checked,
	).toBe(true);
	fireEvent.click(toggle("Set date"));
	expect(
		(screen.getByRole("radio", { name: "Tomorrow" }) as HTMLInputElement)
			.checked,
	).toBe(true);
	expect((screen.getByLabelText("Time") as HTMLInputElement).value).toBe(
		"09:00",
	);
	expect(screen.getByRole("status").textContent).toBe("Due Tomorrow");
});

test("REQ-005 AC-24 the pickers show the parsed values", () => {
	const records: ManualFields[] = [];
	render(
		<Harness
			onRecord={(value) => records.push(value)}
			{...fromFixture(m6Fixture)}
			today={sampleToday}
			parsed={{ dueDate: "2026-12-01", dueTime: "09:00", priority: 3 }}
			onSubmit={vi.fn()}
			onCancel={vi.fn()}
		/>,
	);
	fireEvent.click(toggle("Set date"));
	for (const name of [
		"Today",
		"Tomorrow",
		"This weekend",
		"Next week",
		"No date",
	]) {
		expect(
			(screen.getByRole("radio", { name }) as HTMLInputElement).checked,
		).toBe(false);
	}
	expect(screen.getByRole("status").textContent).toBe("Due Tue 1 Dec");
	const time = screen.getByLabelText("Time") as HTMLInputElement;
	expect(time.disabled).toBe(false);
	expect(time.value).toBe("09:00");
	fireEvent.click(toggle("Set priority"));
	const p3 = screen.getByRole("radio", { name: "P3" }) as HTMLInputElement;
	expect(p3.checked).toBe(true);
	expect(
		(screen.getByRole("radio", { name: "P1" }) as HTMLInputElement).checked,
	).toBe(false);
	expect(document.activeElement).toBe(p3);
	fireEvent.click(screen.getByRole("radio", { name: "P2" }));
	expect(records).toStrictEqual([{ priority: 2 }]);
	expect(
		(screen.getByRole("radio", { name: "P2" }) as HTMLInputElement).checked,
	).toBe(true);
	expect(p3.checked).toBe(false);
});

const PICKER_LABELS: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
		openTasks: 6,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a2",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
];

function pickerOf(over: Partial<LabelPickerProps> = {}): LabelPickerProps {
	return {
		labels: PICKER_LABELS,
		selected: [],
		pending: false,
		onToggle: vi.fn(),
		onCreate: vi.fn(),
		onDone: vi.fn(),
		...over,
	};
}

/** The picker's ticks write to the manual fields, as the hook's do. */
function LabelsHarness({
	onRecord,
	onDone,
	...props
}: Omit<
	QuickAddViewProps,
	| "manual"
	| "onManualChange"
	| "onTextChange"
	| "hintText"
	| "pending"
	| "labels"
> & {
	onRecord(manual: ManualFields): void;
	onDone(): void;
}): React.JSX.Element {
	const [manual, setManual] = useState<ManualFields>({});
	const change = (next: ManualFields) => {
		onRecord(next);
		setManual(next);
	};
	return (
		<QuickAddView
			{...props}
			manual={manual}
			onManualChange={change}
			onTextChange={vi.fn()}
			hintText="hint"
			pending={false}
			labels={{
				known: sampleKnownLabels,
				picker: pickerOf({
					selected: manual.labels ?? [],
					onDone,
					onToggle: (name) => {
						const current = manual.labels ?? [];
						change({
							...manual,
							labels: current.includes(name)
								? current.filter((item) => item !== name)
								: [...current, name],
						});
					},
				}),
			}}
		/>
	);
}

test("REQ-005 AC-22 @money paints green when money exists", () => {
	const { container } = renderView({
		...fromFixture(labelsFixture),
		labels: { known: sampleKnownLabels, picker: pickerOf() },
	});
	const mirror = mirrorOf(container);
	const spans = Array.from(
		mirror.querySelectorAll<HTMLElement>('[data-kind="label"]'),
	);
	expect(spans.map((span) => span.textContent)).toEqual(["@money"]);
	expect(spans[0]?.getAttribute("data-color")).toBe("green");
	expect(spans[0]?.style.backgroundColor).toBe("rgb(238, 246, 241)");
	expect(spans[0]?.style.color).toBe("rgb(27, 105, 67)");

	const chip = within(
		screen.getByRole("list", { name: "Understood as" }),
	).getByText("@money");
	expect(chip.tagName).toBe("LI");
	expect(chip.getAttribute("data-kind")).toBe("label");
	expect(chip.getAttribute("data-color")).toBe("green");
	expect(chip.style.backgroundColor).toBe("rgb(238, 246, 241)");
	expect(chip.style.color).toBe("rgb(27, 105, 67)");
});

test("REQ-005 AC-22 a typed unknown label takes the next hue and a picked one the hue after it", () => {
	renderView({
		text: "x @zeta",
		segments: [
			{ text: "x ", kind: null },
			{ text: "@zeta", kind: "label" },
		],
		chips: [
			{ kind: "label", text: "@zeta" },
			{ kind: "label", text: "@alpha" },
		],
		labels: { known: sampleKnownLabels, picker: pickerOf() },
	});
	const spans = Array.from(
		document.querySelectorAll<HTMLElement>(
			'[data-part="mirror"] [data-kind="label"]',
		),
	);
	expect(spans.map((span) => span.textContent)).toEqual(["@zeta"]);
	expect(spans[0]?.getAttribute("data-color")).toBe("blue");
	expect(spans[0]?.style.backgroundColor).toBe("rgb(234, 241, 251)");
	const list = within(screen.getByRole("list", { name: "Understood as" }));
	const zeta = list.getByText("@zeta");
	expect(zeta.getAttribute("data-color")).toBe("blue");
	expect(zeta.style.backgroundColor).toBe("rgb(234, 241, 251)");
	const alpha = list.getByText("@alpha");
	expect(alpha.getAttribute("data-color")).toBe("amber");
	expect(alpha.style.backgroundColor).toBe("rgb(251, 243, 226)");
});

test("REQ-005 AC-24 Set labels opens the label picker and a picked label reaches the manual fields", () => {
	const records: ManualFields[] = [];
	const onDone = vi.fn();
	render(
		<LabelsHarness
			onRecord={(value) => records.push(value)}
			onDone={onDone}
			{...fromFixture(m6Fixture)}
			today={sampleToday}
			onSubmit={vi.fn()}
			onCancel={vi.fn()}
		/>,
	);
	const button = toggle("Set labels");
	expect(button.getAttribute("aria-expanded")).toBe("false");
	expect(
		screen.queryByRole("searchbox", { name: "Find or create a label" }),
	).toBeNull();
	fireEvent.click(button);
	expect(button.getAttribute("aria-expanded")).toBe("true");
	expect(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("checkbox", { name: /^@calls/ }));
	expect(records).toStrictEqual([{ labels: ["calls"] }]);
	expect(
		(screen.getByRole("checkbox", { name: /^@calls/ }) as HTMLInputElement)
			.checked,
	).toBe(true);
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(button.getAttribute("aria-expanded")).toBe("false");
	expect(
		screen.queryByRole("searchbox", { name: "Find or create a label" }),
	).toBeNull();
});

test("REQ-005 AC-24 calendar day and Repeat every day reach the manual fields", () => {
	const records: ManualFields[] = [];
	render(
		<Harness
			onRecord={(value) => records.push(value)}
			text="Buy milk"
			segments={[{ text: "Buy milk", kind: null }]}
			chips={[]}
			showTime={true}
			today="2026-11-22"
			calendar={{ month: "2026-11", onMonthChange: vi.fn() }}
			repeat={{ rule: null }}
			onSubmit={vi.fn()}
			onCancel={vi.fn()}
		/>,
	);
	fireEvent.click(toggle("Set date"));
	expect(screen.getByRole("button", { name: "Next month" })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Mon 23 Nov 2026" }));
	expect(records[records.length - 1]).toStrictEqual({ dueDate: "2026-11-23" });
	const repeat = screen.getByRole("button", { name: /^Repeat/ });
	expect(repeat.textContent).toContain("Never");
	fireEvent.click(repeat);
	fireEvent.click(screen.getByRole("radio", { name: "Every day" }));
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	expect(records[records.length - 1]).toStrictEqual({
		dueDate: "2026-11-23",
		recurrence: "FREQ=DAILY",
	});
	expect(screen.getByRole("group", { name: "Due date" })).toBeTruthy();
});

test("REQ-005 AC-24 No date clears date, time and repeat but keeps the manual labels", () => {
	const records: ManualFields[] = [];
	render(
		<LabelsHarness
			onRecord={(value) => records.push(value)}
			onDone={vi.fn()}
			{...fromFixture(m6Fixture)}
			today="2026-11-22"
			calendar={{ month: "2026-11", onMonthChange: vi.fn() }}
			repeat={{ rule: null }}
			onSubmit={vi.fn()}
			onCancel={vi.fn()}
		/>,
	);
	fireEvent.click(toggle("Set labels"));
	fireEvent.click(screen.getByRole("checkbox", { name: /^@calls/ }));
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	fireEvent.click(toggle("Set date"));
	fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
	expect(records[records.length - 1]).toStrictEqual({
		dueDate: "2026-11-23",
		labels: ["calls"],
	});
	fireEvent.change(screen.getByLabelText("Time"), {
		target: { value: "09:00" },
	});
	fireEvent.click(screen.getByRole("button", { name: /^Repeat/ }));
	fireEvent.click(screen.getByRole("radio", { name: "Every day" }));
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	expect(records[records.length - 1]).toStrictEqual({
		dueDate: "2026-11-23",
		dueTime: "09:00",
		recurrence: "FREQ=DAILY",
		labels: ["calls"],
	});
	fireEvent.click(screen.getByRole("radio", { name: "No date" }));
	expect(records[records.length - 1]).toStrictEqual({
		dueDate: "none",
		labels: ["calls"],
	});
});

test("REQ-010 AC-34 without task-detail: no @label highlight, chip colour, Set labels, calendar or Repeat link", () => {
	const { container } = renderView(fromFixture(labelsFixture));
	expect(screen.queryByRole("button", { name: "Set labels" })).toBeNull();
	expect(mirrorOf(container).querySelector('[data-kind="label"]')).toBeNull();
	expect(
		screen
			.getByRole("list", { name: "Understood as" })
			.querySelector('li[data-kind="label"]')
			?.hasAttribute("data-color"),
	).toBe(false);
	fireEvent.click(toggle("Set date"));
	expect(screen.queryByRole("button", { name: "Next month" })).toBeNull();
	expect(screen.queryByRole("button", { name: /^Repeat/ })).toBeNull();
	cleanup();

	const withDetail = renderView({
		...fromFixture(labelsFixture),
		labels: { known: sampleKnownLabels, picker: pickerOf() },
		calendar: { month: "2026-11", onMonthChange: vi.fn() },
		repeat: { rule: null },
	});
	expect(screen.getByRole("button", { name: "Set labels" })).toBeTruthy();
	expect(
		mirrorOf(withDetail.container).querySelector('[data-kind="label"]'),
	).not.toBeNull();
	fireEvent.click(toggle("Set date"));
	expect(screen.getByRole("button", { name: "Next month" })).toBeTruthy();
	expect(screen.getByRole("button", { name: /^Repeat/ })).toBeTruthy();
});

test("Escape cancels", () => {
	const { onCancel, onSubmit } = renderView();
	fireEvent.keyDown(textbox(), { key: "Escape" });
	expect(onCancel).toHaveBeenCalledTimes(1);
	expect(onSubmit).not.toHaveBeenCalled();
});

test("Cancel cancels", () => {
	const { onCancel, onSubmit } = renderView();
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(onCancel).toHaveBeenCalledTimes(1);
	expect(onSubmit).not.toHaveBeenCalled();
});

test("an empty title disables Add task", () => {
	const empty = renderView({
		text: "   ",
		segments: [{ text: "   ", kind: null }],
	});
	const emptyButton = screen.getByRole("button", {
		name: "Add task",
	}) as HTMLButtonElement;
	expect(emptyButton.disabled).toBe(true);
	expect(fireEvent.keyDown(textbox(), { key: "Enter" })).toBe(false);
	expect(empty.onSubmit).not.toHaveBeenCalled();
	expect(empty.onTextChange).not.toHaveBeenCalled();
	cleanup();

	const pending = renderView({ pending: true });
	expect(
		(screen.getByRole("button", { name: "Add task" }) as HTMLButtonElement)
			.disabled,
	).toBe(true);
	expect(fireEvent.keyDown(textbox(), { key: "Enter" })).toBe(false);
	expect(pending.onSubmit).not.toHaveBeenCalled();
	expect(pending.onTextChange).not.toHaveBeenCalled();
	cleanup();

	const stale = renderView({
		text: "Buy milk now",
		segments: [{ text: "Buy milk", kind: null }],
	});
	expect(
		(screen.getByRole("button", { name: "Add task" }) as HTMLButtonElement)
			.disabled,
	).toBe(false);
	fireEvent.keyDown(textbox(), { key: "Enter" });
	expect(stale.onSubmit).toHaveBeenCalledTimes(1);
	cleanup();

	const ready = renderView();
	const addButton = screen.getByRole("button", {
		name: "Add task",
	}) as HTMLButtonElement;
	expect(addButton.disabled).toBe(false);
	fireEvent.click(addButton);
	expect(ready.onSubmit).toHaveBeenCalledTimes(1);
	fireEvent.keyDown(textbox(), { key: "Enter" });
	expect(ready.onSubmit).toHaveBeenCalledTimes(2);
});

test("typing reports the text", () => {
	const { onTextChange } = renderView();
	fireEvent.change(textbox(), { target: { value: "Buy milk now" } });
	expect(onTextChange).toHaveBeenCalledWith("Buy milk now");
});

test("the hint, the shortcut badge and an error show as given", () => {
	renderView({
		shortcutBadge: "Ctrl or Cmd + Shift + A",
		error: "Could not add the task.",
	});
	expect(
		screen.getByText("Type it the way you say it: dates, p1 to p4."),
	).toBeTruthy();
	expect(screen.getByText("Ctrl or Cmd + Shift + A")).toBeTruthy();
	expect(screen.getByRole("alert").textContent).toBe("Could not add the task.");
	expect(textbox().getAttribute("aria-invalid")).toBe("true");
	cleanup();

	renderView();
	expect(screen.queryByText("Ctrl or Cmd + Shift + A")).toBeNull();
	expect(screen.queryByRole("alert")).toBeNull();
});
