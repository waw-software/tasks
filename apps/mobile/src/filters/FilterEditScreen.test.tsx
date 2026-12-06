// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react-native";
import type { FiltersBridge } from "@waw/api-contract/connect";
import {
	FILTER_NAME_TAKEN_TEXT,
	type FilterView,
	NEWER_APP_TEXT,
	type SearchDraft,
} from "@waw/api-contract/today";
import { HOME_ID, manualClock, SEARCH_NOW } from "../search/search-fixtures";
import { navLabels, navList } from "../today/today-fixtures";
import {
	BOT_NOTE_TEXT,
	FILTER_LIMIT_TEXT,
	FILTER_SAVE_ERROR_TEXT,
	type FilterEditActions,
	type FilterEditMode,
	FilterEditScreen,
} from "./FilterEditScreen";
import {
	archivedProjectFilter,
	deletedLabelFilter,
	deletedProjectFilter,
	fakeFiltersBridge,
	newerFilter,
	THIS_WEEK_ID,
	thisWeekAtWork,
} from "./filters-fixtures";

const rentDraft: SearchDraft = {
	text: "rent",
	conditions: { project: HOME_ID },
};

type Setup = {
	calls: ReturnType<typeof fakeFiltersBridge>["calls"];
	onSaved: jest.Mock;
	onUnauthorized: jest.Mock;
	actions: { current: FilterEditActions | null };
	fire(): void;
};

async function setup(
	mode: FilterEditMode,
	over: Partial<FiltersBridge> = {},
	hasMcp = false,
): Promise<Setup> {
	const { bridge, calls } = fakeFiltersBridge(over);
	const { clock, fire } = manualClock(SEARCH_NOW);
	const onSaved = jest.fn();
	const onUnauthorized = jest.fn(async () => {});
	const actions: { current: FilterEditActions | null } = { current: null };
	await render(
		<FilterEditScreen
			mode={mode}
			filters={bridge}
			list={navList}
			labels={navLabels}
			hasMcp={hasMcp}
			clock={clock}
			onBack={jest.fn()}
			onSaved={onSaved}
			onUnauthorized={onUnauthorized}
			actions={actions}
		/>,
	);
	return { calls, onSaved, onUnauthorized, actions, fire };
}

/** Lets the preview's debounce timer and its reply settle. */
async function settle(s: Setup): Promise<void> {
	await act(async () => {
		s.fire();
	});
	await act(async () => {});
}

function nameField() {
	return screen.getByLabelText("Name");
}

function field(kind: "Text" | "Project" | "Label" | "Priority" | "Due") {
	return screen.getByLabelText(new RegExp(`^${kind} (is|has)`));
}

function saveButton() {
	return screen.getByRole("button", { name: "Save" });
}

function isDisabled(node: { props: Record<string, unknown> }): boolean {
	const state = node.props.accessibilityState as
		| { disabled?: boolean }
		| undefined;
	return Boolean(state?.disabled);
}

test("REQ-006 AC-26 the name is pre-filled with the search text and the rows follow the draft", async () => {
	await setup({ kind: "new", draft: rentDraft });

	expect(nameField().props.value).toBe("rent");
	expect(field("Text").props.value).toBe("rent");
	expect(within(field("Project")).getByText("Home")).toBeOnTheScreen();
	expect(screen.queryByLabelText(/^Due is/)).toBeNull();
});

