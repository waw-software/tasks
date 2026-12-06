import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { TaskDetailBridge } from "@waw/api-contract/connect";
import type { TaskDetailView } from "@waw/api-contract/today";
import { useEffect } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { galleryProjectList } from "../today/today-fixtures.ts";
import { DetailOverlay, TaskDetailHost } from "./TaskDetailHost.tsx";
import {
	DETAIL_TODAY,
	galleryLabels,
	payRentDetail,
	payRentInHome,
	payRentInRepairs,
} from "./task-detail-fixtures.ts";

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

function fakeBridge(get?: TaskDetailBridge["get"]) {
	return {
		get: vi.fn<TaskDetailBridge["get"]>(
			get ?? (async () => ({ ok: true, value: payRentDetail })),
		),
		update: vi.fn<TaskDetailBridge["update"]>(async (_id, patch) => ({
			ok: true,
			value: { ...payRentDetail, ...patch } as TaskDetailView,
		})),
		remove: vi.fn<TaskDetailBridge["remove"]>(async () => ({
			ok: true,
			value: null,
		})),
		complete: vi.fn<TaskDetailBridge["complete"]>(),
		addSubtask: vi.fn<TaskDetailBridge["addSubtask"]>(),
		labels: vi.fn<TaskDetailBridge["labels"]>(async () => ({
			ok: true,
			value: galleryLabels,
		})),
		createLabel: vi.fn<TaskDetailBridge["createLabel"]>(),
	};
}

function renderHost(
	width: number,
	over: {
		bridge?: ReturnType<typeof fakeBridge>;
		id?: string | null;
		overlayFrom?: number;
	} = {},
) {
	stubViewport(width);
	const bridge = over.bridge ?? fakeBridge();
	const callbacks = {
		onClose: vi.fn(),
		onChanged: vi.fn(),
		onUnauthorized: vi.fn(async () => {}),
	};
	render(
		<TaskDetailHost
			bridge={bridge}
			id={over.id === undefined ? payRentDetail.id : over.id}
			today={() => DETAIL_TODAY}
			list={<p>List</p>}
			{...(over.overlayFrom === undefined
				? {}
				: { overlayFrom: over.overlayFrom })}
			{...callbacks}
		/>,
	);
	return { bridge, ...callbacks };
}

const button = (name: string | RegExp) =>
	screen.getByRole<HTMLButtonElement>("button", { name });

// The panel is rendered once the task has loaded.
const panel = () => screen.findByRole("heading", { name: "Pay rent" });

