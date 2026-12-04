import type {
	ConnectError,
	ConnectResult,
	TaskDetailBridge,
} from "@waw/api-contract/connect";
import type {
	LabelCountView,
	LabelView,
	TaskDetailView,
	TaskPatch,
	TaskView,
} from "@waw/api-contract/today";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const SAVE_ERROR_TEXT =
	"Couldn't save. Check the connection and try again.";

export type TaskDetailStatus = "loading" | "ready" | "error" | "gone";

export type UseTaskDetailOptions = {
	bridge: TaskDetailBridge | null;
	id: string | null;
	today(): string;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
};

export type TaskDetailState = {
	detail: TaskDetailView | null;
	status: TaskDetailStatus;
	error?: string;
	next: TaskView | null;
	pending: boolean;
	saveTitle(title: string): void;
	saveDescription(description: string | null): void;
	savePatch(patch: TaskPatch): void;
	toggleCompleted(completed: boolean): void;
	addSubtask(title: string): void;
	toggleSubtask(id: string, completed: boolean): void;
	renameSubtask(id: string, title: string): void;
	deleteSubtask(id: string): void;
	deleteTask(): Promise<boolean>;
	labels: LabelCountView[];
	loadLabels(): void;
	createLabel(name: string): Promise<LabelView | null>;
	unsaved: TaskDetailUnsaved;
};

type Step = (gen: number) => Promise<void>;
// The fields shown at once, before the save is answered.
type Edit = { title?: string; description?: string | null };

// Fields whose last save failed and whose shown value no later save replaced.
export type TaskDetailUnsaved = { title: boolean; description: boolean };
const SAVED: TaskDetailUnsaved = { title: false, description: false };

// The queued edits laid over a reply, the later one winning.
function mergeEdits(edits: { patch: Edit }[]): Edit {
	const merged: Edit = {};
	for (const e of edits) Object.assign(merged, e.patch);
	return merged;
}

