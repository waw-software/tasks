import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ConnectResult, TasksBridge } from "@waw/api-contract/connect";
import type { TaskView, TodayData } from "@waw/api-contract/today";
import {
	AccessibilityInfo,
	Animated,
	AppState,
	type AppStateStatus,
} from "react-native";
import { type TodayActions, TodayScreen } from "./TodayScreen";
import { fixtureTask, mixedData } from "./today-fixtures";

const LOADING = "Loading…";
const FAILED = "Something went wrong. Try again.";
const UNREACHABLE = "The server did not answer. Try again.";
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;
const INVOICE_ID = "00000000-0000-4000-8000-000000000001";
const PAY_RENT_ID = "00000000-0000-4000-8000-000000000002";
const WATER_PLANTS_ID = "00000000-0000-4000-8000-000000000006";

type TodayAnswer = (query: { date: string }) => ConnectResult<TodayData>;

const answerData: TodayAnswer = ({ date }) => ({
	ok: true,
	value: { ...mixedData, date },
});

type SetCompletedAnswer = TasksBridge["setCompleted"];

const answerTask: SetCompletedAnswer = async (id, completed) => ({
	ok: true,
	value: fixtureTask({
		id,
		title: "Answered",
		completedAt: completed ? "2026-11-22T12:00:00.000Z" : null,
	}),
});

// A call that stays open keeps the move on screen: no read follows it.
const stayOpen: SetCompletedAnswer = () =>
	new Promise<ConnectResult<TaskView>>(() => {});

/** `answers` can be replaced during a test. */
function fakeTasks() {
	const answers: { today: TodayAnswer; setCompleted: SetCompletedAnswer } = {
		today: answerData,
		setCompleted: answerTask,
	};
	const today = jest.fn<
		ReturnType<TasksBridge["today"]>,
		Parameters<TasksBridge["today"]>
	>(async (query) => answers.today(query));
	const setCompleted = jest.fn<
		ReturnType<SetCompletedAnswer>,
		Parameters<SetCompletedAnswer>
	>((id, completed, date) => answers.setCompleted(id, completed, date));
	const tasks: TasksBridge = {
		today,
		setCompleted,
		parse: () => new Promise(() => {}),
		cancelParse: async () => {},
		create: async () => {
			throw new Error("unexpected create");
		},
	};
	return { tasks, today, setCompleted, answers };
}

