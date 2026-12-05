// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react-native";
import type {
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type {
	ProjectTasksView,
	ProjectView,
	SectionView,
	TaskView,
} from "@waw/api-contract/today";
import {
	archivedTasksFixture,
	billsSection,
	homeRef,
	homeTasksFixture,
	plainTasksFixture,
	repairsSection,
	SECTION_IDS,
	type SectionWithCount,
} from "../task-detail/task-detail-fixtures";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail";
import { FIXTURE_DATE } from "../today/today-fixtures";
import {
	ARCHIVED_TEXT,
	GONE_TEXT,
	PROJECT_EMPTY,
	ProjectScreen,
	type ProjectScreenProps,
} from "./ProjectScreen";
import { SECTION_LIMIT_TEXT, SECTION_NAME_TAKEN_TEXT } from "./useProjectView";

type Reply<T> = ConnectResult<T>;

type Fakes = {
	load: jest.Mock<Promise<Reply<ProjectTasksView>>, [string]>;
	createSection: jest.Mock<Promise<Reply<SectionView>>, [string, string]>;
	renameSection: jest.Mock<Promise<Reply<SectionView>>, [string, string]>;
	removeSection: jest.Mock<Promise<Reply<null>>, [string]>;
	update: jest.Mock<Promise<Reply<ProjectView>>, [string, unknown]>;
	setCompleted: jest.Mock<Promise<Reply<TaskView>>, [string, boolean, string?]>;
	props: ProjectScreenProps;
};

const sectionOk: Reply<SectionView> = { ok: true, value: billsSection };
const goneOk: Reply<null> = { ok: true, value: null };

function fakes(
	view: Reply<ProjectTasksView> = { ok: true, value: homeTasksFixture },
	extra: Partial<ProjectScreenProps> = {},
): Fakes {
	const load = jest.fn<Promise<Reply<ProjectTasksView>>, [string]>(
		async () => view,
	);
	const createSection = jest.fn<Promise<Reply<SectionView>>, [string, string]>(
		async () => sectionOk,
	);
	const renameSection = jest.fn<Promise<Reply<SectionView>>, [string, string]>(
		async () => sectionOk,
	);
	const removeSection = jest.fn<Promise<Reply<null>>, [string]>(
		async () => goneOk,
	);
	const update = jest.fn<Promise<Reply<ProjectView>>, [string, unknown]>(
		async () => ({
			ok: true as const,
			value: homeTasksFixture.project as unknown as ProjectView,
		}),
	);
	const setCompleted = jest.fn<
		Promise<Reply<TaskView>>,
		[string, boolean, string?]
	>(async () => ({
		ok: true as const,
		value: homeTasksFixture.tasks[0] as TaskView,
	}));
	const id = view.ok === true ? view.value.project.id : (homeRef.id as string);
	return {
		load,
		createSection,
		renameSection,
		removeSection,
		update,
		setCompleted,
		props: {
			id,
			projects: {
				tasks: load,
				createSection,
				renameSection,
				removeSection,
				update,
			} as unknown as ProjectsBridge,
			tasks: { setCompleted } as unknown as TasksBridge,
			changes: 0,
			today: () => FIXTURE_DATE,
			onBack: jest.fn(),
			onChanged: jest.fn(),
			onLoadFailed: jest.fn(),
			onUnauthorized: jest.fn(async () => {}),
			...extra,
		},
	};
}

function withSections(sections: SectionWithCount[]): ProjectTasksView {
	return { ...homeTasksFixture, sections } as ProjectTasksView;
}

function field() {
	return screen.getByLabelText("Section name");
}

function button(name: string) {
	return screen.getByRole("button", { name });
}

function isDisabled(name: string): boolean {
	return Boolean(button(name).props.accessibilityState?.disabled);
}

test("REQ-002 AC-07 sections with counts, No section last, Add section adds one", async () => {
	const errands: SectionWithCount = {
		id: "00000000-0000-4000-8000-0000000000d9",
		projectId: homeRef.id,
		name: "Errands",
		createdAt: "2026-10-12T08:00:00.000Z",
		tasks: 0,
	};
	const { load, createSection, props } = fakes();
	const view = await render(<ProjectScreen {...props} />);

	expect(await screen.findByText("5 tasks")).toBeOnTheScreen();
	expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
	expect(
		screen.getByTestId("marker-red", { includeHiddenElements: true }),
	).toBeTruthy();
	const headers = () =>
		screen
			.getAllByRole("header", {
				name: /^(Bills|Repairs|Errands|No section) \d+$/,
			})
			.map((header) => header.props.accessibilityLabel);
	expect(headers()).toEqual(["Bills 2", "Repairs 2", "No section 1"]);

	await fireEvent.press(button("Add section"));
	await fireEvent.changeText(field(), "Errands");
	load.mockResolvedValue({
		ok: true,
		value: withSections([billsSection, repairsSection, errands]),
	});
	await fireEvent.press(button("Add section"));

	await waitFor(() => expect(createSection).toHaveBeenCalledTimes(1));
	expect(createSection).toHaveBeenCalledWith(homeRef.id, "Errands");
	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));

	await view.rerender(<ProjectScreen {...props} changes={1} />);
	await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
	await waitFor(() =>
		expect(headers()).toEqual([
			"Bills 2",
			"Repairs 2",
			"Errands 0",
			"No section 1",
		]),
	);
});

