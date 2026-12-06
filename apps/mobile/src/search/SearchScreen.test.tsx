// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import {
	createSearchStore,
	SAVE_HINT_TEXT,
	SEARCH_IDLE_TEXT,
} from "@waw/api-contract/today";
import { navLabels, navList } from "../today/today-fixtures";
import { type SearchControls, SearchScreen } from "./SearchScreen";
import {
	fakeSearchPort,
	HOME_ID,
	manualClock,
	noMatchResult,
	PAY_RENT_ID,
	RENEW_ID,
	SEARCH_NOW,
} from "./search-fixtures";

type Setup = {
	fake: ReturnType<typeof fakeSearchPort>;
	fire(): void;
	onOpenTask: jest.Mock;
	onSaveAsFilter: jest.Mock;
};

async function setup(fake = fakeSearchPort()): Promise<Setup> {
	const { clock, fire } = manualClock(SEARCH_NOW);
	const store = createSearchStore(fake.port, clock, { debounceMs: 250 });
	const onOpenTask = jest.fn();
	const onSaveAsFilter = jest.fn();
	await render(
		<SearchScreen
			store={store}
			list={navList}
			labels={navLabels}
			clock={clock}
			onOpenTask={onOpenTask}
			onSaveAsFilter={onSaveAsFilter}
		/>,
	);
	return { fake, fire, onOpenTask, onSaveAsFilter };
}

type Drawn = {
	type?: string;
	props?: Record<string, unknown>;
	children?: Drawn[] | string[] | null;
};

/** The scroll views drawn, as the render tree shows them. */
function scrollViews(node: unknown = screen.toJSON()): Drawn[] {
	if (node === null || typeof node === "string") return [];
	if (Array.isArray(node)) return node.flatMap((child) => scrollViews(child));
	const drawn = node as Drawn;
	return [
		...(drawn.type === "RCTScrollView" ? [drawn] : []),
		...scrollViews(drawn.children ?? []),
	];
}

async function search(s: Setup, text: string): Promise<void> {
	await fireEvent.changeText(screen.getByLabelText("Search tasks"), text);
	await act(async () => {
		s.fire();
	});
	await act(async () => {});
}

test("REQ-004 the idle line", async () => {
	const s = await setup();

	expect(screen.getByText(SEARCH_IDLE_TEXT)).toBeOnTheScreen();
	expect(screen.getByLabelText("Search tasks").props.value).toBe("");
	for (const name of ["Project", "Priority", "Label", "Date"]) {
		expect(screen.getByRole("button", { name })).toBeOnTheScreen();
	}
	expect(s.fake.queries).toEqual([]);
	expect(screen.queryByText(SAVE_HINT_TEXT)).toBeNull();
	expect(screen.queryByRole("button", { name: "Save as filter" })).toBeNull();
});

test("REQ-004 a chip tap with the keyboard open reaches the chip", async () => {
	await setup();

	const chips = scrollViews().filter((scroll) => scroll.props?.horizontal);

	expect(chips).toHaveLength(1);
	expect(chips[0]?.props?.keyboardShouldPersistTaps).toBe("handled");
});

test("REQ-004 AC-19 open and completed groups with Done on 1 Oct · Home", async () => {
	const s = await setup();

	await search(s, "rent");

	expect(s.fake.queries[0]).toEqual({
		conditions: { text: "rent" },
		date: "2026-11-22",
	});
	expect(screen.getByText("2 OPEN TASKS")).toBeOnTheScreen();
	expect(
		screen.getByRole("button", { name: "Renew the rental insurance" }),
	).toBeOnTheScreen();
	expect(screen.getByText("COMPLETED")).toBeOnTheScreen();
	expect(screen.getByText(/Done on 1 Oct · Home/)).toBeOnTheScreen();
	expect(screen.getByText(/Today 09:00/)).toBeOnTheScreen();
	expect(screen.getByText(/Thu 10 Dec/)).toBeOnTheScreen();

	const checkboxes = screen.getAllByRole("checkbox", { name: "Pay rent" });
	expect(checkboxes).toHaveLength(2);
	expect(checkboxes[0]?.props.accessibilityState).toMatchObject({
		checked: false,
	});
	expect(checkboxes[1]?.props.accessibilityState).toMatchObject({
		checked: true,
	});

	expect(screen.getByText(SAVE_HINT_TEXT)).toBeOnTheScreen();
	await fireEvent.press(screen.getByRole("button", { name: "Save as filter" }));
	expect(s.onSaveAsFilter).toHaveBeenCalledTimes(1);
});

test("REQ-004 No tasks match. with the card", async () => {
	const s = await setup(fakeSearchPort({ ok: true, value: noMatchResult }));

	await search(s, "zzz");

	expect(screen.getByText("No tasks match.")).toBeOnTheScreen();
	expect(screen.getByText(SAVE_HINT_TEXT)).toBeOnTheScreen();
	expect(
		screen.getByRole("button", { name: "Save as filter" }),
	).toBeOnTheScreen();
	expect(screen.queryByText(/OPEN TASK/)).toBeNull();
});

test("REQ-004 a checked row stays struck through", async () => {
	const s = await setup();
	await search(s, "rent");

	await fireEvent.press(
		screen.getAllByRole("checkbox", { name: "Pay rent" })[0] as never,
	);
	await act(async () => {});

	expect(s.fake.completions).toEqual([{ id: PAY_RENT_ID, completed: true }]);
	const open = screen.getAllByRole("checkbox", { name: "Pay rent" })[0];
	expect(open?.props.accessibilityState).toMatchObject({ checked: true });
	expect(screen.getByText("1 OPEN TASK")).toBeOnTheScreen();
	expect(screen.getAllByText("Pay rent")[0]).toHaveStyle({
		textDecorationLine: "line-through",
	});
	expect(s.fake.queries).toHaveLength(1);
});

