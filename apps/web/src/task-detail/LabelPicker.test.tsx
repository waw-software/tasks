import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LabelPicker, type LabelPickerProps } from "./LabelPicker.tsx";
import { galleryLabels, labelsNamed } from "./task-detail-fixtures.ts";

afterEach(cleanup);

function renderPicker(over: Partial<LabelPickerProps> = {}) {
	const callbacks = {
		onToggle: vi.fn(),
		onCreate: vi.fn(),
		onDone: vi.fn(),
	};
	render(
		<LabelPicker
			labels={galleryLabels}
			selected={[]}
			pending={false}
			{...callbacks}
			{...over}
		/>,
	);
	return callbacks;
}

function search() {
	return screen.getByRole("searchbox", {
		name: "Find or create a label",
	}) as HTMLInputElement;
}

function type(value: string) {
	fireEvent.change(search(), { target: { value } });
}

function newLabel() {
	return screen.getByRole("button", { name: "New label" }) as HTMLButtonElement;
}

const withoutErrands = galleryLabels.filter((l) => l.name !== "errands");

test("New label with 'errands' calls onCreate('errands')", () => {
	const { onCreate } = renderPicker({ labels: withoutErrands });
	type("errands");
	fireEvent.click(newLabel());
	expect(onCreate).toHaveBeenCalledTimes(1);
	expect(onCreate).toHaveBeenCalledWith("errands");
});

test("Enter in the search with 'errands' calls onCreate('errands')", () => {
	const { onCreate } = renderPicker({ labels: withoutErrands });
	type("errands");
	fireEvent.keyDown(search(), { key: "Enter", code: "Enter" });
	expect(onCreate).toHaveBeenCalledTimes(1);
	expect(onCreate).toHaveBeenCalledWith("errands");
});

test("'Money' does not offer create when 'money' exists", () => {
	const { onCreate } = renderPicker();
	type("Money");
	fireEvent.click(newLabel());
	expect(onCreate).not.toHaveBeenCalled();
	expect(screen.getByRole("checkbox", { name: /@money/ })).toBeTruthy();
});

test("21st label is disabled", () => {
	const labels = labelsNamed(21);
	renderPicker({ labels, selected: labels.slice(0, 20).map((l) => l.name) });
	const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
	expect(boxes).toHaveLength(21);
	expect(boxes.slice(0, 20).every((b) => b.checked && !b.disabled)).toBe(true);
	expect(boxes[20]?.checked).toBe(false);
	expect(boxes[20]?.disabled).toBe(true);
	expect(newLabel().disabled).toBe(true);
	expect(screen.getByText("Up to 20 labels.")).toBeTruthy();
	type("fresh");
	expect(newLabel().disabled).toBe(true);
});

test("an invalid name shows the rule", () => {
	const { onCreate } = renderPicker();
	type("a b");
	expect(screen.getByRole("alert").textContent).toBe(
		"Use letters, digits, _ and - (up to 64).",
	);
	fireEvent.click(newLabel());
	expect(onCreate).not.toHaveBeenCalled();
});

test("an empty search: New label focuses the search", () => {
	const { onCreate } = renderPicker();
	fireEvent.click(newLabel());
	expect(document.activeElement).toBe(search());
	expect(onCreate).not.toHaveBeenCalled();
});

test("each row names the label and its open tasks", () => {
	renderPicker();
	expect(
		screen.getByRole("checkbox", { name: /@money.*6 tasks/ }),
	).toBeTruthy();
	expect(
		screen.getByRole("checkbox", { name: /@waiting.*2 tasks/ }),
	).toBeTruthy();
});

test("a label with one open task says 1 task", () => {
	renderPicker({ labels: labelsNamed(1) });
	expect(
		screen.getByRole("checkbox", { name: /@label1.*1 task$/ }),
	).toBeTruthy();
});

test("toggling a row calls onToggle with the name", () => {
	const { onToggle } = renderPicker();
	fireEvent.click(screen.getByRole("checkbox", { name: /@calls/ }));
	expect(onToggle).toHaveBeenCalledTimes(1);
	expect(onToggle).toHaveBeenCalledWith("calls");
});

test("a leading @ is ignored in the search", () => {
	renderPicker();
	type("@wai");
	const boxes = screen.getAllByRole("checkbox");
	expect(boxes).toHaveLength(1);
	expect(boxes[0]).toBe(screen.getByRole("checkbox", { name: /@waiting/ }));
});

test("pending disables New label", () => {
	renderPicker({ pending: true });
	expect(newLabel().disabled).toBe(true);
});

test("pending disables Done", () => {
	renderPicker({ pending: true });
	expect(
		(screen.getByRole("button", { name: "Done" }) as HTMLButtonElement)
			.disabled,
	).toBe(true);
});

test("the error prop shows as an alert", () => {
	renderPicker({ error: "Couldn't save. Check the connection and try again." });
	expect(screen.getByRole("alert").textContent).toBe(
		"Couldn't save. Check the connection and try again.",
	);
});

test("Done calls onDone", () => {
	const { onDone } = renderPicker();
	fireEvent.click(screen.getByRole("button", { name: "Done" }));
	expect(onDone).toHaveBeenCalledTimes(1);
});
