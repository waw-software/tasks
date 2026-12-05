import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import type { ProjectView as ProjectData } from "@waw/api-contract/today";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { galleryProjectList, PROJECT_IDS } from "../today/today-fixtures.ts";
import {
	EditProjectPanel,
	type EditProjectPanelProps,
} from "./EditProjectPanel.tsx";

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
});

const SAVE_ERROR = "Couldn't save. Check the connection and try again.";

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function fail(error: "unreachable" | "name-taken" | "limit-reached") {
	return { ok: false as const, error };
}

function find(id: string): ProjectData {
	const found = galleryProjectList.projects.find((p) => p.id === id);
	if (!found) throw new Error("fixture changed");
	return found;
}

const work = find(PROJECT_IDS.work);
const home = find(PROJECT_IDS.home);

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

type Fakes = {
	create: ReturnType<typeof vi.fn>;
	update: ReturnType<typeof vi.fn>;
	remove: ReturnType<typeof vi.fn>;
	cascade: ReturnType<typeof vi.fn>;
};

function panel(overrides: Partial<EditProjectPanelProps> = {}) {
	const fakes: Fakes = {
		create: vi.fn(async () => ok({ ...work, name: "Garage" })),
		update: vi.fn(async () => ok(work)),
		remove: vi.fn(async () => ok(null)),
		cascade: vi.fn(async () => ok({ tasks: 1, sections: 0, subProjects: 0 })),
	};
	const props: EditProjectPanelProps = {
		mode: { kind: "edit", project: work },
		list: galleryProjectList,
		projects: fakes as unknown as Pick<
			ProjectsBridge,
			"create" | "update" | "remove" | "cascade"
		>,
		layout: "panel",
		onChanged: vi.fn(),
		onSaved: vi.fn(),
		onDeleted: vi.fn(),
		onClose: vi.fn(),
		onUnauthorized: vi.fn(),
		...overrides,
	};
	const view = render(<EditProjectPanel {...props} />);
	const rerender = (next: EditProjectPanelProps) =>
		view.rerender(<EditProjectPanel {...next} />);
	return { props, fakes, rerender, unmount: view.unmount };
}

async function click(element: HTMLElement) {
	await act(async () => {
		fireEvent.click(element);
	});
}

async function setName(value: string) {
	await act(async () => {
		fireEvent.change(screen.getByLabelText("Name"), { target: { value } });
	});
}

function optionTexts(select: HTMLElement): string[] {
	return within(select)
		.getAllByRole("option")
		.map((option) => option.textContent ?? "");
}

