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
import {
	CASCADE_ERROR_TEXT,
	DeleteProjectConfirm,
	type DeleteProjectConfirmProps,
} from "./DeleteProjectConfirm";

type CascadeReply = Awaited<ReturnType<ProjectsBridge["cascade"]>>;
type CascadeCountsView = Extract<CascadeReply, { ok: true }>["value"];
type RemoveReply = ConnectResult<null>;

const HOME = { id: "P-HOME", name: "Home" };
const COUNTS: CascadeCountsView = { tasks: 7, sections: 3, subProjects: 1 };
const COPY_Q1 = /Its 7 tasks, 3 sections and 1 sub-project will be deleted\./;

function button(name: string) {
	return screen.getByRole("button", { name });
}

function isDisabled(name: string): boolean {
	return Boolean(button(name).props.accessibilityState?.disabled);
}

function setup(
	cascade: jest.Mock<Promise<CascadeReply>, [string]>,
	remove: jest.Mock<Promise<RemoveReply>, [string]>,
	extra: Partial<DeleteProjectConfirmProps> = {},
) {
	const props: DeleteProjectConfirmProps = {
		open: true,
		project: HOME,
		projects: { cascade, remove } as unknown as Pick<
			ProjectsBridge,
			"cascade" | "remove"
		>,
		onCancel: jest.fn(),
		onDeleted: jest.fn(),
		onChanged: jest.fn(),
		onUnauthorized: jest.fn(async () => {}),
		...extra,
	};
	return props;
}

const loaded = () =>
	jest.fn<Promise<CascadeReply>, [string]>(async () => ({
		ok: true,
		value: COUNTS,
	}));
const removed = () =>
	jest.fn<Promise<RemoveReply>, [string]>(async () => ({
		ok: true,
		value: null,
	}));

test("REQ-002 the confirm fetches cascade counts on open: Delete is disabled while loading; {7,3,1} shows the Q1 copy; a failed load shows Retry and keeps Delete disabled", async () => {
	const waiting: ((reply: CascadeReply) => void)[] = [];
	const cascade = jest.fn<Promise<CascadeReply>, [string]>(
		() =>
			new Promise<CascadeReply>((resolve) => {
				waiting.push(resolve);
			}),
	);
	const props = setup(cascade, removed());
	await render(<DeleteProjectConfirm {...props} />);

	await waitFor(() => expect(cascade).toHaveBeenCalledWith("P-HOME"));
	expect(screen.getByText("Delete “Home”?")).toBeTruthy();
	expect(screen.queryByText(COPY_Q1)).toBeNull();
	expect(isDisabled("Delete")).toBe(true);

	await act(async () => {
		waiting[0]?.({ ok: true, value: COUNTS });
	});
	expect(screen.getByText(COPY_Q1)).toBeTruthy();
	expect(isDisabled("Delete")).toBe(false);

	// A failed load, on a fresh opening.
	await screen.unmount();
	const failing = jest.fn<Promise<CascadeReply>, [string]>(async () => ({
		ok: false,
		error: "unreachable",
	}));
	await render(<DeleteProjectConfirm {...setup(failing, removed())} />);
	expect(await screen.findByText(CASCADE_ERROR_TEXT)).toBeTruthy();
	expect(CASCADE_ERROR_TEXT).toBe("Couldn't load what will be deleted.");
	expect(isDisabled("Delete")).toBe(true);

	await fireEvent.press(button("Retry"));
	await waitFor(() => expect(failing).toHaveBeenCalledTimes(2));
	expect(isDisabled("Delete")).toBe(true);
});

test("REQ-002 confirming deletes and leaves for Browse", async () => {
	const remove = removed();
	const props = setup(loaded(), remove);
	await render(<DeleteProjectConfirm {...props} />);
	await screen.findByText(COPY_Q1);

	await fireEvent.press(button("Delete"));

	await waitFor(() => expect(props.onDeleted).toHaveBeenCalledTimes(1));
	expect(remove).toHaveBeenCalledTimes(1);
	expect(remove).toHaveBeenCalledWith("P-HOME");
	expect(props.onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 a failed delete keeps the confirm with the error and Delete re-sends", async () => {
	const remove = jest
		.fn<Promise<RemoveReply>, [string]>()
		.mockResolvedValueOnce({ ok: false, error: "unreachable" })
		.mockResolvedValueOnce({ ok: true, value: null });
	const props = setup(loaded(), remove);
	await render(<DeleteProjectConfirm {...props} />);
	await screen.findByText(COPY_Q1);

	await fireEvent.press(button("Delete"));

	expect(
		await screen.findByText(
			"Couldn't save. Check the connection and try again.",
		),
	).toBeTruthy();
	expect(props.onDeleted).not.toHaveBeenCalled();
	expect(props.onCancel).not.toHaveBeenCalled();
	expect(screen.getByText(COPY_Q1)).toBeTruthy();

	await fireEvent.press(button("Delete"));
	await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
	expect(remove).toHaveBeenNthCalledWith(2, "P-HOME");
	await waitFor(() => expect(props.onDeleted).toHaveBeenCalledTimes(1));
});

test("REQ-002 Delete and Cancel are disabled while the delete is pending", async () => {
	let settle: (reply: RemoveReply) => void = () => {};
	const remove = jest.fn<Promise<RemoveReply>, [string]>(
		() =>
			new Promise<RemoveReply>((resolve) => {
				settle = resolve;
			}),
	);
	const props = setup(loaded(), remove);
	await render(<DeleteProjectConfirm {...props} />);
	await screen.findByText(COPY_Q1);

	await fireEvent.press(button("Delete"));

	expect(remove).toHaveBeenCalledTimes(1);
	expect(isDisabled("Delete")).toBe(true);
	expect(isDisabled("Cancel")).toBe(true);

	await act(async () => {
		settle({ ok: true, value: null });
	});
	await waitFor(() => expect(props.onDeleted).toHaveBeenCalledTimes(1));
});

test("REQ-002 the actions ref confirms only when the counts are loaded", async () => {
	let answer: (reply: CascadeReply) => void = () => {};
	const cascade = jest.fn<Promise<CascadeReply>, [string]>(
		() =>
			new Promise<CascadeReply>((resolve) => {
				answer = resolve;
			}),
	);
	const remove = removed();
	const actions: NonNullable<DeleteProjectConfirmProps["actions"]> = {
		current: null,
	};
	await render(
		<DeleteProjectConfirm {...setup(cascade, remove, { actions })} />,
	);
	await waitFor(() => expect(cascade).toHaveBeenCalledTimes(1));

	expect(actions.current?.confirmDelete()).toBe(false);
	expect(remove).not.toHaveBeenCalled();

	await act(async () => {
		answer({ ok: true, value: COUNTS });
	});
	await screen.findByText(COPY_Q1);

	let confirmed: boolean | undefined;
	await act(async () => {
		confirmed = actions.current?.confirmDelete();
	});
	expect(confirmed).toBe(true);
	await waitFor(() => expect(remove).toHaveBeenCalledWith("P-HOME"));
});
