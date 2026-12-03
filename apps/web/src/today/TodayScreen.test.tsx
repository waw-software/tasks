import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { ConnectResult, TasksBridge } from "@waw/api-contract/connect";
import type { TaskView, TodayData } from "@waw/api-contract/today";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { TodayScreen } from "./TodayScreen.tsx";
import { fixtureTask, mixedData } from "./today-fixtures.ts";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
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
