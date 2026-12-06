import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { UpcomingView, type UpcomingViewProps } from "./UpcomingView.tsx";
import {
	type ReadyUpcoming,
	readyUpcoming,
	UPCOMING_IDS,
	weekTasks,
} from "./upcoming-fixtures.ts";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

// jsdom has no PointerEvent: a MouseEvent that carries the pointer fields the drag hook reads.
vi.hoisted(() => {
	class FakePointerEvent extends MouseEvent {
		readonly pointerType: string;
		readonly pointerId: number;
		constructor(
			type: string,
			init: MouseEventInit & { pointerType?: string; pointerId?: number } = {},
		) {
			super(type, init);
			this.pointerType = init.pointerType ?? "mouse";
			this.pointerId = init.pointerId ?? 1;
		}
	}
	Object.assign(window, { PointerEvent: FakePointerEvent });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function renderView(
	snapshot: UpcomingViewProps["snapshot"],
	props: Partial<UpcomingViewProps> = {},
) {
	const all: UpcomingViewProps = {
		snapshot,
		narrow: false,
		onToggle: vi.fn(),
		onOpen: vi.fn(),
		onPage: vi.fn(),
		onRetry: vi.fn(),
		...props,
	};
	return { ...render(<UpcomingView {...all} />), props: all };
}

function column(date: string): HTMLElement {
	const found = document.querySelector<HTMLElement>(
		`[data-part="column"][data-date="${date}"]`,
	);
	if (found === null) throw new Error(`no column for ${date}`);
	return found;
}

function ready(over: Parameters<typeof readyUpcoming>[0] = {}): ReadyUpcoming {
	return readyUpcoming(over);
}

test("REQ-004 AC-17 columns show Mon 23 Tomorrow … Sun 29 with Nothing planned on Wed 25 and Sun 29", () => {
	renderView(ready());

	const labels = [
		"Mon 23",
		"Tue 24",
		"Wed 25",
		"Thu 26",
		"Fri 27",
		"Sat 28",
		"Sun 29",
	];
	const dates = [
		"2026-11-23",
		"2026-11-24",
		"2026-11-25",
		"2026-11-26",
		"2026-11-27",
		"2026-11-28",
		"2026-11-29",
	];
	expect(
		dates.map((date) =>
			within(column(date))
				.getByRole("heading")
				.textContent?.startsWith(labels[dates.indexOf(date)] as string),
		),
	).toEqual(labels.map(() => true));
	expect(within(column("2026-11-23")).getByText("Tomorrow")).toBeTruthy();
	expect(within(column("2026-11-24")).queryByText("Tomorrow")).toBeNull();
	expect(
		within(column("2026-11-23")).getByText("Send the invoice"),
	).toBeTruthy();
	expect(within(column("2026-11-23")).getByText("Weekly report")).toBeTruthy();
	expect(
		within(column("2026-11-24")).getByText("Book the car service"),
	).toBeTruthy();
	expect(
		within(column("2026-11-25")).getByText("Nothing planned"),
	).toBeTruthy();
	expect(
		within(column("2026-11-29")).getByText("Nothing planned"),
	).toBeTruthy();
	expect(screen.getAllByText("Nothing planned")).toHaveLength(2);
});

test("REQ-004 AC-18 the header reads 23 to 29 November · 6 tasks and Previous week is disabled", () => {
	renderView(ready());

	expect(
		screen.getByRole("heading", { level: 2, name: "Upcoming" }),
	).toBeTruthy();
	expect(screen.getByText("23 to 29 November · 6 tasks")).toBeTruthy();
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Previous week" })
			.disabled,
	).toBe(true);
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Next week" })
			.disabled,
	).toBe(false);
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "This week" })
			.disabled,
	).toBe(false);
});

