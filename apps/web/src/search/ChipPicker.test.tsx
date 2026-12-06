import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { galleryLabels } from "../task-detail/task-detail-fixtures.ts";
import { galleryProjectList, PROJECT_IDS } from "../today/today-fixtures.ts";
import { ChipPicker, chipOptions } from "./ChipPicker.tsx";
import { SearchView } from "./SearchView.tsx";
import { readySearch, SEARCH_TODAY, SEARCH_TZ } from "./search-fixtures.ts";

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

afterEach(() => {
	cleanup();
});

test("REQ-004 AC-19 Any clears, a value sets and is ticked", () => {
	const onChoose = vi.fn();
	const onClose = vi.fn();
	render(
		<ChipPicker
			kind="priority"
			open
			narrow={false}
			value="p1-p2"
			options={chipOptions("priority", null, [])}
			onChoose={onChoose}
			onClose={onClose}
		/>,
	);

	const radios = screen.getAllByRole<HTMLInputElement>("radio");
	expect(radios[0]).toBe(screen.getByRole("radio", { name: "Any" }));
	expect(
		screen.getByRole<HTMLInputElement>("radio", { name: "Priority 1 or 2" })
			.checked,
	).toBe(true);
	expect(
		screen.getByRole<HTMLInputElement>("radio", { name: "Any" }).checked,
	).toBe(false);

	fireEvent.click(screen.getByRole("radio", { name: "Any" }));
	expect(onChoose).toHaveBeenLastCalledWith(null);
	expect(onClose).toHaveBeenCalledTimes(1);

	fireEvent.click(screen.getByRole("radio", { name: "Priority 4" }));
	expect(onChoose).toHaveBeenLastCalledWith("p4");
	expect(onChoose).toHaveBeenCalledTimes(2);
});

test("REQ-004 AC-19 Escape closes and focus returns to the chip", () => {
	render(
		<SearchView
			snapshot={readySearch()}
			narrow={false}
			list={galleryProjectList}
			labels={galleryLabels}
			today={SEARCH_TODAY}
			timeZone={SEARCH_TZ}
			onText={vi.fn()}
			onCondition={vi.fn()}
			onToggle={vi.fn()}
			onOpen={vi.fn()}
			onRetry={vi.fn()}
		/>,
	);
	const chip = screen.getByRole("button", { name: "Priority" });

	fireEvent.click(chip);

	const dialog = screen.getByRole("dialog");
	expect(
		within(dialog).getByRole("heading", { level: 1, name: "Priority" }),
	).toBeTruthy();
	const active = document.activeElement as HTMLElement;
	expect(active.getAttribute("type")).toBe("radio");
	expect(dialog.contains(active)).toBe(true);

	fireEvent.keyDown(active, { key: "Escape" });

	expect(screen.queryByRole("dialog")).toBeNull();
	expect(document.activeElement).toBe(
		screen.getByRole("button", { name: "Priority" }),
	);
});

test("REQ-004 project options are Inbox then the live projects", () => {
	const options = chipOptions("project", galleryProjectList, []);

	expect(options.map((option) => option.label)).toEqual([
		"Inbox",
		"Personal",
		"Home",
		"Garden",
		"Work",
	]);
	expect(options.map((option) => option.value)).toEqual([
		"inbox",
		PROJECT_IDS.personal,
		PROJECT_IDS.home,
		PROJECT_IDS.garden,
		PROJECT_IDS.work,
	]);
	expect(options.find((option) => option.label === "Garden")?.detail).toBe(
		"Home",
	);
	expect(
		options.find((option) => option.label === "Home")?.detail,
	).toBeUndefined();
	expect(options.some((option) => option.label === "Old")).toBe(false);
});
