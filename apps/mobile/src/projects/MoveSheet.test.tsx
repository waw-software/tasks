// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react-native";
import type { ConnectResult } from "@waw/api-contract/connect";
import type { SectionPageView, SectionsPort } from "@waw/api-contract/today";
import { useState } from "react";
import { Pressable, Text } from "react-native";
import {
	homeRef,
	moveList,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures";
import {
	MOVE_ERROR_TEXT,
	type MoveChoice,
	MoveSheet,
	type MoveSheetProps,
	SECTIONS_ERROR_TEXT,
} from "./MoveSheet";

type Reply = ConnectResult<SectionPageView>;

/** Every `sections` call waits until the test answers it. */
function controlledSections() {
	const calls: { after: string | null; answer(reply: Reply): void }[] = [];
	const port: SectionsPort = {
		sections: (after) =>
			new Promise<Reply>((resolve) => {
				calls.push({ after, answer: resolve });
			}),
	};
	return { port, calls };
}

/** Pages answered at once: the first page, then the second. */
function immediateSections(): SectionsPort {
	return {
		sections: async (after) => {
			const page = after === null ? sectionPages[0] : sectionPages[1];
			if (!page) throw new Error("fixture changed");
			return { ok: true, value: page };
		},
	};
}

const moved: ConnectResult<unknown> = { ok: true, value: null };

function Harness(
	p: Omit<MoveSheetProps, "open" | "onClose"> & {
		onClose?: () => void;
		/** While `current` is true, onClose also closes the sheet. */
		closing?: { current: boolean };
	},
) {
	const [open, setOpen] = useState(true);
	const { closing, onClose, ...rest } = p;
	return (
		<>
			<MoveSheet
				{...rest}
				open={open}
				onClose={() => {
					onClose?.();
					if (closing?.current) setOpen(false);
				}}
			/>
			{open ? null : (
				<ReopenButton
					onPress={() => {
						setOpen(true);
					}}
				/>
			)}
		</>
	);
}

// A plain pressable outside the sheet, to open it again.
function ReopenButton({ onPress }: { onPress(): void }) {
	return (
		<Pressable accessibilityRole="button" onPress={onPress}>
			<Text>Reopen</Text>
		</Pressable>
	);
}

const INBOX_PLACE = { projectId: null, sectionId: null } as const;

test("REQ-002 AC-12 rows from moveRows, current marked; sections appear as pages arrive; a failed page shows 'Couldn't load all sections.' with Retry while projects stay choosable; closing cancels the loader", async () => {
	const { port, calls } = controlledSections();
	const onMove = jest.fn<
		ReturnType<MoveSheetProps["onMove"]>,
		Parameters<MoveSheetProps["onMove"]>
	>(async () => moved);
	const onClose = jest.fn();
	const closing = { current: false };
	await render(
		<Harness
			list={moveList}
			sections={port}
			current={INBOX_PLACE}
			onMove={onMove}
			onClose={onClose}
			closing={closing}
		/>,
	);

	expect(screen.getByText("Move to")).toBeTruthy();
	for (const name of ["Inbox", "Home", "Garden", "Shed", "Work"]) {
		expect(screen.getByRole("button", { name })).toBeTruthy();
	}
	expect(screen.queryByText("Old")).toBeNull();
	expect(
		within(screen.getByRole("button", { name: "Inbox" })).getByText("Current"),
	).toBeTruthy();
	expect(screen.getByText("Loading sections…")).toBeTruthy();
	expect(screen.queryByText("Bills")).toBeNull();

	await waitFor(() => expect(calls).toHaveLength(1));
	expect(calls[0]?.after).toBeNull();
	await act(async () => {
		calls[0]?.answer({ ok: true, value: sectionPages[0] as SectionPageView });
	});

	expect(screen.getByRole("button", { name: "Bills" })).toBeTruthy();
	expect(screen.getByRole("button", { name: "Repairs" })).toBeTruthy();
	expect(screen.queryByText("Beds")).toBeNull();

	await waitFor(() => expect(calls).toHaveLength(2));
	expect(calls[1]?.after).toBe(SECTION_IDS.repairs);
	await act(async () => {
		calls[1]?.answer({ ok: false, error: "unreachable" });
	});

	expect(SECTIONS_ERROR_TEXT).toBe("Couldn't load all sections.");
	expect(screen.getByText(SECTIONS_ERROR_TEXT)).toBeTruthy();
	expect(screen.queryByText("Loading sections…")).toBeNull();

	// A failed move keeps the sheet open, so the cancellation check below is the
	// first close.
	onMove.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	await fireEvent.press(screen.getByRole("button", { name: "Home" }));
	const expected: MoveChoice = {
		projectId: homeRef.id,
		sectionId: null,
		project: homeRef,
		section: null,
	};
	expect(onMove).toHaveBeenCalledWith(expected);
	expect(onMove).toHaveBeenCalledTimes(1);
	expect(onClose).not.toHaveBeenCalled();

	await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
	await waitFor(() => expect(calls).toHaveLength(3));
	expect(calls[2]?.after).toBe(SECTION_IDS.repairs);

	// Close before the retried page answers, answer it, open again.
	closing.current = true;
	await fireEvent.press(screen.getByRole("button", { name: "Close sheet" }));
	expect(onClose).toHaveBeenCalledTimes(1);
	// A page with a next cursor, answered after the close: no further request.
	await act(async () => {
		calls[2]?.answer({
			ok: true,
			value: {
				sections: (sectionPages[1] as SectionPageView).sections,
				next: SECTION_IDS.beds,
			},
		});
	});
	expect(calls).toHaveLength(3);

	await fireEvent.press(screen.getByRole("button", { name: "Reopen" }));
	await waitFor(() => expect(calls).toHaveLength(4));
	expect(calls[3]?.after).toBeNull();
	expect(screen.getByText("Loading sections…")).toBeTruthy();
	expect(screen.queryByText("Beds")).toBeNull();
	expect(screen.queryByText("Bills")).toBeNull();
});

test("REQ-002 AC-12 choosing the current place closes without a request", async () => {
	const onMove = jest.fn<
		ReturnType<MoveSheetProps["onMove"]>,
		Parameters<MoveSheetProps["onMove"]>
	>(async () => moved);
	const onClose = jest.fn();
	await render(
		<Harness
			list={moveList}
			sections={immediateSections()}
			current={{ projectId: homeRef.id, sectionId: SECTION_IDS.bills }}
			onMove={onMove}
			onClose={onClose}
		/>,
	);

	const bills = await screen.findByRole("button", { name: "Bills" });
	await fireEvent.press(bills);

	expect(onClose).toHaveBeenCalledTimes(1);
	expect(onMove).not.toHaveBeenCalled();
});

test("REQ-002 AC-12 choosing a section sends its project and section", async () => {
	const onMove = jest.fn<
		ReturnType<MoveSheetProps["onMove"]>,
		Parameters<MoveSheetProps["onMove"]>
	>(async () => moved);
	const onClose = jest.fn();
	await render(
		<Harness
			list={moveList}
			sections={immediateSections()}
			current={INBOX_PLACE}
			onMove={onMove}
			onClose={onClose}
		/>,
	);

	await fireEvent.press(await screen.findByRole("button", { name: "Bills" }));

	const expected: MoveChoice = {
		projectId: homeRef.id,
		sectionId: SECTION_IDS.bills,
		project: homeRef,
		section: { id: SECTION_IDS.bills, name: "Bills" },
	};
	expect(onMove).toHaveBeenCalledTimes(1);
	expect(onMove).toHaveBeenCalledWith(expected);
	await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

test("REQ-002 AC-12 a failed move keeps the sheet open with 'Couldn't move the task. Check the connection and try again.' and a second choice re-sends; while pending the rows are disabled", async () => {
	let settle: (result: ConnectResult<unknown>) => void = () => {};
	const onMove = jest.fn<
		ReturnType<MoveSheetProps["onMove"]>,
		Parameters<MoveSheetProps["onMove"]>
	>(
		() =>
			new Promise<ConnectResult<unknown>>((resolve) => {
				settle = resolve;
			}),
	);
	const onClose = jest.fn();
	await render(
		<Harness
			list={moveList}
			sections={immediateSections()}
			current={INBOX_PLACE}
			onMove={onMove}
			onClose={onClose}
		/>,
	);
	await screen.findByRole("button", { name: "Bills" });

	await fireEvent.press(screen.getByRole("button", { name: "Garden" }));
	expect(onMove).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "Work" })).toBeDisabled();

	await act(async () => {
		settle({ ok: false, error: "unreachable" });
	});

	expect(MOVE_ERROR_TEXT).toBe(
		"Couldn't move the task. Check the connection and try again.",
	);
	expect(screen.getByText(MOVE_ERROR_TEXT)).toBeTruthy();
	expect(onClose).not.toHaveBeenCalled();
	expect(screen.getByText("Move to")).toBeTruthy();

	await fireEvent.press(screen.getByRole("button", { name: "Garden" }));
	expect(onMove).toHaveBeenCalledTimes(2);
});

