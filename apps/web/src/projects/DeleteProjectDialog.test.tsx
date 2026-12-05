import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
} from "@waw/api-contract/connect";
import type { CascadeCountsView } from "@waw/api-contract/today";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
	DeleteProjectDialog,
	type DeleteProjectDialogProps,
} from "./DeleteProjectDialog.tsx";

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
const HOME = { id: "00000000-0000-4000-8000-0000000000c1", name: "Home" };
const COUNTS: CascadeCountsView = { tasks: 7, sections: 3, subProjects: 1 };

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function fail(error: ConnectError): ConnectResult<never> {
	return { ok: false, error };
}

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

// Renders open and, unless `flush` is false, lets the first cascade reply land.
async function dialog(
	bridge: {
		cascade?: () => Promise<ConnectResult<CascadeCountsView>>;
		remove?: () => Promise<ConnectResult<null>>;
		flush?: boolean;
	} = {},
) {
	const cascade = vi.fn(bridge.cascade ?? (async () => ok(COUNTS)));
	const remove = vi.fn(bridge.remove ?? (async () => ok(null)));
	const props: DeleteProjectDialogProps = {
		open: true,
		project: HOME,
		projects: { cascade, remove } as Pick<ProjectsBridge, "cascade" | "remove">,
		onCancel: vi.fn(),
		onChanged: vi.fn(),
		onDeleted: vi.fn(),
		onUnauthorized: vi.fn(),
	};
	const view = render(<DeleteProjectDialog {...props} />);
	const setOpen = (open: boolean) =>
		view.rerender(<DeleteProjectDialog {...props} open={open} />);
	if (bridge.flush !== false) await act(async () => {});
	return { props, cascade, remove, setOpen };
}

async function click(element: HTMLElement) {
	await act(async () => {
		fireEvent.click(element);
	});
}

function deleteButton(): HTMLButtonElement {
	return screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
}

