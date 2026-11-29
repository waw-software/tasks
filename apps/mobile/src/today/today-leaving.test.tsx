import type { TodayData } from "@waw/api-contract/today";
import {
	act,
	fireEvent,
	render,
	renderHook,
	screen,
} from "@testing-library/react-native";
import { Animated, StyleSheet, Text, View } from "react-native";
import { LeavingRow, withLeaving } from "./LeavingRow";
import { mixedData, readySnapshot } from "./today-fixtures";
import { type Leaving, leavingRow, useLeavingRow } from "./today-leaving";

type EndCallback = (result: { finished: boolean }) => void;

let callbacks: EndCallback[] = [];
let timing: jest.SpyInstance;

beforeEach(() => {
	callbacks = [];
	// The animation never runs: the tests end it by calling the callback.
	timing = jest.spyOn(Animated, "timing").mockImplementation(
		() =>
			({
				start(callback: EndCallback) {
					callbacks.push(callback);
				},
				stop: jest.fn(),
				reset: jest.fn(),
			}) as unknown as Animated.CompositeAnimation,
	);
});

afterEach(() => {
	jest.restoreAllMocks();
});

function findTask(data: TodayData, title: string) {
	const task = [
		...data.today.tasks,
		...data.completed.tasks,
		...data.overdue.tasks,
	].find((other) => other.title === title);
	if (task === undefined) throw new Error(`no fixture task ${title}`);
	return task;
}

const payRent = findTask(mixedData, "Pay rent");
const water = findTask(mixedData, "Water the plants");

function payRentMoved(): TodayData {
	return {
		...mixedData,
		today: {
			tasks: mixedData.today.tasks.filter((task) => task.id !== payRent.id),
			count: 3,
		},
		completed: {
			tasks: [
				{ ...payRent, completedAt: "2026-11-22T10:00:00.000Z" },
				...mixedData.completed.tasks,
			],
			count: 3,
		},
		progress: { done: 3, total: 7, left: 4 },
	};
}

function waterReopened(): TodayData {
	return {
		...mixedData,
		today: {
			tasks: [...mixedData.today.tasks, { ...water, completedAt: null }],
			count: 5,
		},
		completed: {
			tasks: mixedData.completed.tasks.filter((task) => task.id !== water.id),
			count: 1,
		},
		progress: { done: 1, total: 7, left: 6 },
	};
}

const payRentLeaving: Leaving = {
	id: payRent.id,
	group: "today",
	index: 0,
	task: payRent,
};

function copyOf(id: string) {
	return screen.getByTestId(`leaving-${id}`, { includeHiddenElements: true });
}

function maxHeightOf(id: string): unknown {
	return StyleSheet.flatten(copyOf(id).props.style).maxHeight;
}

function layout(id: string, height: number) {
	return fireEvent(copyOf(id), "layout", {
		nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
	});
}

test("REQ-004 leavingRow finds Pay rent at index 0 of TODAY", () => {
	expect(
		leavingRow(mixedData, payRentMoved(), payRent.id, false),
	).toMatchObject({
		id: payRent.id,
		group: "today",
		index: 0,
		task: { title: "Pay rent" },
	});
});

test("REQ-004 leavingRow looks in completed only while it is shown", () => {
	expect(leavingRow(mixedData, waterReopened(), water.id, false)).toBeNull();
	expect(leavingRow(mixedData, waterReopened(), water.id, true)).toMatchObject({
		group: "completed",
		index: 0,
	});
});

test("leavingRow is null while the row is still in its list", () => {
	expect(leavingRow(mixedData, mixedData, payRent.id, true)).toBeNull();
});

