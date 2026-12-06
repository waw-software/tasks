// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react-native";
import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import { useState } from "react";
import {
	type EditLabelActions,
	EditLabelSheet,
	type EditLabelSheetProps,
} from "./EditLabelSheet";

type LabelReply = Awaited<ReturnType<EditLabelSheetProps["labels"]>>;
type UpdateReply = ConnectResult<unknown>;
type RemoveReply = ConnectResult<null>;

const LABEL: EditLabelSheetProps["label"] = {
	id: "L1",
	name: "money",
	color: "green",
};
const SAVE_ERROR = "Couldn't save. Check the connection and try again.";
const DELETE_COPY =
	"Delete @money? It is removed from 6 tasks; the tasks stay.";

const listOk: LabelReply = {
	ok: true,
	value: [{ id: "L1", name: "money", color: "green", openTasks: 3, tasks: 6 }],
};

function button(name: string) {
	return screen.getByRole("button", { name });
}

function isDisabled(name: string): boolean {
	return Boolean(button(name).props.accessibilityState?.disabled);
}

type Fakes = {
	updateLabel: jest.Mock<Promise<UpdateReply>, [string, unknown]>;
	removeLabel: jest.Mock<Promise<RemoveReply>, [string]>;
	labels: jest.Mock<Promise<LabelReply>, []>;
	props: Omit<EditLabelSheetProps, "deleting" | "onDeletingChange">;
};

function fakes(labelsImpl?: () => Promise<LabelReply>): Fakes {
	const updateLabel = jest.fn<Promise<UpdateReply>, [string, unknown]>(
		async () => ({ ok: true, value: null }),
	);
	const removeLabel = jest.fn<Promise<RemoveReply>, [string]>(async () => ({
		ok: true,
		value: null,
	}));
	const labels = jest.fn<Promise<LabelReply>, []>(
		labelsImpl ?? (async () => listOk),
	);
	return {
		updateLabel,
		removeLabel,
		labels,
		props: {
			open: true,
			label: LABEL,
			bridge: { updateLabel, removeLabel } as unknown as Pick<
				ProjectsBridge,
				"updateLabel" | "removeLabel"
			>,
			labels,
			onClose: jest.fn(),
			onSaved: jest.fn(),
			onDeleted: jest.fn(),
			onChanged: jest.fn(),
			onUnauthorized: jest.fn(async () => {}),
		},
	};
}

/** Holds `deleting`, as the navigation does. */
function Harness(p: Fakes["props"]) {
	const [deleting, setDeleting] = useState(false);
	return (
		<EditLabelSheet {...p} deleting={deleting} onDeletingChange={setDeleting} />
	);
}

function nameField() {
	return screen.getByLabelText("Name");
}

test("REQ-002 rename case-only is sent; 'A label with this name exists' on name-taken", async () => {
	const f = fakes();
	await render(<Harness {...f.props} />);

	await fireEvent.changeText(nameField(), "Money");
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(f.updateLabel).toHaveBeenCalledTimes(1));
	expect(f.updateLabel).toHaveBeenCalledWith("L1", { name: "Money" });
	await waitFor(() => expect(f.props.onSaved).toHaveBeenCalledTimes(1));

	// A name that is taken, on a fresh opening.
	await screen.unmount();
	const taken = fakes();
	taken.updateLabel.mockResolvedValue({ ok: false, error: "name-taken" });
	await render(<Harness {...taken.props} />);
	await fireEvent.changeText(nameField(), "Work");
	await fireEvent.press(button("Save"));

	expect(await screen.findByText("A label with this name exists")).toBeTruthy();
	expect(taken.props.onSaved).not.toHaveBeenCalled();
	expect(screen.getByText("Edit label")).toBeTruthy();
});

test("REQ-002 colour picker has four hues: green, blue, amber, violet; choosing blue and Save sends {color:'blue'} only", async () => {
	const f = fakes();
	await render(<Harness {...f.props} />);

	expect(
		screen.getAllByRole("radio").map((node) => node.props.accessibilityLabel),
	).toEqual(["Green", "Blue", "Amber", "Violet"]);

	await fireEvent.press(screen.getByRole("radio", { name: "Blue" }));
	await fireEvent.press(button("Save"));

	await waitFor(() => expect(f.updateLabel).toHaveBeenCalledTimes(1));
	expect(f.updateLabel).toHaveBeenCalledWith("L1", { color: "blue" });
});

