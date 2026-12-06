import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type {
	ConnectResult,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { TaskView, TodayData } from "@waw/api-contract/today";
import { StrictMode } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	payRentDetail,
	payRentInHome,
} from "../task-detail/task-detail-fixtures.ts";
import {
	type TodayMove,
	TodayScreen,
	type TodayScreenProps,
} from "./TodayScreen.tsx";
import {
	fixtureTask,
	galleryProjectList,
	mixedData,
} from "./today-fixtures.ts";

const sectionPage = { sections: [], next: null };

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

// jsdom has no modal dialog methods.
beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function showModal() {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function close() {
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const FAILED = "Something went wrong. Try again.";
const UNREACHABLE = "The server did not answer. Try again.";
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;
const PAY_RENT_ID = "00000000-0000-4000-8000-000000000002";
const WATER_PLANTS_ID = "00000000-0000-4000-8000-000000000006";

type TodayAnswer = (query: { date: string }) => ConnectResult<TodayData>;

const answerData: TodayAnswer = ({ date }) => ({
	ok: true,
	value: { ...mixedData, date },
});

/** `answers.today` can be replaced during a test; a toggle stays open by default. */
function fakeTasks() {
	const answers: {
		today: TodayAnswer;
		setCompleted: () => Promise<ConnectResult<TaskView>>;
	} = {
		today: answerData,
		setCompleted: () => new Promise(() => {}),
	};
	const today = vi.fn<TasksBridge["today"]>(async (query) =>
		answers.today(query),
	);
	const setCompleted = vi.fn<TasksBridge["setCompleted"]>(() =>
		answers.setCompleted(),
	);
	const tasks: TasksBridge = {
		today,
		setCompleted,
		parse: () => new Promise(() => {}),
		cancelParse: async () => {},
		create: async () => {
			throw new Error("unscripted create");
		},
	};
	return { tasks, today, setCompleted, answers };
}

/** An onUnauthorized whose rechecks end when the test says so. */
function heldRecheck() {
	const ends: (() => void)[] = [];
	const onUnauthorized = vi.fn(
		() =>
			new Promise<void>((resolve) => {
				ends.push(resolve);
			}),
	);
	const finish = () =>
		act(async () => {
			for (const end of ends.splice(0)) end();
		});
	return { onUnauthorized, finish };
}

async function mount(
	tasks: TasksBridge,
	onUnauthorized: () => Promise<void> = async () => {},
) {
	const view = render(
		<StrictMode>
			<TodayScreen tasks={tasks} onUnauthorized={onUnauthorized} />
		</StrictMode>,
	);
	await act(async () => {});
	return view;
}

async function click(element: HTMLElement): Promise<void> {
	await act(async () => {
		fireEvent.click(element);
	});
}

async function focusWindow(): Promise<void> {
	await act(async () => {
		window.dispatchEvent(new Event("focus"));
	});
}

function subtitle(container: HTMLElement): string {
	return (
		container.querySelector('[data-part="subtitle"]')?.textContent ?? "none"
	);
}

function completedToggle(container: HTMLElement): HTMLElement {
	const button = container.querySelector<HTMLElement>(
		'button[data-part="completed-toggle"]',
	);
	if (button === null) throw new Error("no completed toggle");
	return button;
}

function retry(): HTMLElement {
	return screen.getByRole("button", { name: "Retry" });
}

test("REQ-004 TodayScreen reads Today once mounted and shows the list", async () => {
	const { tasks, today } = fakeTasks();

	const { container } = await mount(tasks);

	expect(subtitle(container)).toMatch(/5 tasks left$/);
	expect(today).toHaveBeenLastCalledWith({
		date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
		tz: expect.stringMatching(/.+/),
	});
});

test("REQ-004 a failed first read shows The server did not answer. Try again. and Retry reads again", async () => {
	const { tasks, today, answers } = fakeTasks();
	answers.today = () => ({ ok: false, error: "unreachable" });
	const { container } = await mount(tasks);
	expect(screen.getByText(UNREACHABLE)).toBeTruthy();
	const reads = today.mock.calls.length;

	answers.today = answerData;
	await click(retry());

	expect(subtitle(container)).toMatch(/5 tasks left$/);
	expect(screen.queryByText(UNREACHABLE)).toBeNull();
	expect(today).toHaveBeenCalledTimes(reads + 1);
});

test("REQ-004 checking a row calls setCompleted(id, true) and moves it into completed", async () => {
	const { tasks, setCompleted } = fakeTasks();
	const { container } = await mount(tasks);
	expect(completedToggle(container).textContent).toBe(
		"2 completed today · Show",
	);

	await click(screen.getByRole("checkbox", { name: "Pay rent" }));

	expect(setCompleted).toHaveBeenCalledExactlyOnceWith(PAY_RENT_ID, true);
	expect(completedToggle(container).textContent).toBe(
		"3 completed today · Show",
	);
});

test("REQ-004 Show then uncheck calls setCompleted(id, false)", async () => {
	const { tasks, setCompleted } = fakeTasks();
	const { container } = await mount(tasks);
	expect(
		screen.queryByRole("checkbox", { name: "Water the plants" }),
	).toBeNull();

	await click(completedToggle(container));
	expect(completedToggle(container).textContent).toBe(
		"2 completed today · Hide",
	);
	await click(screen.getByRole("checkbox", { name: "Water the plants" }));

	expect(setCompleted).toHaveBeenCalledExactlyOnceWith(WATER_PLANTS_ID, false);
});

test("REQ-004 unauthorized calls onUnauthorized once and shows Loading… until it resolves", async () => {
	const { tasks, answers } = fakeTasks();
	answers.today = () => UNAUTHORIZED;
	const { onUnauthorized, finish } = heldRecheck();

	await mount(tasks, onUnauthorized);

	expect(screen.getByText("Loading…")).toBeTruthy();
	expect(screen.queryByText(FAILED)).toBeNull();
	expect(onUnauthorized).toHaveBeenCalledTimes(1);

	await finish();

	expect(screen.queryByText("Loading…")).toBeNull();
	expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

test("REQ-004 after a recheck that keeps the screen: Something went wrong. Try again. and Retry reads again", async () => {
	const { tasks, today, answers } = fakeTasks();
	answers.today = () => UNAUTHORIZED;
	const { onUnauthorized, finish } = heldRecheck();
	const { container } = await mount(tasks, onUnauthorized);
	await finish();
	expect(screen.getByText(FAILED)).toBeTruthy();
	const reads = today.mock.calls.length;

	answers.today = answerData;
	await click(retry());

	expect(subtitle(container)).toMatch(/5 tasks left$/);
	expect(screen.queryByText(FAILED)).toBeNull();
	expect(today).toHaveBeenCalledTimes(reads + 1);
	expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

test("REQ-004 a Retry that is unauthorized again rechecks once more", async () => {
	const { tasks, today, answers } = fakeTasks();
	answers.today = () => UNAUTHORIZED;
	const { onUnauthorized, finish } = heldRecheck();
	await mount(tasks, onUnauthorized);
	await finish();
	const reads = today.mock.calls.length;

	await click(retry());

	expect(today).toHaveBeenCalledTimes(reads + 1);
	expect(onUnauthorized).toHaveBeenCalledTimes(2);
	expect(screen.getByText("Loading…")).toBeTruthy();

	await finish();

	expect(screen.getByText(FAILED)).toBeTruthy();
	expect(today).toHaveBeenCalledTimes(reads + 1);
	expect(onUnauthorized).toHaveBeenCalledTimes(2);
});

test("REQ-004 a 401 on a toggle calls onUnauthorized once", async () => {
	const { tasks, answers } = fakeTasks();
	answers.setCompleted = async () => UNAUTHORIZED;
	const { onUnauthorized } = heldRecheck();
	await mount(tasks, onUnauthorized);
	expect(onUnauthorized).not.toHaveBeenCalled();

	await click(screen.getByRole("checkbox", { name: "Pay rent" }));

	expect(onUnauthorized).toHaveBeenCalledTimes(1);
	expect(screen.getByText("Loading…")).toBeTruthy();
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test("REQ-004 focus on a new day re-reads", async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-11-22T12:00:00Z"));
	const { tasks, today, answers } = fakeTasks();
	answers.today = ({ date }) => ({
		ok: true,
		value: {
			...mixedData,
			date,
			today: {
				tasks: [fixtureTask({ id: PAY_RENT_ID, title: date })],
				count: 1,
			},
		},
	});
	await mount(tasks);
	const reads = today.mock.calls.length;
	const firstDate = today.mock.lastCall?.[0].date;

	await focusWindow();
	expect(today).toHaveBeenCalledTimes(reads);

	vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
	await focusWindow();

	expect(today).toHaveBeenCalledTimes(reads + 1);
	const lastDate = today.mock.lastCall?.[0].date ?? "no read";
	expect(lastDate).not.toBe(firstDate);
	expect(screen.getByRole("checkbox", { name: lastDate })).toBeTruthy();
});

/** A task detail bridge whose `get` answers with `payRentDetail` and whose writes never end. */
function fakeBridge() {
	const never = () => new Promise<never>(() => {});
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ({
		ok: true,
		value: payRentDetail,
	}));
	const bridge: TaskDetailBridge = {
		get,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ({ ok: true, value: [] }),
		createLabel: never,
	};
	return { bridge, get };
}

test("REQ-010 AC-34 without task-detail the store gets no completionDate", async () => {
	const without = fakeTasks();
	await mount(without.tasks);

	expect(screen.queryByRole("button", { name: "Pay rent" })).toBeNull();
	await click(screen.getByRole("checkbox", { name: "Pay rent" }));
	expect(without.setCompleted.mock.calls[0]).toHaveLength(2);
	cleanup();

	// The same screen given a detail bridge sends the date of the completion.
	const { bridge } = fakeBridge();
	const withDetail = fakeTasks();
	render(
		<TodayScreen
			tasks={withDetail.tasks}
			onUnauthorized={async () => {}}
			detail={{ bridge, today: () => "2026-11-22" }}
		/>,
	);
	await act(async () => {});
	await click(screen.getByRole("checkbox", { name: "Pay rent" }));
	expect(withDetail.setCompleted).toHaveBeenCalledExactlyOnceWith(
		PAY_RENT_ID,
		true,
		"2026-11-22",
	);
});

test("REQ-005 AC-22 with task-detail quick add loads labels through the detail bridge", async () => {
	const labels = vi.fn<TaskDetailBridge["labels"]>(async () => ({
		ok: true,
		value: [],
	}));
	const { bridge } = fakeBridge();
	const labelsBridge: TaskDetailBridge = { ...bridge, labels };
	const requests = { open: () => {} };
	const quickAdd = {
		hasCapability: (name: string) =>
			["connect", "today", "quick-add", "task-detail"].includes(name),
		requests: {
			subscribe: (listener: () => void) => {
				requests.open = listener;
				return () => {};
			},
		},
	};

	const withDetail = fakeTasks();
	render(
		<TodayScreen
			tasks={withDetail.tasks}
			onUnauthorized={async () => {}}
			quickAdd={quickAdd}
			detail={{ bridge: labelsBridge, today: () => "2026-11-22" }}
		/>,
	);
	await act(async () => {});
	expect(labels).not.toHaveBeenCalled();
	await act(async () => requests.open());
	expect(labels).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "Set labels" })).toBeTruthy();
	cleanup();

	const without = fakeTasks();
	render(
		<TodayScreen
			tasks={without.tasks}
			onUnauthorized={async () => {}}
			quickAdd={quickAdd}
		/>,
	);
	await act(async () => {});
	await act(async () => requests.open());
	expect(screen.getByRole("dialog", { name: "New task" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Set labels" })).toBeNull();
	expect(labels).toHaveBeenCalledTimes(1);
});

test("REQ-003 with task-detail a row title opens the detail", async () => {
	const { tasks } = fakeTasks();
	const { bridge, get } = fakeBridge();
	render(
		<TodayScreen
			tasks={tasks}
			onUnauthorized={async () => {}}
			detail={{ bridge, today: () => "2026-11-22" }}
		/>,
	);
	await act(async () => {});

	await click(screen.getByRole("button", { name: "Pay rent" }));

	expect(get).toHaveBeenCalledWith(PAY_RENT_ID, "2026-11-22");
	expect(
		screen.getByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeTruthy();

	const close =
		screen.queryByRole("button", { name: "Close panel" }) ??
		screen.getByRole("button", { name: "Back" });
	await click(close);

	expect(
		screen.queryByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeNull();
	expect(screen.getByRole("checkbox", { name: "Pay rent" })).toBeTruthy();
	expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeTruthy();
});

/** Opens the Pay rent detail (placed in Home / Bills) with or without `move`. */
async function openPayRentInHome(move?: TodayScreenProps["move"]) {
	const { tasks } = fakeTasks();
	const { bridge } = fakeBridge();
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ({
		ok: true,
		value: payRentInHome,
	}));
	render(
		<TodayScreen
			tasks={tasks}
			onUnauthorized={async () => {}}
			detail={{ bridge: { ...bridge, get }, today: () => "2026-11-22" }}
			{...(move ? { move } : {})}
		/>,
	);
	await act(async () => {});
	await click(screen.getByRole("button", { name: "Pay rent" }));
}

test("REQ-002 AC-12 Today's detail shows the breadcrumb and opens Move when move is given", async () => {
	const onMove = vi.fn<TodayMove["onMove"]>(async () => ({
		ok: true,
		value: null,
	}));
	await openPayRentInHome({
		list: () => galleryProjectList,
		sections: { sections: async () => ({ ok: true, value: sectionPage }) },
		onMove,
	});

	await click(screen.getByRole("button", { name: "Home / Bills" }));
	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();

	await click(screen.getByRole("button", { name: /^Inbox/ }));

	expect(onMove).toHaveBeenCalledExactlyOnceWith(payRentInHome.id, {
		projectId: null,
		sectionId: null,
		project: null,
		section: null,
	});
	expect(screen.getByRole("button", { name: "Inbox" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Home / Bills" })).toBeNull();
});

test("REQ-010 AC-34 without move Today's detail has no breadcrumb", async () => {
	await openPayRentInHome();

	expect(
		screen.getByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Home / Bills" })).toBeNull();
});

test("TodayScreen passes onSearch to the header field", async () => {
	const { tasks } = fakeTasks();
	const onSearch = vi.fn();
	render(
		<TodayScreen
			tasks={tasks}
			onUnauthorized={async () => {}}
			onSearch={onSearch}
		/>,
	);
	await act(async () => {});

	const field = screen.getByRole("searchbox", { name: "Search tasks" });
	fireEvent.change(field, { target: { value: "rent" } });
	fireEvent.keyDown(field, { key: "Enter" });

	expect(onSearch).toHaveBeenCalledTimes(1);
	expect(onSearch).toHaveBeenCalledWith("rent");
	cleanup();

	await mount(tasks);
	expect(screen.queryByRole("searchbox")).toBeNull();
});

test("REQ-004 unmount disposes: focus after unmount reads nothing", async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-11-22T12:00:00Z"));
	const { tasks, today } = fakeTasks();
	const added = vi.spyOn(window, "addEventListener");
	const removed = vi.spyOn(window, "removeEventListener");
	const { unmount } = await mount(tasks);
	const reads = today.mock.calls.length;

	unmount();
	vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
	await focusWindow();

	expect(today).toHaveBeenCalledTimes(reads);
	// A disposed store ignores a focus, so only this shows a listener left behind.
	const focusListeners = (calls: readonly (readonly unknown[])[]) =>
		calls.filter(([type]) => type === "focus").map(([, listener]) => listener);
	const focusAdded = focusListeners(added.mock.calls);
	const focusRemoved = focusListeners(removed.mock.calls);
	expect(focusAdded).not.toHaveLength(0);
	expect(
		focusAdded.filter((listener) => !focusRemoved.includes(listener)),
	).toHaveLength(0);
});
