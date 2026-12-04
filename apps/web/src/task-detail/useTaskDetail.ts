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
};

type Step = () => Promise<void>;

export function useTaskDetail(o: UseTaskDetailOptions): TaskDetailState {
	const { bridge, id } = o;
	const [detail, setDetail] = useState<TaskDetailView | null>(null);
	const [status, setStatus] = useState<TaskDetailStatus>("loading");
	const [error, setError] = useState<string | undefined>(undefined);
	const [next, setNext] = useState<TaskView | null>(null);
	const [pending, setPending] = useState(false);
	const [labels, setLabels] = useState<LabelCountView[]>([]);

	const latest = useRef(o);
	latest.current = o;
	const generation = useRef(0);
	const chain = useRef<Promise<void>>(Promise.resolve());
	const queued = useRef(0);

	// A failed call: the reply is not a value. `gen` guards against an older id.
	const fail = useCallback((failure: ConnectError, load: boolean): void => {
		if (failure === "unauthorized") {
			void latest.current.onUnauthorized();
		} else if (failure === "not-found") {
			setStatus("gone");
			latest.current.onChanged();
		} else {
			setError(SAVE_ERROR_TEXT);
			if (load) setStatus("error");
		}
	}, []);

	useEffect(() => {
		generation.current += 1;
		const gen = generation.current;
		chain.current = Promise.resolve();
		queued.current = 0;
		setPending(false);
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
				fail(result.error, true);
			}
		});
		return () => {
			generation.current += 1;
		};
	}, [bridge, id, fail]);

	// Writes run one after another; a step is dropped when its id is no longer current.
	const enqueue = useCallback((step: Step): void => {
		const gen = generation.current;
		queued.current += 1;
		setPending(true);
		chain.current = chain.current
			.then(() => (generation.current === gen ? step() : undefined))
			.catch(() => {})
			.then(() => {
				if (generation.current !== gen) return;
				queued.current -= 1;
				if (queued.current === 0) setPending(false);
			});
	}, []);

	const succeeded = useCallback((): void => {
		setError(undefined);
		latest.current.onChanged();
	}, []);

	const current = useCallback((gen: number): boolean => {
		return generation.current === gen;
	}, []);

	const patchTask = useCallback(
		(taskPatch: TaskPatch): void => {
			enqueue(async () => {
				const gen = generation.current;
				if (bridge === null || id === null) return;
				const result = await bridge.update(
					id,
					taskPatch,
					latest.current.today(),
				);
				if (!current(gen)) return;
				if (result.ok) {
					setDetail(result.value);
					succeeded();
				} else {
					fail(result.error, false);
				}
			});
		},
		[bridge, id, enqueue, fail, succeeded, current],
	);

	const saveTitle = useCallback(
		(title: string): void => {
			setDetail((d) => (d === null ? d : { ...d, title }));
			patchTask({ title });
		},
		[patchTask],
	);

	const saveDescription = useCallback(
		(description: string | null): void => {
			setDetail((d) => (d === null ? d : { ...d, description }));
			patchTask({ description });
		},
		[patchTask],
	);

	const savePatch = useCallback(
		(taskPatch: TaskPatch): void => patchTask(taskPatch),
		[patchTask],
	);

	const toggleCompleted = useCallback(
		(completed: boolean): void => {
			enqueue(async () => {
				const gen = generation.current;
				if (bridge === null || id === null) return;
				const result = await bridge.complete(
					id,
					completed,
					latest.current.today(),
				);
				if (!current(gen)) return;
				if (result.ok) {
					setDetail((d) => (d === null ? d : { ...d, ...result.value.task }));
					setNext(completed ? result.value.next : null);
					succeeded();
				} else {
					fail(result.error, false);
				}
			});
		},
		[bridge, id, enqueue, fail, succeeded, current],
	);

	// A subtask write: after an ok reply the parent is fetched again.
	const writeSubtask = useCallback(
		(
			call: (
				b: TaskDetailBridge,
				today: string,
			) => Promise<ConnectResult<unknown>>,
		) => {
			enqueue(async () => {
				const gen = generation.current;
				if (bridge === null || id === null) return;
				const result = await call(bridge, latest.current.today());
				if (!current(gen)) return;
				if (!result.ok) {
					fail(result.error, false);
					return;
				}
				succeeded();
				const parent = await bridge.get(id, latest.current.today());
				if (!current(gen)) return;
				if (parent.ok) setDetail(parent.value);
				else fail(parent.error, false);
			});
		},
		[bridge, id, enqueue, fail, succeeded, current],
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
			enqueue(async () => {
				const gen = generation.current;
				const result = await bridge.remove(id);
				if (!current(gen)) {
					resolve(false);
					return;
				}
				if (result.ok) {
					latest.current.onChanged();
					resolve(true);
				} else {
					fail(result.error, false);
					resolve(false);
				}
			});
		});
	}, [bridge, id, enqueue, fail, current]);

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
			const result = await bridge.createLabel(name);
			if (!result.ok) return null;
			const label = result.value;
			setLabels((list) =>
				list.some((l) => l.id === label.id)
					? list
					: [...list, { ...label, openTasks: 0 }],
			);
			return label;
		},
		[bridge],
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
		],
	);
}