test("REQ-003 at 1440 the panel sits beside the list and ✕ closes it", async () => {
	const { onClose } = renderHost(1440);
	await panel();

	expect(screen.getByText("List")).toBeDefined();
	expect(screen.getByRole("complementary", { name: "Pay rent" })).toBeDefined();
	expect(screen.queryByRole("dialog")).toBeNull();

	fireEvent.click(button("Close panel"));
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("REQ-004 overlayFrom Infinity opens the detail as an overlay at 1440", async () => {
	const { onClose } = renderHost(1440, {
		overlayFrom: Number.POSITIVE_INFINITY,
	});
	await panel();

	const dialog = screen.getByRole("dialog");
	expect(dialog.hasAttribute("open")).toBe(true);
	expect(
		within(dialog).getByRole("heading", { name: "Pay rent" }),
	).toBeDefined();
	expect(screen.getByText("List")).toBeDefined();
	expect(
		within(dialog).getByRole("complementary", { name: "Pay rent" }),
	).toBeDefined();

	fireEvent.keyDown(button("Close panel"), { key: "Escape" });
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("at 900 the panel is a modal overlay: Esc and the scrim close it", async () => {
	const { onClose } = renderHost(900);
	await panel();

	const dialog = screen.getByRole("dialog");
	expect(dialog.hasAttribute("open")).toBe(true);
	expect(
		within(dialog).getByRole("heading", { name: "Pay rent" }),
	).toBeDefined();
	expect(screen.getByText("List")).toBeDefined();

	fireEvent.keyDown(button("Close panel"), { key: "Escape" });
	expect(onClose).toHaveBeenCalledTimes(1);
	onClose.mockClear();

	// A click on the dialog element outside its content box is a click on the scrim.
	dialog.getBoundingClientRect = () => new DOMRect(500, 0, 400, 800);
	const outside = { button: 0, clientX: 100, clientY: 100 };
	fireEvent.pointerDown(dialog, outside);
	fireEvent.pointerUp(dialog, outside);
	fireEvent.click(dialog, outside);
	expect(onClose).toHaveBeenCalledTimes(1);
	onClose.mockClear();

	// In edit mode Escape goes back to the panel and keeps the detail open.
	fireEvent.click(button("Priority Priority 1"));
	expect(button("Done")).toBeDefined();
	fireEvent.keyDown(screen.getByRole("radio", { name: "P2" }), {
		key: "Escape",
	});
	expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
	expect(
		screen.getByRole("heading", { name: "SUBTASKS · 1 OF 3" }),
	).toBeDefined();
	expect(onClose).not.toHaveBeenCalled();
});

test("at 390 the detail replaces the list: the Due date sheet, Repeat and Priority and labels screens", async () => {
	const { onClose } = renderHost(390);
	await panel();

	expect(screen.queryByText("List")).toBeNull();
	fireEvent.click(button("Back"));
	expect(onClose).toHaveBeenCalledTimes(1);

	fireEvent.click(button("Due Every month on the 1st, 09:00"));
	const sheet = within(screen.getByRole("dialog", { name: "Due date" }));
	expect(sheet.getByRole("button", { name: "Next month" })).toBeDefined();
	fireEvent.click(sheet.getByRole("button", { name: /^Repeat/ }));
	expect(screen.getByRole("heading", { name: "Repeat" })).toBeDefined();

	cleanup();
	const second = renderHost(390);
	await panel();
	expect(second.bridge.labels).not.toHaveBeenCalled();
	fireEvent.click(button("Priority Priority 1"));
	expect(
		screen.getByRole("heading", { name: "Priority and labels" }),
	).toBeDefined();
	await waitFor(() => expect(second.bridge.labels).toHaveBeenCalled());
});

test("REQ-002 AC-10 the edit panel's Done sends one PATCH of the changed keys", async () => {
	const { bridge } = renderHost(1440);
	await panel();

	fireEvent.click(button("Priority Priority 1"));
	fireEvent.click(screen.getByRole("radio", { name: "P2" }));
	fireEvent.click(button("Done"));

	await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
	expect(bridge.update).toHaveBeenCalledWith(
		payRentDetail.id,
		{ priority: 2 },
		DETAIL_TODAY,
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "SUBTASKS · 1 OF 3" }),
		).toBeDefined(),
	);
	expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
});

test("REQ-002 AC-11 at 390 Repeat on an undated task saves the picked date with the rule", async () => {
	const undated: TaskDetailView = {
		...payRentDetail,
		dueDate: null,
		dueTime: null,
		recurrence: null,
	};
	const bridge = fakeBridge(async () => ({ ok: true, value: undated }));
	renderHost(390, { bridge });
	await panel();

	fireEvent.click(screen.getByRole("button", { name: /^Due/ }));
	const sheet = () => within(screen.getByRole("dialog", { name: "Due date" }));
	fireEvent.click(sheet().getByRole("button", { name: "Mon 23 Nov 2026" }));
	fireEvent.click(sheet().getByRole("button", { name: /^Repeat/ }));
	fireEvent.click(screen.getByRole("radio", { name: "Every day" }));
	fireEvent.click(screen.getByRole("button", { name: "Done" }));

	await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(1));
	expect(bridge.update).toHaveBeenCalledWith(
		payRentDetail.id,
		{ dueDate: "2026-11-23", recurrence: "FREQ=DAILY" },
		DETAIL_TODAY,
	);
	expect(screen.getByRole("dialog", { name: "Due date" })).toBeDefined();

	fireEvent.click(sheet().getByRole("button", { name: "Set for Mon 23 Nov" }));
	expect(bridge.update).toHaveBeenCalledTimes(1);
});

test.each([
	["1440 (panel)", 1440],
	["900 (overlay)", 900],
])(
	"REQ-002 AC-12 Escape in the open Move picker closes the picker and keeps the detail open at %s",
	async (_name, width) => {
		stubViewport(width);
		const onClose = vi.fn();
		render(
			<TaskDetailHost
				bridge={fakeBridge(async () => ({ ok: true, value: payRentInHome }))}
				id={payRentInHome.id}
				today={() => DETAIL_TODAY}
				list={<p>List</p>}
				onClose={onClose}
				onChanged={vi.fn()}
				onUnauthorized={async () => {}}
				move={{
					list: () => galleryProjectList,
					sections: {
						sections: async () => ({
							ok: true,
							value: { sections: [], next: null },
						}),
					},
					onMove: async () => ({ ok: true, value: null }),
				}}
			/>,
		);
		await panel();

		fireEvent.click(button("Home / Bills"));
		expect(screen.getByRole("heading", { name: "Move to" })).toBeDefined();

		fireEvent.keyDown(screen.getByRole("heading", { name: "Move to" }), {
			key: "Escape",
		});

		expect(screen.queryByRole("heading", { name: "Move to" })).toBeNull();
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByRole("heading", { name: "Pay rent" })).toBeDefined();
	},
);