test("REQ-004 useLeavingRow starts a copy only when justMoved changes, and never under reduced motion", async () => {
	const before = readySnapshot(mixedData);
	const after = readySnapshot(payRentMoved(), { justMoved: payRent.id });

	for (const reducedMotion of [false, true]) {
		const { result, rerender } = await renderHook(
			(props: { snapshot: typeof before; reduced: boolean }) =>
				useLeavingRow(props.snapshot, false, props.reduced),
			{ initialProps: { snapshot: before, reduced: reducedMotion } },
		);
		expect(result.current[0]).toBeNull();

		await rerender({ snapshot: after, reduced: reducedMotion });

		if (reducedMotion) {
			expect(result.current[0]).toBeNull();
			continue;
		}
		expect(result.current[0]).toMatchObject({
			group: "today",
			index: 0,
			task: { title: "Pay rent" },
		});

		await act(() => result.current[1]());
		expect(result.current[0]).toBeNull();

		// The same justMoved does not start it again.
		await rerender({
			snapshot: readySnapshot(payRentMoved(), { justMoved: payRent.id }),
			reduced: reducedMotion,
		});
		expect(result.current[0]).toBeNull();
	}
});

test("REQ-004 the leaving copy is hidden from accessibility and takes no touches", async () => {
	await render(
		<View>{withLeaving([], "today", payRentLeaving, jest.fn())}</View>,
	);

	expect(screen.queryByRole("checkbox", { name: "Pay rent" })).toBeNull();
	const copy = copyOf(payRent.id);
	expect(copy.props.accessibilityElementsHidden).toBe(true);
	expect(copy.props.importantForAccessibility).toBe("no-hide-descendants");
	expect(copy.props.pointerEvents).toBe("none");
});

test("REQ-004 the leaving copy fades for 200 ms and calls onLeft when it finishes", async () => {
	const onLeft = jest.fn();
	await render(<LeavingRow leaving={payRentLeaving} onLeft={onLeft} />);

	expect(timing).toHaveBeenCalledWith(
		expect.anything(),
		expect.objectContaining({ toValue: 0, duration: 200 }),
	);

	await act(() => callbacks[0]?.({ finished: false }));
	expect(onLeft).not.toHaveBeenCalled();

	await act(() => callbacks[0]?.({ finished: true }));
	expect(onLeft).toHaveBeenCalledTimes(1);
});

test("REQ-004 a tall leaving row collapses from its measured height", async () => {
	await render(<LeavingRow leaving={payRentLeaving} onLeft={jest.fn()} />);
	expect(maxHeightOf(payRent.id)).toBeUndefined();
	// The animated value the copy runs: the test moves it by hand.
	const [progress, config] = timing.mock.calls[0] as Parameters<
		typeof Animated.timing
	>;
	expect(config.toValue).toBe(0);
	const moveTo = (value: number) =>
		act(() => (progress as Animated.Value).setValue(value));

	await layout(payRent.id, 200);
	expect(maxHeightOf(payRent.id)).toBe(200);

	await moveTo(0.5);
	expect(maxHeightOf(payRent.id)).toBe(100);
	await moveTo(0);
	expect(maxHeightOf(payRent.id)).toBe(0);

	// A later layout, of the shrunk row, does not change the measured height.
	await layout(payRent.id, 50);
	await moveTo(1);
	expect(maxHeightOf(payRent.id)).toBe(200);
});

test("withLeaving puts the copy at its old index, or at the end past it", () => {
	const rows = [<Text key="A">A</Text>, <Text key="B">B</Text>];
	const keys = (list: React.JSX.Element[]) => list.map((row) => row.key);
	const copyKey = `leaving-${payRent.id}`;
	const at = (index: number) => ({ ...payRentLeaving, index });

	expect(keys(withLeaving(rows, "today", at(1), jest.fn()))).toEqual([
		"A",
		copyKey,
		"B",
	]);
	expect(keys(withLeaving(rows, "today", at(5), jest.fn()))).toEqual([
		"A",
		"B",
		copyKey,
	]);
	expect(withLeaving(rows, "overdue", at(1), jest.fn())).toBe(rows);
	expect(keys(rows)).toEqual(["A", "B"]);
});
