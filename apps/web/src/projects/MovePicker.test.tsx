import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ConnectResult } from "@waw/api-contract/connect";
import type { SectionPageView, SectionsPort } from "@waw/api-contract/today";
import { useState } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	homeRef,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures.ts";
import { galleryProjectList, PROJECT_IDS } from "../today/today-fixtures.ts";
import {
	type MoveChoice,
	MovePicker,
	type MovePickerProps,
	SECTIONS_ERROR_TEXT,
} from "./MovePicker.tsx";

// Pointer and key input through fireEvent, each step flushed inside act.
function setup() {
	return {
		async click(element: HTMLElement) {
			await act(async () => {
				fireEvent.click(element);
			});
		},
		async keyboard(keys: "{Escape}") {
			await act(async () => {
				fireEvent.keyDown(document.activeElement ?? document.body, {
					key: keys.slice(1, -1),
				});
			});
		},
	};
}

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
	vi.unstubAllGlobals();
});

// Answers the "(width < Npx)" queries as a viewport of the given width would.
function stubViewport(width: number) {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: width < Number(/\d+/.exec(query)?.[0]),
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
}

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
	p: Omit<MovePickerProps, "open" | "onClose"> & {
		/** While `current` is true, onClose also closes the picker. */
		closing?: { current: boolean };
		onClose?: () => void;
	},
) {
	const [open, setOpen] = useState(true);
	const { closing, onClose, ...rest } = p;
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				Reopen
			</button>
			<MovePicker
				{...rest}
				open={open}
				onClose={() => {
					onClose?.();
					if (closing?.current) setOpen(false);
				}}
			/>
		</>
	);
}

test("REQ-002 AC-12 rows from moveRows, current marked; sections appear as pages arrive; a failed page shows 'Couldn't load all sections.' with Retry while projects stay choosable; closing cancels the loader", async () => {
	stubViewport(1440);
	const user = setup();
	const { port, calls } = controlledSections();
	const onMove = vi.fn<MovePickerProps["onMove"]>(async () => moved);
	const onClose = vi.fn();
	const closing = { current: false };
	render(
		<Harness
			list={galleryProjectList}
			sections={port}
			current={{ projectId: null, sectionId: null }}
			onMove={onMove}
			onClose={onClose}
			closing={closing}
		/>,
	);

	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();
	// From 700 px it is a popover dialog, not the sheet.
	expect(screen.getByRole("dialog", { name: "Move to" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Close sheet" })).toBeNull();
	for (const name of ["Inbox", "Personal", "Home", "Garden", "Work"]) {
		expect(screen.getByText(name)).toBeTruthy();
	}
	expect(screen.queryByText("Old")).toBeNull();
	const current = screen.getByText("Current");
	expect(current.closest("button, [role=option]")?.textContent).toContain(
		"Inbox",
	);
	expect(screen.getByText("Loading sections…")).toBeTruthy();
	expect(screen.queryByText("Bills")).toBeNull();

	await waitFor(() => expect(calls).toHaveLength(1));
	expect(calls[0]?.after).toBeNull();
	await act(async () => {
		calls[0]?.answer({ ok: true, value: sectionPages[0] as SectionPageView });
	});

	expect(screen.getByText("Bills")).toBeTruthy();
	expect(screen.getByText("Repairs")).toBeTruthy();
	expect(screen.queryByText("Beds")).toBeNull();

	await waitFor(() => expect(calls).toHaveLength(2));
	expect(calls[1]?.after).toBe(SECTION_IDS.repairs);
	await act(async () => {
		calls[1]?.answer({ ok: false, error: "unreachable" });
	});

	expect(screen.getByText(SECTIONS_ERROR_TEXT)).toBeTruthy();
	expect(SECTIONS_ERROR_TEXT).toBe("Couldn't load all sections.");
	expect(screen.queryByText("Loading sections…")).toBeNull();

	await user.click(screen.getByText("Home"));
	const expected: MoveChoice = {
		projectId: PROJECT_IDS.home,
		sectionId: null,
		project: homeRef,
		section: null,
	};
	expect(onMove).toHaveBeenCalledWith(expected);
	expect(onMove).toHaveBeenCalledTimes(1);

	await user.click(screen.getByRole("button", { name: "Retry" }));
	await waitFor(() => expect(calls).toHaveLength(3));
	expect(calls[2]?.after).toBe(SECTION_IDS.repairs);
	await act(async () => {
		calls[2]?.answer({ ok: true, value: sectionPages[1] as SectionPageView });
	});
	expect(screen.getByText("Beds")).toBeTruthy();

	// Close with Escape, then answer a page that was pending at the close.
	expect(onClose).toHaveBeenCalledTimes(1);
	closing.current = true;
	await user.keyboard("{Escape}");
	await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
	expect(screen.queryByText("Move to")).toBeNull();

	await user.click(screen.getByRole("button", { name: "Reopen" }));
	await waitFor(() => expect(calls).toHaveLength(4));
	expect(calls[3]?.after).toBeNull();
	await user.keyboard("{Escape}");
	await waitFor(() => expect(onClose).toHaveBeenCalledTimes(3));
	await act(async () => {
		// A page with a next cursor, answered after the close.
		calls[3]?.answer({ ok: true, value: sectionPages[0] as SectionPageView });
	});
	expect(sectionPages[0]?.next).toBe(SECTION_IDS.repairs);
	expect(calls).toHaveLength(4);

	await user.click(screen.getByRole("button", { name: "Reopen" }));
	await waitFor(() => expect(calls).toHaveLength(5));
	expect(screen.getByText("Loading sections…")).toBeTruthy();
	expect(screen.queryByText("Bills")).toBeNull();
	expect(screen.queryByText("Beds")).toBeNull();
});

test("at 390 the picker is a sheet titled Move to; choosing the current place closes without a request", async () => {
	stubViewport(390);
	const user = setup();
	const onMove = vi.fn<MovePickerProps["onMove"]>(async () => moved);
	const onClose = vi.fn();
	render(
		<Harness
			list={galleryProjectList}
			sections={immediateSections()}
			current={{ projectId: PROJECT_IDS.home, sectionId: SECTION_IDS.bills }}
			onMove={onMove}
			onClose={onClose}
		/>,
	);

	expect(screen.getByRole("dialog", { name: "Move to" })).toBeTruthy();
	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();
	await screen.findByText("Bills");
	expect(screen.getByRole("button", { name: "Close sheet" })).toBeTruthy();

	await user.click(screen.getByText("Bills"));

	expect(onClose).toHaveBeenCalledTimes(1);
	expect(onMove).not.toHaveBeenCalled();
});