test("REQ-004 AC-18 the paging buttons call onPage with previous, this and next", () => {
	// The second page (30 November to 6 December) has a previous week, so all three buttons work.
	const { props } = renderView(
		ready({ today: "2026-11-22", monday: "2026-11-30", tasks: {} }),
	);

	fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
	fireEvent.click(screen.getByRole("button", { name: "This week" }));
	fireEvent.click(screen.getByRole("button", { name: "Next week" }));

	expect(vi.mocked(props.onPage).mock.calls).toEqual([
		["previous"],
		["this"],
		["next"],
	]);
});

test("REQ-004 AC-18 dimmed days show no tasks, no Nothing planned and no Add task", () => {
	// Wednesday 25 November: Mon 23 to Wed 25 are before tomorrow.
	const onAddToDay = vi.fn();
	renderView(ready({ today: "2026-11-25", monday: "2026-11-23" }), {
		onAddToDay,
	});

	for (const date of ["2026-11-23", "2026-11-24", "2026-11-25"]) {
		const dimmed = within(column(date));
		expect(dimmed.getByRole("heading")).toBeTruthy();
		expect(dimmed.queryByRole("checkbox")).toBeNull();
		expect(dimmed.queryByText("Nothing planned")).toBeNull();
		expect(dimmed.queryByRole("button", { name: "Add task" })).toBeNull();
	}
	expect(screen.queryByText("Send the invoice")).toBeNull();
	// Thu 26 to Sun 29 are open and each has its Add task.
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(4);
	fireEvent.click(
		within(column("2026-11-26")).getByRole("button", { name: "Add task" }),
	);
	expect(onAddToDay).toHaveBeenCalledExactlyOnceWith("2026-11-26");
});

test("REQ-004 a checked card is struck through and its checkbox is checked", () => {
	const { props } = renderView(ready({ checked: [UPCOMING_IDS.invoice] }));

	const done = screen.getByRole<HTMLInputElement>("checkbox", {
		name: "Send the invoice",
	});
	expect(done.checked).toBe(true);
	expect(screen.getByText("Send the invoice").style.textDecoration).toBe(
		"line-through",
	);
	const open = screen.getByRole<HTMLInputElement>("checkbox", {
		name: "Buy a gift",
	});
	expect(open.checked).toBe(false);
	expect(screen.getByText("Buy a gift").style.textDecoration).not.toBe(
		"line-through",
	);

	fireEvent.click(open);
	expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(
		UPCOMING_IDS.gift,
		true,
	);
	fireEvent.click(screen.getByRole("button", { name: "Buy a gift" }));
	expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(UPCOMING_IDS.gift);
});

