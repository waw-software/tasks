import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { ConnectError, ConnectResult } from "@waw/api-contract/connect";
import {
	type FilterView,
	NEWER_APP_TEXT,
	type SearchDraft,
	type SearchView,
	type TodayClock,
} from "@waw/api-contract/today";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { rentDraft } from "../search/search-fixtures.ts";
import { galleryLabels } from "../task-detail/task-detail-fixtures.ts";
import { galleryProjectList, PROJECT_IDS } from "../today/today-fixtures.ts";
import {
	FILTER_LIMIT_TEXT,
	FILTER_SAVE_ERROR_TEXT,
	FilterEditor,
	type FilterEditorProps,
} from "./FilterEditor.tsx";
import {
	archivedProjectFilter,
	deletedLabelFilter,
	deletedProjectFilter,
	filterWith,
	newerFilter,
	previewReply,
	rentPreviewReply,
	weekDraft,
	weekFilter,
	weekPreviewReply,
} from "./filters-fixtures.ts";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const clock: TodayClock = {
	now: () => new Date("2026-11-22T12:00:00Z"),
	timeZone: () => "UTC",
	setTimer: (ms, run) => {
		const id = setTimeout(run, ms);
		return () => clearTimeout(id);
	},
};

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function refused<T>(error: ConnectError): ConnectResult<T> {
	return { ok: false, error };
}

function fakeFilters() {
	return {
		search: vi.fn(async (query: Parameters<typeof previewReply>[0]) =>
			ok(previewReply(query)),
		),
		list: vi.fn(async () => ok([])),
		tasks: vi.fn(),
		create: vi.fn(async () => ok(weekFilter)),
		update: vi.fn(async () => ok(weekFilter)),
	};
}

async function settle() {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(400);
	});
}

async function show(
	mode: FilterEditorProps["mode"],
	over: Partial<FilterEditorProps> = {},
) {
	const filters = over.filters ?? fakeFilters();
	const props: FilterEditorProps = {
		mode,
		layout: "panel",
		filters,
		list: galleryProjectList,
		labels: galleryLabels,
		hasMcp: false,
		clock,
		onSaved: vi.fn(),
		onClose: vi.fn(),
		onUnauthorized: vi.fn(),
		...over,
	};
	let view: ReturnType<typeof render> | undefined;
	await act(async () => {
		view = render(<FilterEditor {...props} />);
	});
	await settle();
	if (view === undefined) throw new Error("not rendered");
	return { ...view, props, filters: filters as ReturnType<typeof fakeFilters> };
}

function newMode(draft: SearchDraft): FilterEditorProps["mode"] {
	return { kind: "new", draft };
}

function editMode(filter: FilterView): FilterEditorProps["mode"] {
	return { kind: "edit", filter };
}

function select(name: string): HTMLSelectElement {
	return screen.getByRole<HTMLSelectElement>("combobox", { name });
}

function choose(select: HTMLSelectElement, optionName: string) {
	const option = within(select).getByRole<HTMLOptionElement>("option", {
		name: optionName,
	});
	fireEvent.change(select, { target: { value: option.value } });
}

function selectedText(select: HTMLSelectElement): string | null {
	return select.selectedOptions[0]?.textContent ?? null;
}

function nameField(): HTMLInputElement {
	return screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
}

function saveButton(name = "Save filter"): HTMLButtonElement {
	return screen.getByRole<HTMLButtonElement>("button", { name });
}

test("REQ-006 AC-26 the name is pre-filled with the search text and the rows follow the draft", async () => {
	const panel = await show(newMode(rentDraft));

	expect(
		screen.getByRole("heading", { level: 1, name: "Save as filter" }),
	).toBeTruthy();
	expect(nameField().value).toBe("rent");
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Text has" }).value,
	).toBe("rent");
	expect(select("Project is").value).toBe(PROJECT_IDS.home);
	expect(screen.queryByRole("combobox", { name: "Due is" })).toBeNull();
	expect(screen.queryByRole("combobox", { name: "Priority is" })).toBeNull();
	expect(screen.queryByRole("combobox", { name: "Label is" })).toBeNull();

	panel.unmount();
	await show(newMode(rentDraft), { layout: "full" });
	expect(
		screen.getByRole("heading", { level: 1, name: "New filter" }),
	).toBeTruthy();
});

