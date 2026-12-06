import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { ConnectResult } from "@waw/api-contract/connect";
import {
	createSearchStore,
	type SearchPort,
	type SearchSnapshot,
} from "@waw/api-contract/today";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { galleryLabels } from "../task-detail/task-detail-fixtures.ts";
import { galleryProjectList } from "../today/today-fixtures.ts";
import { SearchScreen } from "./SearchScreen.tsx";
import { SearchView, type SearchViewProps } from "./SearchView.tsx";
import {
	readySearch,
	rentDraft,
	SEARCH_TODAY,
	SEARCH_TZ,
	searchReply,
} from "./search-fixtures.ts";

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

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

function view(over: Partial<SearchViewProps> = {}) {
	const props: SearchViewProps = {
		snapshot: readySearch(),
		narrow: true,
		list: galleryProjectList,
		labels: galleryLabels,
		today: SEARCH_TODAY,
		timeZone: SEARCH_TZ,
		onText: vi.fn(),
		onCondition: vi.fn(),
		onToggle: vi.fn(),
		onOpen: vi.fn(),
		onRetry: vi.fn(),
		...over,
	};
	return { ...render(<SearchView {...props} />), props };
}

test("REQ-004 the idle line and no request", async () => {
	const port: SearchPort = {
		search: vi.fn(async (query) => ok(searchReply(query))),
	};
	const timers: { ms: number; run: () => void }[] = [];
	const store = createSearchStore(port, {
		now: () => new Date("2026-11-22T12:00:00Z"),
		timeZone: () => SEARCH_TZ,
		setTimer: (ms, run) => {
			timers.push({ ms, run });
			return () => {};
		},
	});

	await act(async () => {
		render(
			<SearchScreen
				store={store}
				narrow
				list={galleryProjectList}
				labels={galleryLabels}
				today={() => SEARCH_TODAY}
				timeZone={SEARCH_TZ}
				onUnauthorized={async () => {}}
				onReset={vi.fn()}
			/>,
		);
	});

	// Past the 250 ms debounce, and every short store timer fired: still idle.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 300));
		for (const timer of timers.filter(({ ms }) => ms <= 250)) timer.run();
	});

	expect(
		screen.getByText("Type to search your tasks, or pick a condition."),
	).toBeTruthy();
	expect(screen.getByRole("searchbox", { name: "Search tasks" })).toBeTruthy();
	expect(port.search).not.toHaveBeenCalled();
	store.dispose();
});

test("REQ-004 AC-19 groups 2 open tasks and Completed with Done on 1 Oct · Home at 390", () => {
	view();

	expect(
		screen.getByRole("heading", { level: 2, name: "2 open tasks" }),
	).toBeTruthy();
	expect(
		screen.getByRole("heading", { level: 2, name: "Completed" }),
	).toBeTruthy();
	const rent = screen.getAllByRole<HTMLInputElement>("checkbox", {
		name: "Pay rent",
	});
	expect(rent.map((box) => box.checked)).toEqual([false, true]);
	expect(
		screen.getByRole<HTMLInputElement>("checkbox", {
			name: "Renew the rental insurance",
		}).checked,
	).toBe(false);
	expect(screen.getAllByText(/Done on 1 Oct · Home/)).toHaveLength(1);
});

test("REQ-004 AC-19 a checkbox press and the typed text reach the callbacks", () => {
	const { props } = view();

	fireEvent.click(
		screen.getByRole("checkbox", { name: "Renew the rental insurance" }),
	);
	expect(props.onToggle).toHaveBeenCalledWith(
		"00000000-0000-4000-8000-0000000000b2",
		true,
	);

	fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks" }), {
		target: { value: "rental" },
	});
	expect(props.onText).toHaveBeenCalledWith("rental");
});

test("REQ-004 and N more", () => {
	view({ snapshot: readySearch({ openCount: 501 }) });

	expect(screen.getByText("and 499 more")).toBeTruthy();
});

test("REQ-004 No tasks match. keeps the Save as filter card", () => {
	const onSaveAsFilter = vi.fn();
	view({
		snapshot: readySearch({
			open: [],
			openCount: 0,
			completed: [],
			completedCount: 0,
		}),
		onSaveAsFilter,
	});

	expect(screen.getByText("No tasks match.")).toBeTruthy();
	expect(
		screen.getByText(
			"Search often for the same thing? Save it as a filter and it shows up in Browse.",
		),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Save as filter" }));
	expect(onSaveAsFilter).toHaveBeenCalledTimes(1);
});

test("REQ-004 a set chip reads Project: Home", () => {
	view();

	const chips = ["Project: Home", "Priority", "Label", "Date"].map((name) =>
		screen.getByRole("button", { name }),
	);
	for (let index = 1; index < chips.length; index += 1) {
		const before = chips[index - 1] as HTMLElement;
		const after = chips[index] as HTMLElement;
		expect(
			before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
		).not.toBe(0);
	}
	expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe(
		rentDraft.text,
	);
});

test("REQ-004 the toggle failure banner", () => {
	const { props } = view({ snapshot: readySearch({ failure: "toggle" }) });

	expect(screen.getByText("Something went wrong. Try again.")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-004 Loading… then aria-busy on later loads", () => {
	const first: SearchSnapshot = {
		status: "loading",
		draft: rentDraft,
		previous: null,
	};
	const { rerender, props, container } = view({ snapshot: first });
	expect(screen.getByText("Loading…")).toBeTruthy();
	expect(screen.queryByRole("checkbox")).toBeNull();

	const ready = readySearch();
	if (ready.status !== "ready") throw new Error("not ready");
	const { status: _status, draft: _draft, ...previous } = ready;
	rerender(
		<SearchView
			{...props}
			snapshot={{ status: "loading", draft: rentDraft, previous }}
		/>,
	);

	expect(screen.queryByText("Loading…")).toBeNull();
	const region = container.querySelector('[aria-busy="true"]');
	expect(region).not.toBeNull();
	expect(
		within(region as HTMLElement).getByRole("heading", {
			name: "2 open tasks",
		}),
	).toBeTruthy();
	expect(
		within(region as HTMLElement).getAllByRole("checkbox", {
			name: "Pay rent",
		}),
	).toHaveLength(2);

	rerender(<SearchView {...props} snapshot={readySearch()} />);
	expect(container.querySelector('[aria-busy="true"]')).toBeNull();
});

test("REQ-004 a read error shows The server did not answer. Try again. with Retry", () => {
	const { props } = view({
		snapshot: { status: "error", draft: rentDraft, error: "unreachable" },
	});

	expect(
		screen.getByText("The server did not answer. Try again."),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});
