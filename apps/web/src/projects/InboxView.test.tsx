import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type {
	ConnectResult,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	galleryLabels,
	ideaInboxDetail,
	ideaInHomeBills,
	inboxFixture,
	payRentInHome,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures.ts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import {
	FIXTURE_DATE,
	galleryProjectList,
	PROJECT_IDS,
} from "../today/today-fixtures.ts";
import { INBOX_NOTE, InboxView, type InboxViewProps } from "./InboxView.tsx";
import { MOVE_ERROR_TEXT } from "./MovePicker.tsx";

// Pointer and key input through fireEvent, each step flushed inside act.
function setup() {
	return {
		async click(element: HTMLElement) {
			await act(async () => {
				fireEvent.click(element);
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

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

const unscripted = () => Promise.reject(new Error("unscripted"));
const never = () => new Promise<never>(() => {});

function fakeProjects(extra: Partial<ProjectsBridge>): ProjectsBridge {
	return {
		list: unscripted,
		sections: async (after) => {
			const page = after === null ? sectionPages[0] : sectionPages[1];
			if (!page) throw new Error("fixture changed");
			return ok(page);
		},
		tasks: unscripted,
		cascade: unscripted,
		inbox: async () => ok(inboxFixture),
		create: unscripted,
		update: unscripted,
		remove: unscripted,
		createSection: unscripted,
		renameSection: unscripted,
		removeSection: unscripted,
		move: unscripted,
		updateLabel: unscripted,
		removeLabel: unscripted,
		...extra,
	};
}

function fakeTasks(extra: Partial<TasksBridge> = {}): TasksBridge {
	return {
		today: never,
		setCompleted: never,
		parse: never,
		cancelParse: async () => {},
		create: never,
		...extra,
	};
}

function fakeDetail(extra: Partial<TaskDetailBridge> = {}): TaskDetailBridge {
	return {
		get: never,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ok(galleryLabels),
		createLabel: never,
		...extra,
	};
}

function props(
	projects: ProjectsBridge,
	extra: Partial<InboxViewProps> = {},
): InboxViewProps {
	return {
		projects,
		tasks: fakeTasks(),
		detail: null,
		list: galleryProjectList,
		today: () => FIXTURE_DATE,
		onChanged: vi.fn(),
		onUnauthorized: async () => {},
		...extra,
	};
}

async function show(all: InboxViewProps) {
	await act(async () => {
		render(<InboxView {...all} />);
	});
}

const first = inboxFixture.tasks[0];
if (!first) throw new Error("fixture changed");

test("REQ-002 AC-06 Inbox lists tasks without a project with '3 to sort' and 'No date'", async () => {
	stubViewport(390);
	// Three days before the gym task is due, so its date reads in full.
	await show(props(fakeProjects({}), { today: () => "2026-11-20" }));

	expect(await screen.findByRole("heading", { name: "Inbox" })).toBeTruthy();
	expect(screen.getByText("3 to sort")).toBeTruthy();
	expect(screen.getByText(INBOX_NOTE)).toBeTruthy();
	expect(INBOX_NOTE).toBe(
		"Everything you capture without a project lands here. Sort it when you have a minute.",
	);
	expect(screen.getByText("Idea: a weekly review routine")).toBeTruthy();
	expect(screen.getByText("Return the parcel")).toBeTruthy();
	expect(screen.getByText("Ask about the gym membership")).toBeTruthy();
	expect(screen.getAllByText("No date")).toHaveLength(2);
	expect(screen.getByText("Mon 23 Nov")).toBeTruthy();
	expect(screen.getAllByRole("button", { name: "Move" })).toHaveLength(3);
});

test("REQ-002 AC-12 Move on a row opens the picker; choosing Home / Bills calls move and refreshes nav", async () => {
	stubViewport(1440);
	const user = setup();
	const inbox = vi.fn<ProjectsBridge["inbox"]>(async () => ok(inboxFixture));
	const move = vi.fn<ProjectsBridge["move"]>(async () => ok(payRentInHome));
	const all = props(fakeProjects({ inbox, move }));
	await show(all);
	await screen.findByText("Return the parcel");

	await user.click(
		screen.getAllByRole("button", { name: "Move" })[0] as HTMLElement,
	);
	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();
	await user.click(await screen.findByText("Bills"));

	expect(move).toHaveBeenCalledWith(
		first.id,
		{ projectId: PROJECT_IDS.home, sectionId: SECTION_IDS.bills },
		"2026-11-22",
	);
	await waitFor(() =>
		expect(screen.queryByRole("heading", { name: "Move to" })).toBeNull(),
	);
	await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2));
	expect(all.onChanged).toHaveBeenCalled();
});

test("a failed move keeps the picker open with the error and re-sends on a second choice", async () => {
	stubViewport(1440);
	const user = setup();
	const move = vi
		.fn<ProjectsBridge["move"]>()
		.mockResolvedValueOnce({ ok: false, error: "unreachable" })
		.mockResolvedValueOnce(ok(payRentInHome));
	const all = props(fakeProjects({ move }));
	await show(all);
	await screen.findByText("Return the parcel");

	await user.click(
		screen.getAllByRole("button", { name: "Move" })[0] as HTMLElement,
	);
	await user.click(await screen.findByText("Bills"));

	expect((await screen.findByRole("alert")).textContent).toBe(MOVE_ERROR_TEXT);
	expect(MOVE_ERROR_TEXT).toBe(
		"Couldn't move the task. Check the connection and try again.",
	);
	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();
	expect(move).toHaveBeenCalledTimes(1);
	// Nav refreshes after the failure as well as after a success (T18).
	const changedAfterFailure = vi.mocked(all.onChanged).mock.calls.length;
	expect(changedAfterFailure).toBeGreaterThan(0);

	await user.click(screen.getByText("Bills"));

	expect(move).toHaveBeenCalledTimes(2);
	await waitFor(() =>
		expect(screen.queryByRole("heading", { name: "Move to" })).toBeNull(),
	);
	expect(vi.mocked(all.onChanged).mock.calls.length).toBeGreaterThan(
		changedAfterFailure,
	);
});

test("the empty state reads 'Inbox is empty.'", async () => {
	stubViewport(390);
	await show(
		props(fakeProjects({ inbox: async () => ok({ tasks: [], count: 0 }) })),
	);

	expect(await screen.findByText("0 to sort")).toBeTruthy();
	expect(screen.getByText("Inbox is empty.")).toBeTruthy();
	expect(screen.getByText(INBOX_NOTE)).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
});

test("a failed complete shows the save error and the row stays unchecked", async () => {
	stubViewport(390);
	const user = setup();
	const setCompleted = vi.fn<TasksBridge["setCompleted"]>(async () => ({
		ok: false,
		error: "unreachable",
	}));
	const inbox = vi.fn<ProjectsBridge["inbox"]>(async () => ok(inboxFixture));
	const all = props(fakeProjects({ inbox }), {
		tasks: fakeTasks({ setCompleted }),
	});
	await show(all);
	const checkbox = (await screen.findByRole("checkbox", {
		name: "Return the parcel",
	})) as HTMLInputElement;

	await user.click(checkbox);

	expect(setCompleted).toHaveBeenCalledWith(
		inboxFixture.tasks[1]?.id,
		true,
		FIXTURE_DATE,
	);
	expect((await screen.findByRole("alert")).textContent).toBe(SAVE_ERROR_TEXT);
	expect(
		(
			screen.getByRole("checkbox", {
				name: "Return the parcel",
			}) as HTMLInputElement
		).checked,
	).toBe(false);
	expect(all.onChanged).toHaveBeenCalled();
	await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2));

	await user.click(screen.getByRole("checkbox", { name: "Return the parcel" }));

	expect(setCompleted).toHaveBeenCalledTimes(2);
	expect(setCompleted).toHaveBeenLastCalledWith(
		inboxFixture.tasks[1]?.id,
		true,
		FIXTURE_DATE,
	);
});

test("REQ-002 the detail breadcrumb Inbox opens Move to; a move shows Home / Bills", async () => {
	stubViewport(1440);
	const user = setup();
	const move = vi.fn<ProjectsBridge["move"]>(async () => ok(ideaInHomeBills));
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ok(ideaInboxDetail));
	await show(
		props(fakeProjects({ move }), {
			detail: { bridge: fakeDetail({ get }), today: () => FIXTURE_DATE },
		}),
	);

	await user.click(await screen.findByText(first.title));
	expect(get).toHaveBeenCalledWith(first.id, FIXTURE_DATE);
	const crumb = await screen.findByRole("button", { name: "Inbox" });
	await user.click(crumb);

	expect(screen.getByRole("heading", { name: "Move to" })).toBeTruthy();
	await user.click(await screen.findByText("Bills"));

	expect(move).toHaveBeenCalledWith(
		first.id,
		{ projectId: PROJECT_IDS.home, sectionId: SECTION_IDS.bills },
		FIXTURE_DATE,
	);
	expect(
		await screen.findByRole("button", { name: "Home / Bills" }),
	).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
	expect(within(document.body).queryByText(MOVE_ERROR_TEXT)).toBeNull();
});