test("REQ-006 AC-26 at 390 MATCHES NOW · 5 TASKS with 3 rows and and 2 more", async () => {
	const s = await setup({
		kind: "new",
		draft: { text: "rent", conditions: {} },
	});
	await settle(s);

	expect(s.calls.search[0]).toEqual({
		conditions: { text: "rent" },
		date: "2026-11-22",
		preview: true,
	});
	expect(screen.getByText("MATCHES NOW · 5 TASKS")).toBeOnTheScreen();
	expect(screen.getByText("Send the weekly report")).toBeOnTheScreen();
	expect(screen.getByText("Prepare the release notes")).toBeOnTheScreen();
	expect(screen.getByText("Review the pull request")).toBeOnTheScreen();
	expect(screen.getByText("and 2 more")).toBeOnTheScreen();

	await fireEvent.press(field("Priority"));
	await fireEvent.press(screen.getByRole("radio", { name: "Priority 1" }));
	await settle(s);

	expect(s.calls.search.at(-1)).toEqual({
		conditions: { text: "rent", priority: "p1" },
		date: "2026-11-22",
		preview: true,
	});
	expect(screen.getByText("MATCHES NOW · 2 TASKS")).toBeOnTheScreen();
	expect(screen.queryByText("and 2 more")).toBeNull();
});

test("Save is disabled without a condition or a name", async () => {
	await setup({ kind: "new", draft: { text: "", conditions: {} } });

	expect(nameField().props.value).toBe("");
	expect(isDisabled(saveButton())).toBe(true);

	await fireEvent.changeText(nameField(), "rent");
	expect(isDisabled(saveButton())).toBe(true);

	await fireEvent.press(field("Project"));
	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	expect(isDisabled(saveButton())).toBe(false);

	await fireEvent.changeText(nameField(), "");
	expect(isDisabled(saveButton())).toBe(true);
});

test("name-taken shows A filter with this name exists", async () => {
	const s = await setup(
		{ kind: "new", draft: rentDraft },
		{ create: async () => ({ ok: false, error: "name-taken" }) },
	);

	await fireEvent.press(saveButton());

	expect(await screen.findByText(FILTER_NAME_TAKEN_TEXT)).toBeOnTheScreen();
	expect(FILTER_NAME_TAKEN_TEXT).toBe("A filter with this name exists");
	expect(s.onSaved).not.toHaveBeenCalled();
});

test("limit-reached shows A server holds at most 200 filters.", async () => {
	const s = await setup(
		{ kind: "new", draft: rentDraft },
		{ create: async () => ({ ok: false, error: "limit-reached" }) },
	);

	await fireEvent.press(saveButton());

	expect(
		await screen.findByText("A server holds at most 200 filters."),
	).toBeOnTheScreen();
	expect(FILTER_LIMIT_TEXT).toBe("A server holds at most 200 filters.");
	expect(s.onSaved).not.toHaveBeenCalled();
});

test("a failed save keeps the draft", async () => {
	const s = await setup(
		{ kind: "new", draft: rentDraft },
		{ create: async () => ({ ok: false, error: "unreachable" }) },
	);
	await fireEvent.changeText(nameField(), "Rent bills");

	await fireEvent.press(saveButton());

	expect(
		await screen.findByText(
			"Couldn't save the filter. Check the connection and try again.",
		),
	).toBeOnTheScreen();
	expect(FILTER_SAVE_ERROR_TEXT).toBe(
		"Couldn't save the filter. Check the connection and try again.",
	);
	expect(nameField().props.value).toBe("Rent bills");
	expect(field("Text").props.value).toBe("rent");
	expect(within(field("Project")).getByText("Home")).toBeOnTheScreen();
	expect(s.onSaved).not.toHaveBeenCalled();
});

test("saving a new filter creates it with the name and conditions and calls onSaved", async () => {
	const s = await setup({ kind: "new", draft: rentDraft });

	await fireEvent.press(saveButton());

	await waitFor(() => expect(s.onSaved).toHaveBeenCalledTimes(1));
	expect(s.calls.create).toEqual([
		{ name: "rent", conditions: { text: "rent", project: HOME_ID } },
	]);
	expect(s.onSaved).toHaveBeenCalledWith(
		expect.objectContaining({
			name: "rent",
			conditions: { text: "rent", project: HOME_ID },
		}),
	);
});

