import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { TaskView } from "@waw/api-contract/today";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { TaskDetailView, type TaskDetailViewProps } from "./TaskDetailView.tsx";
import {
	DETAIL_TODAY,
	detailWith,
	payRentDetail,
} from "./task-detail-fixtures.ts";

// jsdom has no modal dialog methods.
beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function showModal() {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function close() {
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(cleanup);

function renderDetail(over: Partial<TaskDetailViewProps> = {}) {
	const callbacks = {
		onClose: vi.fn(),
		onTitleSave: vi.fn(),
		onDescriptionSave: vi.fn(),
		onToggleCompleted: vi.fn(),
		onOpenDue: vi.fn(),
		onOpenPriority: vi.fn(),
		onOpenLabels: vi.fn(),
		onAddSubtask: vi.fn(),
		onSubtaskToggle: vi.fn(),
		onSubtaskRename: vi.fn(),
		onSubtaskDelete: vi.fn(),
		onDelete: vi.fn(),
	};
	const element = (extra: Partial<TaskDetailViewProps>) => (
		<TaskDetailView
			detail={payRentDetail}
			today={DETAIL_TODAY}
			layout="panel"
			next={null}
			{...callbacks}
			{...over}
			{...extra}
		/>
	);
	const { rerender } = render(element({}));
	return {
		...callbacks,
		rerender: (extra: Partial<TaskDetailViewProps>) => rerender(element(extra)),
	};
}

function button(name: string) {
	return screen.getByRole("button", { name });
}

function textbox(name: string) {
	return screen.getByRole("textbox", { name }) as
		| HTMLInputElement
		| HTMLTextAreaElement;
}

function change(name: string, value: string) {
	fireEvent.change(textbox(name), { target: { value } });
}

test("REQ-002 AC-08 header SUBTASKS · 1 OF 3", () => {
	renderDetail();

	expect(
		screen.getByRole("heading", { name: "SUBTASKS · 1 OF 3" }),
	).toBeDefined();
	const done = screen.getByRole("checkbox", {
		name: "Check the amount",
	}) as HTMLInputElement;
	const open = screen.getByRole("checkbox", {
		name: "Make the transfer",
	}) as HTMLInputElement;
	expect(done.checked).toBe(true);
	expect(open.checked).toBe(false);
});

test("REQ-002 AC-10 Priority 1 in P1 ink", () => {
	renderDetail();

	expect(screen.getByText("Priority 1").style.color).toBe("rgb(176, 26, 49)");
});

test("Priority 4 shows as text", () => {
	renderDetail({ detail: detailWith({ priority: 4 }) });

	expect(screen.getByText("Priority 4")).toBeDefined();
});

test("title Enter saves, Escape reverts, empty shows Title can't be empty.", () => {
	const { onTitleSave, onClose } = renderDetail();

	fireEvent.click(button("Pay rent"));
	expect(textbox("Title").value).toBe("Pay rent");
	change("Title", "Pay the rent");
	fireEvent.keyDown(textbox("Title"), { key: "Enter" });
	expect(onTitleSave).toHaveBeenCalledTimes(1);
	expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");
	expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();

	fireEvent.click(button("Pay rent"));
	change("Title", "X");
	fireEvent.keyDown(textbox("Title"), { key: "Escape" });
	expect(onTitleSave).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
	expect(screen.getByRole("heading", { name: "Pay rent" })).toBeDefined();
	expect(onClose).not.toHaveBeenCalled();

	fireEvent.click(button("Pay rent"));
	change("Title", "   ");
	fireEvent.keyDown(textbox("Title"), { key: "Enter" });
	expect(onTitleSave).toHaveBeenCalledTimes(1);
	expect(textbox("Title").value).toBe("   ");
	expect(screen.getByText("Title can't be empty.")).toBeDefined();

	fireEvent.keyDown(textbox("Title"), { key: "Escape" });
	expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
	expect(screen.getByRole("heading", { name: "Pay rent" })).toBeDefined();
	expect(screen.queryByText("Title can't be empty.")).toBeNull();

	fireEvent.click(button("Pay rent"));
	change("Title", "Pay rent now");
	fireEvent.blur(textbox("Title"));
	expect(onTitleSave).toHaveBeenCalledTimes(2);
	expect(onTitleSave).toHaveBeenLastCalledWith("Pay rent now");
});

test("an invalid title keeps the input open with its error, on Enter and on blur", () => {
	const { onTitleSave } = renderDetail();

	fireEvent.click(button("Pay rent"));
	change("Title", "   ");
	fireEvent.blur(textbox("Title"));
	expect(onTitleSave).not.toHaveBeenCalled();
	expect(textbox("Title").value).toBe("   ");
	expect(screen.getByText("Title can't be empty.")).toBeDefined();

	const long = "a".repeat(501);
	change("Title", long);
	fireEvent.keyDown(textbox("Title"), { key: "Enter" });
	expect(onTitleSave).not.toHaveBeenCalled();
	expect(textbox("Title").value).toBe(long);
	expect(
		screen.getByText("The title is too long. Use at most 500 characters."),
	).toBeDefined();

	fireEvent.keyDown(textbox("Title"), { key: "Escape" });
	expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
	expect(screen.getByRole("heading", { name: "Pay rent" })).toBeDefined();
	expect(
		screen.queryByText("The title is too long. Use at most 500 characters."),
	).toBeNull();
	expect(screen.queryByText("Title can't be empty.")).toBeNull();
});

test("description shows Add a description when null; Shift+Enter is a newline; blur saves", () => {
	const { onDescriptionSave } = renderDetail({
		detail: detailWith({ description: null }),
	});

	fireEvent.click(button("Add a description"));
	change("Description", "Line one\nLine two");
	// fireEvent returns false when the handler prevented the default action.
	const notPrevented = fireEvent.keyDown(textbox("Description"), {
		key: "Enter",
		shiftKey: true,
	});
	expect(notPrevented).toBe(true);
	expect(onDescriptionSave).not.toHaveBeenCalled();
	expect(textbox("Description")).toBeDefined();

	fireEvent.blur(textbox("Description"));
	expect(onDescriptionSave).toHaveBeenCalledTimes(1);
	expect(onDescriptionSave).toHaveBeenLastCalledWith("Line one\nLine two");
});

test("description Enter on an emptied description saves null", () => {
	const { onDescriptionSave } = renderDetail();

	fireEvent.click(
		button("Transfer to the landlord's account and keep the confirmation."),
	);
	change("Description", "");
	const notPrevented = fireEvent.keyDown(textbox("Description"), {
		key: "Enter",
	});

	expect(notPrevented).toBe(false);
	expect(onDescriptionSave).toHaveBeenCalledTimes(1);
	expect(onDescriptionSave).toHaveBeenLastCalledWith(null);
});

test("More actions → Delete task → 'Delete “Pay rent”?' with 'Its 3 subtasks are deleted with it.' → Delete calls onDelete; Cancel does not", () => {
	const { onDelete } = renderDetail();
	const more = button("More actions");
	expect(more.getAttribute("aria-haspopup")).toBe("menu");
	expect(more.getAttribute("aria-expanded")).toBe("false");

	fireEvent.click(more);
	expect(more.getAttribute("aria-expanded")).toBe("true");
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete task" }));

	let dialog = within(
		screen.getByRole("dialog", { name: "Delete “Pay rent”?" }),
	);
	expect(dialog.getByText("Its 3 subtasks are deleted with it.")).toBeDefined();
	fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
	expect(onDelete).not.toHaveBeenCalled();
	expect(document.querySelector("dialog[open]")).toBeNull();

	fireEvent.click(button("More actions"));
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete task" }));
	dialog = within(screen.getByRole("dialog", { name: "Delete “Pay rent”?" }));
	fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
	expect(onDelete).toHaveBeenCalledTimes(1);
});

test("REQ-003 AC-13 footer 'Repeats monthly · next on Tue 1 Dec'", () => {
	renderDetail();

	expect(screen.getByText("Repeats monthly · next on Tue 1 Dec")).toBeDefined();
});

test("REQ-003 AC-13 a completed repeating task shows 'Next on Tue 1 Dec'", () => {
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
	renderDetail({
		detail: detailWith({
			completedAt: "2026-11-22T09:00:00.000Z",
			nextDueDate: "2026-12-15",
		}),
		next,
	});

	expect(screen.getByText("Next on Tue 1 Dec")).toBeDefined();
});

test("REQ-003 AC-13 a completed task without a next occurrence shows no footer", () => {
	renderDetail({
		detail: detailWith({ completedAt: "2026-11-22T09:00:00.000Z" }),
		next: null,
	});

	expect(screen.queryByText(/^Next on/)).toBeNull();
	expect(screen.queryByText(/^Repeats/)).toBeNull();
});

test("no Reminder row", () => {
	renderDetail();

	expect(screen.queryByText(/Reminder/)).toBeNull();
});

test("rows open their pickers", () => {
	const { onOpenDue, onOpenPriority, onOpenLabels } = renderDetail();

	fireEvent.click(button("Due Every month on the 1st, 09:00"));
	fireEvent.click(button("Priority Priority 1"));
	fireEvent.click(button("Labels @money"));

	expect(onOpenDue).toHaveBeenCalledTimes(1);
	expect(onOpenPriority).toHaveBeenCalledTimes(1);
	expect(onOpenLabels).toHaveBeenCalledTimes(1);
});

test("a task without labels shows No labels", () => {
	renderDetail({ detail: detailWith({ labels: [] }) });

	expect(screen.getByText("No labels")).toBeDefined();
});

test("the completed box calls onToggleCompleted(true)", () => {
	const { onToggleCompleted } = renderDetail();

	fireEvent.click(screen.getByRole("checkbox", { name: "Completed" }));

	expect(onToggleCompleted).toHaveBeenCalledTimes(1);
	expect(onToggleCompleted).toHaveBeenLastCalledWith(true);
});

test("panel ✕ and Escape close; Escape in a field does not", () => {
	const { onClose } = renderDetail();
	expect(
		screen.getByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeDefined();
	expect(screen.queryByRole("button", { name: "Back" })).toBeNull();

	fireEvent.click(button("Close panel"));
	expect(onClose).toHaveBeenCalledTimes(1);

	fireEvent.keyDown(button("More actions"), { key: "Escape" });
	expect(onClose).toHaveBeenCalledTimes(2);

	fireEvent.click(button("Pay rent"));
	fireEvent.keyDown(textbox("Title"), { key: "Escape" });
	expect(onClose).toHaveBeenCalledTimes(2);
});

test("Escape in the other editors does not close the panel", () => {
	const { onClose } = renderDetail();

	fireEvent.click(
		button("Transfer to the landlord's account and keep the confirmation."),
	);
	fireEvent.keyDown(textbox("Description"), { key: "Escape" });
	expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
	expect(onClose).not.toHaveBeenCalled();

	fireEvent.click(button("Add subtask"));
	fireEvent.keyDown(textbox("New subtask"), { key: "Escape" });
	expect(onClose).not.toHaveBeenCalled();

	fireEvent.click(button("Make the transfer"));
	fireEvent.keyDown(textbox("Subtask title"), { key: "Escape" });
	expect(onClose).not.toHaveBeenCalled();
});

test("pending sets aria-busy on the root and disables nothing", () => {
	renderDetail({ pending: true });

	expect(
		button("More actions").closest("[aria-busy]")?.getAttribute("aria-busy"),
	).toBe("true");
	expect((button("Pay rent") as HTMLButtonElement).disabled).toBe(false);
	expect((button("More actions") as HTMLButtonElement).disabled).toBe(false);
	expect(
		(screen.getByRole("checkbox", { name: "Completed" }) as HTMLInputElement)
			.disabled,
	).toBe(false);
});

test("the header follows the order Completed, title; More actions, Close panel (panel)", () => {
	renderDetail();

	expect(completedPrecedesTitle()).toBe(true);
	expect(
		button("More actions").compareDocumentPosition(button("Close panel")) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

test("the header follows the order Back, More actions; Completed, title (full)", () => {
	renderDetail({ layout: "full" });

	expect(completedPrecedesTitle()).toBe(true);
	expect(
		button("Back").compareDocumentPosition(button("More actions")) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

// True when the Completed checkbox comes before the "Pay rent" heading in document order.
function completedPrecedesTitle() {
	const box = screen.getByRole("checkbox", { name: "Completed" });
	const heading = screen.getByRole("heading", { name: "Pay rent" });
	return (
		(box.compareDocumentPosition(heading) &
			Node.DOCUMENT_POSITION_FOLLOWING) !==
		0
	);
}

test("full layout has Back and a level 1 title, and no Close panel", () => {
	const { onClose } = renderDetail({ layout: "full" });

	expect(
		screen.getByRole("heading", { level: 1, name: "Pay rent" }),
	).toBeDefined();
	expect(screen.queryByRole("button", { name: "Close panel" })).toBeNull();
	fireEvent.click(button("Back"));
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("a long description and many subtasks do not shrink the rows card", () => {
	const subtaskItems = Array.from({ length: 30 }, (_, i) => ({
		id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
		title: `Subtask ${i}`,
		completedAt: null,
		createdAt: "2026-11-01T08:01:00.000Z",
	}));
	renderDetail({
		detail: detailWith({
			description: "d".repeat(2000),
			subtaskItems,
			subtasks: { done: 0, total: 30 },
		}),
	});

	const root = button("More actions").closest("aside") as HTMLElement;
	expect(root.style.overflowY).toBe("auto");
	let card: HTMLElement = button("Due Every month on the 1st, 09:00");
	while (card.parentElement !== root) card = card.parentElement as HTMLElement;
	expect(card.style.flexShrink).toBe("0");
});

test("Escape while composing does not close the panel", () => {
	const { onClose } = renderDetail();

	fireEvent.click(
		button("Transfer to the landlord's account and keep the confirmation."),
	);
	fireEvent.keyDown(textbox("Description"), {
		key: "Escape",
		isComposing: true,
	});

	expect(onClose).not.toHaveBeenCalled();
});

test("error shows as an alert at the top", () => {
	renderDetail({
		error: "Couldn't save. Check the connection and try again.",
	});

	const alert = screen.getByRole("alert");
	expect(alert.textContent).toBe(
		"Couldn't save. Check the connection and try again.",
	);
	const heading = screen.getByRole("heading", { name: "Pay rent" });
	expect(
		alert.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
});

test("REQ-002 after a failed save, Enter on the same title sends onTitleSave again; once saved it sends nothing", () => {
	const { onTitleSave, rerender } = renderDetail({
		detail: detailWith({ title: "Pay the rent" }),
		unsaved: { title: true, description: false },
	});

	fireEvent.click(button("Pay the rent"));
	fireEvent.keyDown(textbox("Title"), { key: "Enter" });
	expect(onTitleSave).toHaveBeenCalledTimes(1);
	expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");

	fireEvent.click(button("Pay the rent"));
	fireEvent.blur(textbox("Title"));
	expect(onTitleSave).toHaveBeenCalledTimes(2);
	expect(onTitleSave).toHaveBeenLastCalledWith("Pay the rent");

	rerender({ unsaved: { title: false, description: false } });
	fireEvent.click(button("Pay the rent"));
	fireEvent.keyDown(textbox("Title"), { key: "Enter" });
	expect(onTitleSave).toHaveBeenCalledTimes(2);
	fireEvent.click(button("Pay the rent"));
	fireEvent.blur(textbox("Title"));
	expect(onTitleSave).toHaveBeenCalledTimes(2);
});

test("REQ-002 after a failed save, the same description is sent again; once saved it sends nothing", () => {
	const text = "Transfer to the landlord's account and keep the confirmation.";
	const { onDescriptionSave, rerender } = renderDetail({
		unsaved: { title: false, description: true },
	});

	fireEvent.click(button(text));
	fireEvent.keyDown(textbox("Description"), { key: "Enter" });
	expect(onDescriptionSave).toHaveBeenCalledTimes(1);
	expect(onDescriptionSave).toHaveBeenLastCalledWith(text);

	fireEvent.click(button(text));
	fireEvent.blur(textbox("Description"));
	expect(onDescriptionSave).toHaveBeenCalledTimes(2);
	expect(onDescriptionSave).toHaveBeenLastCalledWith(text);

	rerender({ unsaved: { title: false, description: false } });
	fireEvent.click(button(text));
	fireEvent.keyDown(textbox("Description"), { key: "Enter" });
	expect(onDescriptionSave).toHaveBeenCalledTimes(2);

	rerender({
		detail: detailWith({ description: null }),
		unsaved: { title: false, description: true },
	});
	fireEvent.click(button("Add a description"));
	fireEvent.blur(textbox("Description"));
	expect(onDescriptionSave).toHaveBeenCalledTimes(3);
	expect(onDescriptionSave).toHaveBeenLastCalledWith(null);
});

test("REQ-002 AC-12 the breadcrumb shows 'Home / Bills' with the red marker, 'Inbox' without one, and opens Move", () => {
	const onPress = vi.fn();
	const { rerender } = renderDetail({
		breadcrumb: { text: "Home / Bills", color: "red", onPress },
	});

	const crumb = button("Home / Bills");
	expect(
		crumb.querySelector<HTMLElement>("[data-color]")?.style.background,
	).toBe("rgb(212, 33, 61)");
	fireEvent.click(crumb);
	expect(onPress).toHaveBeenCalledTimes(1);

	fireEvent.click(button("More actions"));
	fireEvent.click(screen.getByRole("menuitem", { name: "Move" }));
	expect(onPress).toHaveBeenCalledTimes(2);

	rerender({ breadcrumb: { text: "Inbox", color: null, onPress } });
	expect(button("Inbox").querySelector("[data-color]")).toBeNull();
});

test("REQ-002 AC-12 the Move item comes before Delete task in the … menu", () => {
	renderDetail({
		breadcrumb: { text: "Inbox", color: null, onPress: vi.fn() },
	});

	fireEvent.click(button("More actions"));

	expect(
		screen.getAllByRole("menuitem").map((item) => item.textContent),
	).toEqual(["Move", "Delete task"]);
});

test("REQ-010 AC-34 without a breadcrumb the … menu has only Delete task", () => {
	renderDetail();

	fireEvent.click(button("More actions"));

	expect(
		screen.getAllByRole("menuitem").map((item) => item.textContent),
	).toEqual(["Delete task"]);
	expect(screen.queryByRole("button", { name: "Home / Bills" })).toBeNull();
});
