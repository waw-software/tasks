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
	InboxView,
	TaskDetailView,
	TaskView,
} from "@waw/api-contract/today";
import {
	homeRef,
	moveList,
	payRentInHome,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures";
import { FIXTURE_DATE, inboxData } from "../today/today-fixtures";
import {
	INBOX_EMPTY,
	INBOX_NOTE,
	InboxList,
	type InboxListProps,
	InboxScreen,
	type InboxScreenProps,
} from "./InboxScreen";

function listProps(props: Partial<InboxListProps> = {}): InboxListProps {
	return {
		load: { status: "ready", inbox: inboxData },
		today: FIXTURE_DATE,
		completeFailed: false,
		pending: new Set(),
		onBack: jest.fn(),
		onRetry: jest.fn(),
		onComplete: jest.fn(),
		...props,
	};
}

// The literal of MOVE_ERROR_TEXT in ./MoveSheet, which this file must not import before it exists.
const MOVE_ERROR_TEXT =
	"Couldn't move the task. Check the connection and try again.";

const returnParcel = inboxData.tasks[1] as TaskView;

type Fakes = {
	inbox: jest.Mock<Promise<ConnectResult<InboxView>>, []>;
	setCompleted: jest.Mock<
		Promise<ConnectResult<TaskView>>,
		[string, boolean, string?]
	>;
	move: jest.Mock<
		Promise<ConnectResult<TaskDetailView>>,
		[string, { projectId: string | null; sectionId: string | null }, string]
	>;
	props: InboxScreenProps;
};

function fakes(
	inbox: ConnectResult<InboxView> = { ok: true, value: inboxData },
	completed: ConnectResult<TaskView> = { ok: true, value: returnParcel },
): Fakes {
	const inboxFn: Fakes["inbox"] = jest.fn(async () => inbox);
	const setCompleted = jest.fn<
		Promise<ConnectResult<TaskView>>,
		[string, boolean, string?]
	>(async () => completed);
	const move = jest.fn<
		ReturnType<ProjectsBridge["move"]>,
		Parameters<ProjectsBridge["move"]>
	>(async () => ({ ok: true, value: payRentInHome }));
	const sections = async (after: string | null) => {
		const page = after === null ? sectionPages[0] : sectionPages[1];
		if (!page) throw new Error("fixture changed");
		return { ok: true as const, value: page };
	};
	return {
		inbox: inboxFn,
		setCompleted,
		move,
		props: {
			list: moveList,
			projects: {
				inbox: inboxFn,
				move,
				sections,
			} as unknown as ProjectsBridge,
			tasks: { setCompleted } as unknown as TasksBridge,
			changes: 0,
			today: () => FIXTURE_DATE,
			onBack: jest.fn(),
			onChanged: jest.fn(),
			onLoadFailed: jest.fn(),
			onUnauthorized: jest.fn(async () => {}),
		},
	};
}

test("REQ-002 AC-06 '3 to sort' and 'No date'", async () => {
	const props = listProps();
	await render(<InboxList {...props} />);

	expect(screen.getByRole("header", { name: "Inbox" })).toBeOnTheScreen();
	expect(screen.getByText("3 to sort")).toBeOnTheScreen();
	expect(screen.getByText(INBOX_NOTE)).toBeOnTheScreen();
	expect(screen.getAllByText("No date")).toHaveLength(2);
	expect(screen.getAllByText("Tue 24 Nov")).toHaveLength(1);

	await fireEvent.press(screen.getByRole("button", { name: "Back" }));
	expect(props.onBack).toHaveBeenCalledTimes(1);
});

test("REQ-002 AC-06 an empty Inbox shows Inbox is empty.", async () => {
	await render(
		<InboxList
			{...listProps({
				load: { status: "ready", inbox: { tasks: [], count: 0 } },
			})}
		/>,
	);

	expect(screen.getByText(INBOX_EMPTY)).toBeOnTheScreen();
	expect(INBOX_EMPTY).toBe("Inbox is empty.");
	expect(screen.queryByText("No date")).toBeNull();
});

test("REQ-002 AC-06 InboxScreen loads projects.inbox, and a completed row calls onChanged", async () => {
	const { inbox, setCompleted, props } = fakes();
	const view = await render(<InboxScreen {...props} />);

	expect(await screen.findByText("3 to sort")).toBeOnTheScreen();
	expect(inbox).toHaveBeenCalledTimes(1);

	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Return the parcel" }),
	);

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	expect(setCompleted).toHaveBeenCalledTimes(1);
	expect(setCompleted).toHaveBeenCalledWith(
		returnParcel.id,
		true,
		FIXTURE_DATE,
	);

	await view.rerender(<InboxScreen {...props} changes={1} />);

	await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2));
});