test("REQ-002 AC-07 rename via … menu; a name-taken refusal shows 'A section with this name exists' and keeps the text", async () => {
	const { renameSection, props } = fakes();
	renameSection.mockResolvedValue({ ok: false, error: "name-taken" });
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Rename"));
	expect(field().props.value).toBe("Bills");
	await fireEvent.changeText(field(), "Repairs");
	await fireEvent.press(button("Save"));

	expect(await screen.findByText(SECTION_NAME_TAKEN_TEXT)).toBeOnTheScreen();
	expect(SECTION_NAME_TAKEN_TEXT).toBe("A section with this name exists");
	expect(renameSection).toHaveBeenCalledTimes(1);
	expect(renameSection).toHaveBeenCalledWith(SECTION_IDS.bills, "Repairs");
	expect(field().props.value).toBe("Repairs");

	await fireEvent.press(button("Save"));

	await waitFor(() => expect(renameSection).toHaveBeenCalledTimes(2));
	expect(renameSection).toHaveBeenLastCalledWith(SECTION_IDS.bills, "Repairs");
});

test("REQ-002 AC-07 a section cap shows 'A project can have at most 200 sections.' and keeps the text", async () => {
	const { createSection, props } = fakes();
	createSection.mockResolvedValue({ ok: false, error: "limit-reached" });
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Add section"));
	await fireEvent.changeText(field(), "Errands");
	await fireEvent.press(button("Add section"));

	expect(await screen.findByText(SECTION_LIMIT_TEXT)).toBeOnTheScreen();
	expect(SECTION_LIMIT_TEXT).toBe("A project can have at most 200 sections.");
	expect(createSection).toHaveBeenCalledWith(homeRef.id, "Errands");
	expect(field().props.value).toBe("Errands");
});

test("REQ-002 AC-07 delete confirm uses the section's server count and removes the section", async () => {
	const { load, removeSection, props } = fakes();
	const view = await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Delete"));

	expect(
		screen.getByText("Delete section “Bills”? Its 4 tasks will be deleted."),
	).toBeOnTheScreen();
	expect(button("Cancel")).toBeOnTheScreen();
	load.mockResolvedValue({
		ok: true,
		value: withSections([repairsSection]),
	});
	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(removeSection).toHaveBeenCalledTimes(1));
	expect(removeSection).toHaveBeenCalledWith(SECTION_IDS.bills);
	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));

	await view.rerender(<ProjectScreen {...props} changes={1} />);
	await waitFor(() =>
		expect(screen.queryByRole("header", { name: /^Bills \d+$/ })).toBeNull(),
	);
	expect(
		screen.getByRole("header", { name: /^Repairs \d+$/ }),
	).toBeOnTheScreen();
});

