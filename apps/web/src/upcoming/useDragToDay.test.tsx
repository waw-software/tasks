import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useDragToDay } from "./useDragToDay.ts";

// jsdom has no PointerEvent: a MouseEvent that carries the pointer fields the hook reads.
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

const OWN_DAY = "2026-11-24";
const THURSDAY = "2026-11-26";

type Options = {
	enabled: boolean;
	canDrop(date: string): boolean;
	onDrop(id: string, date: string): void;
};

function Harness(options: Options): React.JSX.Element {
	const drag = useDragToDay(options);
	return (
		<div>
			<div data-day={OWN_DAY}>
				<button
					type="button"
					data-testid="card"
					onPointerDown={(event) =>
						drag.onPointerDown(event, "task-1", OWN_DAY)
					}
				>
					Book the car service
				</button>
				<input
					type="checkbox"
					aria-label="Done"
					data-testid="box"
					onPointerDown={(event) =>
						drag.onPointerDown(event, "task-1", OWN_DAY)
					}
				/>
			</div>
			<div data-day={THURSDAY} data-testid="thursday" />
			<output data-testid="offset">
				{drag.offset === null ? "-" : `${drag.offset.x},${drag.offset.y}`}
			</output>
			<output data-testid="state">{`${drag.dragging ?? "-"}|${drag.over ?? "-"}`}</output>
		</div>
	);
}

let target: Element | null = null;

beforeEach(() => {
	target = null;
	Object.assign(document, { elementFromPoint: () => target });
	Object.assign(Element.prototype, {
		setPointerCapture: () => {},
		releasePointerCapture: () => {},
		hasPointerCapture: () => true,
	});
});

afterEach(() => {
	cleanup();
});

function options(over: Partial<Options> = {}): Options {
	return {
		enabled: true,
		canDrop: (date) => date !== OWN_DAY,
		onDrop: vi.fn(),
		...over,
	};
}

function pointer(
	type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
	at: { x: number; y: number },
	over: { pointerType?: string; button?: number; pointerId?: number } = {},
	on: Element | Document = document,
) {
	act(() => {
		fireEvent(
			on,
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				clientX: at.x,
				clientY: at.y,
				button: over.button ?? 0,
				pointerId: over.pointerId ?? 1,
				...(over.pointerType !== undefined
					? { pointerType: over.pointerType }
					: { pointerType: "mouse" }),
			} as PointerEventInit),
		);
	});
}

function press(pointerType = "mouse") {
	pointer(
		"pointerdown",
		{ x: 100, y: 100 },
		{ pointerType },
		screen.getByTestId("card"),
	);
}

const state = () => screen.getByTestId("state").textContent;

test("REQ-003 a 4 px move is a click, a 10 px move starts a drag", () => {
	const o = options();
	render(<Harness {...o} />);

	press();
	pointer("pointermove", { x: 104, y: 100 });
	expect(state()).toBe("-|-");
	pointer("pointerup", { x: 104, y: 100 });
	expect(o.onDrop).not.toHaveBeenCalled();

	press();
	pointer("pointermove", { x: 110, y: 100 });
	expect(state()).toBe("task-1|-");
	pointer("pointerup", { x: 110, y: 100 });
	expect(state()).toBe("-|-");
});

test("REQ-003 drop on another open day calls onDrop with its date", () => {
	const o = options();
	render(<Harness {...o} />);
	target = screen.getByTestId("thursday");

	press();
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe(`task-1|${THURSDAY}`);
	pointer("pointerup", { x: 300, y: 100 });
	expect(o.onDrop).toHaveBeenCalledExactlyOnceWith("task-1", THURSDAY);
	expect(state()).toBe("-|-");

	// The card's own day, a day canDrop refuses, and a point outside every column: no drop.
	const refused = options({ canDrop: () => false });
	cleanup();
	render(<Harness {...refused} />);
	target = screen.getByTestId("thursday");
	press();
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe("task-1|-");
	pointer("pointerup", { x: 300, y: 100 });
	expect(refused.onDrop).not.toHaveBeenCalled();

	const o3 = options();
	cleanup();
	render(<Harness {...o3} />);
	target = screen.getByTestId("card").parentElement;
	press();
	pointer("pointermove", { x: 40, y: 100 });
	pointer("pointerup", { x: 40, y: 100 });
	expect(o3.onDrop).not.toHaveBeenCalled();
	target = null;
	press();
	pointer("pointermove", { x: 900, y: 900 });
	pointer("pointerup", { x: 900, y: 900 });
	expect(o3.onDrop).not.toHaveBeenCalled();
});