test("Matches 2 open tasks now. updates on a condition change", async () => {
	const filters = fakeFilters();
	const one: SearchView = {
		open: { tasks: rentPreviewReply.open.tasks.slice(0, 1), count: 1 },
		completed: null,
	};
	filters.search.mockImplementation(async (query) =>
		ok(query.conditions.priority === "p1" ? one : rentPreviewReply),
	);
	await show(newMode(rentDraft), { filters });

	expect(screen.getByText("Matches 2 open tasks now.")).toBeTruthy();

	fireEvent.click(screen.getByRole("button", { name: "Add a condition" }));
	fireEvent.click(screen.getByText("Priority is"));
	choose(select("Priority is"), "Priority 1");
	await settle();

	expect(screen.getByText("Matches 1 open task now.")).toBeTruthy();
	expect(filters.search).toHaveBeenLastCalledWith({
		conditions: {
			text: "rent",
			project: PROJECT_IDS.home,
			priority: "p1",
		},
		date: "2026-11-22",
		preview: true,
	});
});

test("at 390 MATCHES NOW · 5 TASKS with 3 rows and and 2 more", async () => {
	const filters = fakeFilters();
	filters.search.mockImplementation(async () => ok(weekPreviewReply));
	await show(newMode(weekDraft), { filters, layout: "full" });

	expect(
		screen.getByRole("heading", { level: 2, name: "Matches now · 5 tasks" }),
	).toBeTruthy();
	expect(screen.getByText("Send the weekly report")).toBeTruthy();
	expect(screen.getByText("Prepare the release notes")).toBeTruthy();
	expect(screen.getByText("Review the pull request")).toBeTruthy();
	expect(screen.getByText(/^P2 · Mon 23 Nov, 10:00/)).toBeTruthy();
	expect(screen.getByText("and 2 more")).toBeTruthy();
	expect(selectedText(select("Project is"))).toBe("Work");
	expect(selectedText(select("Due is"))).toBe("This week");
	expect(screen.queryByRole("combobox", { name: "Priority is" })).toBeNull();
	expect(screen.queryByRole("combobox", { name: "Label is" })).toBeNull();
	expect(screen.queryByRole("textbox", { name: "Text has" })).toBeNull();
});

test("Save is disabled without a condition or a name", async () => {
	await show(newMode({ text: "", conditions: {} }));

	expect(selectedText(select("Project is"))).toBe("Any");
	expect(selectedText(select("Due is"))).toBe("Any");
	expect(selectedText(select("Priority is"))).toBe("Any");
	expect(saveButton().disabled).toBe(true);

	fireEvent.change(nameField(), { target: { value: "x" } });
	expect(saveButton().disabled).toBe(true);

	choose(select("Project is"), "Home");
	expect(saveButton().disabled).toBe(false);

	fireEvent.change(nameField(), { target: { value: "" } });
	expect(saveButton().disabled).toBe(true);
});