test("REQ-002 AC-07 a failed section delete keeps the confirm open with the error and Delete re-sends", async () => {
	const { removeSection, props } = fakes();
	let answer: (result: Reply<null>) => void = () => {};
	removeSection.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Delete"));
	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(isDisabled("Delete")).toBe(true));
	expect(button("Delete")).toBeOnTheScreen();
	expect(removeSection).toHaveBeenCalledTimes(1);

	await act(async () => {
		answer({ ok: false, error: "unreachable" });
	});

	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeOnTheScreen();
	expect(
		screen.getByText("Delete section “Bills”? Its 4 tasks will be deleted."),
	).toBeOnTheScreen();
	expect(isDisabled("Delete")).toBe(false);

	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(removeSection).toHaveBeenCalledTimes(2));
	expect(removeSection).toHaveBeenLastCalledWith(SECTION_IDS.bills);
});

test("REQ-002 AC-07 a failed rename followed by a failed re-read keeps the field with its text, and Save re-sends", async () => {
	const { load, renameSection, props } = fakes();
	renameSection.mockResolvedValue({ ok: false, error: "unreachable" });
	const view = await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Rename"));
	await fireEvent.changeText(field(), "Paperwork");
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	load.mockResolvedValue({ ok: false, error: "unreachable" });
	await view.rerender(<ProjectScreen {...props} changes={1} />);
	await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeOnTheScreen();
	expect(field().props.value).toBe("Paperwork");
	expect(screen.getByRole("header", { name: "Repairs 2" })).toBeOnTheScreen();

	await fireEvent.press(button("Save"));

	await waitFor(() => expect(renameSection).toHaveBeenCalledTimes(2));
	expect(renameSection).toHaveBeenLastCalledWith(
		SECTION_IDS.bills,
		"Paperwork",
	);
});

test("REQ-002 AC-07 a failed section delete followed by a failed re-read keeps the confirm open and Delete re-sends", async () => {
	const { load, removeSection, props } = fakes();
	removeSection.mockResolvedValue({ ok: false, error: "unreachable" });
	const view = await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Delete"));
	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	load.mockResolvedValue({ ok: false, error: "unreachable" });
	await view.rerender(<ProjectScreen {...props} changes={1} />);
	await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeOnTheScreen();
	expect(
		screen.getByText("Delete section “Bills”? Its 4 tasks will be deleted."),
	).toBeOnTheScreen();
	expect(screen.getByRole("header", { name: "Repairs 2" })).toBeOnTheScreen();

	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(removeSection).toHaveBeenCalledTimes(2));
	expect(removeSection).toHaveBeenLastCalledWith(SECTION_IDS.bills);
});

test("REQ-002 AC-07 while a section save is pending the name field and Cancel are disabled", async () => {
	const { createSection, renameSection, props } = fakes();
	let finishRename: (result: Reply<SectionView>) => void = () => {};
	renameSection.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finishRename = resolve;
			}),
	);
	let finishAdd: (result: Reply<SectionView>) => void = () => {};
	createSection.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finishAdd = resolve;
			}),
	);
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Section actions for Bills"));
	await fireEvent.press(button("Rename"));
	await fireEvent.changeText(field(), "Paperwork");
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(isDisabled("Save")).toBe(true));
	expect(field().props.editable).toBe(false);
	expect(isDisabled("Cancel")).toBe(true);

	await act(async () => {
		finishRename(sectionOk);
	});

	await waitFor(() =>
		expect(screen.queryByLabelText("Section name")).toBeNull(),
	);
	expect(renameSection).toHaveBeenCalledTimes(1);

	await fireEvent.press(button("Add section"));
	await fireEvent.changeText(field(), "Errands");
	await fireEvent.press(button("Add section"));

	await waitFor(() => expect(createSection).toHaveBeenCalledTimes(1));
	await waitFor(() => expect(isDisabled("Add section")).toBe(true));
	expect(field().props.editable).toBe(false);
	expect(isDisabled("Cancel")).toBe(true);

	await act(async () => {
		finishAdd(sectionOk);
	});

	await waitFor(() =>
		expect(screen.queryByLabelText("Section name")).toBeNull(),
	);
});

