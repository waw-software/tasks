import { act, renderHook, waitFor } from "@testing-library/react-native";
import type {
	ConnectResult,
	TaskDetailBridge,
} from "@waw/api-contract/connect";
import type {
	CompletionView,
	LabelCountView,
	LabelView,
	TaskDetailView,
	TaskView,
} from "@waw/api-contract/today";
import {
	DETAIL_TODAY,
	detailWith,
	payRentDetail,
} from "./task-detail-fixtures";
import { SAVE_ERROR_TEXT, useTaskDetail } from "./useTaskDetail";

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void };
type Reply<T> = ConnectResult<T> | Deferred<ConnectResult<T>>;

function deferred<T>(): Deferred<ConnectResult<T>> {
	let resolve: (value: ConnectResult<T>) => void = () => {};
	const promise = new Promise<ConnectResult<T>>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

// A bridge method: a jest.fn that answers the queued replies in order, then its fallback.
function stub<A extends unknown[], T>(
	fallback: (...args: A) => ConnectResult<T>,
) {
	const queue: Reply<T>[] = [];
	const fn = jest.fn((...args: A): Promise<ConnectResult<T>> => {
		const next = queue.shift();
		if (next === undefined) return Promise.resolve(fallback(...args));
		return "promise" in next ? next.promise : Promise.resolve(next);
	});
	return { fn, queue };
}

const PARENT = payRentDetail.id;
const SUB = payRentDetail.subtaskItems[1]?.id ?? "";
const COMPLETED_AT = "2026-11-22T10:00:00.000Z";
const TODAY = "2026-11-22";

const LABELS: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
		openTasks: 2,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a2",
		name: "home",
		color: "blue",
		openTasks: 1,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a3",
		name: "calls",
		color: "amber",
		openTasks: 0,
	},
];

function fakeBridge() {
	const get = stub(
		(): ConnectResult<TaskDetailView> => ({ ok: true, value: payRentDetail }),
	);
	const update = stub(
		(
			_id: string,
			patch: { title?: string },
		): ConnectResult<TaskDetailView> => ({
			ok: true,
			value: detailWith({ title: patch.title ?? payRentDetail.title }),
		}),
	);
	const remove = stub((): ConnectResult<null> => ({ ok: true, value: null }));
	const complete = stub(
		(_id: string, completed: boolean): ConnectResult<CompletionView> => ({
			ok: true,
			value: {
				task: {
					...payRentDetail,
					completedAt: completed ? COMPLETED_AT : null,
				},
				next: null,
			},
		}),
	);
	const addSubtask = stub(
		(_parent: string, title: string): ConnectResult<TaskView> => ({
			ok: true,
			value: { ...payRentDetail, id: SUB, title, parentId: PARENT },
		}),
	);
	const labels = stub(
		(): ConnectResult<LabelCountView[]> => ({ ok: true, value: LABELS }),
	);
	const createLabel = stub(
		(name: string): ConnectResult<LabelView> => ({
			ok: true,
			value: {
				id: "00000000-0000-4000-8000-0000000000ff",
				name,
				color: "blue",
			},
		}),
	);
	const bridge: TaskDetailBridge = {
		get: get.fn,
		update: update.fn,
		remove: remove.fn,
		complete: complete.fn,
		addSubtask: addSubtask.fn,
		labels: labels.fn,
		createLabel: createLabel.fn,
	};
	return {
		bridge,
		get,
		update,
		remove,
		complete,
		addSubtask,
		labels,
		createLabel,
	};
}