test("name-taken shows A filter with this name exists", async () => {
	const filters = fakeFilters();
	filters.create.mockResolvedValue(refused("name-taken"));
	const { props } = await show(newMode(rentDraft), { filters });

	await act(async () => {
		fireEvent.click(saveButton());
	});

	expect(screen.getByText("A filter with this name exists")).toBeTruthy();
	expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
		"Save as filter",
	);
	expect(nameField().value).toBe("rent");
	expect(select("Project is").value).toBe(PROJECT_IDS.home);
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("limit-reached shows A server holds at most 200 filters.", async () => {
	const filters = fakeFilters();
	filters.create.mockResolvedValue(refused("limit-reached"));
	const { props } = await show(newMode(rentDraft), { filters });

	await act(async () => {
		fireEvent.click(saveButton());
	});

	expect(FILTER_LIMIT_TEXT).toBe("A server holds at most 200 filters.");
	expect(screen.getByText(FILTER_LIMIT_TEXT)).toBeTruthy();
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("a failed save keeps the draft", async () => {
	const filters = fakeFilters();
	filters.create
		.mockResolvedValueOnce(refused("unreachable"))
		.mockResolvedValueOnce(refused("unreachable"))
		.mockResolvedValueOnce(refused("unauthorized"));
	const { props } = await show(newMode(rentDraft), { filters });
	const input = {
		name: "rent",
		conditions: { text: "rent", project: PROJECT_IDS.home },
	};

	await act(async () => {
		fireEvent.click(saveButton());
	});

	expect(FILTER_SAVE_ERROR_TEXT).toBe(
		"Couldn't save the filter. Check the connection and try again.",
	);
	expect(screen.getByText(FILTER_SAVE_ERROR_TEXT)).toBeTruthy();
	expect(nameField().value).toBe("rent");
	expect(select("Project is").value).toBe(PROJECT_IDS.home);

	await act(async () => {
		fireEvent.click(saveButton());
	});
	expect(filters.create).toHaveBeenNthCalledWith(1, input);
	expect(filters.create).toHaveBeenNthCalledWith(2, input);

	await act(async () => {
		fireEvent.click(saveButton());
	});
	expect(props.onUnauthorized).toHaveBeenCalledTimes(1);
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("REQ-004 an archived project shows Archived project", async () => {
	await show(editMode(archivedProjectFilter));

	const project = select("Project is");
	expect(selectedText(project)).toBe("Archived project");
	expect(project.selectedOptions[0]?.disabled).toBe(true);
});

test("REQ-004 a deleted project (project ref state deleted) shows Deleted project as the selected, disabled first option of the Project row, and picking Home or Any replaces it", async () => {
	const first = await show(editMode(deletedProjectFilter));

	let project = select("Project is");
	expect(project.options[0]?.textContent).toBe("Deleted project");
	expect(project.options[0]?.disabled).toBe(true);
	expect(selectedText(project)).toBe("Deleted project");

	choose(project, "Home");
	project = select("Project is");
	expect(project.value).toBe(PROJECT_IDS.home);
	expect(
		within(project).queryByRole("option", { name: "Deleted project" }),
	).toBeNull();

	first.unmount();
	await show(editMode(deletedProjectFilter));
	project = select("Project is");
	choose(project, "Any");
	project = select("Project is");
	expect(selectedText(project)).toBe("Any");
	expect(
		within(project).queryByRole("option", { name: "Deleted project" }),
	).toBeNull();
});

test("a deleted label shows Deleted label", async () => {
	await show(editMode(deletedLabelFilter));

	const label = select("Label is");
	expect(label.options[0]?.textContent).toBe("Deleted label");
	expect(label.options[0]?.disabled).toBe(true);
	expect(selectedText(label)).toBe("Deleted label");
});

test("REQ-010 AC-36 unknownKeys make every field read-only with the newer-app notice", async () => {
	await show(editMode(newerFilter));

	expect(nameField().disabled).toBe(true);
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Text has" })
			.disabled,
	).toBe(true);
	const selects = screen.getAllByRole<HTMLSelectElement>("combobox");
	expect(selects.length).toBeGreaterThan(0);
	for (const field of selects) expect(field.disabled).toBe(true);
	expect(screen.getByText(NEWER_APP_TEXT)).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Save filter" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("the bot note shows only with mcp", async () => {
	const panel = await show(newMode(rentDraft), { hasMcp: true });
	expect(
		screen.getByText(
			/Bots see saved filters too, so WAW Bot can fetch this list by name\./,
		),
	).toBeTruthy();

	panel.unmount();
	const full = await show(newMode(rentDraft), {
		hasMcp: true,
		layout: "full",
	});
	expect(
		screen.getByText(
			/Bots see saved filters too, so you can ask WAW Bot for this list by name\./,
		),
	).toBeTruthy();

	full.unmount();
	const noMcpPanel = await show(newMode(rentDraft), { hasMcp: false });
	expect(screen.queryByText(/Bots see saved filters too/)).toBeNull();

	noMcpPanel.unmount();
	await show(newMode(rentDraft), { hasMcp: false, layout: "full" });
	expect(screen.queryByText(/Bots see saved filters too/)).toBeNull();
});

test("an edit PATCHes only the changed keys and reports the saved filter", async () => {
	const saved = filterWith({ name: "Renamed" });
	const filters = fakeFilters();
	filters.update.mockResolvedValue(ok(saved));
	const { props } = await show(editMode(weekFilter), { filters });

	fireEvent.change(nameField(), { target: { value: "Renamed" } });
	await act(async () => {
		fireEvent.click(saveButton());
	});

	expect(filters.update).toHaveBeenCalledTimes(1);
	expect(filters.update).toHaveBeenCalledWith(weekFilter.id, {
		name: "Renamed",
	});
	expect(props.onSaved).toHaveBeenCalledWith(saved);
	expect(filters.create).not.toHaveBeenCalled();
});