test("REQ-004 the toggle failure shows Something went wrong. Try again. with Retry", () => {
	const { props } = renderView(ready({ failure: "toggle" }));

	expect(screen.getByText("Something went wrong. Try again.")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
	cleanup();

	renderView(ready());
	expect(screen.queryByText("Something went wrong. Try again.")).toBeNull();
});

test("REQ-004 AC-17 a capped day shows and 30 more", () => {
	const thursday = weekTasks["2026-11-26"] ?? [];
	renderView(
		ready({
			tasks: { ...weekTasks, "2026-11-26": thursday },
			counts: { "2026-11-26": thursday.length + 30 },
		}),
	);

	expect(within(column("2026-11-26")).getByText("and 30 more")).toBeTruthy();
	expect(within(column("2026-11-27")).queryByText(/and \d+ more/)).toBeNull();
});

test("REQ-004 AC-18 narrow: the strip and the list of open days with · Tomorrow and · Nothing planned", () => {
	renderView(ready(), { narrow: true });

	expect(
		screen.getByRole("heading", { level: 2, name: "Upcoming" }),
	).toBeTruthy();
	expect(screen.getByText("November")).toBeTruthy();
	expect(
		screen.getByRole("button", { name: "Thursday 26 November" }),
	).toBeTruthy();
	expect(
		screen.getByRole("heading", { name: "Mon 23 Nov · Tomorrow" }),
	).toBeTruthy();
	expect(screen.getByRole("heading", { name: "Tue 24 Nov" })).toBeTruthy();
	expect(
		screen.getByRole("heading", { name: "Wed 25 Nov · Nothing planned" }),
	).toBeTruthy();
	expect(
		screen.getByRole("heading", { name: "Sun 29 Nov · Nothing planned" }),
	).toBeTruthy();
	expect(
		screen.getByRole("checkbox", { name: "Call the dentist" }),
	).toBeTruthy();
	expect(document.querySelector('[data-part="column"]')).toBeNull();
});

test("REQ-004 AC-18 wide: the seven columns share one wrapping row with flex 1 1 140px", () => {
	renderView(ready());

	const columns = document.querySelectorAll<HTMLElement>(
		'[data-part="column"]',
	);
	expect(columns).toHaveLength(7);
	const row = columns[0]?.parentElement?.parentElement as HTMLElement;
	expect(row.style.display).toBe("flex");
	expect(row.style.flexWrap).toBe("wrap");
	for (const column of columns) {
		const cell = column.parentElement as HTMLElement;
		expect(cell.parentElement).toBe(row);
		expect(cell.style.flex).toBe("1 1 140px");
		expect(cell.style.minWidth).toBe("0px");
		expect(cell.style.gridColumn).toBe("");
	}
});

/** The store's snapshot while "Book the car service" is moving from Tue 24 to Thu 26. */
function movingSnapshot(): ReadyUpcoming {
	const base = ready();
	const moving = weekTasks["2026-11-24"]?.[0];
	if (moving === undefined) throw new Error("fixture lost its Tuesday task");
	return {
		...base,
		days: base.days.map((entry) => {
			if (entry.day.date === "2026-11-24") {
				return { ...entry, rows: [], count: 0 };
			}
			if (entry.day.date === "2026-11-26") {
				return {
					...entry,
					rows: [
						...entry.rows,
						{
							task: { ...moving, dueDate: "2026-11-26" },
							checked: false,
							pending: true,
						},
					],
					count: entry.count + 1,
				};
			}
			return entry;
		}),
	};
}

test("REQ-003 the moving card shows in the target column while pending", () => {
	renderView(movingSnapshot(), { onMove: vi.fn() });

	const moving = within(column("2026-11-26"))
		.getByText("Book the car service")
		.closest('[data-part="card"]');
	expect(moving?.getAttribute("aria-busy")).toBe("true");
	expect(
		within(column("2026-11-24")).queryByText("Book the car service"),
	).toBeNull();
	expect(
		within(column("2026-11-26"))
			.getByRole<HTMLInputElement>("checkbox", {
				name: "Book the car service",
			})
			.hasAttribute("disabled"),
	).toBe(true);
	const settled = within(column("2026-11-26"))
		.getByText("Call the dentist")
		.closest('[data-part="card"]');
	expect(settled).not.toBeNull();
	expect(settled?.getAttribute("aria-busy") ?? "false").toBe("false");
});

test("REQ-003 the move failure shows Couldn't move the task. Check the connection and try again.", () => {
	const { props } = renderView(ready({ failure: "move" }), {
		onMove: vi.fn(),
	});

	expect(
		screen.getByText(
			"Couldn't move the task. Check the connection and try again.",
		),
	).toBeTruthy();
	expect(screen.queryByText("Something went wrong. Try again.")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Retry" }));
	expect(props.onRetry).toHaveBeenCalledTimes(1);
});

test("REQ-003 the notice Moved to Mon 30 Nov is in a polite live region", () => {
	renderView(ready({ notice: "Moved to Mon 30 Nov" }), { onMove: vi.fn() });

	const notice = screen.getByText("Moved to Mon 30 Nov");
	expect(notice.closest("[aria-live='polite']")).not.toBeNull();
	cleanup();

	renderView(ready(), { onMove: vi.fn() });
	expect(screen.queryByText(/^Moved to /)).toBeNull();
});

test("REQ-003 the dragged card follows the pointer and lets the column below be found", async () => {
	const onMove = vi.fn();
	renderView(ready(), { onMove });
	const thursday = column("2026-11-26");
	Object.assign(document, { elementFromPoint: () => thursday });
	const card = within(column("2026-11-24"))
		.getByText("Book the car service")
		.closest<HTMLElement>('[data-part="card"]');
	if (card === null) throw new Error("no card");

	const fire = (
		type: string,
		x: number,
		y: number,
		on: Element | Document = document,
	) =>
		act(() => {
			fireEvent(
				on,
				new PointerEvent(type, {
					bubbles: true,
					clientX: x,
					clientY: y,
					pointerType: "mouse",
				} as PointerEventInit),
			);
		});
	fire("pointerdown", 100, 100, card);
	expect(card.style.transform).toBe("");
	fire("pointermove", 130, 120);
	expect(card.style.transform).toBe("translate(30px, 20px)");
	expect(card.style.pointerEvents).toBe("none");
	fire("pointermove", 200, 90);
	expect(card.style.transform).toBe("translate(100px, -10px)");
	fire("pointerup", 200, 90);
	expect(card.style.transform).toBe("");
	expect(onMove).toHaveBeenCalledOnce();
	// The click that follows a drag is swallowed until the next task of the loop.
	await new Promise((resolve) => setTimeout(resolve, 0));
});

test("the drag hint shows only when drag is on", () => {
	const hint = "Drag a task to another day to reschedule it.";
	renderView(ready(), { onMove: vi.fn() });
	expect(screen.getByText(hint)).toBeTruthy();
	cleanup();

	renderView(ready());
	expect(screen.queryByText(hint)).toBeNull();
	cleanup();

	renderView(ready(), { narrow: true, onMove: vi.fn() });
	expect(screen.queryByText(hint)).toBeNull();
});

type FakeObserver = {
	callback: IntersectionObserverCallback;
	observed: Set<Element>;
};

/** jsdom has no layout: each day header reports the top this function gives for its date. */
function stubHeaderTops(top: (date: string) => number) {
	for (const header of document.querySelectorAll<HTMLElement>(
		"h3[data-date]",
	)) {
		const date = header.getAttribute("data-date") as string;
		header.getBoundingClientRect = () => new DOMRect(0, top(date), 300, 20);
	}
}

function fakeObservers(): FakeObserver[] {
	const observers: FakeObserver[] = [];
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			readonly state: FakeObserver;
			constructor(callback: IntersectionObserverCallback) {
				this.state = { callback, observed: new Set() };
				observers.push(this.state);
			}
			observe(element: Element) {
				this.state.observed.add(element);
			}
			unobserve(element: Element) {
				this.state.observed.delete(element);
			}
			disconnect() {
				this.state.observed.clear();
			}
		},
	);
	return observers;
}

