import type {
	TaskView,
	TodayData,
	TodaySnapshot,
} from "@waw/api-contract/today";
import { useState } from "react";

export type LeavingGroup = "overdue" | "today" | "completed";

/** A row that left a shown list, with the place it had there. */
export type Leaving = {
	id: string;
	group: LeavingGroup;
	index: number;
	task: TaskView;
};

export function leavingRow(
	before: TodayData,
	after: TodayData,
	id: string,
	showCompleted: boolean,
): Leaving | null {
	const shown: LeavingGroup[] = showCompleted
		? ["overdue", "today", "completed"]
		: ["overdue", "today"];
	for (const group of shown) {
		const index = before[group].tasks.findIndex((task) => task.id === id);
		const task = before[group].tasks[index];
		if (
			task !== undefined &&
			!after[group].tasks.some((other) => other.id === id)
		) {
			return { id, group, index, task };
		}
	}
	return null;
}

/** The row to animate out; it starts only when `justMoved` changes. */
export function useLeavingRow(
	snapshot: TodaySnapshot,
	showCompleted: boolean,
	reducedMotion: boolean,
): [Leaving | null, () => void] {
	const [seen, setSeen] = useState<{
		data: TodayData | null;
		justMoved: string | null;
	}>({ data: null, justMoved: null });
	const [leaving, setLeaving] = useState<Leaving | null>(null);
	const done = () => setLeaving(null);
	if (snapshot.status !== "ready") {
		if (leaving !== null) setLeaving(null);
		return [null, done];
	}

	const { data, justMoved } = snapshot;
	// A row that is back in its list has no copy next to it.
	const dropped =
		leaving !== null &&
		(reducedMotion ||
			data[leaving.group].tasks.some((task) => task.id === leaving.id));
	// A read clears justMoved at once, so only another id ends a running copy.
	const started = justMoved !== null && justMoved !== seen.justMoved;
	// Adjusted during the render, so the copy is there in the same frame.
	if (data !== seen.data || justMoved !== seen.justMoved) {
		setSeen({ data, justMoved });
	}
	if (started) {
		setLeaving(
			seen.data !== null && !reducedMotion
				? leavingRow(seen.data, data, justMoved, showCompleted)
				: null,
		);
	} else if (dropped) {
		setLeaving(null);
	}
	return [dropped ? null : leaving, done];
}
