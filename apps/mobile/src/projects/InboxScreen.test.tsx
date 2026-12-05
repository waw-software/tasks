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
import type { InboxView, TaskView } from "@waw/api-contract/today";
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

const returnParcel = inboxData.tasks[1] as TaskView;

type Fakes = {
	inbox: jest.Mock<Promise<ConnectResult<InboxView>>, []>;
	setCompleted: jest.Mock<
		Promise<ConnectResult<TaskView>>,
		[string, boolean, string?]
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
	return {
		inbox: inboxFn,
		setCompleted,
		props: {
			projects: { inbox: inboxFn } as unknown as ProjectsBridge,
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