/** An onUnauthorized whose rechecks end when the test says so. */
function heldRecheck() {
	const ends: (() => void)[] = [];
	const onUnauthorized = jest.fn(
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

const appStateListeners = new Set<(state: AppStateStatus) => void>();

beforeEach(() => {
	appStateListeners.clear();
	jest.spyOn(AppState, "addEventListener").mockImplementation((_type, fn) => {
		const listener = fn as (state: AppStateStatus) => void;
		appStateListeners.add(listener);
		return { remove: () => void appStateListeners.delete(listener) };
	});
	// Restoring the mocks leaves the preset's own mock as the last case set it.
	jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
	// The leaving row's animation never runs: nothing updates outside act.
	jest.spyOn(Animated, "timing").mockImplementation(
		() =>
			({
				start() {},
				stop() {},
				reset() {},
			}) as unknown as Animated.CompositeAnimation,
	);
});

afterEach(() => {
	jest.useRealTimers();
	jest.restoreAllMocks();
});

async function changeAppState(state: AppStateStatus) {
	await act(async () => {
		for (const listener of appStateListeners) {
			listener(state);
		}
	});
}

type DetailProp = {
	completionDate(): string;
	onOpen(id: string): void;
};

async function mount(
	tasks: TasksBridge,
	onUnauthorized: () => Promise<void> = async () => {},
	detail?: DetailProp,
) {
	const actions: { current: TodayActions | null } = { current: null };
	const view = await render(
		<TodayScreen
			tasks={tasks}
			onUnauthorized={onUnauthorized}
			actions={actions}
			{...(detail ? { detail } : {})}
		/>,
	);
	await act(async () => {});
	/** Runs calls on the handle in one synchronous block: no render between them. */
	const drive = (run: (handle: TodayActions) => void) =>
		act(async () => {
			const handle = actions.current;
			if (handle === null) throw new Error("no actions handle");
			run(handle);
		});
	return { unmount: view.unmount, actions, drive };
}

function detailProp() {
	const onOpen = jest.fn<void, [string]>();
	const detail: DetailProp = { completionDate: () => "2026-11-22", onOpen };
	return { detail, onOpen };
}

async function press(name: string) {
	await fireEvent.press(screen.getByRole("button", { name }));
	await act(async () => {});
}

async function check(name: string) {
	await fireEvent.press(screen.getByRole("checkbox", { name }));
	await act(async () => {});
}

describe("TodayScreen", () => {
	it("REQ-004 TodayScreen reads Today once mounted and shows the list", async () => {
		const { tasks, today } = fakeTasks();

		await mount(tasks);

		expect(today.mock.calls).toEqual([
			[
				{
					date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
					tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
				},
			],
		]);
		expect(
			screen.getByRole("checkbox", { name: "Pay rent" }),
		).toBeOnTheScreen();
	});

	it("REQ-004 a failed first read shows The server did not answer. Try again. and Retry reads again", async () => {
		const { tasks, today, answers } = fakeTasks();
		answers.today = () => ({ ok: false, error: "unreachable" });
		await mount(tasks);
		expect(screen.getByText(UNREACHABLE)).toBeOnTheScreen();

		answers.today = answerData;
		await press("Retry");

		expect(
			screen.getByRole("checkbox", { name: "Pay rent" }),
		).toBeOnTheScreen();
		expect(screen.queryByText(UNREACHABLE)).toBeNull();
		expect(today).toHaveBeenCalledTimes(2);
	});

	it("REQ-004 checking a row calls setCompleted(id, true) and moves it into completed", async () => {
		const { tasks, setCompleted, answers } = fakeTasks();
		answers.setCompleted = stayOpen;
		await mount(tasks);
		expect(
			screen.getByRole("button", { name: "2 completed today · Show" }),
		).toBeOnTheScreen();

		await check("Pay rent");

		expect(setCompleted.mock.calls).toEqual([[PAY_RENT_ID, true]]);
		expect(
			screen.getByRole("button", { name: "3 completed today · Show" }),
		).toBeOnTheScreen();
	});

	it("REQ-004 Show then uncheck calls setCompleted(id, false)", async () => {
		const { tasks, setCompleted, answers } = fakeTasks();
		answers.setCompleted = stayOpen;
		await mount(tasks);
		expect(
			screen.queryByRole("checkbox", { name: "Water the plants" }),
		).toBeNull();

		await press("2 completed today · Show");
		await check("Water the plants");

		expect(setCompleted.mock.calls).toEqual([[WATER_PLANTS_ID, false]]);
		expect(
			screen.getByRole("button", { name: "1 completed today · Hide" }),
		).toBeOnTheScreen();
	});

	it("REQ-004 unauthorized calls onUnauthorized once and shows Loading… until it resolves", async () => {
		const { tasks, answers } = fakeTasks();
		answers.today = () => UNAUTHORIZED;
		const { onUnauthorized, finish } = heldRecheck();

		await mount(tasks, onUnauthorized);

		expect(screen.getByText(LOADING)).toBeOnTheScreen();
		expect(screen.queryByText(FAILED)).toBeNull();
		expect(onUnauthorized).toHaveBeenCalledTimes(1);

		await finish();

		expect(screen.queryByText(LOADING)).toBeNull();
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("REQ-004 after a recheck that keeps the screen: Something went wrong. Try again. and Retry reads again", async () => {
		const { tasks, today, answers } = fakeTasks();
		answers.today = () => UNAUTHORIZED;
		const { onUnauthorized, finish } = heldRecheck();
		await mount(tasks, onUnauthorized);
		await finish();
		expect(screen.getByText(FAILED)).toBeOnTheScreen();

		answers.today = answerData;
		await press("Retry");

		expect(
			screen.getByRole("checkbox", { name: "Pay rent" }),
		).toBeOnTheScreen();
		expect(screen.queryByText(FAILED)).toBeNull();
		expect(today).toHaveBeenCalledTimes(2);
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it("REQ-004 a Retry that is unauthorized again rechecks once more", async () => {
		const { tasks, today, answers } = fakeTasks();
		answers.today = () => UNAUTHORIZED;
		const { onUnauthorized, finish } = heldRecheck();
		await mount(tasks, onUnauthorized);
		await finish();

		await press("Retry");

		expect(today).toHaveBeenCalledTimes(2);
		expect(onUnauthorized).toHaveBeenCalledTimes(2);
		expect(screen.getByText(LOADING)).toBeOnTheScreen();

		await finish();

		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expect(today).toHaveBeenCalledTimes(2);
		expect(onUnauthorized).toHaveBeenCalledTimes(2);
	});

	it("REQ-004 a 401 on a toggle calls onUnauthorized once", async () => {
		const { tasks, answers } = fakeTasks();
		answers.setCompleted = async () => UNAUTHORIZED;
		const { onUnauthorized } = heldRecheck();
		await mount(tasks, onUnauthorized);
		expect(onUnauthorized).not.toHaveBeenCalled();

		await check("Pay rent");

		expect(onUnauthorized).toHaveBeenCalledTimes(1);
		expect(screen.getByText(LOADING)).toBeOnTheScreen();
		expect(screen.queryByRole("checkbox")).toBeNull();
	});

	it("REQ-004 foreground on a new day re-reads Today", async () => {
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
		jest.setSystemTime(new Date("2026-11-22T12:00:00Z"));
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
		const firstDate = today.mock.lastCall?.[0].date;

		await changeAppState("active");
		expect(today).toHaveBeenCalledTimes(1);

		jest.setSystemTime(new Date("2026-11-24T12:00:00Z"));
		await changeAppState("background");
		expect(today).toHaveBeenCalledTimes(1);

		await changeAppState("active");

		expect(today).toHaveBeenCalledTimes(2);
		const lastDate = today.mock.lastCall?.[0].date ?? "no read";
		expect(lastDate).not.toBe(firstDate);
		expect(screen.getByRole("checkbox", { name: lastDate })).toBeOnTheScreen();
	});

	it("REQ-004 unmount disposes: foreground after unmount reads nothing and the AppState subscription is removed", async () => {
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
		jest.setSystemTime(new Date("2026-11-22T12:00:00Z"));
		const { tasks, today } = fakeTasks();
		const { unmount } = await mount(tasks);
		// Kept: a disposed store must ignore even a late event.
		const subscribed = [...appStateListeners];
		expect(subscribed).toHaveLength(1);

		await unmount();
		jest.setSystemTime(new Date("2026-11-24T12:00:00Z"));
		await act(async () => {
			for (const listener of subscribed) listener("active");
		});

		expect(today).toHaveBeenCalledTimes(1);
		expect(appStateListeners.size).toBe(0);
	});

	it("REQ-004 the actions complete the first open task, overdue first", async () => {
		const { tasks, setCompleted, answers } = fakeTasks();
		answers.setCompleted = stayOpen;
		const { drive } = await mount(tasks);

		await drive((actions) => actions.completeFirst());
		expect(setCompleted.mock.calls).toEqual([[INVOICE_ID, true]]);

		await drive((actions) => actions.completeFirst());
		expect(setCompleted.mock.calls).toEqual([
			[INVOICE_ID, true],
			[PAY_RENT_ID, true],
		]);
	});

	it("REQ-004 two completeFirst calls with no render between complete two different tasks", async () => {
		const { tasks, setCompleted, answers } = fakeTasks();
		answers.setCompleted = stayOpen;
		const { drive } = await mount(tasks);

		await drive((actions) => {
			actions.completeFirst();
			actions.completeFirst();
		});

		expect(setCompleted.mock.calls).toEqual([
			[INVOICE_ID, true],
			[PAY_RENT_ID, true],
		]);
	});

	it("REQ-004 reopenFirstCompleted unchecks the newest completed only after showCompleted", async () => {
		const { tasks, setCompleted, answers } = fakeTasks();
		answers.setCompleted = stayOpen;
		const first = await mount(tasks);

		await first.drive((actions) => actions.reopenFirstCompleted());
		expect(setCompleted).not.toHaveBeenCalled();

		await first.drive((actions) => actions.showCompleted());
		expect(
			screen.getByRole("button", { name: "2 completed today · Hide" }),
		).toBeOnTheScreen();

		await first.drive((actions) => actions.reopenFirstCompleted());
		expect(setCompleted.mock.calls).toEqual([[WATER_PLANTS_ID, false]]);

		// Hiding by hand stops the action again.
		await press("1 completed today · Hide");
		await first.drive((actions) => actions.reopenFirstCompleted());
		expect(setCompleted).toHaveBeenCalledTimes(1);
		await first.unmount();

		setCompleted.mockClear();
		const second = await mount(tasks);
		await second.drive((actions) => {
			actions.showCompleted();
			actions.reopenFirstCompleted();
		});
		expect(setCompleted.mock.calls).toEqual([[WATER_PLANTS_ID, false]]);
	});

	it("the actions do nothing while loading or failed, and refresh reads again", async () => {
		const states: [TasksBridge["today"], string][] = [
			[() => new Promise(() => {}), LOADING],
			[async () => ({ ok: false, error: "unreachable" }), UNREACHABLE],
		];
		for (const [read, shown] of states) {
			const { tasks, today, setCompleted } = fakeTasks();
			today.mockImplementation(read);
			const { drive, unmount } = await mount(tasks);
			expect(screen.getByText(shown)).toBeOnTheScreen();

			await drive((actions) => {
				actions.completeFirst();
				actions.showCompleted();
				actions.reopenFirstCompleted();
			});
			expect(setCompleted).not.toHaveBeenCalled();
			expect(today).toHaveBeenCalledTimes(1);

			await drive((actions) => actions.refresh());
			expect(today).toHaveBeenCalledTimes(2);
			await unmount();
		}
	});

	it("the actions handle is null after unmount", async () => {
		const { tasks } = fakeTasks();
		const { actions, unmount } = await mount(tasks);
		expect(actions.current).not.toBeNull();

		await unmount();

		expect(actions.current).toBeNull();
	});

	it("REQ-002 with task-detail the row title opens the task", async () => {
		const { tasks } = fakeTasks();
		const { detail, onOpen } = detailProp();
		await mount(tasks, undefined, detail);

		await press("Pay rent");

		expect(onOpen.mock.calls).toEqual([[PAY_RENT_ID]]);

		await press("2 completed today · Show");
		await press("Water the plants");

		expect(onOpen.mock.calls).toEqual([[PAY_RENT_ID], [WATER_PLANTS_ID]]);
	});

	it.each([
		["with task-detail", true],
		["without task-detail", false],
	])(
		"REQ-010 AC-34 %s: the row title is a button only with task-detail",
		async (_name, withDetail) => {
			const { tasks } = fakeTasks();
			await mount(
				tasks,
				undefined,
				withDetail ? detailProp().detail : undefined,
			);

			expect(
				screen.queryAllByRole("button", { name: "Pay rent" }),
			).toHaveLength(withDetail ? 1 : 0);
			expect(
				screen.getByRole("checkbox", { name: "Pay rent" }),
			).toBeOnTheScreen();
		},
	);

	it.each([
		["with task-detail", true, [[PAY_RENT_ID, true, "2026-11-22"]]],
		["without task-detail", false, [[PAY_RENT_ID, true]]],
	])(
		"REQ-010 AC-34 %s: the Today store gets a completionDate only with task-detail",
		async (_name, withDetail, calls) => {
			const { tasks, setCompleted, answers } = fakeTasks();
			answers.setCompleted = stayOpen;
			await mount(
				tasks,
				undefined,
				withDetail ? detailProp().detail : undefined,
			);

			await check("Pay rent");

			expect(setCompleted.mock.calls).toEqual(calls);
		},
	);

	it("REQ-002 AC-08 rows show '1 of 3 subtasks' and the @money chip", async () => {
		const { tasks, answers } = fakeTasks();
		answers.today = ({ date }) => ({
			ok: true,
			value: {
				...mixedData,
				date,
				today: {
					count: 1,
					tasks: [
						fixtureTask({
							id: PAY_RENT_ID,
							title: "Pay rent",
							labels: [
								{
									id: "00000000-0000-4000-8000-0000000000a1",
									name: "money",
									color: "green",
								},
							],
							subtasks: { done: 1, total: 3 },
						}),
					],
				},
			},
		});
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
		jest.setSystemTime(new Date("2026-11-22T12:00:00Z"));

		await mount(tasks);

		expect(screen.getByText("1 of 3 subtasks")).toBeOnTheScreen();
		expect(screen.getByText("@money")).toBeOnTheScreen();
	});

	it("REQ-002 openFirst opens the first open task, overdue first; false without task-detail", async () => {
		const { tasks } = fakeTasks();
		const { detail, onOpen } = detailProp();
		const withDetail = await mount(tasks, undefined, detail);
		const results: unknown[] = [];

		await withDetail.drive((actions) => {
			results.push(actions.openFirst?.());
		});

		expect(results).toEqual([true]);
		expect(onOpen.mock.calls).toEqual([[INVOICE_ID]]);
		await withDetail.unmount();

		const without = await mount(tasks);
		await without.drive((actions) => {
			results.push(actions.openFirst?.());
		});

		expect(results).toEqual([true, false]);
		expect(onOpen).toHaveBeenCalledTimes(1);
	});
});