export function useTaskDetail(o: UseTaskDetailOptions): TaskDetailState {
	const { bridge, id } = o;
	const [detail, setDetail] = useState<TaskDetailView | null>(null);
	const [status, setStatus] = useState<TaskDetailStatus>("loading");
	const [error, setError] = useState<string | undefined>(undefined);
	const [next, setNext] = useState<TaskView | null>(null);
	const [pending, setPending] = useState(false);
	const [labels, setLabels] = useState<LabelCountView[]>([]);
	const [unsaved, setUnsaved] = useState<TaskDetailUnsaved>(SAVED);

	const latest = useRef(o);
	latest.current = o;
	const generation = useRef(0);
	const chain = useRef<Promise<void>>(Promise.resolve());
	const queued = useRef(0);

	const seqs = useRef(0);
	// Optimistic edits of saves still queued or in flight.
	const optimistic = useRef<{ seq: number; patch: Edit }[]>([]);

	// A failed call. `gen` is the generation the call was made in: only the
	// open task's panel state changes for it; Today is told about a 404 always.
	const fail = useCallback(
		(failure: ConnectError, load: boolean, gen: number): void => {
			if (failure === "unauthorized") {
				void latest.current.onUnauthorized();
			} else if (failure === "not-found") {
				if (generation.current === gen) setStatus("gone");
				latest.current.onChanged();
			} else if (generation.current === gen) {
				setError(SAVE_ERROR_TEXT);
				if (load) setStatus("error");
			}
		},
		[],
	);

	useEffect(() => {
		generation.current += 1;
		const gen = generation.current;
		optimistic.current = [];
		setUnsaved(SAVED);
		setDetail(null);
		setNext(null);
		setError(undefined);
		setStatus("loading");
		if (bridge === null || id === null) {
			return () => {
				generation.current += 1;
			};
		}
		void bridge.get(id, latest.current.today()).then((result) => {
			if (generation.current !== gen) return;
			if (result.ok) {
				setDetail(result.value);
				setStatus("ready");
			} else {
				fail(result.error, true, gen);
			}
		});
		return () => {
			generation.current += 1;
		};
	}, [bridge, id, fail]);

	// Writes run one after another, also after the detail was closed; `gen` tells a step
	// whether its task is still the open one.
	const enqueue = useCallback((step: Step): void => {
		const gen = generation.current;
		queued.current += 1;
		setPending(true);
		chain.current = chain.current
			.then(() => step(gen))
			.catch(() => {})
			.then(() => {
				queued.current -= 1;
				if (queued.current === 0) setPending(false);
			});
	}, []);

	// A write went through: Today is told always, the panel only when its task is open.
	const succeeded = useCallback((gen: number): void => {
		if (generation.current === gen) setError(undefined);
		latest.current.onChanged();
	}, []);

	const current = useCallback((gen: number): boolean => {
		return generation.current === gen;
	}, []);

	const pendingEdit = useCallback((field: "title" | "description"): boolean => {
		return optimistic.current.some((e) => field in e.patch);
	}, []);

	// A save went through or a reply replaced the shown values: a field with no edit
	// still queued is no longer unsaved.
	const confirmed = useCallback((): void => {
		setUnsaved((u) => {
			const title = u.title && pendingEdit("title");
			const description = u.description && pendingEdit("description");
			return u.title === title && u.description === description
				? u
				: { title, description };
		});
	}, [pendingEdit]);

	const patchTask = useCallback(
		(taskPatch: TaskPatch, edit?: Edit): void => {
			seqs.current += 1;
			const seq = seqs.current;
			if (edit !== undefined) optimistic.current.push({ seq, patch: edit });
			enqueue(async (gen) => {
				if (bridge === null || id === null) return;
				const result = await bridge.update(
					id,
					taskPatch,
					latest.current.today(),
				);
				// A failed save keeps its own edited value; a reply is laid under the later edits.
				const later = optimistic.current.filter((e) => e.seq > seq);
				optimistic.current = optimistic.current.filter((e) => e.seq !== seq);
				if (result.ok) {
					if (current(gen)) {
						setDetail({ ...result.value, ...mergeEdits(later) });
						confirmed();
					}
					succeeded(gen);
				} else {
					if (current(gen) && edit !== undefined) {
						setUnsaved((u) => {
							const title =
								u.title || ("title" in edit && !pendingEdit("title"));
							const description =
								u.description ||
								("description" in edit && !pendingEdit("description"));
							return title === u.title && description === u.description
								? u
								: { title, description };
						});
					}
					fail(result.error, false, gen);
				}
			});
		},
		[bridge, id, enqueue, fail, succeeded, current, confirmed, pendingEdit],
	);

	const saveTitle = useCallback(
		(title: string): void => {
			setDetail((d) => (d === null ? d : { ...d, title }));
			// A new edit is shown: its own reply sets or keeps the mark.
			setUnsaved((u) => (u.title ? { ...u, title: false } : u));
			patchTask({ title }, { title });
		},
		[patchTask],
	);

	const saveDescription = useCallback(
		(description: string | null): void => {
			setDetail((d) => (d === null ? d : { ...d, description }));
			setUnsaved((u) => (u.description ? { ...u, description: false } : u));
			patchTask({ description }, { description });
		},
		[patchTask],
	);

	const savePatch = useCallback(
		(taskPatch: TaskPatch): void => patchTask(taskPatch),
		[patchTask],
	);

	const toggleCompleted = useCallback(
		(completed: boolean): void => {
			enqueue(async (gen) => {
				if (bridge === null || id === null) return;
				const result = await bridge.complete(
					id,
					completed,
					latest.current.today(),
				);
				if (result.ok) {
					if (current(gen)) {
						const merged = mergeEdits(optimistic.current);
						setDetail((d) =>
							d === null ? d : { ...d, ...result.value.task, ...merged },
						);
						setNext(completed ? result.value.next : null);
						confirmed();
					}
					succeeded(gen);
				} else {
					fail(result.error, false, gen);
				}
			});
		},
		[bridge, id, enqueue, fail, succeeded, current, confirmed],
	);

	// A subtask write: after an ok reply the parent is fetched again.
	const writeSubtask = useCallback(
		(
			call: (
				b: TaskDetailBridge,
				today: string,
			) => Promise<ConnectResult<unknown>>,
		) => {
			enqueue(async (gen) => {
				if (bridge === null || id === null) return;
				const result = await call(bridge, latest.current.today());
				if (!result.ok) {
					fail(result.error, false, gen);
					return;
				}
				succeeded(gen);
				if (!current(gen)) return;
				const parent = await bridge.get(id, latest.current.today());
				if (!current(gen)) return;
				if (parent.ok) {
					setDetail({ ...parent.value, ...mergeEdits(optimistic.current) });
					confirmed();
				} else {
					fail(parent.error, false, gen);
				}
			});
		},
		[bridge, id, enqueue, fail, succeeded, current, confirmed],
	);

	const addSubtask = useCallback(
		(title: string): void => {
			writeSubtask((b) => b.addSubtask(id ?? "", title));
		},
		[writeSubtask, id],
	);

	const toggleSubtask = useCallback(
		(subId: string, completed: boolean): void => {
			writeSubtask((b, today) => b.complete(subId, completed, today));
		},
		[writeSubtask],
	);

	const renameSubtask = useCallback(
		(subId: string, title: string): void => {
			writeSubtask((b, today) => b.update(subId, { title }, today));
		},
		[writeSubtask],
	);

	const deleteSubtask = useCallback(
		(subId: string): void => {
			writeSubtask((b) => b.remove(subId));
		},
		[writeSubtask],
	);

	const deleteTask = useCallback((): Promise<boolean> => {
		return new Promise<boolean>((resolve) => {
			if (bridge === null || id === null) {
				resolve(false);
				return;
			}
			enqueue(async (gen) => {
				const result = await bridge.remove(id);
				if (result.ok) {
					latest.current.onChanged();
					resolve(true);
				} else {
					fail(result.error, false, gen);
					resolve(false);
				}
			});
		});
	}, [bridge, id, enqueue, fail]);

	const loadLabels = useCallback((): void => {
		if (bridge === null) return;
		const gen = generation.current;
		void bridge.labels().then((result) => {
			if (current(gen) && result.ok) setLabels(result.value);
		});
	}, [bridge, current]);

	const createLabel = useCallback(
		async (name: string): Promise<LabelView | null> => {
			if (bridge === null) return null;
			const gen = generation.current;
			const result = await bridge.createLabel(name);
			if (!result.ok) {
				fail(result.error, false, gen);
				return null;
			}
			const label = result.value;
			setLabels((list) =>
				list.some((l) => l.id === label.id)
					? list
					: [...list, { ...label, openTasks: 0 }],
			);
			return label;
		},
		[bridge, fail],
	);

	return useMemo(
		() => ({
			detail,
			status,
			...(error === undefined ? {} : { error }),
			next,
			pending,
			saveTitle,
			saveDescription,
			savePatch,
			toggleCompleted,
			addSubtask,
			toggleSubtask,
			renameSubtask,
			deleteSubtask,
			deleteTask,
			labels,
			loadLabels,
			createLabel,
			unsaved,
		}),
		[
			detail,
			status,
			error,
			next,
			pending,
			saveTitle,
			saveDescription,
			savePatch,
			toggleCompleted,
			addSubtask,
			toggleSubtask,
			renameSubtask,
			deleteSubtask,
			deleteTask,
			labels,
			loadLabels,
			createLabel,
			unsaved,
		],
	);
}
