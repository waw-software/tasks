import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react-native";
import type { TaskDetailBridge } from "@waw/api-contract/connect";
import type {
	CompletionView,
	LabelCountView,
	LabelView,
	TaskDetailView,
	TaskView,
} from "@waw/api-contract/today";
import {
	type TaskDetailActions,
	TaskDetailHost,
	type TaskDetailHostProps,
} from "./TaskDetailHost";
import {
	DETAIL_TODAY,
	detailWith,
	payRentDetail,
} from "./task-detail-fixtures";

const ID = "00000000-0000-4000-8000-000000000002";
const B2 = "00000000-0000-4000-8000-0000000000b2";

const labelRows: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
		openTasks: 6,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a2",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
];

// The label a name stands for, found ignoring case; "bills" is the one the fake createLabel makes.
const knownLabels: LabelView[] = [
	...labelRows.map(({ id, name, color }) => ({ id, name, color })),
	{
		id: "00000000-0000-4000-8000-0000000000a3",
		name: "bills",
		color: "amber",
	},
];

function labelViewNamed(name: string): LabelView {
	const found = knownLabels.find(
		(l) => l.name.toLowerCase() === name.toLowerCase(),
	);
	if (!found) throw new Error(`no label fixture for ${name}`);
	return found;
}

const undated = detailWith({
	dueDate: null,
	dueTime: null,
	recurrence: null,
	nextDueDate: null,
});

function fakeBridge(detail: TaskDetailView = payRentDetail) {
	return {
		get: jest.fn<
			ReturnType<TaskDetailBridge["get"]>,
			Parameters<TaskDetailBridge["get"]>
		>(async () => ({ ok: true, value: detail })),
		update: jest.fn<
			ReturnType<TaskDetailBridge["update"]>,
			Parameters<TaskDetailBridge["update"]>
		>(async (_id, patch) => {
			const { labels, ...rest } = patch;
			return {
				ok: true,
				value: {
					...detail,
					...rest,
					...(labels === undefined
						? {}
						: { labels: labels.map(labelViewNamed) }),
				} as TaskDetailView,
			};
		}),
		remove: jest.fn<
			ReturnType<TaskDetailBridge["remove"]>,
			Parameters<TaskDetailBridge["remove"]>
		>(async () => ({ ok: true, value: null })),
		complete: jest.fn<
			ReturnType<TaskDetailBridge["complete"]>,
			Parameters<TaskDetailBridge["complete"]>
		>(async (_id, completed) => ({
			ok: true,
			value: {
				task: {
					...detail,
					completedAt: completed ? "2026-11-22T09:00:00.000Z" : null,
				},
				next: null,
			},
		})),
		addSubtask: jest.fn<
			ReturnType<TaskDetailBridge["addSubtask"]>,
			Parameters<TaskDetailBridge["addSubtask"]>
		>(),
		labels: jest.fn<
			ReturnType<TaskDetailBridge["labels"]>,
			Parameters<TaskDetailBridge["labels"]>
		>(async () => ({ ok: true, value: labelRows })),
		createLabel: jest.fn<
			ReturnType<TaskDetailBridge["createLabel"]>,
			Parameters<TaskDetailBridge["createLabel"]>
		>(async (name) => ({
			ok: true,
			value: {
				id: "00000000-0000-4000-8000-0000000000a3",
				name,
				color: "amber",
			},
		})),
	};
}