test("REQ-002 AC-12 a move that finishes after another task was opened does not change that task's breadcrumb", async () => {
	stubViewport(1440);
	const taskB: TaskDetailView = {
		...payRentInRepairs,
		id: "task-b",
		title: "Water plants",
	};
	const bridge = fakeBridge(async (id) => ({
		ok: true,
		value: id === taskB.id ? taskB : payRentInHome,
	}));
	let finish: (result: { ok: true; value: null }) => void = () => {};
	const pending = new Promise<{ ok: true; value: null }>((resolve) => {
		finish = resolve;
	});
	const move = {
		list: () => galleryProjectList,
		sections: {
			sections: async () => ({
				ok: true as const,
				value: { sections: [], next: null },
			}),
		},
		onMove: () => pending,
	};
	const host = (id: string) => (
		<TaskDetailHost
			bridge={bridge}
			id={id}
			today={() => DETAIL_TODAY}
			list={<p>List</p>}
			onClose={vi.fn()}
			onChanged={vi.fn()}
			onUnauthorized={async () => {}}
			move={move}
		/>
	);
	const { rerender } = render(host(payRentInHome.id));
	await panel();

	fireEvent.click(button("Home / Bills"));
	fireEvent.click(await screen.findByRole("button", { name: /^Inbox/ }));
	fireEvent.keyDown(screen.getByRole("heading", { name: "Move to" }), {
		key: "Escape",
	});
	rerender(host(taskB.id));
	await screen.findByRole("heading", { name: "Water plants" });
	expect(button("Home / Repairs")).toBeDefined();

	await act(async () => {
		finish({ ok: true, value: null });
		await pending;
	});

	expect(button("Home / Repairs")).toBeDefined();
	expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
});

test("REQ-002 a gone task closes the detail", async () => {
	const bridge = fakeBridge(async () => ({ ok: false, error: "not-found" }));
	const { onClose, onChanged } = renderHost(1440, { bridge });

	await waitFor(() => expect(onClose).toHaveBeenCalled());
	expect(onChanged).toHaveBeenCalled();
});

const probeMounts = { count: 0 };

// A list that counts how often it is mounted.
function Probe() {
	useEffect(() => {
		probeMounts.count += 1;
	}, []);
	return <p>List</p>;
}

test("REQ-003 the list stays mounted when the detail opens and closes", async () => {
	for (const width of [1440, 900]) {
		stubViewport(width);
		probeMounts.count = 0;
		const bridge = fakeBridge();
		const host = (id: string | null) => (
			<TaskDetailHost
				bridge={bridge}
				id={id}
				today={() => DETAIL_TODAY}
				list={<Probe />}
				onClose={() => {}}
				onChanged={() => {}}
				onUnauthorized={async () => {}}
			/>
		);
		const { rerender, unmount } = render(host(null));
		expect(probeMounts.count).toBe(1);

		rerender(host(payRentDetail.id));
		await panel();
		expect(probeMounts.count).toBe(1);

		rerender(host(null));
		expect(screen.queryByRole("heading", { name: "Pay rent" })).toBeNull();
		expect(probeMounts.count).toBe(1);
		unmount();
	}
});

test("id null renders only the list", () => {
	const { bridge } = renderHost(1440, { id: null });

	expect(screen.getByText("List")).toBeDefined();
	expect(screen.queryByRole("complementary")).toBeNull();
	expect(bridge.get).not.toHaveBeenCalled();
	expect(bridge.labels).not.toHaveBeenCalled();
});

test("the overlay closes on Escape unless the event was handled", () => {
	const onClose = vi.fn();
	render(
		<DetailOverlay onClose={onClose}>
			<input
				aria-label="Field"
				onKeyDown={(event) => {
					if (event.key === "Escape") event.preventDefault();
				}}
			/>
			<button type="button">Plain</button>
		</DetailOverlay>,
	);

	fireEvent.keyDown(screen.getByRole("textbox", { name: "Field" }), {
		key: "Escape",
	});
	expect(onClose).not.toHaveBeenCalled();

	fireEvent.keyDown(screen.getByRole("button", { name: "Plain" }), {
		key: "Escape",
	});
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("REQ-002 after a failed title save, Enter on the same title sends the PATCH again", async () => {
	const bridge = fakeBridge();
	bridge.update.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	renderHost(1440, { bridge });
	await panel();

	fireEvent.click(button("Pay rent"));
	fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
		target: { value: "Pay the rent" },
	});
	fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), {
		key: "Enter",
	});
	await screen.findByText("Couldn't save. Check the connection and try again.");

	fireEvent.click(button("Pay the rent"));
	fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), {
		key: "Enter",
	});
	await waitFor(() => expect(bridge.update).toHaveBeenCalledTimes(2));
	expect(bridge.update).toHaveBeenLastCalledWith(
		payRentDetail.id,
		{ title: "Pay the rent" },
		DETAIL_TODAY,
	);
});