test("Escape cancels without onDrop", () => {
	const o = options();
	render(<Harness {...o} />);
	target = screen.getByTestId("thursday");

	press();
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe(`task-1|${THURSDAY}`);
	act(() => {
		fireEvent.keyDown(document, { key: "Escape" });
	});
	expect(state()).toBe("-|-");
	pointer("pointerup", { x: 300, y: 100 });
	expect(o.onDrop).not.toHaveBeenCalled();

	press();
	pointer("pointermove", { x: 300, y: 100 });
	pointer("pointercancel", { x: 300, y: 100 });
	pointer("pointerup", { x: 300, y: 100 });
	expect(state()).toBe("-|-");
	expect(o.onDrop).not.toHaveBeenCalled();
});

test("touch pointers never drag", () => {
	const o = options();
	render(<Harness {...o} />);
	target = screen.getByTestId("thursday");

	press("touch");
	pointer("pointermove", { x: 300, y: 100 }, { pointerType: "touch" });
	expect(state()).toBe("-|-");
	pointer("pointerup", { x: 300, y: 100 }, { pointerType: "touch" });
	expect(o.onDrop).not.toHaveBeenCalled();

	const off = options({ enabled: false });
	cleanup();
	render(<Harness {...off} />);
	target = screen.getByTestId("thursday");
	press();
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe("-|-");
	pointer("pointerup", { x: 300, y: 100 });
	expect(off.onDrop).not.toHaveBeenCalled();
});

test("REQ-003 the pointer is captured only once the drag starts, so a click still reaches the card", () => {
	const captured = vi.fn();
	Object.assign(Element.prototype, { setPointerCapture: captured });
	render(<Harness {...options()} />);
	target = screen.getByTestId("thursday");

	press();
	pointer("pointermove", { x: 104, y: 100 });
	pointer("pointerup", { x: 104, y: 100 });
	expect(captured).not.toHaveBeenCalled();

	press();
	expect(captured).not.toHaveBeenCalled();
	pointer("pointermove", { x: 300, y: 100 });
	expect(captured).toHaveBeenCalledTimes(1);
	pointer("pointerup", { x: 300, y: 100 });
});

test("REQ-003 a press on the checkbox never starts a drag", () => {
	const o = options();
	render(<Harness {...o} />);
	target = screen.getByTestId("thursday");

	pointer(
		"pointerdown",
		{ x: 100, y: 100 },
		{ pointerType: "mouse" },
		screen.getByTestId("box"),
	);
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe("-|-");
	pointer("pointerup", { x: 300, y: 100 });
	expect(o.onDrop).not.toHaveBeenCalled();
});

test("REQ-003 the offset follows the pointer while dragging and clears at the end", () => {
	render(<Harness {...options()} />);
	target = screen.getByTestId("thursday");
	const offset = () => screen.getByTestId("offset").textContent;

	press();
	pointer("pointermove", { x: 104, y: 100 });
	expect(offset()).toBe("-");
	pointer("pointermove", { x: 130, y: 120 });
	expect(offset()).toBe("30,20");
	pointer("pointermove", { x: 300, y: 90 });
	expect(offset()).toBe("200,-10");
	pointer("pointerup", { x: 300, y: 90 });
	expect(offset()).toBe("-");
});

test("REQ-003 a second pointer neither drops nor ends the drag", () => {
	const o = options();
	render(<Harness {...o} />);
	target = screen.getByTestId("thursday");

	press();
	pointer("pointermove", { x: 300, y: 100 });
	expect(state()).toBe(`task-1|${THURSDAY}`);
	pointer("pointermove", { x: 500, y: 500 }, { pointerId: 2 });
	pointer("pointerup", { x: 300, y: 100 }, { pointerId: 2 });
	pointer("pointercancel", { x: 300, y: 100 }, { pointerId: 2 });
	expect(state()).toBe(`task-1|${THURSDAY}`);
	expect(o.onDrop).not.toHaveBeenCalled();
	pointer("pointerup", { x: 300, y: 100 });
	expect(o.onDrop).toHaveBeenCalledExactlyOnceWith("task-1", THURSDAY);
});
