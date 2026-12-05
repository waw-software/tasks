import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SubtaskView } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { SubtaskList } from "./SubtaskList.tsx";

afterEach(cleanup);

const CHECKED: SubtaskView = {
	id: "0194f0a0-0000-7000-8000-0000000000a1",
	title: "Check the amount",
	completedAt: "2026-11-21T09:00:00.000Z",
	createdAt: "2026-11-20T09:00:00.000Z",
};
const TRANSFER: SubtaskView = {
	id: "0194f0a0-0000-7000-8000-0000000000a2",
	title: "Make the transfer",
	completedAt: null,
	createdAt: "2026-11-20T09:01:00.000Z",
};
const CONFIRMATION: SubtaskView = {
	id: "0194f0a0-0000-7000-8000-0000000000a3",
	title: "Save the confirmation",
	completedAt: null,
	createdAt: "2026-11-20T09:02:00.000Z",
};
const ITEMS = [CHECKED, TRANSFER, CONFIRMATION];

function setup(items: SubtaskView[] = ITEMS) {
	const onAdd = vi.fn();
	const onToggle = vi.fn();
	const onRename = vi.fn();
	const onDelete = vi.fn();
	render(
		<SubtaskList
			items={items}
			headingLevel={3}
			onAdd={onAdd}
			onToggle={onToggle}
			onRename={onRename}
			onDelete={onDelete}
		/>,
	);
	return { onAdd, onToggle, onRename, onDelete };
}

test("REQ-002 AC-08 header and rows", () => {
	setup();
	expect(
		screen.getByRole("heading", { level: 3, name: "SUBTASKS · 1 OF 3" }),
	).toBeTruthy();
	for (const title of [
		"Check the amount",
		"Make the transfer",
		"Save the confirmation",
	]) {
		expect(screen.getByRole("checkbox", { name: title })).toBeTruthy();
		expect(screen.getByRole("button", { name: title })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: `Delete subtask “${title}”` }),
		).toBeTruthy();
	}
	expect(
		(
			screen.getByRole("checkbox", {
				name: "Check the amount",
			}) as HTMLInputElement
		).checked,
	).toBe(true);
	expect(
		(
			screen.getByRole("checkbox", {
				name: "Make the transfer",
			}) as HTMLInputElement
		).checked,
	).toBe(false);

	cleanup();
	setup([]);
	expect(
		screen.getByRole("heading", { level: 3, name: "SUBTASKS" }),
	).toBeTruthy();
});

test("Add subtask: Enter adds and keeps the field; Escape closes", () => {
	const { onAdd } = setup();
	fireEvent.click(screen.getByRole("button", { name: "Add subtask" }));
	const input = screen.getByRole("textbox", {
		name: "New subtask",
	}) as HTMLInputElement;

	fireEvent.change(input, { target: { value: "Call the bank" } });
	fireEvent.keyDown(input, { key: "Enter" });
	expect(onAdd).toHaveBeenCalledTimes(1);
	expect(onAdd).toHaveBeenCalledWith("Call the bank");
	const kept = screen.getByRole("textbox", {
		name: "New subtask",
	}) as HTMLInputElement;
	expect(kept.value).toBe("");

	fireEvent.change(kept, { target: { value: "  " } });
	fireEvent.keyDown(kept, { key: "Enter" });
	expect(onAdd).toHaveBeenCalledTimes(1);

	fireEvent.change(kept, { target: { value: "Call the bank" } });
	fireEvent.blur(kept);
	expect(onAdd).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("textbox", { name: "New subtask" })).toBeTruthy();

	fireEvent.keyDown(screen.getByRole("textbox", { name: "New subtask" }), {
		key: "Escape",
	});
	expect(screen.queryByRole("textbox", { name: "New subtask" })).toBeNull();
	expect(screen.getByRole("button", { name: "Add subtask" })).toBeTruthy();
});

test("a subtask's delete button calls onSubtaskDelete without a dialog", () => {
	const { onDelete } = setup();
	fireEvent.click(
		screen.getByRole("button", { name: "Delete subtask “Make the transfer”" }),
	);
	expect(onDelete).toHaveBeenCalledTimes(1);
	expect(onDelete).toHaveBeenCalledWith("0194f0a0-0000-7000-8000-0000000000a2");
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(document.querySelector("dialog[open]")).toBeNull();
});

test("checking a subtask calls onToggle", () => {
	const { onToggle } = setup();
	fireEvent.click(screen.getByRole("checkbox", { name: "Make the transfer" }));
	expect(onToggle).toHaveBeenLastCalledWith(
		"0194f0a0-0000-7000-8000-0000000000a2",
		true,
	);
	fireEvent.click(screen.getByRole("checkbox", { name: "Check the amount" }));
	expect(onToggle).toHaveBeenLastCalledWith(
		"0194f0a0-0000-7000-8000-0000000000a1",
		false,
	);
	expect(onToggle).toHaveBeenCalledTimes(2);
});

test("rename: Enter saves a changed title; Escape and empty revert", () => {
	const { onRename } = setup();
	const open = () => {
		fireEvent.click(screen.getByRole("button", { name: "Make the transfer" }));
		return screen.getByRole("textbox", { name: "Subtask title" });
	};

	let input = open();
	expect((input as HTMLInputElement).value).toBe("Make the transfer");
	fireEvent.change(input, { target: { value: "Make the bank transfer" } });
	fireEvent.keyDown(input, { key: "Enter" });
	expect(onRename).toHaveBeenCalledTimes(1);
	expect(onRename).toHaveBeenCalledWith(
		"0194f0a0-0000-7000-8000-0000000000a2",
		"Make the bank transfer",
	);

	// The props are unchanged (the parent has not renamed it): the saved title is the old one.
	input = screen.queryByRole("textbox", { name: "Subtask title" })
		? screen.getByRole("textbox", { name: "Subtask title" })
		: open();
	fireEvent.keyDown(input, { key: "Escape" });

	input = open();
	fireEvent.change(input, { target: { value: "" } });
	fireEvent.keyDown(input, { key: "Enter" });
	expect(onRename).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("textbox", { name: "Subtask title" })).toBeNull();
	expect(
		screen.getByRole("button", { name: "Make the transfer" }),
	).toBeTruthy();

	input = open();
	fireEvent.change(input, { target: { value: "Something else" } });
	fireEvent.keyDown(input, { key: "Escape" });
	expect(onRename).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("textbox", { name: "Subtask title" })).toBeNull();
	expect(
		screen.getByRole("button", { name: "Make the transfer" }),
	).toBeTruthy();

	input = open();
	fireEvent.keyDown(input, { key: "Enter" });
	expect(onRename).toHaveBeenCalledTimes(1);
});