test("REQ-002 archived project: no checkboxes, banner, Unarchive calls update {archived:false}", async () => {
	const onOpenTask = jest.fn();
	const onEdit = jest.fn();
	const { update, props } = fakes(
		{ ok: true, value: archivedTasksFixture },
		{ onOpenTask, onEdit },
	);
	let answer: (result: Reply<ProjectView>) => void = () => {};
	update.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	await render(<ProjectScreen {...props} />);

	expect(await screen.findByText(ARCHIVED_TEXT)).toBeOnTheScreen();
	expect(ARCHIVED_TEXT).toBe("This project is archived.");
	expect(screen.getByText("Close the old account")).toBeOnTheScreen();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	expect(screen.queryByRole("button", { name: "Add section" })).toBeNull();
	expect(screen.queryByRole("button", { name: /^Section actions/ })).toBeNull();
	expect(screen.queryByRole("button", { name: "Edit project" })).toBeNull();

	await fireEvent.press(screen.getByText("Close the old account"));
	expect(onOpenTask).not.toHaveBeenCalled();

	await fireEvent.press(button("Unarchive"));

	await waitFor(() => expect(isDisabled("Unarchive")).toBe(true));
	expect(update).toHaveBeenCalledTimes(1);
	expect(update).toHaveBeenCalledWith(archivedTasksFixture.project.id, {
		archived: false,
	});
	expect(props.onChanged).not.toHaveBeenCalled();

	await act(async () => {
		answer({ ok: false, error: "unreachable" });
	});

	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeOnTheScreen();
	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	expect(isDisabled("Unarchive")).toBe(false);

	await fireEvent.press(button("Unarchive"));

	await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(2));
});

test("REQ-002 AC-07 N completed · Show", async () => {
	const { props } = fakes();
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");
	expect(screen.queryByText("Call the plumber")).toBeNull();

	await fireEvent.press(button("1 completed · Show"));

	expect(screen.getByText("Call the plumber")).toBeOnTheScreen();
	expect(
		screen.getByRole("checkbox", { name: "Call the plumber" }).props
			.accessibilityState,
	).toMatchObject({ checked: true });
	expect(button("1 completed · Hide")).toBeOnTheScreen();

	await fireEvent.press(button("1 completed · Hide"));

	expect(screen.queryByText("Call the plumber")).toBeNull();
	expect(button("1 completed · Show")).toBeOnTheScreen();
});

test("REQ-002 AC-07 a project without sections shows a plain list without No section", async () => {
	const { props } = fakes({ ok: true, value: plainTasksFixture });
	await render(<ProjectScreen {...props} />);

	expect(await screen.findByText("2 tasks")).toBeOnTheScreen();
	expect(screen.queryByRole("header", { name: /^No section/ })).toBeNull();
	expect(screen.getByText("Review the pull request")).toBeOnTheScreen();
	expect(screen.getByText("Send the invoice to the client")).toBeOnTheScreen();
});

test("REQ-002 an empty project shows No tasks in this project yet.", async () => {
	const { props } = fakes({
		ok: true,
		value: {
			...plainTasksFixture,
			count: 0,
			tasks: [],
			completed: { tasks: [], count: 0 },
		},
	});
	await render(<ProjectScreen {...props} />);

	expect(await screen.findByText(PROJECT_EMPTY)).toBeOnTheScreen();
	expect(PROJECT_EMPTY).toBe("No tasks in this project yet.");
});

