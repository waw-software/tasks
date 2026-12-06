// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type {
	ConnectResult,
	FiltersBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { FilterTasksView, TaskView } from "@waw/api-contract/today";
import { manualClock, SEARCH_NOW } from "../search/search-fixtures";
import { FilterScreen, type FilterScreenActions } from "./FilterScreen";
import {
	fakeFiltersBridge,
	THIS_WEEK_ID,
	thisWeekAtWork,
	thisWeekTasks,
} from "./filters-fixtures";

const REPORT_ID = "00000000-0000-4000-8000-000000000501";

type Setup = {
	tasks: jest.Mock<Promise<ConnectResult<FilterTasksView>>, [string, string]>;
	setCompleted: jest.Mock<
		Promise<ConnectResult<TaskView>>,
		[string, boolean, string?]
	>;
	onEdit: jest.Mock;
	onChanged: jest.Mock;
	actions: { current: FilterScreenActions | null };
};

async function setup(
	reply: ConnectResult<FilterTasksView> = { ok: true, value: thisWeekTasks },
): Promise<Setup> {
	const tasks = jest.fn<
		Promise<ConnectResult<FilterTasksView>>,
		[string, string]
	>(async () => reply);
	const setCompleted = jest.fn<
		Promise<ConnectResult<TaskView>>,
		[string, boolean, string?]
	>(async (id, completed) => {
		const task = thisWeekTasks.open.tasks.find((t) => t.id === id);
		if (task === undefined) return { ok: false, error: "unreachable" };
		return {
			ok: true,
			value: {
				...task,
				completedAt: completed ? "2026-11-22T12:00:00.000Z" : null,
			},
		};
	});
	const { bridge } = fakeFiltersBridge({ tasks } as Partial<FiltersBridge>);
	const onEdit = jest.fn();
	const onChanged = jest.fn();
	const actions: { current: FilterScreenActions | null } = { current: null };
	await render(
		<FilterScreen
			id={THIS_WEEK_ID}
			filters={bridge}
			tasks={{ setCompleted } as Pick<TasksBridge, "setCompleted">}
			clock={manualClock(SEARCH_NOW).clock}
			onBack={jest.fn()}
			onEdit={onEdit}
			onChanged={onChanged}
			onUnauthorized={jest.fn(async () => {})}
			actions={actions}
		/>,
	);
	await act(async () => {});
	return { tasks, setCompleted, onEdit, onChanged, actions };
}

test("REQ-004 title, 5 tasks, open rows and 3 completed · Show collapsed", async () => {
	const s = await setup();

	expect(
		screen.getByRole("header", { name: "This week at work" }),
	).toBeOnTheScreen();
	expect(screen.getByText("5 tasks")).toBeOnTheScreen();
	expect(screen.getAllByRole("checkbox")).toHaveLength(5);
	expect(screen.getByText("Send the weekly report")).toBeOnTheScreen();
	expect(screen.getByText("Prepare the release notes")).toBeOnTheScreen();
	expect(s.tasks).toHaveBeenCalledWith(THIS_WEEK_ID, "2026-11-22");
	expect(screen.queryByText("Close the sprint board")).toBeNull();

	await fireEvent.press(
		screen.getByRole("button", { name: "3 completed · Show" }),
	);

	expect(screen.getAllByRole("checkbox")).toHaveLength(8);
	expect(screen.getByText("Close the sprint board")).toBeOnTheScreen();
	expect(screen.getByText("Reply to the audit email")).toBeOnTheScreen();
	expect(screen.getByText("File the expense report")).toBeOnTheScreen();
	expect(
		screen.getByRole("button", { name: "3 completed · Hide" }),
	).toBeOnTheScreen();
});

test("a checked row stays struck through", async () => {
	const s = await setup();

	await fireEvent.press(
		screen.getByRole("checkbox", { name: "Send the weekly report" }),
	);
	await act(async () => {});

	expect(s.setCompleted).toHaveBeenCalledTimes(1);
	expect(s.setCompleted.mock.calls[0]?.slice(0, 2)).toEqual([REPORT_ID, true]);
	const row = screen.getByRole("checkbox", { name: "Send the weekly report" });
	expect(row.props.accessibilityState).toMatchObject({ checked: true });
	expect(screen.getByText("Send the weekly report")).toHaveStyle({
		textDecorationLine: "line-through",
	});
	expect(s.onChanged).toHaveBeenCalledTimes(1);
	expect(s.tasks).toHaveBeenCalledTimes(1);
});

test("gone shows This filter no longer exists. without the pencil", async () => {
	await setup({ ok: false, error: "not-found" });

	expect(screen.getByText("This filter no longer exists.")).toBeOnTheScreen();
	expect(screen.queryByRole("button", { name: "Edit filter" })).toBeNull();
});

test("No tasks match.", async () => {
	await setup({
		ok: true,
		value: {
			filter: thisWeekAtWork,
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		},
	});

	expect(screen.getByText("No tasks match.")).toBeOnTheScreen();
	expect(screen.getByText("0 tasks")).toBeOnTheScreen();
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test("the pencil calls onEdit with the filter, and actions.edit presses it", async () => {
	const s = await setup();

	await fireEvent.press(screen.getByRole("button", { name: "Edit filter" }));

	expect(s.onEdit).toHaveBeenCalledTimes(1);
	expect(s.onEdit).toHaveBeenLastCalledWith(thisWeekAtWork);

	let pressed = false;
	await act(async () => {
		pressed = s.actions.current?.edit() ?? false;
	});

	expect(pressed).toBe(true);
	expect(s.onEdit).toHaveBeenCalledTimes(2);
	expect(s.onEdit).toHaveBeenLastCalledWith(thisWeekAtWork);
});