async function mount(
	bridge: TaskDetailBridge | null,
	id: string | null = PARENT,
) {
	const onChanged = jest.fn<void, []>();
	const onUnauthorized = jest.fn<Promise<void>, []>(async () => undefined);
	const hook = await renderHook(() =>
		useTaskDetail({
			bridge,
			id,
			today: () => DETAIL_TODAY,
			onChanged,
			onUnauthorized,
		}),
	);
	return { ...hook, onChanged, onUnauthorized };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

async function ready(hook: Mounted) {
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
}

async function run(write: () => void | Promise<void>) {
	await act(async () => {
		await write();
	});
}

async function settle() {
	await act(async () => {
		await Promise.resolve();
	});
}

test("REQ-010 AC-34 without the bridge nothing is fetched", async () => {
	const none = fakeBridge();
	const noBridge = await mount(null);
	const noId = await mount(none.bridge, null);
	await settle();
	for (const method of Object.values(none.bridge)) {
		expect(method).not.toHaveBeenCalled();
	}
	expect(noBridge.result.current.status).toBe("loading");
	expect(noBridge.result.current.detail).toBeNull();
	expect(noId.result.current.status).toBe("loading");
	expect(noId.result.current.detail).toBeNull();

	const both = fakeBridge();
	const loaded = await mount(both.bridge);
	await ready(loaded);
	expect(both.get.fn).toHaveBeenCalledTimes(1);
	expect(both.get.fn).toHaveBeenCalledWith(PARENT, TODAY);
	expect(loaded.result.current.detail?.title).toBe("Pay rent");
});

test("REQ-002 a save failure keeps the value and shows Couldn't save…", async () => {
	const fake = fakeBridge();
	fake.update.queue.push({ ok: false, error: "unreachable" });
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => hook.result.current.saveTitle("Pay the rent"));
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(SAVE_ERROR_TEXT).toBe(
		"Couldn't save. Check the connection and try again.",
	);
	expect(hook.result.current.detail?.title).toBe("Pay the rent");
	expect(hook.onChanged).not.toHaveBeenCalled();
});

test("REQ-002 two quick title saves send in order, the last wins", async () => {
	const fake = fakeBridge();
	const first = deferred<TaskDetailView>();
	const second = deferred<TaskDetailView>();
	fake.update.queue.push(first, second);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.saveTitle("A");
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await settle();
	expect(fake.update.fn).toHaveBeenCalledTimes(1);
	expect(fake.update.fn.mock.calls[0]).toEqual([PARENT, { title: "A" }, TODAY]);
	await run(() => {
		first.resolve({ ok: true, value: detailWith({ title: "A" }) });
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(fake.update.fn.mock.calls[1]).toEqual([PARENT, { title: "B" }, TODAY]);
	await run(() => {
		second.resolve({ ok: true, value: detailWith({ title: "B" }) });
	});
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.detail?.title).toBe("B");
});

test("REQ-002 unauthorized calls onUnauthorized", async () => {
	const onGet = fakeBridge();
	onGet.get.queue.push({ ok: false, error: "unauthorized" });
	const fromGet = await mount(onGet.bridge);
	await waitFor(() => expect(fromGet.onUnauthorized).toHaveBeenCalledTimes(1));
	expect(fromGet.result.current.error).toBeUndefined();

	const onUpdate = fakeBridge();
	onUpdate.update.queue.push({ ok: false, error: "unauthorized" });
	const fromUpdate = await mount(onUpdate.bridge);
	await ready(fromUpdate);
	await run(() => fromUpdate.result.current.saveTitle("New"));
	await waitFor(() =>
		expect(fromUpdate.onUnauthorized).toHaveBeenCalledTimes(1),
	);
	expect(fromUpdate.result.current.error).toBeUndefined();
});

test("REQ-003 AC-13 toggleCompleted keeps next from the reply", async () => {
	const fake = fakeBridge();
	fake.complete.queue.push(
		{
			ok: true,
			value: {
				task: { ...payRentDetail, completedAt: COMPLETED_AT },
				next: { ...payRentDetail, dueDate: "2026-12-01", completedAt: null },
			},
		},
		{
			ok: true,
			value: { task: { ...payRentDetail, completedAt: null }, next: null },
		},
	);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => hook.result.current.toggleCompleted(true));
	await waitFor(() =>
		expect(hook.result.current.next?.dueDate).toBe("2026-12-01"),
	);
	expect(hook.result.current.detail?.completedAt).toBe(COMPLETED_AT);
	expect(fake.complete.fn).toHaveBeenCalledWith(PARENT, true, "2026-11-22");

	await run(() => hook.result.current.toggleCompleted(false));
	await waitFor(() => expect(hook.result.current.next).toBeNull());
	expect(hook.result.current.detail?.completedAt).toBeNull();
	expect(fake.complete.fn).toHaveBeenLastCalledWith(
		PARENT,
		false,
		"2026-11-22",
	);
});

