import { fireEvent, render, screen } from "@testing-library/react-native";
import type { LabelCountView } from "@waw/api-contract/today";
import {
	PriorityLabelsScreen,
	type PriorityLabelsScreenProps,
} from "./PriorityLabelsScreen";

const labels: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-000000000101",
		name: "money",
		color: "green",
		openTasks: 6,
	},
	{
		id: "00000000-0000-4000-8000-000000000102",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
	{
		id: "00000000-0000-4000-8000-000000000103",
		name: "waiting",
		color: "amber",
		openTasks: 2,
	},
	{
		id: "00000000-0000-4000-8000-000000000104",
		name: "errands",
		color: "violet",
		openTasks: 4,
	},
];

const withoutErrands = labels.filter((l) => l.name !== "errands");

function manyLabels(count: number): LabelCountView[] {
	return Array.from({ length: count }, (_, i) => ({
		id: `00000000-0000-4000-8000-0000000002${String(i + 1).padStart(2, "0")}`,
		name: `label${i + 1}`,
		color: "green" as const,
		openTasks: 1,
	}));
}

async function renderScreen(over: Partial<PriorityLabelsScreenProps> = {}) {
	const callbacks = {
		onPriorityChange: jest.fn(),
		onToggle: jest.fn(),
		onCreate: jest.fn(),
		onDone: jest.fn(),
		onBack: jest.fn(),
	};
	await render(
		<PriorityLabelsScreen
			priority={1}
			labels={labels}
			selected={["money"]}
			pending={false}
			{...callbacks}
			{...over}
		/>,
	);
	return callbacks;
}

async function type(value: string) {
	await fireEvent.changeText(
		screen.getByLabelText("Find or create a label"),
		value,
	);
}

function newLabel() {
	return screen.getByRole("button", { name: "New label" });
}

test("the heading is Priority and labels and Back calls onBack", async () => {
	const { onBack } = await renderScreen();
	expect(
		screen.getByRole("header", { name: "Priority and labels" }),
	).toBeOnTheScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Back" }));
	expect(onBack).toHaveBeenCalledTimes(1);
});

test("P1 is checked and the line reads P1 tasks rise to the top of Today. P4 is the default.", async () => {
	await renderScreen();
	const radios = screen.getAllByRole("radio");
	expect(radios).toHaveLength(4);
	["P1", "P2", "P3", "P4"].forEach((name, i) => {
		expect(screen.getByRole("radio", { name })).toBe(radios[i]);
	});
	expect(radios[0]).toBeChecked();
	expect(radios[1]).not.toBeChecked();
	expect(radios[2]).not.toBeChecked();
	expect(radios[3]).not.toBeChecked();
	expect(
		screen.getByText("P1 tasks rise to the top of Today. P4 is the default."),
	).toBeOnTheScreen();
});

test("pressing P2 calls onPriorityChange(2)", async () => {
	const { onPriorityChange } = await renderScreen();
	await fireEvent.press(screen.getByRole("radio", { name: "P2" }));
	expect(onPriorityChange).toHaveBeenCalledTimes(1);
	expect(onPriorityChange).toHaveBeenCalledWith(2);
});

test("each row names the label and its open tasks", async () => {
	await renderScreen();
	expect(
		screen.getByRole("checkbox", { name: "@money, 6 tasks" }),
	).toBeChecked();
	expect(
		screen.getByRole("checkbox", { name: "@waiting, 2 tasks" }),
	).not.toBeChecked();
});

test("a selection in another case shows the row checked and toggles by the label's name", async () => {
	const { onToggle } = await renderScreen({ selected: ["Money"] });
	const row = screen.getByRole("checkbox", { name: "@money, 6 tasks" });
	expect(row).toBeChecked();
	await fireEvent.press(row);
	expect(onToggle).toHaveBeenCalledTimes(1);
	expect(onToggle).toHaveBeenCalledWith("money");
});

test("a label with one open task says 1 task", async () => {
	await renderScreen({ labels: manyLabels(1), selected: [] });
	expect(
		screen.getByRole("checkbox", { name: "@label1, 1 task" }),
	).toBeOnTheScreen();
});

test("toggling a row calls onToggle with the name", async () => {
	const { onToggle } = await renderScreen();
	await fireEvent.press(screen.getByRole("checkbox", { name: /@calls/ }));
	expect(onToggle).toHaveBeenCalledTimes(1);
	expect(onToggle).toHaveBeenCalledWith("calls");
});

test("a leading @ is ignored in the search", async () => {
	await renderScreen();
	await type("@cal");
	const boxes = screen.getAllByRole("checkbox");
	expect(boxes).toHaveLength(1);
	expect(boxes[0]).toBe(screen.getByRole("checkbox", { name: /@calls/ }));
});

test("New label with 'errands' calls onCreate('errands')", async () => {
	const { onCreate } = await renderScreen({ labels: withoutErrands });
	await type("errands");
	await fireEvent.press(newLabel());
	expect(onCreate).toHaveBeenCalledTimes(1);
	expect(onCreate).toHaveBeenCalledWith("errands");
});

test("'Money' does not offer create when 'money' exists", async () => {
	const { onCreate } = await renderScreen();
	await type("Money");
	await fireEvent.press(newLabel());
	expect(onCreate).not.toHaveBeenCalled();
	expect(screen.getByRole("checkbox", { name: /@money/ })).toBeOnTheScreen();
});

test("21st label is disabled", async () => {
	const many = manyLabels(21);
	await renderScreen({
		labels: many,
		selected: many.slice(0, 20).map((l) => l.name),
	});
	const boxes = screen.getAllByRole("checkbox");
	expect(boxes).toHaveLength(21);
	boxes.slice(0, 20).forEach((box) => {
		expect(box).toBeChecked();
		expect(box).toBeEnabled();
	});
	expect(boxes[20]).not.toBeChecked();
	expect(boxes[20]).toBeDisabled();
	expect(screen.getByText("Up to 20 labels.")).toBeOnTheScreen();
	expect(screen.queryByRole("button", { name: "New label" })).toBeNull();
});

test("an invalid name shows the rule", async () => {
	const { onCreate } = await renderScreen();
	await type("a b");
	expect(
		screen.getByText("Use letters, digits, _ and - (up to 64)."),
	).toBeOnTheScreen();
	await fireEvent.press(newLabel());
	expect(onCreate).not.toHaveBeenCalled();
});

test("pending hides New label", async () => {
	await renderScreen({ pending: true });
	expect(screen.queryByRole("button", { name: "New label" })).toBeNull();
});

test("pending disables Done", async () => {
	const { onDone } = await renderScreen({ pending: true });
	const done = screen.getByRole("button", { name: "Done" });
	expect(done).toBeDisabled();
	await fireEvent.press(done);
	expect(onDone).not.toHaveBeenCalled();
});

test("the error prop shows as an alert", async () => {
	await renderScreen({
		error: "Couldn't save. Check the connection and try again.",
	});
	expect(screen.getByRole("alert")).toHaveTextContent(
		"Couldn't save. Check the connection and try again.",
	);
});

test("Done calls onDone", async () => {
	const { onDone } = await renderScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Done" }));
	expect(onDone).toHaveBeenCalledTimes(1);
});

test("no REMIND ME", async () => {
	await renderScreen();
	expect(screen.queryByText(/remind/i)).toBeNull();
});
