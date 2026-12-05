// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react-native";
import type { ConnectResult } from "@waw/api-contract/connect";
import type { ProjectListView, ProjectView } from "@waw/api-contract/today";
import {
	type EditProjectMode,
	EditProjectScreen,
	type EditProjectScreenProps,
} from "./EditProjectScreen";

type Reply<T> = ConnectResult<T>;

const HOME_ID = "00000000-0000-4000-8000-0000000000a1";
const WORK_ID = "00000000-0000-4000-8000-0000000000a2";
const KID_ID = "00000000-0000-4000-8000-0000000000a3";
const CREATED = "2026-10-01T08:00:00.000Z";

const home: ProjectView = {
	id: HOME_ID,
	name: "Home",
	color: "red",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: CREATED,
	openTasks: 5,
};
const work: ProjectView = {
	id: WORK_ID,
	name: "Work",
	color: "blue",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: CREATED,
	openTasks: 2,
};
const garage: ProjectView = {
	id: KID_ID,
	name: "Garage",
	color: "green",
	parentId: HOME_ID,
	pinned: false,
	archivedAt: null,
	createdAt: CREATED,
	openTasks: 1,
};
const list: ProjectListView = {
	projects: [home, work, garage],
	counts: { inbox: 0, today: 0 },
};

type Fakes = {
	create: jest.Mock<Promise<Reply<ProjectView>>, [unknown]>;
	update: jest.Mock<Promise<Reply<ProjectView>>, [string, unknown]>;
	props: EditProjectScreenProps;
};

function fakes(
	mode: EditProjectMode,
	extra: Partial<EditProjectScreenProps> = {},
): Fakes {
	const create = jest.fn<Promise<Reply<ProjectView>>, [unknown]>(async () => ({
		ok: true as const,
		value: home,
	}));
	const update = jest.fn<Promise<Reply<ProjectView>>, [string, unknown]>(
		async () => ({ ok: true as const, value: home }),
	);
	return {
		create,
		update,
		props: {
			mode,
			list,
			projects: {
				create,
				update,
				remove: jest.fn(async () => ({ ok: true as const, value: null })),
				cascade: jest.fn(async () => ({
					ok: true as const,
					value: { tasks: 7, sections: 3, subProjects: 1 },
				})),
			} as unknown as EditProjectScreenProps["projects"],
			deleting: false,
			onDeletingChange: jest.fn(),
			onBack: jest.fn(),
			onSaved: jest.fn(),
			onDeleted: jest.fn(),
			onChanged: jest.fn(),
			onUnauthorized: jest.fn(async () => {}),
			...extra,
		},
	};
}

function editing(
	project: ProjectView,
	extra?: Partial<EditProjectScreenProps>,
) {
	return fakes({ kind: "edit", project }, extra);
}

function button(name: string) {
	return screen.getByRole("button", { name });
}

function isDisabled(name: string): boolean {
	return Boolean(button(name).props.accessibilityState?.disabled);
}

function nameField() {
	return screen.getByLabelText("Name");
}

const SAVE_FAILED = "Couldn't save. Check the connection and try again.";

test("REQ-002 Save sends only changed keys and refreshes nav", async () => {
	const { update, props } = editing(home);
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "House");
	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Pin to the top of Browse" }),
	);
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
	expect(update).toHaveBeenCalledWith(HOME_ID, { name: "House", pinned: true });
	await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
	expect(props.onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 name-taken shows 'A project with this name exists' under the name and keeps the screen", async () => {
	const { update, props } = editing(home);
	update.mockResolvedValue({ ok: false, error: "name-taken" });
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "House");
	await fireEvent.press(button("Save"));

	expect(
		await screen.findByText("A project with this name exists"),
	).toBeOnTheScreen();
	expect(update).toHaveBeenCalledTimes(1);
	expect(props.onSaved).not.toHaveBeenCalled();
	expect(nameField().props.value).toBe("House");
});

test("REQ-002 a failed save keeps the values and Save re-sends the same body", async () => {
	const { update, props } = editing(home);
	update.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "House");
	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Pin to the top of Browse" }),
	);
	await fireEvent.press(button("Save"));

	expect(await screen.findByText(SAVE_FAILED)).toBeOnTheScreen();
	expect(isDisabled("Save")).toBe(false);
	expect(nameField().props.value).toBe("House");
	expect(props.onSaved).not.toHaveBeenCalled();

	await fireEvent.press(button("Save"));

	await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
	expect(update).toHaveBeenNthCalledWith(1, HOME_ID, {
		name: "House",
		pinned: true,
	});
	expect(update).toHaveBeenNthCalledWith(2, HOME_ID, {
		name: "House",
		pinned: true,
	});
});