function intersect(observers: FakeObserver[], target: Element) {
	act(() => {
		for (const observer of observers) {
			observer.callback(
				[
					{
						target,
						isIntersecting: true,
						intersectionRatio: 1,
						boundingClientRect: new DOMRect(0, 0, 300, 20),
					} as unknown as IntersectionObserverEntry,
				],
				observer as unknown as IntersectionObserver,
			);
		}
	});
}

test("REQ-004 AC-18 narrow: a later header entering the band does not press its day while an earlier header is still at the top", () => {
	const observers = fakeObservers();
	renderView(ready(), { narrow: true });
	const pressed = () =>
		screen
			.getAllByRole("button", { pressed: true })
			.map((button) => button.getAttribute("aria-label"));
	const header = (name: string) => screen.getByRole("heading", { name });

	// Monday's header is above the band's top edge, Tuesday's has just entered the band below it.
	stubHeaderTops((date) =>
		date === "2026-11-23" ? -20 : date === "2026-11-24" ? 30 : 400,
	);
	intersect(observers, header("Tue 24 Nov"));
	expect(pressed()).toEqual(["Monday 23 November"]);

	// Tuesday's header reaches the top edge: now it is the day shown.
	stubHeaderTops((date) =>
		date === "2026-11-23" ? -60 : date === "2026-11-24" ? 0 : 400,
	);
	intersect(observers, header("Tue 24 Nov"));
	expect(pressed()).toEqual(["Tuesday 24 November"]);

	// Every header is below the edge: the first one is shown.
	stubHeaderTops((date) => 100 + Number(date.slice(-2)));
	intersect(observers, header("Tue 24 Nov"));
	expect(pressed()).toEqual(["Monday 23 November"]);
});

