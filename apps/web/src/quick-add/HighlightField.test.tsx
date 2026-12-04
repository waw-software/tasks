import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HighlightSegment, LabelView } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { HighlightField, labelHues } from "./HighlightField.tsx";

afterEach(cleanup);

const SURFACE = "rgb(246, 245, 242)";
const INK = "rgb(23, 23, 23)";
const ACCENT_TINT = "rgb(252, 235, 238)";
const ACCENT_DARK = "rgb(140, 20, 39)";
const WARNING_TINT = "rgb(251, 243, 226)";
const PRIORITY_2 = "rgb(138, 90, 0)";
const BLUE_BG = "rgb(234, 241, 251)";
const PRIORITY_3 = "rgb(31, 95, 191)";
const PRIORITY_4 = "rgb(92, 92, 92)";

function renderField(
	text: string,
	segments: HighlightSegment[],
	props: Partial<Parameters<typeof HighlightField>[0]> = {},
) {
	const onTextChange = vi.fn();
	const onSubmit = vi.fn();
	const onCancel = vi.fn();
	const view = render(
		<HighlightField
			text={text}
			segments={segments}
			onTextChange={onTextChange}
			onSubmit={onSubmit}
			onCancel={onCancel}
			{...props}
		/>,
	);
	const mirror = view.container.querySelector(
		'[data-part="mirror"]',
	) as HTMLElement;
	return {
		...view,
		mirror,
		textbox: screen.getByRole("textbox", { name: "New task" }),
		onTextChange,
		onSubmit,
		onCancel,
	};
}

function painted(mirror: HTMLElement, kind: string) {
	return Array.from(
		mirror.querySelectorAll<HTMLElement>(`[data-kind="${kind}"]`),
	);
}

test("REQ-005 AC-22 the mirror paints each kind in its DESIGN style", () => {
	const text = "Call tomorrow at 9:00 p2 every week";
	const { mirror } = renderField(text, [
		{ text: "Call ", kind: null },
		{ text: "tomorrow", kind: "date" },
		{ text: " ", kind: null },
		{ text: "at 9:00", kind: "time" },
		{ text: " ", kind: null },
		{ text: "p2", kind: "priority" },
		{ text: " ", kind: null },
		{ text: "every week", kind: "recurrence" },
	]);
	const [date] = painted(mirror, "date");
	expect(date?.textContent).toBe("tomorrow");
	expect(date?.style.backgroundColor).toBe(SURFACE);
	expect(date?.style.color).toBe(INK);
	const [time] = painted(mirror, "time");
	expect(time?.textContent).toBe("at 9:00");
	expect(time?.style.backgroundColor).toBe(SURFACE);
	expect(time?.style.color).toBe(INK);
	const [recurrence] = painted(mirror, "recurrence");
	expect(recurrence?.textContent).toBe("every week");
	expect(recurrence?.style.backgroundColor).toBe(SURFACE);
	expect(recurrence?.style.color).toBe(INK);
	const [priority] = painted(mirror, "priority");
	expect(priority?.textContent).toBe("p2");
	expect(priority?.getAttribute("data-priority")).toBe("2");
	expect(priority?.style.backgroundColor).toBe(WARNING_TINT);
	expect(priority?.style.color).toBe(PRIORITY_2);
	expect(mirror.textContent).toBe(text);
});

test.each([
	["p1", "1", ACCENT_TINT, ACCENT_DARK],
	["p2", "2", WARNING_TINT, PRIORITY_2],
	["p3", "3", BLUE_BG, PRIORITY_3],
	["p4", "4", SURFACE, PRIORITY_4],
	["P1", "1", ACCENT_TINT, ACCENT_DARK],
])(
	"REQ-005 AC-22 each priority uses its ink on its tint (%s)",
	(token, number, background, colour) => {
		const { mirror } = renderField(`a ${token}`, [
			{ text: "a ", kind: null },
			{ text: token, kind: "priority" },
		]);
		expect(mirror.querySelectorAll("[data-kind]")).toHaveLength(1);
		const [span] = painted(mirror, "priority");
		expect(span?.textContent).toBe(token);
		expect(mirror.textContent).toBe(`a ${token}`);
		expect(span?.getAttribute("data-priority")).toBe(number);
		expect(span?.style.backgroundColor).toBe(background);
		expect(span?.style.color).toBe(colour);
	},
);

test("REQ-005 AC-22 segments of another text are not painted", () => {
	const segments: HighlightSegment[] = [
		{ text: "Pay rent ", kind: null },
		{ text: "every 1st", kind: "recurrence" },
	];
	const { mirror, rerender, onTextChange, onSubmit, onCancel } = renderField(
		"Pay rent every 1st",
		segments,
	);
	const recurrence = painted(mirror, "recurrence");
	expect(recurrence).toHaveLength(1);
	expect(recurrence[0]?.textContent).toBe("every 1st");
	rerender(
		<HighlightField
			text="Pay rent every 2nd"
			segments={segments}
			onTextChange={onTextChange}
			onSubmit={onSubmit}
			onCancel={onCancel}
		/>,
	);
	expect(mirror.querySelectorAll("[data-kind]")).toHaveLength(0);
	expect(mirror.textContent).toBe("Pay rent every 2nd");
});

const MONEY: LabelView = {
	id: "00000000-0000-4000-8000-0000000000a1",
	name: "money",
	color: "green",
};
const GREEN_BG = "rgb(238, 246, 241)";
const GREEN_INK = "rgb(27, 105, 67)";
const BLUE_INK = "rgb(31, 95, 191)";
const AMBER_BG = "rgb(251, 243, 226)";
const AMBER_INK = "rgb(138, 90, 0)";