test("REQ-002 a row being completed shows its checkbox disabled until the answer", async () => {
	const { setCompleted, props } = fakes();
	let answer: (result: ConnectResult<TaskView>) => void = () => {};
	setCompleted.mockImplementation(
		() =>
			new Promise((resolve) => {
				answer = resolve;
			}),
	);
	await render(<InboxScreen {...props} />);
	await screen.findByText("3 to sort");
	const checkbox = () =>
		screen.getByRole("checkbox", { name: "Return the parcel" });

	await fireEvent.press(checkbox());

	await waitFor(() =>
		expect(checkbox().props.accessibilityState).toMatchObject({
			disabled: true,
		}),
	);
	expect(props.onChanged).not.toHaveBeenCalled();

	await act(async () => {
		answer({ ok: true, value: returnParcel });
	});

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	expect(checkbox().props.accessibilityState?.disabled).toBeFalsy();
});

test("REQ-002 a failed complete shows Something went wrong and still calls onChanged", async () => {
	const { props } = fakes(undefined, { ok: false, error: "unreachable" });
	await render(<InboxScreen {...props} />);
	await screen.findByText("3 to sort");

	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Return the parcel" }),
	);

	expect(
		await screen.findByText("Something went wrong. Try again."),
	).toBeOnTheScreen();
	expect(props.onChanged).toHaveBeenCalledTimes(1);
});

// The Inbox rows are in the order of inboxData: "Return the parcel" is the second one.
async function pressMoveOfParcel() {
	const moves = screen.getAllByRole("button", { name: "Move" });
	expect(moves).toHaveLength(3);
	await fireEvent.press(moves[1] as (typeof moves)[number]);
}

test("REQ-002 AC-12 Move on a row opens the picker; choosing Home / Bills calls move and refreshes nav", async () => {
	const { move, props } = fakes();
	await render(<InboxScreen {...props} />);
	await screen.findByText("3 to sort");
	expect(screen.queryByText("Move to")).toBeNull();

	await pressMoveOfParcel();

	expect(screen.getByText("Move to")).toBeOnTheScreen();
	await fireEvent.press(await screen.findByRole("button", { name: "Bills" }));

	await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
	expect(move).toHaveBeenCalledTimes(1);
	expect(move).toHaveBeenCalledWith(
		returnParcel.id,
		{ projectId: homeRef.id, sectionId: SECTION_IDS.bills },
		FIXTURE_DATE,
	);
	expect(screen.queryByText("Move to")).toBeNull();
});

test("REQ-002 AC-12 a failed move keeps the picker open with the error and re-sends on a second choice", async () => {
	const { move, props } = fakes();
	move.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	await render(<InboxScreen {...props} />);
	await screen.findByText("3 to sort");
	await pressMoveOfParcel();

	await fireEvent.press(await screen.findByRole("button", { name: "Garden" }));

	expect(await screen.findByText(MOVE_ERROR_TEXT)).toBeOnTheScreen();
	expect(screen.getByText("Move to")).toBeOnTheScreen();
	expect(props.onChanged).toHaveBeenCalledTimes(1);

	await fireEvent.press(screen.getByRole("button", { name: "Garden" }));

	await waitFor(() => expect(move).toHaveBeenCalledTimes(2));
	expect(move).toHaveBeenLastCalledWith(
		returnParcel.id,
		{ projectId: "00000000-0000-4000-8000-0000000000c1", sectionId: null },
		FIXTURE_DATE,
	);
	await waitFor(() => expect(screen.queryByText("Move to")).toBeNull());
});

test("REQ-002 a load error shows Retry and calls onLoadFailed; a 401 calls onUnauthorized", async () => {
	const failing = fakes({ ok: false, error: "unreachable" });
	const view = await render(<InboxScreen {...failing.props} />);

	expect(
		await screen.findByText("The server did not answer. Try again."),
	).toBeOnTheScreen();
	expect(screen.getByRole("button", { name: "Retry" })).toBeOnTheScreen();
	expect(failing.props.onLoadFailed).toHaveBeenCalledTimes(1);
	expect(failing.props.onLoadFailed).toHaveBeenCalledWith("unreachable");
	expect(failing.props.onUnauthorized).not.toHaveBeenCalled();

	await view.unmount();
	const denied = fakes({ ok: false, error: "unauthorized" });
	await render(<InboxScreen {...denied.props} />);

	await waitFor(() =>
		expect(denied.props.onUnauthorized).toHaveBeenCalledTimes(1),
	);
	expect(denied.props.onLoadFailed).not.toHaveBeenCalled();
});