test("REQ-004 a deleted project shows This project no longer exists. and Back calls onBack", async () => {
	const { props } = fakes({ ok: false, error: "not-found" });
	await render(<ProjectScreen {...props} />);

	expect(await screen.findByText(GONE_TEXT)).toBeOnTheScreen();
	expect(GONE_TEXT).toBe("This project no longer exists.");

	await fireEvent.press(button("Back"));
	expect(props.onBack).toHaveBeenCalledTimes(1);
});

test("REQ-002 completing a row waits for the answer with the checkbox disabled, then calls onChanged; a failure shows Something went wrong", async () => {
	const { setCompleted, props } = fakes();
	let answer: (result: Reply<TaskView>) => void = () => {};
	setCompleted.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");
	const checkbox = () => screen.getByRole("checkbox", { name: "Buy milk" });

	await fireEvent.press(checkbox());

	await waitFor(() =>
		expect(checkbox().props.accessibilityState).toMatchObject({
			disabled: true,
		}),
	);
	expect(setCompleted).toHaveBeenCalledTimes(1);
	expect(setCompleted).toHaveBeenCalledWith(
		homeTasksFixture.tasks[4]?.id,
		true,
		FIXTURE_DATE,
	);
	expect(props.onChanged).not.toHaveBeenCalled();

	await act(async () => {
		answer({ ok: true, value: homeTasksFixture.tasks[4] as TaskView });
	});

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	expect(checkbox().props.accessibilityState?.disabled).toBeFalsy();

	setCompleted.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	await fireEvent.press(checkbox());

	expect(
		await screen.findByText("Something went wrong. Try again."),
	).toBeOnTheScreen();
	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(2));
});

test("REQ-002 the edit pencil shows only when onEdit is given and calls it with the project id", async () => {
	const without = fakes();
	const view = await render(<ProjectScreen {...without.props} />);
	await screen.findByText("5 tasks");
	expect(screen.queryByRole("button", { name: "Edit project" })).toBeNull();
	await view.unmount();

	const onEdit = jest.fn();
	const withEdit = fakes(undefined, { onEdit });
	await render(<ProjectScreen {...withEdit.props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(button("Edit project"));

	expect(onEdit).toHaveBeenCalledTimes(1);
	expect(onEdit).toHaveBeenCalledWith(homeRef.id);
});

test("REQ-002 a load error shows Retry and calls onLoadFailed; a 401 calls onUnauthorized", async () => {
	const failing = fakes({ ok: false, error: "unreachable" });
	const view = await render(<ProjectScreen {...failing.props} />);

	expect(
		await screen.findByText("The server did not answer. Try again."),
	).toBeOnTheScreen();
	expect(button("Retry")).toBeOnTheScreen();
	expect(failing.props.onLoadFailed).toHaveBeenCalledTimes(1);
	expect(failing.props.onLoadFailed).toHaveBeenCalledWith("unreachable");
	expect(failing.props.onUnauthorized).not.toHaveBeenCalled();

	await view.unmount();
	const denied = fakes({ ok: false, error: "unauthorized" });
	await render(<ProjectScreen {...denied.props} />);

	await waitFor(() =>
		expect(denied.props.onUnauthorized).toHaveBeenCalledTimes(1),
	);
	expect(denied.props.onLoadFailed).not.toHaveBeenCalled();
});

test("REQ-002 pressing a row of a live project calls onOpenTask with its id", async () => {
	const onOpenTask = jest.fn();
	const { props } = fakes(undefined, { onOpenTask });
	await render(<ProjectScreen {...props} />);
	await screen.findByText("5 tasks");

	await fireEvent.press(screen.getByText("Electricity bill"));

	expect(onOpenTask).toHaveBeenCalledTimes(1);
	expect(onOpenTask).toHaveBeenCalledWith(homeTasksFixture.tasks[1]?.id);
});