test("Edit filter PATCHes only the changed keys", async () => {
	const s = await setup({ kind: "edit", filter: thisWeekAtWork });

	expect(screen.getByText("Edit filter")).toBeOnTheScreen();
	expect(nameField().props.value).toBe("This week at work");

	await fireEvent.changeText(nameField(), "Work this week");
	await fireEvent.press(saveButton());

	await waitFor(() => expect(s.onSaved).toHaveBeenCalledTimes(1));
	expect(s.calls.update).toEqual([[THIS_WEEK_ID, { name: "Work this week" }]]);
	expect(s.calls.create).toEqual([]);
});

test("unauthorized calls onUnauthorized", async () => {
	const s = await setup(
		{ kind: "new", draft: rentDraft },
		{ create: async () => ({ ok: false, error: "unauthorized" }) },
	);

	await fireEvent.press(saveButton());

	await waitFor(() => expect(s.onUnauthorized).toHaveBeenCalledTimes(1));
	expect(s.onSaved).not.toHaveBeenCalled();
	expect(screen.queryByText(FILTER_SAVE_ERROR_TEXT)).toBeNull();
});

test("REQ-004 an archived project shows Archived project", async () => {
	await setup({ kind: "edit", filter: archivedProjectFilter });

	expect(
		within(field("Project")).getByText("Archived project"),
	).toBeOnTheScreen();
});

test("REQ-004 a deleted project shows Deleted project in the Project field, and picking Home in its sheet replaces it", async () => {
	const s = await setup({ kind: "edit", filter: deletedProjectFilter });
	await settle(s);

	expect(
		within(field("Project")).getByText("Deleted project"),
	).toBeOnTheScreen();

	await fireEvent.press(field("Project"));

	const deleted = screen.getByRole("radio", { name: "Deleted project" });
	expect(deleted.props.accessibilityState).toMatchObject({
		selected: true,
		disabled: true,
	});
	expect(screen.getAllByRole("radio")[0]).toBe(deleted);

	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	await settle(s);

	expect(within(field("Project")).getByText("Home")).toBeOnTheScreen();
	expect(screen.queryByText("Deleted project")).toBeNull();
	expect(s.calls.search.at(-1)?.conditions.project).toBe(HOME_ID);
});

test("a deleted label shows Deleted label", async () => {
	await setup({ kind: "edit", filter: deletedLabelFilter });

	expect(within(field("Label")).getByText("Deleted label")).toBeOnTheScreen();
});

test("REQ-010 AC-36 unknownKeys make every field read-only with the newer-app notice", async () => {
	const filter: FilterView = newerFilter;
	await setup({ kind: "edit", filter });

	expect(screen.getByText(NEWER_APP_TEXT)).toBeOnTheScreen();
	expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
	expect(nameField().props.editable).toBe(false);
	expect(isDisabled(field("Priority"))).toBe(true);
});

test("the bot note shows only with mcp", async () => {
	await setup({ kind: "new", draft: rentDraft }, {}, true);

	expect(screen.getByText(BOT_NOTE_TEXT)).toBeOnTheScreen();
	expect(BOT_NOTE_TEXT).toBe(
		"Bots see saved filters too, so you can ask WAW Bot for this list by name.",
	);

	await screen.unmount();
	await setup({ kind: "new", draft: rentDraft }, {}, false);

	expect(screen.queryByText(/Bots see saved filters too/)).toBeNull();
});

test("the dev actions set the name through the field and press Save", async () => {
	const s = await setup({ kind: "new", draft: rentDraft });
	let named = false;
	let saved = false;

	await act(async () => {
		named = s.actions.current?.setName("Rent") ?? false;
	});
	expect(named).toBe(true);
	expect(nameField().props.value).toBe("Rent");

	await act(async () => {
		saved = s.actions.current?.save() ?? false;
	});

	expect(saved).toBe(true);
	await waitFor(() => expect(s.onSaved).toHaveBeenCalledTimes(1));
	expect(s.calls.create).toEqual([
		{ name: "Rent", conditions: { text: "rent", project: HOME_ID } },
	]);
});
