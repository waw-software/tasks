import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { useReducedMotion } from "./useReducedMotion";

const isEnabled = jest.mocked(AccessibilityInfo.isReduceMotionEnabled);
const addListener = jest.mocked(AccessibilityInfo.addEventListener);

beforeEach(() => {
	// The preset's mocks are shared jest.fn()s: reset their calls and answer.
	isEnabled.mockClear();
	addListener.mockClear();
	isEnabled.mockResolvedValue(false);
});

function deferred() {
	let resolve: (value: boolean) => void = () => {};
	const promise = new Promise<boolean>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function changeReduceMotion(enabled: boolean) {
	const call = addListener.mock.calls.find(
		([event]) => String(event) === "reduceMotionChanged",
	);
	if (call === undefined) {
		throw new Error("no reduceMotionChanged listener");
	}
	const listener = call[1] as (value: boolean) => void;
	return act(() => listener(enabled));
}

test("REQ-004 reduce motion follows isReduceMotionEnabled", async () => {
	isEnabled.mockResolvedValue(true);
	const on = await renderHook(() => useReducedMotion());
	expect(on.result.current).toBe(true);

	const answer = deferred();
	isEnabled.mockReturnValue(answer.promise);
	const off = await renderHook(() => useReducedMotion());
	expect(off.result.current).toBe(true);
	await act(async () => answer.resolve(false));
	expect(off.result.current).toBe(false);
});

test("REQ-004 a reduceMotionChanged event updates the value", async () => {
	const { result } = await renderHook(() => useReducedMotion());

	await changeReduceMotion(true);
	expect(result.current).toBe(true);
	await changeReduceMotion(false);
	expect(result.current).toBe(false);
});

test("REQ-004 an event before the first answer wins over that answer", async () => {
	const answer = deferred();
	isEnabled.mockReturnValue(answer.promise);
	const { result } = await renderHook(() => useReducedMotion());

	await changeReduceMotion(false);
	expect(result.current).toBe(false);
	await act(async () => answer.resolve(true));
	expect(result.current).toBe(false);
});

test("REQ-004 unmount removes the reduceMotionChanged listener", async () => {
	const { unmount } = await renderHook(() => useReducedMotion());
	const subscription = addListener.mock.results[0]?.value;
	expect(subscription?.remove).not.toHaveBeenCalled();

	await unmount();

	expect(addListener).toHaveBeenCalledTimes(1);
	expect(subscription?.remove).toHaveBeenCalledTimes(1);
});

test("REQ-004 a failed query keeps motion off", async () => {
	isEnabled.mockRejectedValue(new Error("unavailable"));
	const { result } = await renderHook(() => useReducedMotion());

	expect(isEnabled).toHaveBeenCalledTimes(1);
	expect(result.current).toBe(true);
});