test("REQ-002 every write calls onChanged", async () => {
	const fake = fakeBridge();
	const hook = await mount(fake.bridge);
	await ready(hook);
	const { onChanged } = hook;

	async function written(write: () => void) {
		onChanged.mockClear();
		await run(write);
		await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(hook.result.current.pending).toBe(false));
		expect(onChanged).toHaveBeenCalledTimes(1);
	}

	await written(() => hook.result.current.saveTitle("Pay the rent"));
	expect(fake.update.fn).toHaveBeenLastCalledWith(
		PARENT,
		{ title: "Pay the rent" },
		TODAY,
	);
	await written(() => hook.result.current.saveDescription("Notes"));
	expect(fake.update.fn).toHaveBeenLastCalledWith(
		PARENT,
		{ description: "Notes" },
		TODAY,
	);
	await written(() => hook.result.current.savePatch({ priority: 2 }));
	expect(fake.update.fn).toHaveBeenLastCalledWith(
		PARENT,
		{ priority: 2 },
		TODAY,
	);
	await written(() => hook.result.current.toggleCompleted(true));
	expect(fake.complete.fn).toHaveBeenLastCalledWith(PARENT, true, TODAY);

	await written(() => hook.result.current.addSubtask("Call"));
	expect(fake.addSubtask.fn).toHaveBeenLastCalledWith(PARENT, "Call");
	await written(() => hook.result.current.toggleSubtask(SUB, true));
	expect(fake.complete.fn).toHaveBeenLastCalledWith(SUB, true, TODAY);
	await written(() => hook.result.current.renameSubtask(SUB, "Renamed"));
	expect(fake.update.fn).toHaveBeenLastCalledWith(
		SUB,
		{ title: "Renamed" },
		TODAY,
	);
	await written(() => hook.result.current.deleteSubtask(SUB));
	expect(fake.remove.fn).toHaveBeenLastCalledWith(SUB);

	onChanged.mockClear();
	let deleted = false;
	await run(async () => {
		deleted = await hook.result.current.deleteTask();
	});
	expect(deleted).toBe(true);
	expect(fake.remove.fn).toHaveBeenLastCalledWith(PARENT);
	expect(onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 a 404 makes the detail gone and refreshes Today", async () => {
	const fake = fakeBridge();
	fake.get.queue.push({ ok: false, error: "not-found" });
	const hook = await mount(fake.bridge);
	await waitFor(() => expect(hook.result.current.status).toBe("gone"));
	expect(hook.onChanged).toHaveBeenCalledTimes(1);
});