test("REQ-002 Delete label refreshes the list first and shows the Q13 copy with the label's tasks count (not openTasks), then deletes and refreshes nav", async () => {
	let answer: (reply: LabelReply) => void = () => {};
	const f = fakes(
		() =>
			new Promise<LabelReply>((resolve) => {
				answer = resolve;
			}),
	);
	await render(<Harness {...f.props} />);

	await fireEvent.press(button("Delete label"));

	await waitFor(() => expect(f.labels).toHaveBeenCalledTimes(1));
	expect(f.removeLabel).not.toHaveBeenCalled();
	expect(isDisabled("Delete")).toBe(true);

	await act(async () => {
		answer(listOk);
	});
	expect(await screen.findByText(DELETE_COPY)).toBeTruthy();
	expect(isDisabled("Delete")).toBe(false);

	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(f.props.onDeleted).toHaveBeenCalledTimes(1));
	expect(f.removeLabel).toHaveBeenCalledTimes(1);
	expect(f.removeLabel).toHaveBeenCalledWith("L1");
	expect(f.props.onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 a failed save keeps the values and Save re-sends the same body", async () => {
	const f = fakes();
	f.updateLabel
		.mockResolvedValueOnce({ ok: false, error: "unreachable" })
		.mockResolvedValueOnce({ ok: true, value: null });
	await render(<Harness {...f.props} />);

	await fireEvent.changeText(nameField(), "cash");
	await fireEvent.press(screen.getByRole("radio", { name: "Amber" }));
	await fireEvent.press(button("Save"));

	expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
	expect(f.props.onSaved).not.toHaveBeenCalled();
	expect(nameField().props.value).toBe("cash");
	expect(screen.getByRole("radio", { name: "Amber" })).toBeChecked();
	expect(isDisabled("Save")).toBe(false);

	await fireEvent.press(button("Save"));

	await waitFor(() => expect(f.updateLabel).toHaveBeenCalledTimes(2));
	expect(f.updateLabel).toHaveBeenNthCalledWith(1, "L1", {
		name: "cash",
		color: "amber",
	});
	expect(f.updateLabel).toHaveBeenNthCalledWith(2, "L1", {
		name: "cash",
		color: "amber",
	});
	await waitFor(() => expect(f.props.onSaved).toHaveBeenCalledTimes(1));
});

test("REQ-002 a failed label refresh shows Retry and keeps Delete disabled", async () => {
	const f = fakes(async () => ({ ok: false, error: "unreachable" }));
	await render(<Harness {...f.props} />);

	await fireEvent.press(button("Delete label"));

	expect(
		await screen.findByText(
			"Couldn't load the label. Check the connection and try again.",
		),
	).toBeTruthy();
	expect(isDisabled("Delete")).toBe(true);
	expect(f.removeLabel).not.toHaveBeenCalled();

	await fireEvent.press(button("Retry"));
	await waitFor(() => expect(f.labels).toHaveBeenCalledTimes(2));
	expect(isDisabled("Delete")).toBe(true);
});

test("REQ-002 a failed delete keeps the confirm with the error", async () => {
	const f = fakes();
	f.removeLabel.mockResolvedValue({ ok: false, error: "unreachable" });
	await render(<Harness {...f.props} />);
	await fireEvent.press(button("Delete label"));
	await screen.findByText(DELETE_COPY);

	await fireEvent.press(button("Delete"));

	expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
	expect(f.props.onDeleted).not.toHaveBeenCalled();
	expect(screen.getByText(DELETE_COPY)).toBeTruthy();
});

test("REQ-004 Show tasks shows only with onShowTasks", async () => {
	const without = fakes();
	await render(<Harness {...without.props} />);

	expect(screen.queryByRole("button", { name: "Show tasks" })).toBeNull();

	await screen.unmount();
	const onShowTasks = jest.fn();
	const actions: { current: EditLabelActions | null } = { current: null };
	const withIt = fakes();
	await render(
		<Harness {...withIt.props} onShowTasks={onShowTasks} actions={actions} />,
	);

	await fireEvent.press(button("Show tasks"));

	expect(onShowTasks).toHaveBeenCalledTimes(1);

	let shown = false;
	await act(async () => {
		shown = actions.current?.showTasks() ?? false;
	});

	expect(shown).toBe(true);
	expect(onShowTasks).toHaveBeenCalledTimes(2);

	await screen.unmount();
	const bare: { current: EditLabelActions | null } = { current: null };
	const none = fakes();
	await render(<Harness {...none.props} actions={bare} />);

	expect(bare.current?.showTasks()).toBe(false);
});
