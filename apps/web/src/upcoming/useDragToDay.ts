import { useCallback, useEffect, useRef, useState } from "react";

/** A pointer that moves less than this many pixels is a click. */
export const DRAG_THRESHOLD = 6;

export type DragHandlers = {
	onPointerDown(e: React.PointerEvent, id: string, from: string): void;
	dragging: string | null;
	over: string | null;
	/** How far the pointer has moved since the press, while a drag runs. */
	offset: { x: number; y: number } | null;
};

type Options = {
	enabled: boolean;
	canDrop(date: string): boolean;
	onDrop(id: string, date: string): void;
};

type Session = {
	target: Element;
	pointerId: number;
	x: number;
	y: number;
	started: boolean;
	end(): void;
};

/** Drag a card to a day: mouse and pen only, from 6 px of movement, Escape or a cancel ends it. */
export function useDragToDay(options: Options): DragHandlers {
	const [dragging, setDragging] = useState<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);
	const latest = useRef(options);
	latest.current = options;
	const session = useRef<Session | null>(null);

	const stop = useCallback(() => {
		session.current?.end();
		session.current = null;
		setDragging(null);
		setOver(null);
		setOffset(null);
	}, []);

	useEffect(() => stop, [stop]);
	useEffect(() => {
		if (!options.enabled) stop();
	}, [options.enabled, stop]);

	const onPointerDown = useCallback(
		(e: React.PointerEvent, id: string, from: string) => {
			if (!latest.current.enabled) return;
			if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
			if (e.button !== 0) return;
			// The checkbox is a control of its own, never a handle.
			if ((e.target as Element).closest("input") !== null) return;
			stop();

			const dayAt = (x: number, y: number): string | null => {
				const date = document
					.elementFromPoint(x, y)
					?.closest("[data-day]")
					?.getAttribute("data-day");
				if (date === undefined || date === null || date === from) return null;
				return latest.current.canDrop(date) ? date : null;
			};
			const onMove = (event: PointerEvent) => {
				const current = session.current;
				if (current === null || event.pointerId !== current.pointerId) return;
				if (!current.started) {
					if (
						Math.hypot(event.clientX - current.x, event.clientY - current.y) <
						DRAG_THRESHOLD
					) {
						return;
					}
					current.started = true;
					// Capture only now: a capture at pointerdown retargets the click of the card's
					// own button and checkbox to the card.
					try {
						current.target.setPointerCapture?.(current.pointerId);
					} catch {
						// A pointer that is already gone cannot be captured; the document listeners still work.
					}
					setDragging(id);
				}
				setOffset({
					x: event.clientX - current.x,
					y: event.clientY - current.y,
				});
				setOver(dayAt(event.clientX, event.clientY));
			};
			const onUp = (event: PointerEvent) => {
				const current = session.current;
				if (current === null || event.pointerId !== current.pointerId) return;
				const date = current.started
					? dayAt(event.clientX, event.clientY)
					: null;
				const started = current.started;
				stop();
				if (started) {
					// The click that follows a drag must not open the card.
					const swallow = (click: Event) => click.stopPropagation();
					document.addEventListener("click", swallow, { capture: true });
					setTimeout(
						() => document.removeEventListener("click", swallow, true),
						0,
					);
				}
				if (date !== null) latest.current.onDrop(id, date);
			};
			const onKey = (event: KeyboardEvent) => {
				if (event.key === "Escape") stop();
			};
			document.addEventListener("pointermove", onMove);
			document.addEventListener("pointerup", onUp);
			const onCancel = (event: PointerEvent) => {
				if (event.pointerId === session.current?.pointerId) stop();
			};
			document.addEventListener("pointercancel", onCancel);
			document.addEventListener("keydown", onKey);

			const target = e.currentTarget as Element;
			session.current = {
				target,
				pointerId: e.pointerId,
				x: e.clientX,
				y: e.clientY,
				started: false,
				end: () => {
					document.removeEventListener("pointermove", onMove);
					document.removeEventListener("pointerup", onUp);
					document.removeEventListener("pointercancel", onCancel);
					document.removeEventListener("keydown", onKey);
					try {
						target.releasePointerCapture?.(e.pointerId);
					} catch {
						// Already released.
					}
				},
			};
		},
		[stop],
	);

	return { onPointerDown, dragging, over, offset };
}