test("REQ-002 closing the detail lets queued saves finish and refreshes Today", async () => {
	const fake = fakeBridge();
	const first = deferred<TaskDetailView>();
	const second = deferred<TaskDetailView>();
	fake.update.queue.push(first, second);
	const onChanged = jest.fn<void, []>();
	const hook = await renderHook(
		(props: { id: string | null }) =>
			useTaskDetail({
				bridge: fake.bridge,
				id: props.id,
				today: () => DETAIL_TODAY,
				onChanged,
				onUnauthorized: async () => undefined,
			}),
		{ initialProps: { id: PARENT as string | null } },
	);
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
	await run(() => {
		hook.result.current.saveTitle("A");
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await hook.rerender({ id: null });
	await run(() => {
		first.resolve({ ok: true, value: detailWith({ title: "A" }) });
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(fake.update.fn.mock.calls[1]).toEqual([PARENT, { title: "B" }, TODAY]);
	await run(() => {
		second.resolve({ ok: true, value: detailWith({ title: "B" }) });
	});
	await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
});

test("REQ-002 an older reply does not overwrite a newer edit; a failed later save keeps its value", async () => {
	const fake = fakeBridge();
	const first = deferred<TaskDetailView>();
	const second = deferred<TaskDetailView>();
	fake.update.queue.push(first, second);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.saveTitle("A");
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await run(() => {
		first.resolve({ ok: true, value: detailWith({ title: "A" }) });
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(hook.result.current.detail?.title).toBe("B");
	await run(() => {
		second.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.detail?.title).toBe("B");
});

test("REQ-002 labels load only on request and a created label is added", async () => {
	const fake = fakeBridge();
	const reply = LABELS.slice(0, 2);
	fake.labels.queue.push({ ok: true, value: reply });
	const hook = await mount(fake.bridge);
	await ready(hook);
	expect(fake.labels.fn).not.toHaveBeenCalled();
	expect(hook.result.current.labels).toEqual([]);

	await run(() => hook.result.current.loadLabels());
	await waitFor(() => expect(hook.result.current.labels).toEqual(reply));
	expect(fake.labels.fn).toHaveBeenCalledTimes(1);

	const created = {
		id: "00000000-0000-4000-8000-0000000000ff",
		name: "errands",
		color: "violet",
	} as const;
	fake.createLabel.queue.push({ ok: true, value: created });
	let label: LabelView | null = null;
	await run(async () => {
		label = await hook.result.current.createLabel("errands");
	});
	expect(label).toEqual(created);
	expect(fake.createLabel.fn).toHaveBeenCalledWith("errands");
	expect(hook.result.current.labels).toContainEqual({
		...created,
		openTasks: 0,
	});

	fake.createLabel.queue.push({ ok: false, error: "conflict" });
	let failed: LabelView | null = created;
	await run(async () => {
		failed = await hook.result.current.createLabel("errands");
	});
	expect(failed).toBeNull();
});

test("REQ-002 AC-08 a subtask write fetches the parent again", async () => {
	const fake = fakeBridge();
	const withNew = detailWith({
		subtasks: { done: 1, total: 4 },
		subtaskItems: [
			...payRentDetail.subtaskItems,
			{
				id: SUB,
				title: "Call",
				completedAt: null,
				createdAt: "2026-11-22T09:00:00.000Z",
			},
		],
	});
	const hook = await mount(fake.bridge);
	await ready(hook);
	expect(fake.get.fn).toHaveBeenCalledTimes(1);
	expect(hook.result.current.detail?.subtasks).toEqual({ done: 1, total: 3 });
	fake.get.queue.push({ ok: true, value: withNew });

	await run(() => hook.result.current.addSubtask("Call"));
	await waitFor(() => expect(fake.get.fn).toHaveBeenCalledTimes(2));
	expect(fake.get.fn).toHaveBeenLastCalledWith(PARENT, TODAY);
	await waitFor(() =>
		expect(hook.result.current.detail?.subtasks).toEqual({ done: 1, total: 4 }),
	);
	expect(hook.result.current.detail?.subtaskItems.at(-1)?.title).toBe("Call");
});

const NONE = { title: false, description: false };

test("REQ-002 a failed title save marks the title unsaved; a later success clears it", async () => {
	const fake = fakeBridge();
	fake.update.queue.push({ ok: false, error: "unreachable" });
	const hook = await mount(fake.bridge);
	await ready(hook);
	expect(hook.result.current.unsaved).toEqual(NONE);

	await run(() => hook.result.current.saveTitle("Pay the rent"));
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.unsaved).toEqual({
		title: true,
		description: false,
	});

	await run(() => hook.result.current.saveTitle("Pay the rent"));
	await waitFor(() => expect(hook.result.current.unsaved).toEqual(NONE));
	expect(fake.update.fn).toHaveBeenCalledTimes(2);
	expect(fake.update.fn.mock.calls[1]).toEqual([
		PARENT,
		{ title: "Pay the rent" },
		TODAY,
	]);
	expect(hook.result.current.error).toBeUndefined();
});

test("REQ-002 a failed description save marks the description unsaved; a later success clears it", async () => {
	const fake = fakeBridge();
	fake.update.queue.push(
		{ ok: false, error: "unreachable" },
		{ ok: true, value: detailWith({ description: "New text" }) },
	);
	const hook = await mount(fake.bridge);
	await ready(hook);
	expect(hook.result.current.unsaved).toEqual(NONE);

	await run(() => hook.result.current.saveDescription("New text"));
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.unsaved).toEqual({
		title: false,
		description: true,
	});

	await run(() => hook.result.current.saveDescription("New text"));
	await waitFor(() => expect(hook.result.current.unsaved).toEqual(NONE));
	expect(fake.update.fn).toHaveBeenCalledTimes(2);
	expect(fake.update.fn.mock.calls[1]).toEqual([
		PARENT,
		{ description: "New text" },
		TODAY,
	]);
	expect(hook.result.current.error).toBeUndefined();
});

test("REQ-002 an older failure under a queued edit of the same field leaves it unmarked; a later failure marks it", async () => {
	const fake = fakeBridge();
	const first = deferred<TaskDetailView>();
	const second = deferred<TaskDetailView>();
	fake.update.queue.push(first, second);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.saveTitle("A");
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await run(() => {
		first.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(hook.result.current.unsaved.title).toBe(false);

	await run(() => {
		second.resolve({ ok: true, value: detailWith({ title: "B" }) });
	});
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.unsaved.title).toBe(false);

	fake.update.queue.push({ ok: false, error: "unreachable" });
	await run(() => hook.result.current.saveTitle("C"));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(true));
});

test("REQ-002 a queued later edit that fails is marked unsaved", async () => {
	const fake = fakeBridge();
	const first = deferred<TaskDetailView>();
	const second = deferred<TaskDetailView>();
	fake.update.queue.push(first, second);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.saveTitle("A");
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await run(() => {
		first.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(hook.result.current.unsaved.title).toBe(false);
	expect(hook.result.current.detail?.title).toBe("B");

	await run(() => {
		second.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.unsaved.title).toBe(true);
	expect(hook.result.current.detail?.title).toBe("B");
});

test("REQ-002 a new edit after a failed save is not marked while it is pending", async () => {
	const fake = fakeBridge();
	const pending = deferred<TaskDetailView>();
	fake.update.queue.push({ ok: false, error: "unreachable" }, pending);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => hook.result.current.saveTitle("A"));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(true));

	await run(() => {
		hook.result.current.saveTitle("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(hook.result.current.unsaved.title).toBe(false);
	expect(hook.result.current.detail?.title).toBe("B");

	await run(() => {
		pending.resolve({ ok: true, value: detailWith({ title: "B" }) });
	});
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.unsaved.title).toBe(false);
});

test("REQ-002 a new description edit after a failed save is not marked while it is pending", async () => {
	const fake = fakeBridge();
	const pending = deferred<TaskDetailView>();
	fake.update.queue.push({ ok: false, error: "unreachable" }, pending);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => hook.result.current.saveDescription("A"));
	await waitFor(() =>
		expect(hook.result.current.unsaved.description).toBe(true),
	);

	await run(() => {
		hook.result.current.saveDescription("B");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(2));
	expect(hook.result.current.unsaved.description).toBe(false);
	expect(hook.result.current.detail?.description).toBe("B");

	await run(() => {
		pending.resolve({ ok: true, value: detailWith({ description: "B" }) });
	});
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.unsaved.description).toBe(false);
});

test("REQ-002 a write that replaces the title clears unsaved; a failed priority save marks nothing", async () => {
	const fake = fakeBridge();
	const hook = await mount(fake.bridge);
	await ready(hook);

	fake.update.queue.push({ ok: false, error: "unreachable" });
	await run(() => hook.result.current.savePatch({ priority: 1 }));
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.unsaved).toEqual(NONE);

	async function failTitle() {
		fake.update.queue.push({ ok: false, error: "unreachable" });
		await run(() => hook.result.current.saveTitle("X"));
		await waitFor(() => expect(hook.result.current.unsaved.title).toBe(true));
	}

	await failTitle();
	await run(() => hook.result.current.savePatch({ priority: 1 }));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(false));
	expect(hook.result.current.detail?.title).toBe("Pay rent");

	await failTitle();
	await run(() => hook.result.current.toggleCompleted(true));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(false));

	await failTitle();
	await run(() => hook.result.current.addSubtask("Call"));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(false));
});

test("REQ-002 a subtask write whose reload fails keeps the title unsaved", async () => {
	const fake = fakeBridge();
	const hook = await mount(fake.bridge);
	await ready(hook);
	fake.update.queue.push({ ok: false, error: "unreachable" });
	await run(() => hook.result.current.saveTitle("X"));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(true));

	fake.get.queue.push({ ok: false, error: "unreachable" });
	await run(() => hook.result.current.addSubtask("Call"));
	await waitFor(() => expect(fake.get.fn).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	expect(hook.result.current.unsaved.title).toBe(true);
	expect(hook.result.current.detail?.title).toBe("X");
});

test("REQ-002 a title edit queued behind a completion survives its reply and is marked when its save fails", async () => {
	const fake = fakeBridge();
	const completion = deferred<CompletionView>();
	const save = deferred<TaskDetailView>();
	fake.complete.queue.push(completion);
	fake.update.queue.push(save);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.toggleCompleted(true);
		hook.result.current.saveTitle("Queued");
	});
	await waitFor(() => expect(fake.complete.fn).toHaveBeenCalledTimes(1));
	await run(() => {
		completion.resolve({
			ok: true,
			value: {
				task: { ...payRentDetail, completedAt: COMPLETED_AT },
				next: null,
			},
		});
	});
	await waitFor(() =>
		expect(hook.result.current.detail?.completedAt).toBe(COMPLETED_AT),
	);
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	expect(hook.result.current.detail?.title).toBe("Queued");

	await run(() => {
		save.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.detail?.title).toBe("Queued");
	expect(hook.result.current.unsaved.title).toBe(true);
});

test("REQ-002 a title edit queued behind a subtask write survives the reload", async () => {
	const fake = fakeBridge();
	const added = deferred<TaskView>();
	const save = deferred<TaskDetailView>();
	fake.addSubtask.queue.push(added);
	fake.update.queue.push(save);
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => {
		hook.result.current.addSubtask("Call");
		hook.result.current.saveTitle("Queued");
	});
	await waitFor(() => expect(fake.addSubtask.fn).toHaveBeenCalledTimes(1));
	await run(() => {
		added.resolve({
			ok: true,
			value: { ...payRentDetail, id: SUB, title: "Call", parentId: PARENT },
		});
	});
	await waitFor(() => expect(fake.get.fn).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await settle();
	expect(hook.result.current.detail?.title).toBe("Queued");

	await run(() => {
		save.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(hook.result.current.error).toBe(SAVE_ERROR_TEXT));
	expect(hook.result.current.detail?.title).toBe("Queued");
	expect(hook.result.current.unsaved.title).toBe(true);
});

test("REQ-002 an unauthorized title save marks the title unsaved", async () => {
	const fake = fakeBridge();
	fake.update.queue.push({ ok: false, error: "unauthorized" });
	const hook = await mount(fake.bridge);
	await ready(hook);
	await run(() => hook.result.current.saveTitle("New"));
	await waitFor(() => expect(hook.onUnauthorized).toHaveBeenCalledTimes(1));
	expect(hook.result.current.unsaved.title).toBe(true);
	expect(hook.result.current.error).toBeUndefined();
});

test("REQ-002 a failed save of a closed task does not mark the next one", async () => {
	const fake = fakeBridge();
	const reply = deferred<TaskDetailView>();
	fake.update.queue.push(reply);
	const hook = await renderHook(
		(props: { id: string | null }) =>
			useTaskDetail({
				bridge: fake.bridge,
				id: props.id,
				today: () => DETAIL_TODAY,
				onChanged: () => undefined,
				onUnauthorized: async () => undefined,
			}),
		{ initialProps: { id: PARENT as string | null } },
	);
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
	await run(() => {
		hook.result.current.saveTitle("A");
	});
	await waitFor(() => expect(fake.update.fn).toHaveBeenCalledTimes(1));
	await hook.rerender({ id: "00000000-0000-4000-8000-0000000000c1" });
	await waitFor(() => expect(fake.get.fn).toHaveBeenCalledTimes(2));
	await run(() => {
		reply.resolve({ ok: false, error: "unreachable" });
	});
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
	await waitFor(() => expect(hook.result.current.pending).toBe(false));
	await settle();
	expect(hook.result.current.unsaved).toEqual(NONE);
});

test("REQ-002 opening another task clears the unsaved marks", async () => {
	const fake = fakeBridge();
	fake.update.queue.push({ ok: false, error: "unreachable" });
	const hook = await renderHook(
		(props: { id: string | null }) =>
			useTaskDetail({
				bridge: fake.bridge,
				id: props.id,
				today: () => DETAIL_TODAY,
				onChanged: () => undefined,
				onUnauthorized: async () => undefined,
			}),
		{ initialProps: { id: PARENT as string | null } },
	);
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
	await run(() => hook.result.current.saveTitle("X"));
	await waitFor(() => expect(hook.result.current.unsaved.title).toBe(true));

	await hook.rerender({ id: "00000000-0000-4000-8000-0000000000c1" });
	await waitFor(() => expect(fake.get.fn).toHaveBeenCalledTimes(2));
	await waitFor(() => expect(hook.result.current.status).toBe("ready"));
	await settle();
	expect(hook.result.current.unsaved).toEqual(NONE);
});