describe("EditProjectPanel", () => {
	test("REQ-002 Save sends only changed keys and refreshes nav", async () => {
		const { props, fakes } = panel();
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Edit project",
		);
		await setName("Office");
		await click(screen.getByRole("radio", { name: "Red" }));
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(fakes.update).toHaveBeenCalledTimes(1);
		expect(fakes.update).toHaveBeenCalledWith(PROJECT_IDS.work, {
			name: "Office",
			color: "red",
		});
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onSaved).toHaveBeenCalledTimes(1);
		expect(fakes.create).not.toHaveBeenCalled();
	});

	test("a Save with no changed keys closes the panel and sends nothing", async () => {
		const { props, fakes } = panel();
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(props.onClose).toHaveBeenCalledTimes(1);
		expect(fakes.update).not.toHaveBeenCalled();
		expect(fakes.create).not.toHaveBeenCalled();
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("a blank or spaces-only name sends nothing", async () => {
		const { props, fakes } = panel();
		await setName("   ");
		await click(screen.getByRole("button", { name: "Save changes" }));
		await setName("");
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(fakes.update).not.toHaveBeenCalled();
		expect(fakes.create).not.toHaveBeenCalled();
		expect(props.onSaved).not.toHaveBeenCalled();
		expect(props.onClose).not.toHaveBeenCalled();
	});

	test("a blank name in a new project sends nothing", async () => {
		const { fakes } = panel({ mode: { kind: "new" } });
		await setName("  ");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(fakes.create).not.toHaveBeenCalled();
		expect(fakes.update).not.toHaveBeenCalled();
	});

	test("name-taken shows 'A project with this name exists' under the name and keeps the panel", async () => {
		const taken = vi.fn(async () => fail("name-taken"));
		const { props } = panel({
			projects: {
				create: vi.fn(),
				update: taken,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		const message = screen.getByText("A project with this name exists");
		const describedBy = screen
			.getByRole("textbox", { name: "Name" })
			.getAttribute("aria-describedby");
		expect(describedBy).not.toBeNull();
		expect(
			(describedBy ?? "")
				.split(" ")
				.map((id) => document.getElementById(id)?.textContent),
		).toContain("A project with this name exists");
		expect(message.getAttribute("role")).not.toBe("alert");
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Edit project",
		);
		expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
			"Office",
		);
		expect(props.onSaved).not.toHaveBeenCalled();
		expect(props.onClose).not.toHaveBeenCalled();
	});

	test("a failed save keeps the values and Save re-sends the same body", async () => {
		const update = vi.fn(async () => fail("unreachable"));
		panel({
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("radio", { name: "Violet" }));
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
			"Office",
		);
		expect(
			(screen.getByRole("radio", { name: "Violet" }) as HTMLInputElement)
				.checked,
		).toBe(true);
		const save = screen.getByRole("button", {
			name: "Save changes",
		}) as HTMLButtonElement;
		expect(save.disabled).toBe(false);
		await click(save);
		expect(update).toHaveBeenCalledTimes(2);
		expect(update).toHaveBeenNthCalledWith(1, PROJECT_IDS.work, {
			name: "Office",
			color: "violet",
		});
		expect(update).toHaveBeenNthCalledWith(2, PROJECT_IDS.work, {
			name: "Office",
			color: "violet",
		});
	});

	test("a retry after a failed save sends the same body although the list changed", async () => {
		const update = vi.fn(async () => fail("unreachable"));
		const { props, rerender } = panel({
			mode: { kind: "edit", project: { ...work, color: "red" } },
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(update).toHaveBeenCalledTimes(1);
		expect(update).toHaveBeenNthCalledWith(1, PROJECT_IDS.work, {
			name: "Office",
		});
		await act(async () => {
			rerender({
				...props,
				mode: { kind: "edit", project: { ...work, color: "blue" } },
			});
		});
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(update).toHaveBeenCalledTimes(2);
		expect(update).toHaveBeenNthCalledWith(2, PROJECT_IDS.work, {
			name: "Office",
		});
	});

	test("a write that settles after the panel unmounted still refreshes the nav", async () => {
		const pending = deferred<ConnectResult<ProjectData>>();
		const { props, unmount } = panel({
			projects: {
				create: vi.fn(),
				update: vi.fn(() => pending.promise),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		unmount();
		await act(async () => {
			pending.resolve(ok({ ...work, name: "Office" }));
		});
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("an invalid-input answer shows the generic alert", async () => {
		const update = vi.fn(async () => ({
			ok: false as const,
			error: "invalid-input" as const,
		}));
		const create = vi.fn(async () => ({
			ok: false as const,
			error: "invalid-input" as const,
		}));
		panel({
			projects: { create, update, remove: vi.fn(), cascade: vi.fn() } as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect(screen.queryByText("A project with this name exists")).toBeNull();
		cleanup();
		panel({
			mode: { kind: "new" },
			projects: { create, update, remove: vi.fn(), cascade: vi.fn() } as never,
		});
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
	});

	test("an unauthorized answer calls onUnauthorized", async () => {
		const update = vi.fn(async () => ({
			ok: false as const,
			error: "unauthorized" as const,
		}));
		const { props } = panel({
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(props.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("the Save button is disabled while its write is pending and keeps its label", async () => {
		const pending = deferred<ConnectResult<ProjectData>>();
		const update = vi.fn(() => pending.promise);
		const { props } = panel({
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Office");
		await click(screen.getByRole("button", { name: "Save changes" }));
		const save = screen.getByRole("button", {
			name: "Save changes",
		}) as HTMLButtonElement;
		expect(save.disabled).toBe(true);
		expect(update).toHaveBeenCalledTimes(1);
		await act(async () => {
			pending.resolve(ok({ ...work, name: "Office" }));
		});
		expect(props.onSaved).toHaveBeenCalledTimes(1);
	});

	test("the parent list excludes itself and sub-projects; a project with sub-projects shows the list disabled", () => {
		panel();
		const select = screen.getByLabelText("Inside another project");
		expect(optionTexts(select)).toEqual([
			"None, top level",
			"Personal",
			"Home",
		]);
		expect((select as HTMLSelectElement).disabled).toBe(false);
		cleanup();
		panel({ mode: { kind: "edit", project: home } });
		expect(
			(screen.getByLabelText("Inside another project") as HTMLSelectElement)
				.disabled,
		).toBe(true);
	});

	test("choosing a parent sends parentId", async () => {
		const { fakes } = panel();
		await act(async () => {
			fireEvent.change(screen.getByLabelText("Inside another project"), {
				target: { value: PROJECT_IDS.personal },
			});
		});
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(fakes.update).toHaveBeenCalledWith(PROJECT_IDS.work, {
			parentId: PROJECT_IDS.personal,
		});
	});

	test("the pin checkbox sends pinned", async () => {
		const { fakes } = panel();
		await click(
			screen.getByRole("checkbox", { name: "Pin to the top of the sidebar" }),
		);
		await click(screen.getByRole("button", { name: "Save changes" }));
		expect(fakes.update).toHaveBeenCalledWith(PROJECT_IDS.work, {
			pinned: true,
		});
	});

	test("Archive sends {archived:true}", async () => {
		const pending = deferred<ConnectResult<ProjectData>>();
		const update = vi.fn(() => pending.promise);
		const { props } = panel({
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await click(screen.getByRole("button", { name: "Archive" }));
		expect(update).toHaveBeenCalledTimes(1);
		expect(update).toHaveBeenCalledWith(PROJECT_IDS.work, { archived: true });
		expect(
			(screen.getByRole("button", { name: "Archive" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
		await act(async () => {
			pending.resolve(ok({ ...work, archivedAt: "2026-12-01T08:00:00.000Z" }));
		});
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onSaved).toHaveBeenCalledTimes(1);
	});

	test("a pending Archive disables Archive and keeps its label", async () => {
		const pending = deferred<ConnectResult<ProjectData>>();
		panel({
			projects: {
				create: vi.fn(),
				update: vi.fn(() => pending.promise),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await click(screen.getByRole("button", { name: "Archive" }));
		const archive = screen.getByRole("button", {
			name: "Archive",
		}) as HTMLButtonElement;
		expect(archive.disabled).toBe(true);
		expect(archive.textContent).toBe("Archive");
		await act(async () => {
			pending.resolve(ok(work));
		});
	});

	test("a failed Archive shows the alert, keeps Archive enabled and re-sends {archived:true}", async () => {
		const update = vi.fn(async () => fail("unreachable"));
		const { props } = panel({
			projects: {
				create: vi.fn(),
				update,
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await click(screen.getByRole("button", { name: "Archive" }));
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		const archive = screen.getByRole("button", {
			name: "Archive",
		}) as HTMLButtonElement;
		expect(archive.disabled).toBe(false);
		await click(archive);
		expect(update).toHaveBeenCalledTimes(2);
		expect(update).toHaveBeenNthCalledWith(1, PROJECT_IDS.work, {
			archived: true,
		});
		expect(update).toHaveBeenNthCalledWith(2, PROJECT_IDS.work, {
			archived: true,
		});
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("Delete project opens the confirm, which loads the cascade counts", async () => {
		const { fakes } = panel();
		await click(screen.getByRole("button", { name: "Delete project" }));
		expect(fakes.cascade).toHaveBeenCalledWith(PROJECT_IDS.work);
		expect(
			screen.getByRole("heading", { level: 1, name: "Delete “Work”?" }),
		).toBeTruthy();
	});

	test("initialConfirmDelete opens the confirm at once", async () => {
		const { fakes } = panel({ initialConfirmDelete: true });
		expect(
			screen.getByRole("heading", { level: 1, name: "Delete “Work”?" }),
		).toBeTruthy();
		await waitFor(() => expect(fakes.cascade).toHaveBeenCalledTimes(1));
	});

	test("New project preselects the rotation colour and sends POST", async () => {
		expect(galleryProjectList.projects).toHaveLength(5);
		const { props, fakes } = panel({ mode: { kind: "new" } });
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"New project",
		);
		expect(
			(screen.getByRole("radio", { name: "Black" }) as HTMLInputElement)
				.checked,
		).toBe(true);
		expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Delete project" })).toBeNull();
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(fakes.create).toHaveBeenCalledTimes(1);
		expect(fakes.create).toHaveBeenCalledWith({
			name: "Garage",
			color: "black",
		});
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onSaved).toHaveBeenCalledTimes(1);
		expect(fakes.update).not.toHaveBeenCalled();
	});

	test("New project sends the chosen parent and pin with the name and colour", async () => {
		const { fakes } = panel({ mode: { kind: "new" } });
		await setName("Garage");
		await click(screen.getByRole("radio", { name: "Blue" }));
		await act(async () => {
			fireEvent.change(screen.getByLabelText("Inside another project"), {
				target: { value: PROJECT_IDS.personal },
			});
		});
		await click(
			screen.getByRole("checkbox", { name: "Pin to the top of the sidebar" }),
		);
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(fakes.create).toHaveBeenCalledWith({
			name: "Garage",
			color: "blue",
			parentId: PROJECT_IDS.personal,
			pinned: true,
		});
	});

	test("New project at the cap shows 'You can have at most 500 projects.'", async () => {
		const create = vi.fn(async () => fail("limit-reached"));
		const { props } = panel({
			mode: { kind: "new" },
			projects: {
				create,
				update: vi.fn(),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(screen.getByText("You can have at most 500 projects.")).toBeTruthy();
		expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
			"Garage",
		);
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("a failed create keeps the name and colour and a second press sends the same body", async () => {
		const create = vi.fn(async () => fail("unreachable"));
		const { props } = panel({
			mode: { kind: "new" },
			projects: {
				create,
				update: vi.fn(),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Garage");
		await click(screen.getByRole("radio", { name: "Violet" }));
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
			"Garage",
		);
		expect(
			(screen.getByRole("radio", { name: "Violet" }) as HTMLInputElement)
				.checked,
		).toBe(true);
		const add = screen.getByRole("button", {
			name: "Add project",
		}) as HTMLButtonElement;
		expect(add.disabled).toBe(false);
		await click(add);
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
		expect(create.mock.calls[0]).toEqual([{ name: "Garage", color: "violet" }]);
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("an unauthorized create calls onUnauthorized and not onSaved", async () => {
		const create = vi.fn(async () => ({
			ok: false as const,
			error: "unauthorized" as const,
		}));
		const { props } = panel({
			mode: { kind: "new" },
			projects: {
				create,
				update: vi.fn(),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(props.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(props.onSaved).not.toHaveBeenCalled();
	});

	test("Add project is disabled while the create is pending and keeps its label", async () => {
		const pending = deferred<ConnectResult<ProjectData>>();
		const create = vi.fn(() => pending.promise);
		panel({
			mode: { kind: "new" },
			projects: {
				create,
				update: vi.fn(),
				remove: vi.fn(),
				cascade: vi.fn(),
			} as never,
		});
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(
			(screen.getByRole("button", { name: "Add project" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(create).toHaveBeenCalledTimes(1);
		await act(async () => {
			pending.resolve(ok({ ...work, name: "Garage" }));
		});
	});

	test("layout 'full' shows 'Save' and 'Pin to the top of Browse'", () => {
		panel({ layout: "full" });
		expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
		expect(
			screen.getByRole("checkbox", { name: "Pin to the top of Browse" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
	});

	test("layout 'panel' shows 'Save changes' and 'Pin to the top of the sidebar'", () => {
		panel({ layout: "panel" });
		expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
		expect(
			screen.getByRole("checkbox", { name: "Pin to the top of the sidebar" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Close panel" })).toBeTruthy();
	});

	test("layout 'full' in new mode shows 'Add project' as the header action", async () => {
		const { fakes } = panel({ mode: { kind: "new" }, layout: "full" });
		await setName("Garage");
		await click(screen.getByRole("button", { name: "Add project" }));
		expect(fakes.create).toHaveBeenCalledWith({
			name: "Garage",
			color: "black",
		});
	});

	test("Close panel calls onClose", async () => {
		const { props } = panel();
		await click(screen.getByRole("button", { name: "Close panel" }));
		expect(props.onClose).toHaveBeenCalledTimes(1);
	});
});