test("REQ-002 the cap shows 'You can have at most 500 projects.'", async () => {
	const { create, props } = fakes({ kind: "new", existing: 500 });
	create.mockResolvedValue({ ok: false, error: "limit-reached" });
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "Garden");
	await fireEvent.press(button("Add project"));

	expect(
		await screen.findByText("You can have at most 500 projects."),
	).toBeOnTheScreen();
	expect(create).toHaveBeenCalledTimes(1);
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("REQ-002 the parent list excludes itself and sub-projects; a project with sub-projects shows the list disabled", async () => {
	const forWork = editing(work);
	const view = await render(<EditProjectScreen {...forWork.props} />);

	expect(
		screen.getByRole("radio", { name: "None, top level" }),
	).toBeOnTheScreen();
	expect(screen.getByRole("radio", { name: "Home" })).toBeOnTheScreen();
	expect(screen.queryByRole("radio", { name: "Work" })).toBeNull();
	expect(screen.queryByRole("radio", { name: "Garage" })).toBeNull();
	expect(
		screen.getByRole("radio", { name: "Home" }).props.accessibilityState,
	).toMatchObject({ disabled: false });

	await view.unmount();
	const forHome = editing(home);
	await render(<EditProjectScreen {...forHome.props} />);

	for (const name of ["None, top level", "Work"]) {
		expect(
			screen.getByRole("radio", { name }).props.accessibilityState,
		).toMatchObject({ disabled: true });
	}
	expect(screen.queryByRole("radio", { name: "Home" })).toBeNull();
	expect(screen.queryByRole("radio", { name: "Garage" })).toBeNull();
});

test("REQ-002 Archive sends {archived:true}", async () => {
	const { update, props } = editing(home);
	await render(<EditProjectScreen {...props} />);

	await fireEvent.press(button("Archive"));

	await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
	expect(update).toHaveBeenCalledWith(HOME_ID, { archived: true });
	await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
});

test("REQ-002 New project preselects the rotation colour and sends POST", async () => {
	const { create, props } = fakes({ kind: "new", existing: 1 });
	await render(<EditProjectScreen {...props} />);

	expect(screen.getByRole("header", { name: "New project" })).toBeOnTheScreen();
	expect(screen.getByRole("radio", { name: "Blue" })).toBeChecked();
	expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

	await fireEvent.changeText(nameField(), "Garden");
	await fireEvent.press(button("Add project"));

	await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
	expect(create).toHaveBeenCalledWith({ name: "Garden", color: "blue" });
	await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
	expect(props.onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 Save is disabled with its label while saving", async () => {
	const { update, props } = editing(home);
	let answer: (result: Reply<ProjectView>) => void = () => {};
	update.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "House");
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(isDisabled("Save")).toBe(true));
	expect(button("Save")).toBeOnTheScreen();
	expect(update).toHaveBeenCalledTimes(1);

	await act(async () => {
		answer({ ok: true, value: home });
	});

	await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
});

test("REQ-002 a save that answers after Back refreshes without navigating", async () => {
	const { update, props } = editing(home);
	let answer: (result: Reply<ProjectView>) => void = () => {};
	update.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	const view = await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "House");
	await fireEvent.press(button("Save"));
	await waitFor(() => expect(update).toHaveBeenCalledTimes(1));

	await view.unmount();
	await act(async () => {
		answer({ ok: true, value: home });
	});

	expect(props.onChanged).toHaveBeenCalledTimes(1);
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("REQ-002 a blank name shows 'Type a name for the project.' and sends nothing", async () => {
	const { update, create, props } = editing(home);
	await render(<EditProjectScreen {...props} />);

	await fireEvent.changeText(nameField(), "   ");
	await fireEvent.press(button("Save"));

	expect(
		await screen.findByText("Type a name for the project."),
	).toBeOnTheScreen();
	expect(update).not.toHaveBeenCalled();
	expect(create).not.toHaveBeenCalled();
	expect(props.onSaved).not.toHaveBeenCalled();
});

test("REQ-002 the screen shows the summary card Home · 5 tasks, Name, Color, Inside another project, Pin to the top of Browse, Archive and Delete project", async () => {
	const { props } = editing(home);
	await render(<EditProjectScreen {...props} />);

	expect(
		screen.getByRole("header", { name: "Edit project" }),
	).toBeOnTheScreen();
	expect(button("Save")).toBeOnTheScreen();
	expect(screen.getByText("Home")).toBeOnTheScreen();
	expect(screen.getByText("5 tasks")).toBeOnTheScreen();
	expect(screen.getByLabelText("Name")).toBeOnTheScreen();
	expect(screen.getByText("Color · Red")).toBeOnTheScreen();
	expect(screen.getByText("Inside another project")).toBeOnTheScreen();
	expect(
		screen.getByRole("checkbox", { name: "Pin to the top of Browse" }),
	).toBeOnTheScreen();
	expect(button("Archive")).toBeOnTheScreen();
	expect(button("Delete project")).toBeOnTheScreen();
});

test("REQ-002 Delete project opens the delete confirm", async () => {
	const { props } = editing(home);
	await render(<EditProjectScreen {...props} />);

	await fireEvent.press(button("Delete project"));

	expect(props.onDeletingChange).toHaveBeenCalledTimes(1);
	expect(props.onDeletingChange).toHaveBeenCalledWith(true);
});
