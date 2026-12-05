import {
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import type { TaskView } from "@waw/api-contract/today";
import { DeleteTaskConfirm } from "./DeleteTaskConfirm";
import {
	TaskDetailScreen,
	type TaskDetailScreenProps,
} from "./TaskDetailScreen";
import {
	DETAIL_TODAY,
	detailWith,
	payRentDetail,
} from "./task-detail-fixtures";

const B1 = "00000000-0000-4000-8000-0000000000b1";
const B2 = "00000000-0000-4000-8000-0000000000b2";

async function renderScreen(over: Partial<TaskDetailScreenProps> = {}) {
	const callbacks = {
		onClose: jest.fn(),
		onTitleSave: jest.fn(),
		onDescriptionSave: jest.fn(),
		onToggleCompleted: jest.fn(),
		onOpenDue: jest.fn(),
		onOpenPriority: jest.fn(),
		onOpenLabels: jest.fn(),
		onAddSubtask: jest.fn(),
		onSubtaskToggle: jest.fn(),
		onSubtaskRename: jest.fn(),
		onSubtaskDelete: jest.fn(),
		onDelete: jest.fn(),
	};
	const element = (extra: Partial<TaskDetailScreenProps>) => (
		<TaskDetailScreen
			detail={payRentDetail}
			today={DETAIL_TODAY}
			next={null}
			{...callbacks}
			{...over}
			{...extra}
		/>
	);
	const { rerender } = await render(element({}));
	return {
		...callbacks,
		rerender: (extra: Partial<TaskDetailScreenProps>) =>
			rerender(element(extra)),
	};
}

// True when both nodes are in the tree and `a` comes before `b`.
function order(a: unknown, b: unknown) {
	const nodes = screen.container.queryAll(() => true);
	const first = nodes.indexOf(a as never);
	const second = nodes.indexOf(b as never);
	return first >= 0 && second >= 0 && first < second;
}

function button(name: string) {
	return screen.getByRole("button", { name });
}

describe("TaskDetailScreen", () => {
	it("REQ-002 AC-08 header SUBTASKS · 1 OF 3", async () => {
		const { rerender } = await renderScreen();

		expect(
			screen.getByRole("header", { name: "SUBTASKS · 1 OF 3" }),
		).toBeOnTheScreen();
		for (const title of [
			"Check the amount",
			"Make the transfer",
			"Save the confirmation",
		]) {
			expect(screen.getByRole("checkbox", { name: title })).toBeOnTheScreen();
			expect(button(title)).toBeOnTheScreen();
			expect(button(`Delete subtask “${title}”`)).toBeOnTheScreen();
		}
		expect(
			screen.getByRole("checkbox", { name: "Check the amount" }),
		).toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "Make the transfer" }),
		).not.toBeChecked();

		await rerender({
			detail: detailWith({ subtaskItems: [], subtasks: { done: 0, total: 0 } }),
		});

		expect(screen.getByRole("header", { name: "SUBTASKS" })).toBeOnTheScreen();
	});

	it("REQ-002 AC-10 Priority 1 in P1 ink", async () => {
		await renderScreen();

		expect(screen.getByText("Priority 1")).toHaveStyle({ color: "#B01A31" });
	});

	it("Priority 4 shows as text", async () => {
		await renderScreen({ detail: detailWith({ priority: 4 }) });

		expect(screen.getByText("Priority 4")).toBeOnTheScreen();
	});

	it("title Return saves, accessibility escape reverts, empty shows Title can't be empty.", async () => {
		const { onTitleSave, onClose } = await renderScreen();

		await fireEvent.press(button("Pay rent"));
		expect(screen.getByLabelText("Title")).toHaveDisplayValue("Pay rent");
		expect(screen.getByLabelText("Title")).toHaveProp(
			"submitBehavior",
			"submit",
		);
		await fireEvent.changeText(screen.getByLabelText("Title"), "Pay the rent");
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		expect(onTitleSave).toHaveBeenCalledTimes(1);
		expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");
		expect(screen.queryByLabelText("Title")).toBeNull();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "X");
		await fireEvent(screen.getByLabelText("Title"), "accessibilityEscape");
		expect(onTitleSave).toHaveBeenCalledTimes(1);
		expect(screen.queryByLabelText("Title")).toBeNull();
		expect(screen.getByRole("header", { name: "Pay rent" })).toBeOnTheScreen();
		expect(onClose).not.toHaveBeenCalled();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "   ");
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		expect(onTitleSave).toHaveBeenCalledTimes(1);
		expect(screen.getByLabelText("Title")).toHaveDisplayValue("   ");
		expect(screen.getByText("Title can't be empty.")).toBeOnTheScreen();

		await fireEvent(screen.getByLabelText("Title"), "accessibilityEscape");
		expect(screen.queryByLabelText("Title")).toBeNull();
		expect(screen.queryByText("Title can't be empty.")).toBeNull();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "Pay rent now");
		await fireEvent(screen.getByLabelText("Title"), "blur");
		expect(onTitleSave).toHaveBeenCalledTimes(2);
		expect(onTitleSave).toHaveBeenLastCalledWith("Pay rent now");
	});

	it("an invalid title keeps the input open with its error, on Return and on blur", async () => {
		const { onTitleSave } = await renderScreen();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "   ");
		await fireEvent(screen.getByLabelText("Title"), "blur");
		expect(onTitleSave).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Title")).toBeOnTheScreen();
		expect(screen.getByText("Title can't be empty.")).toBeOnTheScreen();

		const long = "a".repeat(501);
		await fireEvent.changeText(screen.getByLabelText("Title"), long);
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		expect(onTitleSave).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Title")).toHaveDisplayValue(long);
		expect(
			screen.getByText("The title is too long. Use at most 500 characters."),
		).toBeOnTheScreen();

		await fireEvent(screen.getByLabelText("Title"), "accessibilityEscape");
		expect(screen.queryByLabelText("Title")).toBeNull();
		expect(
			screen.queryByText("The title is too long. Use at most 500 characters."),
		).toBeNull();
		expect(screen.queryByText("Title can't be empty.")).toBeNull();
		expect(screen.getByRole("header", { name: "Pay rent" })).toBeOnTheScreen();
	});

	it("a title of exactly 500 characters saves", async () => {
		const { onTitleSave } = await renderScreen();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "a".repeat(500));
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");

		expect(onTitleSave).toHaveBeenCalledTimes(1);
		expect(onTitleSave).toHaveBeenLastCalledWith("a".repeat(500));
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	it("description shows Add a description when null; Return is a newline; blur saves", async () => {
		const { onDescriptionSave } = await renderScreen({
			detail: detailWith({ description: null }),
		});

		await fireEvent.press(button("Add a description"));
		expect(screen.getByLabelText("Description")).toHaveProp("multiline", true);
		await fireEvent.changeText(
			screen.getByLabelText("Description"),
			"Line one\nLine two",
		);
		expect(onDescriptionSave).not.toHaveBeenCalled();

		await fireEvent(screen.getByLabelText("Description"), "blur");

		expect(onDescriptionSave).toHaveBeenCalledTimes(1);
		expect(onDescriptionSave).toHaveBeenLastCalledWith("Line one\nLine two");
	});

	it("description blur on an emptied description saves null", async () => {
		const { onDescriptionSave } = await renderScreen();

		await fireEvent.press(
			button("Transfer to the landlord's account and keep the confirmation."),
		);
		await fireEvent.changeText(screen.getByLabelText("Description"), "");
		await fireEvent(screen.getByLabelText("Description"), "blur");

		expect(onDescriptionSave).toHaveBeenCalledTimes(1);
		expect(onDescriptionSave).toHaveBeenLastCalledWith(null);
	});

	it("a description over 10,000 characters shows its error and stays open", async () => {
		const { onDescriptionSave } = await renderScreen();

		await fireEvent.press(
			button("Transfer to the landlord's account and keep the confirmation."),
		);
		await fireEvent.changeText(
			screen.getByLabelText("Description"),
			"d".repeat(10001),
		);
		await fireEvent(screen.getByLabelText("Description"), "blur");

		expect(
			screen.getByText(
				"The description is too long. Use at most 10,000 characters.",
			),
		).toBeOnTheScreen();
		expect(onDescriptionSave).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Description")).toBeOnTheScreen();
	});

	it("a description of exactly 10,000 characters saves", async () => {
		const { onDescriptionSave } = await renderScreen();

		await fireEvent.press(
			button("Transfer to the landlord's account and keep the confirmation."),
		);
		await fireEvent.changeText(
			screen.getByLabelText("Description"),
			"d".repeat(10000),
		);
		await fireEvent(screen.getByLabelText("Description"), "blur");

		expect(onDescriptionSave).toHaveBeenCalledTimes(1);
		expect(onDescriptionSave).toHaveBeenLastCalledWith("d".repeat(10000));
		expect(screen.queryByLabelText("Description")).toBeNull();
	});

	it("a description with a control character shows its error and stays open", async () => {
		const { onDescriptionSave } = await renderScreen();

		await fireEvent.press(
			button("Transfer to the landlord's account and keep the confirmation."),
		);
		await fireEvent.changeText(
			screen.getByLabelText("Description"),
			"Line one\u0007",
		);
		await fireEvent(screen.getByLabelText("Description"), "blur");

		expect(
			screen.getByText("The description has characters that cannot be saved."),
		).toBeOnTheScreen();
		expect(onDescriptionSave).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Description")).toBeOnTheScreen();
	});

	it("More actions → Delete task → 'Delete “Pay rent”?' with 'Its 3 subtasks are deleted with it.' → Delete calls onDelete; Cancel does not", async () => {
		const { onDelete } = await renderScreen();
		expect(button("More actions")).toBeCollapsed();

		await fireEvent.press(button("More actions"));
		expect(button("More actions")).toBeExpanded();
		await fireEvent.press(
			screen.getByRole("menuitem", { name: "Delete task" }),
		);

		expect(
			screen.getByRole("header", { name: "Delete “Pay rent”?" }),
		).toBeOnTheScreen();
		expect(
			within(screen.getByTestId("sheet-surface")).getByText(
				"Its 3 subtasks are deleted with it.",
			),
		).toBeOnTheScreen();

		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Cancel",
			}),
		);
		expect(onDelete).not.toHaveBeenCalled();
		expect(
			screen.queryByRole("header", { name: "Delete “Pay rent”?" }),
		).toBeNull();
		expect(screen.queryByRole("menuitem")).toBeNull();

		await fireEvent.press(button("More actions"));
		await fireEvent.press(
			screen.getByRole("menuitem", { name: "Delete task" }),
		);
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Delete",
			}),
		);
		expect(onDelete).toHaveBeenCalledTimes(1);
		expect(
			screen.queryByRole("header", { name: "Delete “Pay rent”?" }),
		).toBeNull();
	});

	it("REQ-002 AC-12 the breadcrumb shows 'Home / Bills' with the red marker, 'Inbox' without one, and opens Move", async () => {
		const onPress = jest.fn();
		const { rerender } = await renderScreen({
			breadcrumb: { text: "Home / Bills", color: "red", onPress },
		});

		expect(button("Home / Bills")).toBeOnTheScreen();
		expect(
			within(button("Home / Bills")).getByTestId("marker-red", {
				includeHiddenElements: true,
			}),
		).toBeTruthy();
		expect(order(button("Back"), button("Home / Bills"))).toBe(true);
		expect(order(button("Home / Bills"), button("More actions"))).toBe(true);

		await fireEvent.press(button("Home / Bills"));
		expect(onPress).toHaveBeenCalledTimes(1);

		await rerender({ breadcrumb: { text: "Inbox", color: null, onPress } });

		expect(button("Inbox")).toBeOnTheScreen();
		expect(
			within(button("Inbox")).queryByTestId(/^marker-/, {
				includeHiddenElements: true,
			}),
		).toBeNull();
		expect(screen.queryByRole("button", { name: "Home / Bills" })).toBeNull();
	});

	it("REQ-002 AC-12 the Move item comes before Delete task in the … menu and calls the breadcrumb's onPress", async () => {
		const onPress = jest.fn();
		await renderScreen({
			breadcrumb: { text: "Home / Bills", color: "red", onPress },
		});

		await fireEvent.press(button("More actions"));

		expect(
			screen
				.getAllByRole("menuitem")
				.map((item) => item.props.accessibilityLabel),
		).toEqual(["Move", "Delete task"]);

		await fireEvent.press(screen.getByRole("menuitem", { name: "Move" }));

		expect(onPress).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("menuitem")).toBeNull();
	});

	it("REQ-010 AC-34 without a breadcrumb the … menu has only Delete task", async () => {
		await renderScreen();

		await fireEvent.press(button("More actions"));

		expect(
			screen
				.getAllByRole("menuitem")
				.map((item) => item.props.accessibilityLabel),
		).toEqual(["Delete task"]);
		expect(screen.queryByRole("button", { name: /\/|Inbox/ })).toBeNull();
	});

	it("REQ-002 the delete confirm names 1 subtask, and none when there are none", async () => {
		const element = (subtasks: number) => (
			<DeleteTaskConfirm
				open
				title="Pay rent"
				subtasks={subtasks}
				onCancel={jest.fn()}
				onConfirm={jest.fn()}
			/>
		);
		const { rerender } = await render(element(1));

		expect(
			screen.getByText("Its 1 subtask is deleted with it."),
		).toBeOnTheScreen();

		await rerender(element(0));

		expect(screen.queryByText(/deleted with it/)).toBeNull();
		expect(
			screen.getByRole("header", { name: "Delete “Pay rent”?" }),
		).toBeOnTheScreen();
	});

	it("a subtask's delete button calls onSubtaskDelete without a confirm", async () => {
		const { onSubtaskDelete } = await renderScreen();

		await fireEvent.press(button("Delete subtask “Make the transfer”"));

		expect(onSubtaskDelete).toHaveBeenCalledTimes(1);
		expect(onSubtaskDelete).toHaveBeenLastCalledWith(B2);
		expect(screen.queryByTestId("sheet-surface")).toBeNull();
	});

	it("checking a subtask calls onSubtaskToggle", async () => {
		const { onSubtaskToggle } = await renderScreen();

		await fireEvent.press(
			screen.getByRole("checkbox", { name: "Make the transfer" }),
		);
		expect(onSubtaskToggle).toHaveBeenLastCalledWith(B2, true);

		await fireEvent.press(
			screen.getByRole("checkbox", { name: "Check the amount" }),
		);
		expect(onSubtaskToggle).toHaveBeenLastCalledWith(B1, false);
		expect(onSubtaskToggle).toHaveBeenCalledTimes(2);
	});

	it("Add subtask: Return adds and keeps the field; accessibility escape closes", async () => {
		const { onAddSubtask, onClose } = await renderScreen();

		await fireEvent.press(button("Add subtask"));
		expect(screen.getByLabelText("New subtask")).toHaveProp(
			"submitBehavior",
			"submit",
		);
		await fireEvent.changeText(
			screen.getByLabelText("New subtask"),
			"Call the bank",
		);
		await fireEvent(screen.getByLabelText("New subtask"), "submitEditing");
		expect(onAddSubtask).toHaveBeenCalledTimes(1);
		expect(onAddSubtask).toHaveBeenLastCalledWith("Call the bank");
		expect(screen.getByLabelText("New subtask")).toHaveDisplayValue("");

		await fireEvent.changeText(screen.getByLabelText("New subtask"), "  ");
		await fireEvent(screen.getByLabelText("New subtask"), "submitEditing");
		expect(onAddSubtask).toHaveBeenCalledTimes(1);

		await fireEvent.changeText(
			screen.getByLabelText("New subtask"),
			"Call the bank",
		);
		await fireEvent(screen.getByLabelText("New subtask"), "blur");
		expect(onAddSubtask).toHaveBeenCalledTimes(1);
		expect(screen.getByLabelText("New subtask")).toBeOnTheScreen();

		await fireEvent(
			screen.getByLabelText("New subtask"),
			"accessibilityEscape",
		);
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.queryByLabelText("New subtask")).toBeNull();
		expect(button("Add subtask")).toBeOnTheScreen();
	});

	it("rename: Return saves a changed title; accessibility escape and empty revert", async () => {
		const { onSubtaskRename, onClose } = await renderScreen();

		await fireEvent.press(button("Make the transfer"));
		expect(screen.getByLabelText("Subtask title")).toHaveProp(
			"submitBehavior",
			"submit",
		);
		expect(screen.getByLabelText("Subtask title")).toHaveDisplayValue(
			"Make the transfer",
		);
		await fireEvent.changeText(
			screen.getByLabelText("Subtask title"),
			"Make the bank transfer",
		);
		await fireEvent(screen.getByLabelText("Subtask title"), "submitEditing");
		expect(onSubtaskRename).toHaveBeenCalledTimes(1);
		expect(onSubtaskRename).toHaveBeenLastCalledWith(
			B2,
			"Make the bank transfer",
		);
		expect(screen.queryByLabelText("Subtask title")).toBeNull();

		await fireEvent.press(button("Make the transfer"));
		await fireEvent.changeText(screen.getByLabelText("Subtask title"), "");
		await fireEvent(screen.getByLabelText("Subtask title"), "submitEditing");
		expect(onSubtaskRename).toHaveBeenCalledTimes(1);
		expect(screen.queryByLabelText("Subtask title")).toBeNull();
		expect(button("Make the transfer")).toBeOnTheScreen();

		await fireEvent.press(button("Make the transfer"));
		await fireEvent.changeText(
			screen.getByLabelText("Subtask title"),
			"Something else",
		);
		await fireEvent(
			screen.getByLabelText("Subtask title"),
			"accessibilityEscape",
		);
		expect(onSubtaskRename).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();

		await fireEvent.press(button("Make the transfer"));
		await fireEvent(screen.getByLabelText("Subtask title"), "submitEditing");
		expect(onSubtaskRename).toHaveBeenCalledTimes(1);

		await fireEvent.press(button("Make the transfer"));
		await fireEvent.changeText(
			screen.getByLabelText("Subtask title"),
			"Pay it",
		);
		await fireEvent(screen.getByLabelText("Subtask title"), "blur");
		expect(onSubtaskRename).toHaveBeenCalledTimes(2);
		expect(onSubtaskRename).toHaveBeenLastCalledWith(B2, "Pay it");
	});

	it("REQ-003 AC-13 footer 'Repeats monthly · next on Tue 1 Dec'", async () => {
		await renderScreen();

		expect(
			screen.getByText("Repeats monthly · next on Tue 1 Dec"),
		).toBeOnTheScreen();
	});

	it("REQ-003 AC-13 a completed repeating task shows 'Next on Tue 1 Dec'", async () => {
		const next: TaskView = {
			id: "00000000-0000-4000-8000-000000000003",
			title: "Pay rent",
			priority: 1,
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			completedAt: null,
			createdAt: "2026-11-22T09:00:00.000Z",
		};
		await renderScreen({
			detail: detailWith({
				completedAt: "2026-11-22T09:00:00.000Z",
				nextDueDate: "2026-12-15",
			}),
			next,
		});

		expect(screen.getByText("Next on Tue 1 Dec")).toBeOnTheScreen();
	});

	it("REQ-003 AC-13 a completed task without a next occurrence shows no footer", async () => {
		await renderScreen({
			detail: detailWith({ completedAt: "2026-11-22T09:00:00.000Z" }),
			next: null,
		});

		expect(screen.queryByText(/^Next on/)).toBeNull();
		expect(screen.queryByText(/^Repeats/)).toBeNull();
	});

	it("no Reminder row", async () => {
		await renderScreen();

		expect(screen.queryByText(/Reminder/)).toBeNull();
	});

	it("rows open their pickers", async () => {
		const { onOpenDue, onOpenPriority, onOpenLabels } = await renderScreen();

		await fireEvent.press(button("Due Every month on the 1st, 09:00"));
		await fireEvent.press(button("Priority Priority 1"));
		await fireEvent.press(button("Labels @money"));

		expect(onOpenDue).toHaveBeenCalledTimes(1);
		expect(onOpenPriority).toHaveBeenCalledTimes(1);
		expect(onOpenLabels).toHaveBeenCalledTimes(1);
	});

	it("a task without labels shows No labels", async () => {
		await renderScreen({ detail: detailWith({ labels: [] }) });

		expect(screen.getByText("No labels")).toBeOnTheScreen();
		expect(button("Labels No labels")).toBeOnTheScreen();
	});

	it("the completed box calls onToggleCompleted(true)", async () => {
		const { onToggleCompleted } = await renderScreen();

		await fireEvent.press(screen.getByRole("checkbox", { name: "Completed" }));

		expect(onToggleCompleted).toHaveBeenCalledTimes(1);
		expect(onToggleCompleted).toHaveBeenLastCalledWith(true);
	});

	it("Back calls onClose; there is no Close panel", async () => {
		const { onClose } = await renderScreen();

		await fireEvent.press(button("Back"));

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("button", { name: "Close panel" })).toBeNull();
	});

	it("the header follows the order Back, More actions; Completed, title", async () => {
		await renderScreen();

		expect(order(button("Back"), button("More actions"))).toBe(true);
		expect(
			order(
				screen.getByRole("checkbox", { name: "Completed" }),
				screen.getByRole("header", { name: "Pay rent" }),
			),
		).toBe(true);
	});

	it("accessibility escape in the description closes only the editor, not the screen", async () => {
		const { onClose } = await renderScreen();

		await fireEvent.press(
			button("Transfer to the landlord's account and keep the confirmation."),
		);
		await fireEvent(
			screen.getByLabelText("Description"),
			"accessibilityEscape",
		);
		expect(screen.queryByLabelText("Description")).toBeNull();

		expect(onClose).not.toHaveBeenCalled();
	});

	it("pending marks the screen busy and disables nothing", async () => {
		await renderScreen({ pending: true });

		expect(screen.getByTestId("task-detail-screen")).toBeBusy();
		expect(button("Pay rent")).toBeEnabled();
		expect(button("More actions")).toBeEnabled();
		expect(screen.getByRole("checkbox", { name: "Completed" })).toBeEnabled();
		expect(button("Due Every month on the 1st, 09:00")).toBeEnabled();
		expect(button("Add subtask")).toBeEnabled();
		expect(
			screen.getByRole("checkbox", { name: "Make the transfer" }),
		).toBeEnabled();
		expect(button("Delete subtask “Make the transfer”")).toBeEnabled();
	});

	it("error shows as an alert at the top", async () => {
		const message = "Couldn't save. Check the connection and try again.";
		await renderScreen({ error: message });

		const alert = screen.getByRole("alert");
		expect(alert).toHaveTextContent(message);
		expect(order(alert, screen.getByRole("header", { name: "Pay rent" }))).toBe(
			true,
		);
	});

	it("DESIGN touch targets: every control is at least 44 pt", async () => {
		await renderScreen();

		for (const name of [
			"Back",
			"More actions",
			"Delete subtask “Make the transfer”",
		]) {
			expect(button(name)).toHaveStyle({ width: 44, height: 44 });
		}
		for (const name of [
			"Pay rent",
			"Due Every month on the 1st, 09:00",
			"Add subtask",
		]) {
			expect(button(name)).toHaveStyle({ minHeight: 44 });
		}
	});

	it("REQ-002 after a failed save, Return on the same title sends onTitleSave again; once saved it sends nothing", async () => {
		const { onTitleSave, rerender } = await renderScreen({
			detail: detailWith({ title: "Pay the rent" }),
			unsaved: { title: true, description: false },
		});

		await fireEvent.press(button("Pay the rent"));
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		expect(onTitleSave).toHaveBeenCalledTimes(1);
		expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");

		await fireEvent.press(button("Pay the rent"));
		await fireEvent(screen.getByLabelText("Title"), "blur");
		expect(onTitleSave).toHaveBeenCalledTimes(2);
		expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");

		await rerender({ unsaved: { title: false, description: false } });
		await fireEvent.press(button("Pay the rent"));
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		expect(onTitleSave).toHaveBeenCalledTimes(2);

		await fireEvent.press(button("Pay the rent"));
		await fireEvent(screen.getByLabelText("Title"), "blur");
		expect(onTitleSave).toHaveBeenCalledTimes(2);
	});

	it("REQ-002 after a failed save, blur on the same description sends it again; once saved it sends nothing", async () => {
		const text =
			"Transfer to the landlord's account and keep the confirmation.";
		const { onDescriptionSave, rerender } = await renderScreen({
			unsaved: { title: false, description: true },
		});

		await fireEvent.press(button(text));
		await fireEvent(screen.getByLabelText("Description"), "blur");
		expect(onDescriptionSave).toHaveBeenCalledTimes(1);
		expect(onDescriptionSave).toHaveBeenLastCalledWith(text);

		await rerender({ unsaved: { title: false, description: false } });
		await fireEvent.press(button(text));
		await fireEvent(screen.getByLabelText("Description"), "blur");
		expect(onDescriptionSave).toHaveBeenCalledTimes(1);

		await rerender({
			detail: detailWith({ description: null }),
			unsaved: { title: false, description: true },
		});
		await fireEvent.press(button("Add a description"));
		await fireEvent(screen.getByLabelText("Description"), "blur");
		expect(onDescriptionSave).toHaveBeenCalledTimes(2);
		expect(onDescriptionSave).toHaveBeenLastCalledWith(null);
	});
});