test("REQ-004 the toggle failure banner", async () => {
	const s = await setup();
	await search(s, "rent");
	s.fake.setCompletedReply({ ok: false, error: "unreachable" });

	await fireEvent.press(
		screen.getAllByRole("checkbox", { name: "Pay rent" })[0] as never,
	);
	await act(async () => {});

	expect(
		screen.getByText("Something went wrong. Try again."),
	).toBeOnTheScreen();
	expect(
		screen.getAllByRole("checkbox", { name: "Pay rent" })[0]?.props
			.accessibilityState,
	).toMatchObject({ checked: false });
	expect(screen.getAllByText("Pay rent")[0]).not.toHaveStyle({
		textDecorationLine: "line-through",
	});

	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	await act(async () => {});

	expect(s.fake.queries).toHaveLength(2);
});

test("REQ-004 tapping a title opens the task", async () => {
	const s = await setup();
	await search(s, "rent");

	await fireEvent.press(
		screen.getByRole("button", { name: "Renew the rental insurance" }),
	);

	expect(s.onOpenTask).toHaveBeenCalledWith(RENEW_ID);
});

test("REQ-004 AC-19 pressing the Project chip opens its sheet with Any first; pressing Home in the sheet closes it, the chip reads Project: Home and the store searches with project <Home id>", async () => {
	const s = await setup();

	await fireEvent.press(screen.getByRole("button", { name: "Project" }));

	const radios = screen.getAllByRole("radio");
	expect(radios.length).toBeGreaterThan(0);
	expect(radios[0]).toHaveAccessibleName("Any");
	expect(radios[0]?.props.accessibilityHint).toBe("Project");

	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	await act(async () => {
		s.fire();
	});
	await act(async () => {});

	expect(screen.queryAllByRole("radio")).toHaveLength(0);
	expect(
		screen.getByRole("button", { name: "Project: Home" }),
	).toBeOnTheScreen();
	expect(s.fake.queries.at(-1)?.conditions).toEqual({ project: HOME_ID });
});

test("REQ-004 the dev controls go through the rendered field, chips and sheet", async () => {
	const fake = fakeSearchPort();
	const { clock, fire } = manualClock(SEARCH_NOW);
	const store = createSearchStore(fake.port, clock, { debounceMs: 250 });
	const onSaveAsFilter = jest.fn();
	const controls: { current: SearchControls | null } = { current: null };
	await render(
		<SearchScreen
			store={store}
			list={navList}
			labels={navLabels}
			clock={clock}
			onOpenTask={jest.fn()}
			onSaveAsFilter={onSaveAsFilter}
			controls={controls}
		/>,
	);

	await act(async () => {
		controls.current?.type("rent");
	});
	expect(screen.getByLabelText("Search tasks").props.value).toBe("rent");

	await act(async () => {
		expect(controls.current?.tapChip("project")).toBe(true);
	});
	expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
	expect(controls.current?.sheetLine()).toBe(
		"sheet=project ticked=none first=Any",
	);

	await act(async () => {
		expect(controls.current?.pick("Home")).toBe(true);
	});
	await act(async () => {
		fire();
	});
	await act(async () => {});
	expect(
		screen.getByRole("button", { name: "Project: Home" }),
	).toBeOnTheScreen();
	expect(controls.current?.sheetLine()).toBe(
		"sheet=none ticked=none first=none",
	);
	expect(controls.current?.stateLine()).toMatch(
		/^chips=Project: Home\|Priority\|Label\|Date /,
	);
	expect(controls.current?.stateLine()).toMatch(/ open=2 completed=1$/);

	expect(controls.current?.saveAsFilter()).toBe(true);
	expect(onSaveAsFilter).toHaveBeenCalledTimes(1);
});

test("REQ-004 the dev controls miss with no sheet open, no Save as filter button and no result row", async () => {
	const { clock } = manualClock(SEARCH_NOW);
	const store = createSearchStore(fakeSearchPort().port, clock);
	const controls: { current: SearchControls | null } = { current: null };
	await render(
		<SearchScreen
			store={store}
			list={navList}
			labels={navLabels}
			clock={clock}
			controls={controls}
		/>,
	);

	expect(controls.current?.pick("Home")).toBe(false);
	expect(controls.current?.saveAsFilter()).toBe(false);
	expect(controls.current?.openFirst()).toBe(false);
	expect(controls.current?.stateLine()).toBe(
		"chips=Project|Priority|Label|Date open=- completed=-",
	);
});

test("REQ-004 AC-19 Any in the Project sheet clears the chip", async () => {
	const s = await setup();
	await fireEvent.press(screen.getByRole("button", { name: "Project" }));
	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	await act(async () => {
		s.fire();
	});
	await act(async () => {});
	const sent = s.fake.queries.length;

	await fireEvent.press(screen.getByRole("button", { name: "Project: Home" }));
	await fireEvent.press(screen.getByRole("radio", { name: "Any" }));
	await act(async () => {
		s.fire();
	});
	await act(async () => {});

	expect(screen.getByRole("button", { name: "Project" })).toBeOnTheScreen();
	expect(screen.queryByRole("button", { name: "Project: Home" })).toBeNull();
	expect(s.fake.queries).toHaveLength(sent);
	expect(screen.getByText(SEARCH_IDLE_TEXT)).toBeOnTheScreen();
});