async function mount(
	over: Partial<TaskDetailHostProps> & {
		bridge?: ReturnType<typeof fakeBridge>;
	} = {},
) {
	const bridge = over.bridge ?? fakeBridge();
	const callbacks = {
		onClose: jest.fn(),
		onChanged: jest.fn(),
		onUnauthorized: jest.fn(async () => {}),
	};
	const view = await render(
		<TaskDetailHost
			id={ID}
			today={() => DETAIL_TODAY}
			{...callbacks}
			{...over}
			bridge={bridge}
		/>,
	);
	return { bridge, ...callbacks, unmount: view.unmount };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

// The screen is shown once the task has loaded.
const loaded = () => screen.findByRole("header", { name: "Pay rent" });

describe("TaskDetailHost", () => {
	it("REQ-002 the detail shows the loaded task and Back closes it", async () => {
		const { bridge, onClose } = await mount();
		await loaded();

		expect(bridge.get).toHaveBeenCalledWith(ID, DETAIL_TODAY);
		expect(
			screen.getByRole("header", { name: "SUBTASKS · 1 OF 3" }),
		).toBeOnTheScreen();

		await fireEvent.press(button("Back"));

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("REQ-002 AC-11 the Due row opens the date sheet; Set for sends only the changed keys", async () => {
		const { bridge } = await mount();
		await loaded();

		await fireEvent.press(button("Due Every month on the 1st, 09:00"));
		await fireEvent.press(button("Mon 23 Nov 2026"));
		await fireEvent.press(button("Set for Mon 23 Nov"));

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ dueDate: "2026-11-23" },
			"2026-11-22",
		);
	});

	it("REQ-002 AC-11 No date sends dueDate, dueTime and recurrence null", async () => {
		const { bridge } = await mount();
		await loaded();

		await fireEvent.press(button("Due Every month on the 1st, 09:00"));
		await fireEvent.press(button("No date"));

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ dueDate: null, dueTime: null, recurrence: null },
			"2026-11-22",
		);
	});

	it("REQ-002 AC-11 Repeat on an undated task saves the picked date with the rule", async () => {
		const { bridge } = await mount({ bridge: fakeBridge(undated) });
		await loaded();

		await fireEvent.press(button(/^Due/));
		await fireEvent.press(button("Mon 23 Nov 2026"));
		await fireEvent.press(button("Repeat Never"));
		await fireEvent.press(screen.getByRole("radio", { name: "Every day" }));
		await fireEvent.press(button("Done"));

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ dueDate: "2026-11-23", recurrence: "FREQ=DAILY" },
			"2026-11-22",
		);
	});

	it("REQ-002 AC-10 Priority and labels Done sends only the changed keys", async () => {
		const { bridge } = await mount();
		await loaded();

		await fireEvent.press(button("Priority Priority 1"));
		await fireEvent.press(screen.getByRole("radio", { name: "P2" }));
		await fireEvent.press(
			await screen.findByRole("checkbox", { name: "@calls, 3 tasks" }),
		);
		await fireEvent.press(button("Done"));

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ priority: 2, labels: ["money", "calls"] },
			"2026-11-22",
		);

		await screen.findByRole("header", { name: "SUBTASKS · 1 OF 3" });
		expect(button("Labels @money @calls")).toBeOnTheScreen();
		await fireEvent.press(button("Priority Priority 2"));
		await fireEvent.press(screen.getByRole("radio", { name: "P3" }));
		await fireEvent.press(button("Back"));

		expect(bridge.update).toHaveBeenCalledTimes(1);
		expect(
			screen.getByRole("header", { name: "SUBTASKS · 1 OF 3" }),
		).toBeOnTheScreen();
	});

	it("REQ-002 New label creates it and selects it", async () => {
		const { bridge } = await mount();
		await loaded();

		await fireEvent.press(button("Priority Priority 1"));
		await screen.findByRole("checkbox", { name: "@calls, 3 tasks" });
		await fireEvent.changeText(
			screen.getByLabelText("Find or create a label"),
			"bills",
		);
		await fireEvent.press(button("New label"));

		expect(bridge.createLabel).toHaveBeenCalledTimes(1);
		expect(bridge.createLabel).toHaveBeenCalledWith("bills");
		expect(
			await screen.findByRole("checkbox", { name: /@bills/ }),
		).toBeChecked();

		await fireEvent.press(button("Done"));

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ labels: ["money", "bills"] },
			"2026-11-22",
		);
	});

	it("REQ-002 deleting after the confirm removes the task and closes", async () => {
		const { bridge, onClose } = await mount();
		await loaded();

		await fireEvent.press(button("More actions"));
		await fireEvent.press(
			screen.getByRole("menuitem", { name: "Delete task" }),
		);
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Cancel",
			}),
		);

		expect(bridge.remove).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();

		await fireEvent.press(button("More actions"));
		await fireEvent.press(
			screen.getByRole("menuitem", { name: "Delete task" }),
		);
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Delete",
			}),
		);

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(bridge.remove).toHaveBeenCalledTimes(1);
		expect(bridge.remove).toHaveBeenCalledWith(ID);
	});

	it("REQ-002 a gone task closes the detail", async () => {
		const bridge = fakeBridge();
		bridge.get.mockResolvedValue({ ok: false, error: "not-found" });
		const { onClose, onChanged } = await mount({ bridge });

		await waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(onChanged).toHaveBeenCalled();
	});

	it("REQ-003 AC-13 completing shows Next on Tue 1 Dec", async () => {
		const bridge = fakeBridge();
		const next: TaskView = {
			id: "00000000-0000-4000-8000-000000000003",
			title: "Pay rent",
			priority: 1,
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			completedAt: null,
			createdAt: "2026-11-22T09:00:00.000Z",
		};
		const reply: CompletionView = {
			task: { ...payRentDetail, completedAt: "2026-11-22T09:00:00.000Z" },
			next,
		};
		bridge.complete.mockResolvedValue({ ok: true, value: reply });
		await mount({ bridge });
		await loaded();

		await fireEvent.press(screen.getByRole("checkbox", { name: "Completed" }));

		expect(await screen.findByText("Next on Tue 1 Dec")).toBeOnTheScreen();
		expect(bridge.complete).toHaveBeenCalledWith(ID, true, "2026-11-22");
	});

	it("REQ-002 a failed New label shows Couldn't save… and keeps the picker open", async () => {
		const bridge = fakeBridge();
		bridge.createLabel.mockResolvedValue({ ok: false, error: "unreachable" });
		await mount({ bridge });
		await loaded();

		await fireEvent.press(button("Priority Priority 1"));
		await screen.findByRole("checkbox", { name: "@calls, 3 tasks" });
		await fireEvent.changeText(
			screen.getByLabelText("Find or create a label"),
			"bills",
		);
		await fireEvent.press(button("New label"));

		expect(bridge.createLabel).toHaveBeenCalledWith("bills");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Couldn't save. Check the connection and try again.",
		);
		expect(button("Done")).toBeOnTheScreen();
		expect(bridge.update).not.toHaveBeenCalled();
	});

	it("REQ-004 an unauthorized New label calls onUnauthorized", async () => {
		const bridge = fakeBridge();
		bridge.createLabel.mockResolvedValue({ ok: false, error: "unauthorized" });
		const { onUnauthorized } = await mount({ bridge });
		await loaded();

		await fireEvent.press(button("Priority Priority 1"));
		await screen.findByRole("checkbox", { name: "@calls, 3 tasks" });
		await fireEvent.changeText(
			screen.getByLabelText("Find or create a label"),
			"bills",
		);
		await fireEvent.press(button("New label"));

		await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
		expect(screen.queryByText(/Couldn't save/)).toBeNull();
		expect(bridge.update).not.toHaveBeenCalled();
	});

	it("REQ-002 a failed addNewLabel dev action sends no PATCH and shows Couldn't save…", async () => {
		const bridge = fakeBridge();
		bridge.createLabel.mockResolvedValue({ ok: false, error: "unreachable" });
		const actions: { current: TaskDetailActions | null } = { current: null };
		await mount({ bridge, actions });
		await loaded();

		await act(async () => {
			actions.current?.addNewLabel("bills");
		});

		expect(bridge.createLabel).toHaveBeenCalledWith("bills");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Couldn't save. Check the connection and try again.",
		);
		expect(bridge.update).not.toHaveBeenCalled();
	});

	it("the dev actions drive the host", async () => {
		const actions: { current: TaskDetailActions | null } = { current: null };
		const { bridge, unmount } = await mount({ actions });
		await loaded();

		await act(async () => {
			actions.current?.setPriority(2);
		});
		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
		expect(bridge.update).toHaveBeenCalledWith(
			ID,
			{ priority: 2 },
			"2026-11-22",
		);

		let checked: boolean | undefined;
		await act(async () => {
			checked = actions.current?.checkFirstSubtask();
		});
		expect(checked).toBe(true);
		await waitFor(() => expect(bridge.complete).toHaveBeenCalledTimes(1));
		expect(bridge.complete).toHaveBeenCalledWith(B2, true, "2026-11-22");

		await unmount();
		expect(actions.current).toBeNull();

		const second: { current: TaskDetailActions | null } = { current: null };
		await mount({ bridge: fakeBridge(undated), actions: second });
		await screen.findByRole("header", { name: "Pay rent" });

		let monthly: boolean | undefined;
		await act(async () => {
			monthly = second.current?.repeatMonthly();
		});
		expect(monthly).toBe(false);
	});

	it("REQ-002 after a failed title save, Return on the same title sends the PATCH again", async () => {
		const bridge = fakeBridge();
		bridge.update.mockResolvedValueOnce({ ok: false, error: "unreachable" });
		await mount({ bridge });
		await loaded();

		await fireEvent.press(button("Pay rent"));
		await fireEvent.changeText(screen.getByLabelText("Title"), "Pay the rent");
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		await screen.findByText(
			"Couldn't save. Check the connection and try again.",
		);

		await fireEvent.press(button("Pay the rent"));
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");

		await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(2));
		expect(bridge.update).toHaveBeenLastCalledWith(
			ID,
			{ title: "Pay the rent" },
			"2026-11-22",
		);
	});
});