function labelSegments(names: string[]): HighlightSegment[] {
	return names.flatMap((name, index) => [
		{ text: index === 0 ? "x " : " ", kind: null },
		{ text: name, kind: "label" as const },
	]);
}

function labelSpans(mirror: HTMLElement) {
	return painted(mirror, "label").map((span) => ({
		text: span.textContent,
		color: span.getAttribute("data-color"),
		background: span.style.backgroundColor,
		ink: span.style.color,
	}));
}

test("REQ-005 AC-22 @money paints green when money exists", () => {
	const text = "x #Home @money";
	const { mirror } = renderField(
		text,
		[
			{ text: "x ", kind: null },
			{ text: "#Home", kind: "project" },
			{ text: " ", kind: null },
			{ text: "@money", kind: "label" },
		],
		{ labels: [MONEY] },
	);
	expect(mirror.querySelectorAll("[data-kind]")).toHaveLength(1);
	expect(labelSpans(mirror)).toEqual([
		{
			text: "@money",
			color: "green",
			background: GREEN_BG,
			ink: GREEN_INK,
		},
	]);
	expect(painted(mirror, "project")).toHaveLength(0);
	expect(mirror.textContent).toBe(text);
});

test("REQ-005 AC-22 an unknown label paints in the next hue", () => {
	const blue = { color: "blue", background: BLUE_BG, ink: BLUE_INK };
	const amber = { color: "amber", background: AMBER_BG, ink: AMBER_INK };

	const single = renderField("x @calls", labelSegments(["@calls"]), {
		labels: [MONEY],
	});
	expect(labelSpans(single.mirror)).toEqual([{ text: "@calls", ...blue }]);
	cleanup();

	const twice = renderField(
		"x @calls @Calls @other",
		labelSegments(["@calls", "@Calls", "@other"]),
		{ labels: [MONEY] },
	);
	expect(labelSpans(twice.mirror)).toEqual([
		{ text: "@calls", ...blue },
		{ text: "@Calls", ...blue },
		{ text: "@other", ...amber },
	]);
	cleanup();

	const order = renderField(
		"x @zeta @alpha",
		labelSegments(["@zeta", "@alpha"]),
		{ labels: [MONEY] },
	);
	expect(labelSpans(order.mirror)).toEqual([
		{ text: "@zeta", ...blue },
		{ text: "@alpha", ...amber },
	]);
	cleanup();

	const cased = renderField("x @Money", labelSegments(["@Money"]), {
		labels: [MONEY],
	});
	expect(labelSpans(cased.mirror)).toEqual([
		{ text: "@Money", color: "green", background: GREEN_BG, ink: GREEN_INK },
	]);
});

test("REQ-010 AC-34 without known labels a label segment stays plain", () => {
	const text = "x @money";
	const { mirror } = renderField(text, labelSegments(["@money"]));
	expect(mirror.querySelectorAll("[data-kind]")).toHaveLength(0);
	expect(mirror.textContent).toBe(text);
});

test("labelHues gives hand-picked names the hues after the typed ones", () => {
	expect(labelHues([MONEY], ["@zeta", "alpha"])).toEqual(
		new Map([
			["zeta", "blue"],
			["alpha", "amber"],
		]),
	);
	expect(labelHues([], ["a", "b", "c", "d", "e"])).toEqual(
		new Map([
			["a", "green"],
			["b", "blue"],
			["c", "amber"],
			["d", "violet"],
			["e", "green"],
		]),
	);
});

test("REQ-005 Enter submits without a newline", () => {
	const { textbox, onSubmit } = renderField("a", []);
	expect(fireEvent.keyDown(textbox, { key: "Enter" })).toBe(false);
	expect(fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true })).toBe(
		false,
	);
	expect(onSubmit).toHaveBeenCalledTimes(2);
});

test("REQ-005 Enter while composing does not submit", () => {
	const { textbox, onSubmit } = renderField("a", []);
	fireEvent.keyDown(textbox, { key: "Enter", isComposing: true });
	fireEvent.keyDown(textbox, { key: "Enter", keyCode: 229 });
	expect(onSubmit).not.toHaveBeenCalled();
});

test("REQ-005 Escape cancels unless composing", () => {
	const { textbox, onCancel } = renderField("a", []);
	expect(fireEvent.keyDown(textbox, { key: "Escape" })).toBe(false);
	expect(onCancel).toHaveBeenCalledTimes(1);
	fireEvent.keyDown(textbox, { key: "Escape", isComposing: true });
	expect(onCancel).toHaveBeenCalledTimes(1);
});

test("REQ-005 a pasted line break becomes a space", () => {
	const { textbox, onTextChange } = renderField("", []);
	fireEvent.change(textbox, { target: { value: "Buy\nmilk\nnow" } });
	expect(onTextChange).toHaveBeenCalledTimes(1);
	expect(onTextChange).toHaveBeenCalledWith("Buy milk now");
});

test("REQ-005 the field is named New task and marks an error", () => {
	const { textbox, mirror } = renderField("a", [], {
		invalid: true,
		describedBy: "qa-error",
	});
	expect(textbox.tagName).toBe("TEXTAREA");
	expect(textbox.getAttribute("rows")).toBe("1");
	expect((textbox as HTMLTextAreaElement).value).toBe("a");
	expect(textbox.getAttribute("aria-invalid")).toBe("true");
	expect(textbox.getAttribute("aria-describedby")).toBe("qa-error");
	expect(mirror.getAttribute("aria-hidden")).toBe("true");
});
