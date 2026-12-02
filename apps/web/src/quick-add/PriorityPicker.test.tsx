import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PriorityPicker } from "./PriorityPicker.tsx";

afterEach(cleanup);

test.each([
	["P1", 1],
	["P2", 2],
	["P3", 3],
	["P4", 4],
])("REQ-005 AC-24 P1 to P4 set the priority (%s)", (name, expected) => {
	const onPriorityChange = vi.fn();
	render(
		<PriorityPicker priority={null} onPriorityChange={onPriorityChange} />,
	);
	const radios = within(
		screen.getByRole("group", { name: "Priority" }),
	).getAllByRole<HTMLInputElement>("radio");
	expect(radios.map((r) => r.getAttribute("aria-label"))).toStrictEqual([
		"P1",
		"P2",
		"P3",
		"P4",
	]);
	expect(radios.map((r) => r.checked)).toStrictEqual([
		false,
		false,
		false,
		false,
	]);
	fireEvent.click(screen.getByRole("radio", { name }));
	expect(onPriorityChange).toHaveBeenCalledTimes(1);
	expect(onPriorityChange).toHaveBeenCalledWith(expected);
});

test("the given priority is checked", () => {
	render(<PriorityPicker priority={2} onPriorityChange={vi.fn()} />);
	const checked = (name: string) =>
		screen.getByRole<HTMLInputElement>("radio", { name }).checked;
	expect(checked("P2")).toBe(true);
	expect([checked("P1"), checked("P3"), checked("P4")]).toStrictEqual([
		false,
		false,
		false,
	]);
});
