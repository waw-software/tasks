import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import type { LabelCountView } from "@waw/api-contract/today";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { EditLabelPanel, type EditLabelPanelProps } from "./EditLabelPanel.tsx";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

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

afterEach(cleanup);

const LABEL_ID = "0197a000-0000-7000-8000-00000000a001";
const SAVE_ERROR = "Couldn't save. Check the connection and try again.";
const NAME_RULE = "Use letters, digits, _ and - (up to 64).";
const NAME_TAKEN = "A label with this name exists";

const money: LabelCountView = {
	id: LABEL_ID,
	name: "money",
	color: "green",
	openTasks: 2,
	tasks: 6,
};

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function fail(
	error: "unreachable" | "name-taken" | "not-found",
): ConnectResult<never> {
	return { ok: false, error };
}

type Calls = {
	labels: ReturnType<typeof vi.fn<EditLabelPanelProps["labels"]>>;
	updateLabel: ReturnType<typeof vi.fn<ProjectsBridge["updateLabel"]>>;
	removeLabel: ReturnType<typeof vi.fn<ProjectsBridge["removeLabel"]>>;
	onChanged: ReturnType<typeof vi.fn<() => void>>;
	onSaved: ReturnType<typeof vi.fn<() => void>>;
	onDeleted: ReturnType<typeof vi.fn<() => void>>;
	onClose: ReturnType<typeof vi.fn<() => void>>;
	onUnauthorized: ReturnType<typeof vi.fn<() => void>>;
};

function renderPanel(
	overrides: Partial<Calls> & { layout?: "panel" | "full" } = {},
): Calls {
	const calls: Calls = {
		labels: vi.fn(async () => ok([{ ...money }])),
		updateLabel: vi.fn(async () => ok({ ...money })),
		removeLabel: vi.fn(async () => ok(null)),
		onChanged: vi.fn(),
		onSaved: vi.fn(),
		onDeleted: vi.fn(),
		onClose: vi.fn(),
		onUnauthorized: vi.fn(),
		...overrides,
	};
	const element = (label: LabelCountView) => (
		<EditLabelPanel
			label={label}
			layout={overrides.layout ?? "panel"}
			labels={calls.labels}
			projects={{
				updateLabel: calls.updateLabel,
				removeLabel: calls.removeLabel,
			}}
			onChanged={calls.onChanged}
			onSaved={calls.onSaved}
			onDeleted={calls.onDeleted}
			onClose={calls.onClose}
			onUnauthorized={calls.onUnauthorized}
		/>
	);
	const view = render(element(money));
	panelView = {
		rerender: (label) => view.rerender(element(label)),
		unmount: view.unmount,
	};
	return calls;
}

let panelView: {
	rerender: (label: LabelCountView) => void;
	unmount: () => void;
};

function typeName(value: string) {
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
		target: { value },
	});
}

function nameField(): HTMLElement {
	return screen.getByRole("textbox", { name: "Name" });
}

/** The text of the elements the field's aria-describedby points at. */
function describedBy(field: HTMLElement): string {
	return (field.getAttribute("aria-describedby") ?? "")
		.split(/\s+/)
		.filter((id) => id !== "")
		.map((id) => document.getElementById(id)?.textContent ?? "")
		.join(" ");
}