test("REQ-004 AC-18 the last week before 9999-12-31 shows seven columns, Saturday and Sunday dimmed without actions", () => {
	const onAddToDay = vi.fn();
	renderView(ready({ today: "2026-11-22", monday: "9999-12-27", tasks: {} }), {
		onAddToDay,
	});

	const columns = document.querySelectorAll<HTMLElement>(
		'[data-part="column"]',
	);
	expect(columns).toHaveLength(7);
	expect(
		Array.from(columns).map(
			(column) => within(column).getByRole("heading").textContent,
		),
	).toEqual(["Mon 27", "Tue 28", "Wed 29", "Thu 30", "Fri 31", "Sat", "Sun"]);
	for (const column of [columns[5], columns[6]] as HTMLElement[]) {
		const dimmed = within(column);
		expect(dimmed.queryByRole("checkbox")).toBeNull();
		expect(dimmed.queryByText("Nothing planned")).toBeNull();
		expect(dimmed.queryByRole("button", { name: "Add task" })).toBeNull();
	}
	expect(screen.getAllByText("Nothing planned")).toHaveLength(5);
	expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(5);
});

test("REQ-004 AC-18 narrow: tapping a day scrolls the list to it and scrolling presses the day shown", () => {
	// T13: tapping scrolls the day's header into view (Element.scrollIntoView); the web view learns
	// which header is at the top from an IntersectionObserver, which jsdom lacks and this test fakes.
	const scrollIntoView = vi.fn();
	const original = Element.prototype.scrollIntoView;
	Element.prototype.scrollIntoView = scrollIntoView;
	const observers: FakeObserver[] = [];
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			readonly state: FakeObserver;
			constructor(callback: IntersectionObserverCallback) {
				this.state = { callback, observed: new Set() };
				observers.push(this.state);
			}
			observe(element: Element) {
				this.state.observed.add(element);
			}
			unobserve(element: Element) {
				this.state.observed.delete(element);
			}
			disconnect() {
				this.state.observed.clear();
			}
		},
	);
	try {
		renderView(ready(), { narrow: true });
		const pressed = () =>
			screen
				.getAllByRole("button", { pressed: true })
				.map((button) => button.getAttribute("aria-label"));
		const header = (name: string) => screen.getByRole("heading", { name });

		expect(pressed()).toEqual(["Monday 23 November"]);

		fireEvent.click(
			screen.getByRole("button", { name: "Thursday 26 November" }),
		);

		expect(scrollIntoView).toHaveBeenCalledTimes(1);
		expect(scrollIntoView.mock.contexts[0]).toBe(header("Thu 26 Nov"));
		expect(pressed()).toEqual(["Thursday 26 November"]);

		// The list scrolls: the Friday header is now the first at the top.
		const watched = observers.flatMap((observer) => [...observer.observed]);
		expect(watched).toContain(header("Fri 27 Nov"));
		const friday = header("Fri 27 Nov");
		// Fri 27 is at the top edge of the band; the days before it have scrolled past.
		stubHeaderTops((date) =>
			date < "2026-11-27" ? -100 : date === "2026-11-27" ? 0 : 100,
		);
		act(() => {
			for (const observer of observers) {
				observer.callback(
					[
						{
							target: friday,
							isIntersecting: true,
							intersectionRatio: 1,
							boundingClientRect: new DOMRect(0, 0, 300, 20),
						} as unknown as IntersectionObserverEntry,
					],
					observer as unknown as IntersectionObserver,
				);
			}
		});

		expect(pressed()).toEqual(["Friday 27 November"]);
	} finally {
		Element.prototype.scrollIntoView = original;
	}
});