test("REQ-002 AC-12 a move still pending when the sheet is dismissed does not affect the next opening", async () => {
	const held: ((result: ConnectResult<unknown>) => void)[] = [];
	const onMove = jest.fn<
		ReturnType<MoveSheetProps["onMove"]>,
		Parameters<MoveSheetProps["onMove"]>
	>(
		() =>
			new Promise<ConnectResult<unknown>>((resolve) => {
				held.push(resolve);
			}),
	);
	const onClose = jest.fn();
	const closing = { current: true };
	await render(
		<Harness
			list={moveList}
			sections={immediateSections()}
			current={INBOX_PLACE}
			onMove={onMove}
			onClose={onClose}
			closing={closing}
		/>,
	);
	await screen.findByRole("button", { name: "Bills" });

	// Part 1: a move that succeeds after the sheet was dismissed and reopened.
	await fireEvent.press(screen.getByRole("button", { name: "Home" }));
	expect(onMove).toHaveBeenCalledTimes(1);
	await fireEvent.press(screen.getByRole("button", { name: "Close sheet" }));
	expect(onClose).toHaveBeenCalledTimes(1);

	await fireEvent.press(screen.getByRole("button", { name: "Reopen" }));
	await screen.findByRole("button", { name: "Bills" });
	expect(screen.getByRole("button", { name: "Work" })).toBeEnabled();

	await act(async () => {
		held[0]?.({ ok: true, value: null });
	});
	expect(onClose).toHaveBeenCalledTimes(1);
	expect(screen.getByText("Move to")).toBeTruthy();

	// Part 2: a move that fails after the sheet was dismissed and reopened.
	await fireEvent.press(screen.getByRole("button", { name: "Garden" }));
	expect(onMove).toHaveBeenCalledTimes(2);
	await fireEvent.press(screen.getByRole("button", { name: "Close sheet" }));
	expect(onClose).toHaveBeenCalledTimes(2);

	await fireEvent.press(screen.getByRole("button", { name: "Reopen" }));
	await screen.findByRole("button", { name: "Bills" });
	await act(async () => {
		held[1]?.({ ok: false, error: "unreachable" });
	});
	expect(screen.queryByText(MOVE_ERROR_TEXT)).toBeNull();
	expect(screen.getByRole("button", { name: "Work" })).toBeEnabled();
	expect(onClose).toHaveBeenCalledTimes(2);
});