function save() {
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

function openDelete() {
	fireEvent.click(screen.getByRole("button", { name: "Delete label" }));
}

describe("EditLabelPanel Show tasks", () => {
	function renderWith(onShowTasks?: () => void) {
		render(
			<EditLabelPanel
				label={money}
				layout="panel"
				labels={async () => ok([{ ...money }])}
				projects={{
					updateLabel: async () => ok({ ...money }),
					removeLabel: async () => ok(null),
				}}
				onChanged={vi.fn()}
				onSaved={vi.fn()}
				onDeleted={vi.fn()}
				onClose={vi.fn()}
				onUnauthorized={vi.fn()}
				{...(onShowTasks ? { onShowTasks } : {})}
			/>,
		);
	}

	test("Show tasks shows only with onShowTasks", () => {
		const onShowTasks = vi.fn();
		renderWith(onShowTasks);

		fireEvent.click(screen.getByRole("button", { name: "Show tasks" }));
		expect(onShowTasks).toHaveBeenCalledTimes(1);
		cleanup();

		renderWith();
		expect(screen.queryByRole("button", { name: "Show tasks" })).toBeNull();
	});
});

describe("EditLabelPanel title", () => {
	test.each(["panel", "full"] as const)(
		"the %s layout has the level-1 heading Edit label",
		(layout) => {
			renderPanel({ layout });
			expect(
				screen.getByRole("heading", { level: 1, name: "Edit label" }),
			).toBeTruthy();
			expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
			expect(screen.getByRole("button", { name: "Delete label" })).toBeTruthy();
		},
	);

	test("the fields start with the label's name", () => {
		renderPanel();
		expect(
			(screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
		).toBe("money");
	});
});

describe("EditLabelPanel save", () => {
	test("REQ-002 a case-only rename is sent as the name alone", async () => {
		const calls = renderPanel();
		typeName("Money");
		save();
		await waitFor(() => expect(calls.onSaved).toHaveBeenCalledTimes(1));
		expect(calls.updateLabel).toHaveBeenCalledTimes(1);
		expect(calls.updateLabel).toHaveBeenCalledWith(LABEL_ID, { name: "Money" });
		expect(calls.onChanged).toHaveBeenCalledTimes(1);
		expect(calls.onClose).not.toHaveBeenCalled();
	});

	test("REQ-002 name-taken shows 'A label with this name exists' and keeps the panel", async () => {
		const calls = renderPanel({
			updateLabel: vi.fn(async () => fail("name-taken")),
		});
		typeName("rent");
		save();
		expect(await screen.findByText(NAME_TAKEN)).toBeTruthy();
		expect(describedBy(nameField())).toBe(NAME_TAKEN);
		expect(
			(screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
		).toBe("rent");
		expect(calls.updateLabel).toHaveBeenCalledWith(LABEL_ID, { name: "rent" });
		expect(calls.onSaved).not.toHaveBeenCalled();
		expect(calls.onClose).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
	});

	test("a name that fails the label rule shows the rule and sends nothing", () => {
		const calls = renderPanel();
		typeName("bad name");
		save();
		expect(screen.getByText(NAME_RULE)).toBeTruthy();
		expect(describedBy(nameField())).toBe(NAME_RULE);
		expect(calls.updateLabel).not.toHaveBeenCalled();
		expect(calls.onSaved).not.toHaveBeenCalled();
		expect(calls.onClose).not.toHaveBeenCalled();
	});

	test("Save is disabled while the save is pending; ok then refreshes and reports saved", async () => {
		let release: (reply: ConnectResult<LabelCountView>) => void = () => {};
		const updateLabel = vi.fn(
			() =>
				new Promise<ConnectResult<LabelCountView>>((resolve) => {
					release = resolve;
				}),
		);
		const calls = renderPanel({ updateLabel });
		typeName("cash");
		save();
		await waitFor(() => expect(updateLabel).toHaveBeenCalledTimes(1));
		expect(
			(screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(calls.onSaved).not.toHaveBeenCalled();
		release(ok({ ...money, name: "cash" }));
		await waitFor(() => expect(calls.onSaved).toHaveBeenCalledTimes(1));
		expect(calls.onChanged).toHaveBeenCalledTimes(1);
	});

	test("an unauthorized save calls onUnauthorized and does not report saved", async () => {
		const calls = renderPanel({
			updateLabel: vi.fn(async () => ({
				ok: false as const,
				error: "unauthorized" as const,
			})),
		});
		typeName("cash");
		save();
		await waitFor(() => expect(calls.onUnauthorized).toHaveBeenCalledTimes(1));
		expect(calls.onSaved).not.toHaveBeenCalled();
	});

	test("a blank name sends nothing", () => {
		const calls = renderPanel();
		typeName("   ");
		save();
		expect(calls.updateLabel).not.toHaveBeenCalled();
		expect(calls.onSaved).not.toHaveBeenCalled();
		expect(calls.onClose).not.toHaveBeenCalled();
	});

	test("a Save with no changed keys closes the panel and sends nothing", () => {
		const calls = renderPanel();
		save();
		expect(calls.onClose).toHaveBeenCalledTimes(1);
		expect(calls.updateLabel).not.toHaveBeenCalled();
		expect(calls.onSaved).not.toHaveBeenCalled();
	});

	test("a failed save shows the error, keeps the values and re-sends the same body", async () => {
		const updateLabel = vi
			.fn<ProjectsBridge["updateLabel"]>()
			.mockResolvedValueOnce(fail("unreachable"))
			.mockResolvedValueOnce(ok({ ...money, name: "cash" }));
		const calls = renderPanel({ updateLabel });
		typeName("cash");
		save();
		expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
		expect(
			(screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
		).toBe("cash");
		expect(calls.onSaved).not.toHaveBeenCalled();
		save();
		await waitFor(() => expect(calls.onSaved).toHaveBeenCalledTimes(1));
		expect(updateLabel).toHaveBeenCalledTimes(2);
		expect(updateLabel).toHaveBeenNthCalledWith(1, LABEL_ID, { name: "cash" });
		expect(updateLabel).toHaveBeenNthCalledWith(2, LABEL_ID, { name: "cash" });
	});

	test("a retry after a failed save sends the same body although the list changed", async () => {
		const updateLabel = vi.fn<ProjectsBridge["updateLabel"]>(async () =>
			fail("unreachable"),
		);
		renderPanel({ updateLabel });
		typeName("cash");
		save();
		expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
		expect(updateLabel).toHaveBeenNthCalledWith(1, LABEL_ID, { name: "cash" });
		panelView.rerender({ ...money, color: "blue" });
		save();
		await waitFor(() => expect(updateLabel).toHaveBeenCalledTimes(2));
		expect(updateLabel).toHaveBeenNthCalledWith(2, LABEL_ID, { name: "cash" });
	});

	test("a write that settles after the panel unmounted still refreshes the nav", async () => {
		let release: (reply: ConnectResult<LabelCountView>) => void = () => {};
		const updateLabel = vi.fn(
			() =>
				new Promise<ConnectResult<LabelCountView>>((resolve) => {
					release = resolve;
				}),
		);
		const calls = renderPanel({ updateLabel });
		typeName("cash");
		save();
		await waitFor(() => expect(updateLabel).toHaveBeenCalledTimes(1));
		panelView.unmount();
		release(ok({ ...money, name: "cash" }));
		await waitFor(() => expect(calls.onChanged).toHaveBeenCalledTimes(1));
		expect(calls.onSaved).not.toHaveBeenCalled();
	});
});

describe("EditLabelPanel colour", () => {
	test("colour picker has four hues", () => {
		renderPanel();
		const group = screen.getByRole("group", { name: "Color" });
		expect(
			within(group)
				.getAllByRole("radio")
				.map((radio) => radio.getAttribute("aria-label")),
		).toEqual(["Green", "Blue", "Amber", "Violet"]);
		expect(
			(within(group).getByRole("radio", { name: "Green" }) as HTMLInputElement)
				.checked,
		).toBe(true);
	});

	test("picking Violet and saving sends the colour alone", async () => {
		const calls = renderPanel();
		fireEvent.click(screen.getByRole("radio", { name: "Violet" }));
		save();
		await waitFor(() => expect(calls.onSaved).toHaveBeenCalledTimes(1));
		expect(calls.updateLabel).toHaveBeenCalledTimes(1);
		expect(calls.updateLabel).toHaveBeenCalledWith(LABEL_ID, {
			color: "violet",
		});
	});
});

describe("EditLabelPanel delete", () => {
	test("REQ-002 Delete label refreshes the list first, confirms with the label's tasks count, then deletes and refreshes", async () => {
		const calls = renderPanel({
			labels: vi.fn(async () => ok([{ ...money, openTasks: 2, tasks: 9 }])),
		});
		openDelete();
		const dialog = await screen.findByRole("dialog");
		expect(calls.labels).toHaveBeenCalledTimes(1);
		expect(
			within(dialog).getByRole("heading", {
				level: 1,
				name: "Delete @money? It is removed from 9 tasks; the tasks stay.",
			}),
		).toBeTruthy();
		expect(calls.removeLabel).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(calls.onDeleted).toHaveBeenCalledTimes(1));
		expect(calls.removeLabel).toHaveBeenCalledTimes(1);
		expect(calls.removeLabel).toHaveBeenCalledWith(LABEL_ID);
		expect(calls.onChanged).toHaveBeenCalledTimes(1);
	});

	test("Delete label is disabled while the list is loading", async () => {
		let release: (reply: ConnectResult<LabelCountView[]>) => void = () => {};
		const labels = vi.fn(
			() =>
				new Promise<ConnectResult<LabelCountView[]>>((resolve) => {
					release = resolve;
				}),
		);
		renderPanel({ labels });
		openDelete();
		await waitFor(() => expect(labels).toHaveBeenCalledTimes(1));
		expect(
			(
				screen.getByRole("button", {
					name: "Delete label",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		release(ok([{ ...money, tasks: 6 }]));
		await screen.findByRole("dialog");
	});

	test("Cancel closes the confirm and deletes nothing", async () => {
		const calls = renderPanel();
		openDelete();
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(calls.removeLabel).not.toHaveBeenCalled();
		expect(calls.onDeleted).not.toHaveBeenCalled();
	});

	test("a failed list refresh shows the error with Retry, no confirm, and Retry asks again", async () => {
		const labels = vi
			.fn<EditLabelPanelProps["labels"]>()
			.mockResolvedValueOnce(fail("unreachable"))
			.mockResolvedValueOnce(ok([{ ...money, tasks: 6 }]));
		const calls = renderPanel({ labels });
		openDelete();
		expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(calls.removeLabel).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		const dialog = await screen.findByRole("dialog");
		expect(labels).toHaveBeenCalledTimes(2);
		expect(
			within(dialog).getByRole("heading", {
				level: 1,
				name: "Delete @money? It is removed from 6 tasks; the tasks stay.",
			}),
		).toBeTruthy();
	});

	test("a refreshed label without a tasks count shows the error with Retry and no confirm", async () => {
		const { tasks: _omitted, ...withoutTasks } = money;
		const calls = renderPanel({
			labels: vi.fn(async () => ok([withoutTasks])),
		});
		openDelete();
		expect(await screen.findByText(SAVE_ERROR)).toBeTruthy();
		expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(
			(
				screen.getByRole("button", {
					name: "Delete label",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(calls.removeLabel).not.toHaveBeenCalled();
	});

	test("a refreshed list without the label refreshes the nav and closes, with no confirm", async () => {
		const calls = renderPanel({
			labels: vi.fn(async () =>
				ok([{ ...money, id: "0197a000-0000-7000-8000-00000000a002" }]),
			),
		});
		openDelete();
		await waitFor(() => expect(calls.onClose).toHaveBeenCalledTimes(1));
		expect(calls.onChanged).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(calls.removeLabel).not.toHaveBeenCalled();
		expect(calls.onDeleted).not.toHaveBeenCalled();
	});

	test.each([["unreachable"], ["not-found"]] as const)(
		"a failed or not-found removeLabel keeps the confirm open with the alert and Delete enabled (%s)",
		async (error) => {
			const calls = renderPanel({
				removeLabel: vi.fn(async () => fail(error)),
			});
			openDelete();
			const dialog = await screen.findByRole("dialog");
			fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
			const alert = await within(dialog).findByRole("alert");
			expect(alert.textContent).toContain(SAVE_ERROR);
			expect(screen.getByRole("dialog")).toBeTruthy();
			const del = within(dialog).getByRole("button", {
				name: "Delete",
			}) as HTMLButtonElement;
			expect(del.disabled).toBe(false);
			expect(calls.onDeleted).not.toHaveBeenCalled();
			expect(calls.onChanged).toHaveBeenCalledTimes(1);
			fireEvent.click(del);
			await waitFor(() => expect(calls.removeLabel).toHaveBeenCalledTimes(2));
			expect(calls.removeLabel).toHaveBeenNthCalledWith(1, LABEL_ID);
			expect(calls.removeLabel).toHaveBeenNthCalledWith(2, LABEL_ID);
		},
	);

	test("Delete is disabled while removeLabel is pending", async () => {
		let release: (reply: ConnectResult<null>) => void = () => {};
		const removeLabel = vi.fn(
			() =>
				new Promise<ConnectResult<null>>((resolve) => {
					release = resolve;
				}),
		);
		const calls = renderPanel({ removeLabel });
		openDelete();
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(removeLabel).toHaveBeenCalledTimes(1));
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Delete",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		release(ok(null));
		await waitFor(() => expect(calls.onDeleted).toHaveBeenCalledTimes(1));
	});

	test.each([["labels"], ["removeLabel"]] as const)(
		"an unauthorized answer of %s calls onUnauthorized",
		async (call) => {
			const unauthorized = { ok: false, error: "unauthorized" } as const;
			const calls =
				call === "labels"
					? renderPanel({ labels: vi.fn(async () => unauthorized) })
					: renderPanel({ removeLabel: vi.fn(async () => unauthorized) });
			openDelete();
			if (call === "removeLabel") {
				const dialog = await screen.findByRole("dialog");
				fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
			}
			await waitFor(() =>
				expect(calls.onUnauthorized).toHaveBeenCalledTimes(1),
			);
			expect(calls.onDeleted).not.toHaveBeenCalled();
		},
	);
});
