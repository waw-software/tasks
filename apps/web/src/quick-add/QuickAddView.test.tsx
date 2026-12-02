import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { QuickAddView, type QuickAddViewProps } from "./QuickAddView.tsx";
import {
	m6Fixture,
	plainFixture,
	type QuickAddFixture,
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

function fromFixture(fixture: QuickAddFixture): Partial<QuickAddViewProps> {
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
