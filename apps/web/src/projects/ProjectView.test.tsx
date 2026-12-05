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
import type {
	ProjectView as ProjectData,
	ProjectTasksView,
	SectionView,
} from "@waw/api-contract/today";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	archivedTasksFixture,
	archivedWithSectionFixture,
	billsSection,
	galleryLabels,
	homeTasksFixture,
	payRentInHome,
	payRentInRepairs,
	plainTasksFixture,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures.ts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import {
	FIXTURE_DATE,
	galleryProjectList,
	PROJECT_IDS,
} from "../today/today-fixtures.ts";
import {
	ARCHIVED_TEXT,
	GONE_TEXT,
	ProjectView,
	type ProjectViewProps,
} from "./ProjectView.tsx";
import {
	SECTION_LIMIT_TEXT,
	SECTION_NAME_TAKEN_TEXT,
} from "./useProjectView.ts";

// Pointer and key input through fireEvent, each step flushed inside act.
function setup() {
	return {
		async click(element: HTMLElement) {
			await act(async () => {
				fireEvent.click(element);
			});
		},
		/** Appends `text` to the field; a trailing "{Enter}" then presses Enter. */
		async type(element: HTMLElement, text: string) {
			const field = element as HTMLInputElement;
			const enter = text.endsWith("{Enter}");
			const body = enter ? text.slice(0, -"{Enter}".length) : text;
			await act(async () => {
				if (body !== "") {
					fireEvent.change(field, { target: { value: field.value + body } });
				}
				if (enter) fireEvent.keyDown(field, { key: "Enter" });
			});
		},
		async clear(element: HTMLElement) {
			await act(async () => {
				fireEvent.change(element, { target: { value: "" } });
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
		tasks: async () => ok(homeTasksFixture),
		cascade: unscripted,
		inbox: unscripted,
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

const tasksBridge: TasksBridge = {
	today: never,
	setCompleted: never,
	parse: never,
	cancelParse: async () => {},
	create: never,
};

function props(
	projects: ProjectsBridge,
	extra: Partial<ProjectViewProps> = {},
): ProjectViewProps {
	return {
		id: PROJECT_IDS.home,
		projects,
		tasks: tasksBridge,
		detail: null,
		list: galleryProjectList,
		today: () => FIXTURE_DATE,
		onChanged: vi.fn(),
		onUnauthorized: async () => {},
		...extra,
	};
}

async function show(all: ProjectViewProps) {
	await act(async () => {
		render(<ProjectView {...all} />);
	});
}

function squashed(element: HTMLElement): string {
	return (element.textContent ?? "").replace(/\s+/g, "");
}

const errandsSection: SectionView = {
	id: "00000000-0000-4000-8000-0000000000d4",
	projectId: PROJECT_IDS.home,
	name: "Errands",
	createdAt: "2026-10-13T08:00:00.000Z",
};

function sectionRows(): string[] {
	return screen
		.getAllByRole("heading")
		.map(squashed)
		.filter((text) => /^(Bills|Repairs|Nosection|Errands)\d/.test(text));
}

test("REQ-002 AC-07 sections with counts, No section last, Add section adds one", async () => {
	stubViewport(1440);
	const user = setup();
	const withErrands: ProjectTasksView = {
		...homeTasksFixture,
		sections: [...homeTasksFixture.sections, { ...errandsSection, tasks: 0 }],
	};
	const tasks = vi
		.fn<ProjectsBridge["tasks"]>()
		.mockResolvedValueOnce(ok(homeTasksFixture))
		.mockResolvedValue(ok(withErrands));
	const createSection = vi.fn<ProjectsBridge["createSection"]>(async () =>
		ok(errandsSection),
	);
	const all = props(fakeProjects({ tasks, createSection }));
	await show(all);

	expect(await screen.findByText("5 tasks")).toBeTruthy();
	const homeHeading = screen.getByRole("heading", { name: "Home", level: 2 });
	const marker =
		homeHeading.parentElement?.querySelector<HTMLElement>("[data-color='red']");
	expect(marker).not.toBeNull();
	if (marker === null || marker === undefined) return;
	expect(marker.style.background).toBe("rgb(212, 33, 61)");
	expect(
		marker.compareDocumentPosition(homeHeading) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();
	expect(sectionRows()).toEqual(["Bills2", "Repairs2", "Nosection1"]);

	await user.click(screen.getByRole("button", { name: "Add section" }));
	await user.type(screen.getByLabelText("Section name"), "Errands{Enter}");

	expect(createSection).toHaveBeenCalledWith(PROJECT_IDS.home, "Errands");
	await waitFor(() =>
		expect(sectionRows()).toEqual([
			"Bills2",
			"Repairs2",
			"Errands0",
			"Nosection1",
		]),
	);
	expect(all.onChanged).toHaveBeenCalled();
});

test("rename via … menu; a name-taken refusal shows 'A section with this name exists' and keeps the text", async () => {
	stubViewport(1440);
	const user = setup();
	const renameSection = vi
		.fn<ProjectsBridge["renameSection"]>()
		.mockResolvedValueOnce({ ok: false, error: "name-taken" })
		.mockResolvedValueOnce(ok({ ...billsSection, name: "Repairs 2" }));
	await show(props(fakeProjects({ renameSection })));

	await user.click(
		await screen.findByRole("button", { name: "Section actions for Bills" }),
	);
	await user.click(screen.getByRole("menuitem", { name: "Rename" }));
	const input = screen.getByLabelText("Section name") as HTMLInputElement;
	expect(input.value).toBe("Bills");
	await user.clear(input);
	await user.type(input, "Repairs{Enter}");

	expect(renameSection).toHaveBeenCalledWith(SECTION_IDS.bills, "Repairs");
	expect(await screen.findByText(SECTION_NAME_TAKEN_TEXT)).toBeTruthy();
	expect(SECTION_NAME_TAKEN_TEXT).toBe("A section with this name exists");
	expect(
		(screen.getByLabelText("Section name") as HTMLInputElement).value,
	).toBe("Repairs");

	await user.type(screen.getByLabelText("Section name"), "{Enter}");

	expect(renameSection).toHaveBeenCalledTimes(2);
	expect(renameSection).toHaveBeenLastCalledWith(SECTION_IDS.bills, "Repairs");
});

test("delete confirm copy and removal", async () => {
	stubViewport(1440);
	const user = setup();
	const withoutBills: ProjectTasksView = {
		...homeTasksFixture,
		sections: homeTasksFixture.sections.filter(
			(section) => section.id === SECTION_IDS.repairs,
		),
		count: 3,
		tasks: homeTasksFixture.tasks.filter(
			(task) => task.sectionId !== SECTION_IDS.bills,
		),
		completed: { tasks: [], count: 0 },
	};
	const tasks = vi
		.fn<ProjectsBridge["tasks"]>()
		.mockResolvedValueOnce(ok(homeTasksFixture))
		.mockResolvedValue(ok(withoutBills));
	const removeSection = vi.fn<ProjectsBridge["removeSection"]>(async () =>
		ok(null),
	);
	const all = props(fakeProjects({ tasks, removeSection }));
	await show(all);

	await user.click(
		await screen.findByRole("button", { name: "Section actions for Bills" }),
	);
	await user.click(screen.getByRole("menuitem", { name: "Delete" }));
	const dialog = screen.getByRole("dialog");
	expect(
		within(dialog).getByText(
			"Delete section “Bills”? Its 4 tasks will be deleted.",
		),
	).toBeTruthy();
	expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
	await user.click(within(dialog).getByRole("button", { name: "Delete" }));

	expect(removeSection).toHaveBeenCalledWith(SECTION_IDS.bills);
	await waitFor(() =>
		expect(
			screen.queryByRole("button", { name: "Section actions for Bills" }),
		).toBeNull(),
	);
	expect(screen.queryByRole("heading", { name: /^Bills/ })).toBeNull();
	expect(all.onChanged).toHaveBeenCalled();
});

test("a failed section delete keeps the confirm open with the error and Delete re-sends", async () => {
	stubViewport(1440);
	const user = setup();
	const removeSection = vi
		.fn<ProjectsBridge["removeSection"]>()
		.mockResolvedValueOnce({ ok: false, error: "unreachable" })
		.mockResolvedValueOnce(ok(null));
	await show(props(fakeProjects({ removeSection })));

	await user.click(
		await screen.findByRole("button", { name: "Section actions for Bills" }),
	);
	await user.click(screen.getByRole("menuitem", { name: "Delete" }));
	const dialog = screen.getByRole("dialog");
	await user.click(within(dialog).getByRole("button", { name: "Delete" }));

	expect(removeSection).toHaveBeenCalledTimes(1);
	expect(within(dialog).getByText(SAVE_ERROR_TEXT)).toBeTruthy();
	expect(SAVE_ERROR_TEXT).toBe(
		"Couldn't save. Check the connection and try again.",
	);
	expect(screen.getByRole("dialog")).toBeTruthy();

	await user.click(within(dialog).getByRole("button", { name: "Delete" }));

	expect(removeSection).toHaveBeenCalledTimes(2);
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("archived project: no checkboxes, banner, Unarchive calls update {archived:false}", async () => {
	stubViewport(1440);
	const user = setup();
	const tasks = vi
		.fn<ProjectsBridge["tasks"]>()
		.mockResolvedValue(ok(archivedTasksFixture));
	const update = vi.fn<ProjectsBridge["update"]>(async () =>
		ok({ ...archivedTasksFixture.project, archivedAt: null }),
	);
	const all = props(fakeProjects({ tasks, update }), { id: PROJECT_IDS.old });
	await show(all);

	expect(await screen.findByText(ARCHIVED_TEXT)).toBeTruthy();
	expect(ARCHIVED_TEXT).toBe("This project is archived.");
	expect(screen.getByText("Close the old account")).toBeTruthy();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	expect(screen.queryByRole("button", { name: "Add section" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Move" })).toBeNull();

	await user.click(screen.getByRole("button", { name: "Unarchive" }));

	expect(update).toHaveBeenCalledWith(PROJECT_IDS.old, { archived: false });
	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
	expect(all.onChanged).toHaveBeenCalled();
});

test("N completed · Show", async () => {
	stubViewport(1440);
	const user = setup();
	await show(props(fakeProjects({})));

	expect(screen.queryByText("Call the plumber")).toBeNull();
	await user.click(
		await screen.findByRole("button", { name: "1 completed · Show" }),
	);

	expect(screen.getByText("Call the plumber")).toBeTruthy();
	expect(
		screen.getByRole("button", { name: "1 completed · Hide" }),
	).toBeTruthy();
});

test("a project without sections shows a plain list without No section", async () => {
	stubViewport(1440);
	await show(
		props(fakeProjects({ tasks: async () => ok(plainTasksFixture) }), {
			id: PROJECT_IDS.work,
		}),
	);

	expect(await screen.findByText("Review the pull request")).toBeTruthy();
	expect(screen.getByText("Send the invoice to the client")).toBeTruthy();
	expect(screen.queryByText("No section")).toBeNull();
});

test("REQ-004 a deleted project shows 'This project no longer exists.' with a link to Today", async () => {
	stubViewport(1440);
	await show(
		props(
			fakeProjects({ tasks: async () => ({ ok: false, error: "not-found" }) }),
		),
	);

	expect(await screen.findByText(GONE_TEXT)).toBeTruthy();
	expect(GONE_TEXT).toBe("This project no longer exists.");
	expect(screen.getByRole("link", { name: "Today" }).getAttribute("href")).toBe(
		"#/today",
	);
});

test("a section cap shows 'A project can have at most 200 sections.' and keeps the text", async () => {
	stubViewport(1440);
	const user = setup();
	const createSection = vi.fn<ProjectsBridge["createSection"]>(async () => ({
		ok: false,
		error: "limit-reached",
	}));
	await show(props(fakeProjects({ createSection })));

	await user.click(await screen.findByRole("button", { name: "Add section" }));
	await user.type(screen.getByLabelText("Section name"), "Errands{Enter}");

	expect(createSection).toHaveBeenCalledWith(PROJECT_IDS.home, "Errands");
	expect(await screen.findByText(SECTION_LIMIT_TEXT)).toBeTruthy();
	expect(SECTION_LIMIT_TEXT).toBe("A project can have at most 200 sections.");
	expect(
		(screen.getByLabelText("Section name") as HTMLInputElement).value,
	).toBe("Errands");
});

test("Add section is a header button at 1440 and a dashed button at the end at 390", async () => {
	stubViewport(1440);
	await show(props(fakeProjects({})));
	const header = await screen.findByRole("button", { name: "Add section" });
	const firstSection = screen.getByRole("heading", { name: /^Bills/ });
	expect(
		header.compareDocumentPosition(firstSection) &
			Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeTruthy();

	cleanup();
	stubViewport(390);
	await show(props(fakeProjects({})));
	const end = await screen.findByRole("button", { name: "Add section" });
	const lastRow = screen.getByText("Buy milk");
	expect(
		end.compareDocumentPosition(lastRow) & Node.DOCUMENT_POSITION_PRECEDING,
	).toBeTruthy();
});

test("an empty project reads 'No tasks in this project yet.'", async () => {
	stubViewport(1440);
	const empty: ProjectTasksView = {
		...plainTasksFixture,
		project: homeTasksFixture.project,
		tasks: [],
		count: 0,
	};
	await show(props(fakeProjects({ tasks: async () => ok(empty) })));

	expect(await screen.findByText("No tasks in this project yet.")).toBeTruthy();
	expect(screen.getByText("0 tasks")).toBeTruthy();
});

test("REQ-002 AC-07 an archived project with a section has no section menu, no Move and no Add section", async () => {
	stubViewport(1440);
	await show(
		props(fakeProjects({ tasks: async () => ok(archivedWithSectionFixture) }), {
			id: PROJECT_IDS.old,
		}),
	);

	expect(await screen.findByText(ARCHIVED_TEXT)).toBeTruthy();
	expect(screen.getByRole("heading", { name: /^Paperwork/ })).toBeTruthy();
	expect(screen.getByText("Close the old account")).toBeTruthy();
	expect(
		screen.queryByRole("button", { name: "Section actions for Paperwork" }),
	).toBeNull();
	expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Add section" })).toBeNull();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
});

test("REQ-002 a project task's detail shows Home / Bills and Move to Repairs updates it", async () => {
	stubViewport(1440);
	const user = setup();
	const tasks = vi.fn<ProjectsBridge["tasks"]>(async () =>
		ok(homeTasksFixture),
	);
	const move = vi.fn<ProjectsBridge["move"]>(async () => ok(payRentInRepairs));
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ok(payRentInHome));
	const bridge: TaskDetailBridge = {
		get,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ok(galleryLabels),
		createLabel: never,
	};
	await show(
		props(fakeProjects({ tasks, move }), {
			detail: { bridge, today: () => FIXTURE_DATE },
		}),
	);

	await user.click(await screen.findByText("Pay rent"));
	expect(get).toHaveBeenCalledWith(payRentInHome.id, FIXTURE_DATE);
	await user.click(await screen.findByRole("button", { name: "Home / Bills" }));

	const picker = screen.getByRole("dialog", { name: "Move to" });
	await user.click(await within(picker).findByText("Repairs"));

	expect(move).toHaveBeenCalledWith(
		payRentInHome.id,
		{ projectId: PROJECT_IDS.home, sectionId: SECTION_IDS.repairs },
		FIXTURE_DATE,
	);
	expect(
		await screen.findByRole("button", { name: "Home / Repairs" }),
	).toBeTruthy();
	await waitFor(() => expect(tasks.mock.calls.length).toBeGreaterThan(1));
});

test("Add section shows pending and a failure keeps the text, reloads, refreshes nav and re-sends", async () => {
	stubViewport(1440);
	const user = setup();
	const tasks = vi.fn<ProjectsBridge["tasks"]>(async () =>
		ok(homeTasksFixture),
	);
	let answer: (reply: ConnectResult<SectionView>) => void = () => {};
	const createSection = vi
		.fn<ProjectsBridge["createSection"]>()
		.mockImplementationOnce(
			() =>
				new Promise<ConnectResult<SectionView>>((resolve) => {
					answer = resolve;
				}),
		)
		.mockResolvedValueOnce(ok(errandsSection));
	const all = props(fakeProjects({ tasks, createSection }));
	await show(all);

	await user.click(await screen.findByRole("button", { name: "Add section" }));
	await user.type(screen.getByLabelText("Section name"), "Errands{Enter}");

	expect(createSection).toHaveBeenCalledTimes(1);
	expect(
		(screen.getByRole("button", { name: "Add section" }) as HTMLButtonElement)
			.disabled,
	).toBe(true);

	await act(async () => {
		answer({ ok: false, error: "unreachable" });
	});

	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeTruthy();
	expect(
		(screen.getByLabelText("Section name") as HTMLInputElement).value,
	).toBe("Errands");
	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
	expect(all.onChanged).toHaveBeenCalled();

	await user.type(screen.getByLabelText("Section name"), "{Enter}");

	expect(createSection).toHaveBeenCalledTimes(2);
	expect(createSection).toHaveBeenLastCalledWith(PROJECT_IDS.home, "Errands");
});

test("REQ-002 AC-07 an archived project's rows do not open the detail", async () => {
	stubViewport(1440);
	const user = setup();
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ok(payRentInHome));
	const bridge: TaskDetailBridge = {
		get,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ok(galleryLabels),
		createLabel: never,
	};
	await show(
		props(fakeProjects({ tasks: async () => ok(archivedWithSectionFixture) }), {
			id: PROJECT_IDS.old,
			detail: { bridge, today: () => FIXTURE_DATE },
		}),
	);

	const title = await screen.findByText("Close the old account");
	expect(
		screen.queryByRole("button", { name: "Close the old account" }),
	).toBeNull();
	await user.click(title);

	expect(get).not.toHaveBeenCalled();
	expect(screen.queryByRole("dialog", { name: "Move to" })).toBeNull();
	expect(screen.queryByRole("button", { name: /^Home \// })).toBeNull();
});

test("a second Unarchive press while the first is pending sends nothing", async () => {
	stubViewport(1440);
	const user = setup();
	const tasks = vi
		.fn<ProjectsBridge["tasks"]>()
		.mockResolvedValue(ok(archivedTasksFixture));
	let answer: (reply: ConnectResult<ProjectData>) => void = () => {};
	const update = vi.fn<ProjectsBridge["update"]>(
		() =>
			new Promise<ConnectResult<ProjectData>>((resolve) => {
				answer = resolve;
			}),
	);
	const all = props(fakeProjects({ tasks, update }), { id: PROJECT_IDS.old });
	await show(all);

	const press = await screen.findByRole("button", { name: "Unarchive" });
	await user.click(press);
	await user.click(screen.getByRole("button", { name: "Unarchive" }));

	expect(update).toHaveBeenCalledTimes(1);

	await act(async () => {
		answer(ok({ ...archivedTasksFixture.project, archivedAt: null }));
	});

	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
	expect(update).toHaveBeenCalledTimes(1);
});

test("REQ-004 below 700 px a project has a Back button that calls onBack", async () => {
	stubViewport(390);
	const user = setup();
	const onBack = vi.fn();
	await show(props(fakeProjects({}), { onBack }));

	await user.click(await screen.findByRole("button", { name: "Back" }));

	expect(onBack).toHaveBeenCalledTimes(1);

	cleanup();
	await show(props(fakeProjects({})));
	await screen.findByRole("heading", { name: "Home", level: 2 });
	expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
});

test("a failed Unarchive shows the error and re-sends", async () => {
	stubViewport(1440);
	const user = setup();
	const update = vi
		.fn<ProjectsBridge["update"]>()
		.mockResolvedValueOnce({ ok: false, error: "unreachable" })
		.mockResolvedValueOnce(
			ok({ ...archivedTasksFixture.project, archivedAt: null }),
		);
	const all = props(
		fakeProjects({ tasks: async () => ok(archivedTasksFixture), update }),
		{ id: PROJECT_IDS.old },
	);
	await show(all);

	await user.click(await screen.findByRole("button", { name: "Unarchive" }));

	expect(update).toHaveBeenCalledWith(PROJECT_IDS.old, { archived: false });
	expect(await screen.findByText(SAVE_ERROR_TEXT)).toBeTruthy();
	expect(all.onChanged).toHaveBeenCalled();

	await user.click(screen.getByRole("button", { name: "Unarchive" }));

	expect(update).toHaveBeenCalledTimes(2);
	expect(update).toHaveBeenLastCalledWith(PROJECT_IDS.old, { archived: false });
});