describe("DeleteProjectDialog", () => {
	test("REQ-002 the confirm fetches cascade counts on open: Delete is disabled while loading; {7,3,1} shows the Q1 copy; a failed load shows Retry and keeps Delete disabled", async () => {
		const pending = deferred<ConnectResult<CascadeCountsView>>();
		const { cascade } = await dialog({
			cascade: () => pending.promise,
			flush: false,
		});
		expect(cascade).toHaveBeenCalledTimes(1);
		expect(cascade).toHaveBeenCalledWith(HOME.id);
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Delete “Home”?",
		);
		expect(deleteButton().disabled).toBe(true);
		await act(async () => {
			pending.resolve(ok(COUNTS));
		});
		expect(
			screen.getByText(
				"Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
			),
		).toBeTruthy();
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Delete “Home”?",
		);
		expect(deleteButton().disabled).toBe(false);
	});

	test("a failed cascade load shows the alert and Retry, Delete stays disabled, and Retry loads again", async () => {
		let attempt = 0;
		const { cascade } = await dialog({
			cascade: async () => {
				attempt += 1;
				return attempt === 1 ? fail("unreachable") : ok(COUNTS);
			},
		});
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect(deleteButton().disabled).toBe(true);
		expect(cascade).toHaveBeenCalledTimes(1);
		await click(screen.getByRole("button", { name: "Retry" }));
		expect(cascade).toHaveBeenCalledTimes(2);
		expect(cascade).toHaveBeenLastCalledWith(HOME.id);
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.getByText(
				"Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
			),
		).toBeTruthy();
		expect(deleteButton().disabled).toBe(false);
	});

	test("an unauthorized cascade load calls onUnauthorized", async () => {
		const { props } = await dialog({
			cascade: async () => fail("unauthorized"),
		});
		expect(props.onUnauthorized).toHaveBeenCalledTimes(1);
	});

	test("confirming deletes and navigates to Today", async () => {
		const { props, remove } = await dialog();
		await click(deleteButton());
		expect(remove).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledWith(HOME.id);
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onDeleted).toHaveBeenCalledTimes(1);
	});

	test("Delete is disabled while the remove is pending", async () => {
		const pending = deferred<ConnectResult<null>>();
		const { props, remove } = await dialog({ remove: () => pending.promise });
		await click(deleteButton());
		expect(deleteButton().disabled).toBe(true);
		expect(remove).toHaveBeenCalledTimes(1);
		await act(async () => {
			pending.resolve(ok(null));
		});
		expect(props.onDeleted).toHaveBeenCalledTimes(1);
	});

	test("an unreachable remove keeps the dialog open with the alert and Delete enabled again", async () => {
		const { props } = await dialog({ remove: async () => fail("unreachable") });
		await click(deleteButton());
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Delete “Home”?",
		);
		expect(props.onDeleted).not.toHaveBeenCalled();
		expect(deleteButton().disabled).toBe(false);
	});

	test("a not-found remove keeps the dialog open with the alert and Delete enabled again", async () => {
		const { props } = await dialog({ remove: async () => fail("not-found") });
		await click(deleteButton());
		expect(screen.getByRole("alert").textContent).toBe(SAVE_ERROR);
		expect(props.onDeleted).not.toHaveBeenCalled();
		expect(deleteButton().disabled).toBe(false);
	});

	test("an unauthorized remove calls onUnauthorized and not onDeleted", async () => {
		const { props } = await dialog({
			remove: async () => fail("unauthorized"),
		});
		await click(deleteButton());
		expect(props.onUnauthorized).toHaveBeenCalledTimes(1);
		expect(props.onDeleted).not.toHaveBeenCalled();
	});

	test("after an unreachable remove, Delete again removes the same id", async () => {
		const { remove } = await dialog({
			remove: async () => fail("unreachable"),
		});
		await click(deleteButton());
		await click(deleteButton());
		expect(remove).toHaveBeenCalledTimes(2);
		expect(remove).toHaveBeenNthCalledWith(1, HOME.id);
		expect(remove).toHaveBeenNthCalledWith(2, HOME.id);
	});

	test("after a failed remove, Cancel calls onCancel", async () => {
		const { props } = await dialog({ remove: async () => fail("unreachable") });
		await click(deleteButton());
		await click(screen.getByRole("button", { name: "Cancel" }));
		expect(props.onCancel).toHaveBeenCalledTimes(1);
		expect(props.onDeleted).not.toHaveBeenCalled();
	});

	test("a cascade reply that lands after the dialog closed is dropped, and reopening loads again", async () => {
		const first = deferred<ConnectResult<CascadeCountsView>>();
		const replies = [first.promise, Promise.resolve(ok(COUNTS))];
		const { props, cascade, setOpen } = await dialog({
			cascade: () =>
				replies.shift() as Promise<ConnectResult<CascadeCountsView>>,
			flush: false,
		});
		await act(async () => {
			setOpen(false);
		});
		await act(async () => {
			first.resolve(fail("unauthorized"));
		});
		expect(props.onUnauthorized).not.toHaveBeenCalled();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.queryByText(
				"Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
			),
		).toBeNull();
		await act(async () => {
			setOpen(true);
		});
		expect(cascade).toHaveBeenCalledTimes(2);
		expect(cascade).toHaveBeenLastCalledWith(HOME.id);
		expect(
			screen.getByText(
				"Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
			),
		).toBeTruthy();
		expect(deleteButton().disabled).toBe(false);
	});

	test("a remove reply that lands after the dialog closed does not call onDeleted", async () => {
		const pending = deferred<ConnectResult<null>>();
		const { props, setOpen } = await dialog({ remove: () => pending.promise });
		await click(deleteButton());
		await act(async () => {
			setOpen(false);
		});
		await act(async () => {
			pending.resolve(ok(null));
		});
		expect(props.onDeleted).not.toHaveBeenCalled();
	});

	test("a remove that settles after the dialog closed still refreshes the nav", async () => {
		const pending = deferred<ConnectResult<null>>();
		const { props, setOpen } = await dialog({ remove: () => pending.promise });
		await click(deleteButton());
		await act(async () => {
			setOpen(false);
		});
		await act(async () => {
			pending.resolve(ok(null));
		});
		expect(props.onChanged).toHaveBeenCalledTimes(1);
		expect(props.onDeleted).not.toHaveBeenCalled();
	});

	test("Cancel calls onCancel and deletes nothing", async () => {
		const { props, remove } = await dialog();
		await click(screen.getByRole("button", { name: "Cancel" }));
		expect(props.onCancel).toHaveBeenCalledTimes(1);
		expect(remove).not.toHaveBeenCalled();
	});
});
