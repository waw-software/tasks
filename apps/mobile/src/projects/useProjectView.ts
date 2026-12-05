import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { ProjectTasksView, TaskView } from "@waw/api-contract/today";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail";

export const SECTION_NAME_TAKEN_TEXT = "A section with this name exists";
export const SECTION_LIMIT_TEXT = "A project can have at most 200 sections.";

export type ProjectLoad =
	| { status: "loading" }
	| { status: "error"; error: ConnectError }
	| { status: "gone" }
	| { status: "ready"; view: ProjectTasksView };

export type UseProjectViewOptions = {
	id: string;
	projects: ProjectsBridge;
	tasks: TasksBridge;
	changes: number;
	today(): string;
	onChanged(): void;
	onLoadFailed(error: ConnectError): void;
	onUnauthorized(): Promise<void>;
};

export type ProjectViewState = {
	load: ProjectLoad;
	reload(): void;
	pending: ReadonlySet<string>;
	completeFailed: boolean;
	setCompleted(id: string, completed: boolean): void;
	addSection(name: string): Promise<string | null>;
	renameSection(id: string, name: string): Promise<string | null>;
	removeSection(id: string): Promise<string | null>;
	unarchive(): Promise<string | null>;
};

export function useProjectView(o: UseProjectViewOptions): ProjectViewState {
	const [load, setLoad] = useState<ProjectLoad>({ status: "loading" });
	const [completeFailed, setCompleteFailed] = useState(false);
	const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
	const request = useRef(0);
	const readyId = useRef<string | null>(null);
	const latest = useRef(o);
	latest.current = o;

	const reload = useCallback(async () => {
		const mine = ++request.current;
		const id = latest.current.id;
		let result: ConnectResult<ProjectTasksView>;
		try {
			result = await latest.current.projects.tasks(id);
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		if (mine !== request.current) return;
		if (result.ok) {
			readyId.current = id;
			setLoad({ status: "ready", view: result.value });
			return;
		}
		if (result.error === "not-found") {
			readyId.current = null;
			setLoad({ status: "gone" });
			return;
		}
		// A loaded project stays on screen: a failed re-read must not close an open field.
		if (readyId.current !== id) {
			setLoad({ status: "error", error: result.error });
		}
		if (result.error === "unauthorized") {
			await latest.current.onUnauthorized();
		} else {
			latest.current.onLoadFailed(result.error);
		}
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `id` and `changes` re-read the project.
	useEffect(() => {
		void reload();
		return () => {
			request.current += 1;
		};
	}, [reload, o.id, o.changes]);

	async function write<T>(
		call: () => Promise<ConnectResult<T>>,
	): Promise<string | null> {
		let result: ConnectResult<T>;
		try {
			result = await call();
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		let text: string | null = null;
		if (!result.ok) {
			if (result.error === "name-taken") text = SECTION_NAME_TAKEN_TEXT;
			else if (result.error === "limit-reached") text = SECTION_LIMIT_TEXT;
			else text = SAVE_ERROR_TEXT;
			if (result.error === "unauthorized") {
				await latest.current.onUnauthorized();
			}
		}
		latest.current.onChanged();
		return text;
	}

	async function setCompleted(id: string, completed: boolean) {
		setPending((set) => new Set(set).add(id));
		let result: ConnectResult<TaskView>;
		try {
			result = await latest.current.tasks.setCompleted(
				id,
				completed,
				latest.current.today(),
			);
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		setPending((set) => {
			const next = new Set(set);
			next.delete(id);
			return next;
		});
		setCompleteFailed(!result.ok);
		if (!result.ok && result.error === "unauthorized") {
			await latest.current.onUnauthorized();
		}
		latest.current.onChanged();
	}

	return {
		load,
		reload: () => {
			setCompleteFailed(false);
			void reload();
		},
		pending,
		completeFailed,
		setCompleted: (id, completed) => void setCompleted(id, completed),
		addSection: (name) =>
			write(() =>
				latest.current.projects.createSection(latest.current.id, name),
			),
		renameSection: (id, name) =>
			write(() => latest.current.projects.renameSection(id, name)),
		removeSection: (id) =>
			write(() => latest.current.projects.removeSection(id)),
		unarchive: () =>
			write(() =>
				latest.current.projects.update(latest.current.id, { archived: false }),
			),
	};
}
