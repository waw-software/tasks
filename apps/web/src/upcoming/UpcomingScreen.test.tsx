import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { TasksBridge, UpcomingBridge } from "@waw/api-contract/connect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { UpcomingScreen } from "./UpcomingScreen.tsx";
import { weekReply } from "./upcoming-fixtures.ts";

beforeEach(() => {
	// The week math reads the clock: Sunday 22 November 2026, as the fixtures.
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-11-22T12:00:00Z"));
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const tasks: TasksBridge = {
	today: vi.fn(),
	setCompleted: vi.fn(),
	parse: vi.fn(),
	cancelParse: vi.fn(),
	create: vi.fn(),
};

test("REQ-004 after an unauthorized read whose recheck keeps the shell, Upcoming shows the error with Retry and Retry re-reads", async () => {
	const week = vi
		.fn<UpcomingBridge["week"]>()
		.mockResolvedValueOnce({ ok: false, error: "unauthorized" })
		.mockImplementation(async (query) => ({
			ok: true,
			value: weekReply(query),
		}));
	const onUnauthorized = vi.fn(async () => {});

	await act(async () => {
		render(
			<UpcomingScreen
				upcoming={{ week }}
				tasks={tasks}
				narrow={false}
				onUnauthorized={onUnauthorized}
			/>,
		);
	});

	expect(onUnauthorized).toHaveBeenCalledTimes(1);
	expect(
		await screen.findByText("Something went wrong. Try again."),
	).toBeTruthy();
	expect(screen.queryByText("Loading…")).toBeNull();
	expect(week).toHaveBeenCalledTimes(1);

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	});

	await waitFor(() => expect(week).toHaveBeenCalledTimes(2));
	expect(
		await screen.findByRole("checkbox", { name: "Send the invoice" }),
	).toBeTruthy();
	expect(screen.queryByText("Something went wrong. Try again.")).toBeNull();
	expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

test("REQ-005 AC-21 a task added into a day of a later week appears there without paging back", async () => {
	const week = vi
		.fn<UpcomingBridge["week"]>()
		.mockImplementation(async (query) => ({
			ok: true,
			value: weekReply(query),
		}));
	const screenProps = {
		upcoming: { week },
		tasks,
		narrow: false,
		onUnauthorized: async () => {},
	};
	const { rerender } = render(
		<UpcomingScreen {...screenProps} refreshSignal={0} />,
	);
	await screen.findByRole("checkbox", { name: "Send the invoice" });

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Next week" }));
	});
	await waitFor(() => expect(week).toHaveBeenCalledTimes(2));
	const later = week.mock.calls[1]?.[0];
	expect(screen.getByRole("button", { name: "Previous week" })).toHaveProperty(
		"disabled",
		false,
	);

	await act(async () => {
		rerender(<UpcomingScreen {...screenProps} refreshSignal={1} />);
	});
	await waitFor(() => expect(week).toHaveBeenCalledTimes(3));
	expect(week.mock.calls[2]?.[0]).toEqual(later);
	expect(screen.getByRole("button", { name: "Previous week" })).toHaveProperty(
		"disabled",
		false,
	);
});
