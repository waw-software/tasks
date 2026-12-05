import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	dueDayLabel,
	type ProjectGroup,
	type ProjectTasksView,
	projectGroups,
	type TaskView,
} from "@waw/api-contract/today";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import type { MoveChoice } from "./MovePicker.tsx";

export const SECTION_NAME_TAKEN_TEXT = "A section with this name exists";
export const SECTION_LIMIT_TEXT = "A project can have at most 200 sections.";

export function sectionErrorText(error: ConnectError): string {
	switch (error) {
		case "name-taken":
			return SECTION_NAME_TAKEN_TEXT;
		case "limit-reached":
			return SECTION_LIMIT_TEXT;
		default:
			return SAVE_ERROR_TEXT;
	}
}

export function listScheduleText(task: TaskView, today: string): string {
	if (task.dueDate === null) return "No date";
	return task.dueTime
		? `${dueDayLabel(task.dueDate, today)} ${task.dueTime}`
		: dueDayLabel(task.dueDate, today);
}

/** The server's count of what deleting the section removes: its live top-level tasks, open and completed. */
export function sectionDeleteCount(
	view: ProjectTasksView,
	sectionId: string,
): number {
	return view.sections.find((section) => section.id === sectionId)?.tasks ?? 0;
}

export type ProjectViewState =
	| { status: "loading" }
	| { status: "ready"; view: ProjectTasksView; groups: ProjectGroup[] }
	| { status: "gone" }
	| { status: "error" };

export type UseProjectViewOptions = {
	id: string;
	projects: ProjectsBridge;
	tasks: TasksBridge;
	today(): string;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
};

export type UseProjectView = {
	state: ProjectViewState;
	reload(): void;
	toggle(id: string, completed: boolean): Promise<string | null>;
	addSection(name: string): Promise<string | null>;
	renameSection(id: string, name: string): Promise<string | null>;
	deleteSection(id: string): Promise<string | null>;
	unarchive(): Promise<string | null>;
	move(taskId: string, choice: MoveChoice): Promise<ConnectResult<unknown>>;
};

export function useProjectView(o: UseProjectViewOptions): UseProjectView {
	const latest = useRef(o);
	latest.current = o;
	const generation = useRef(0);
	const [state, setState] = useState<ProjectViewState>({ status: "loading" });
	const id = o.id;

	const load = useCallback(async (projectId: string) => {
		const mine = ++generation.current;
		const result = await latest.current.projects.tasks(projectId);
		if (mine !== generation.current) return;
		if (result.ok) {
			setState({
				status: "ready",
				view: result.value,
				groups: projectGroups(result.value),
			});
			return;
		}
		if (result.error === "not-found") {
			setState({ status: "gone" });
			return;
		}
		if (result.error === "unauthorized") {
			void latest.current.onUnauthorized();
		} else {
			latest.current.onChanged();
		}
		setState((current) =>
			current.status === "ready" ? current : { status: "error" },
		);
	}, []);

	useEffect(() => {
		setState({ status: "loading" });
		void load(id);
		return () => {
			generation.current += 1;
		};
	}, [id, load]);

	const reload = useCallback(() => {
		void load(latest.current.id);
	}, [load]);

	const write = useCallback(
		async <T>(
			call: () => Promise<ConnectResult<T>>,
			textFor: (error: ConnectError) => string,
		): Promise<string | null> => {
			const result = await call();
			reload();
			latest.current.onChanged();
			if (result.ok) return null;
			if (result.error === "unauthorized") void latest.current.onUnauthorized();
			return textFor(result.error);
		},
		[reload],
	);

	const toggle = useCallback(
		(taskId: string, completed: boolean) =>
			write(
				() =>
					latest.current.tasks.setCompleted(
						taskId,
						completed,
						latest.current.today(),
					),
				() => SAVE_ERROR_TEXT,
			),
		[write],
	);

	const addSection = useCallback(
		(name: string) =>
			write(
				() => latest.current.projects.createSection(latest.current.id, name),
				sectionErrorText,
			),
		[write],
	);

	const renameSection = useCallback(
		(sectionId: string, name: string) =>
			write(
				() => latest.current.projects.renameSection(sectionId, name),
				sectionErrorText,
			),
		[write],
	);

	const deleteSection = useCallback(
		(sectionId: string) =>
			write(
				() => latest.current.projects.removeSection(sectionId),
				() => SAVE_ERROR_TEXT,
			),
		[write],
	);

	const unarchive = useCallback(
		() =>
			write(
				() =>
					latest.current.projects.update(latest.current.id, {
						archived: false,
					}),
				() => SAVE_ERROR_TEXT,
			),
		[write],
	);

	const move = useCallback(
		async (taskId: string, choice: MoveChoice) => {
			const result = await latest.current.projects.move(
				taskId,
				{ projectId: choice.projectId, sectionId: choice.sectionId },
				latest.current.today(),
			);
			reload();
			latest.current.onChanged();
			return result;
		},
		[reload],
	);

	return {
		state,
		reload,
		toggle,
		addSection,
		renameSection,
		deleteSection,
		unarchive,
		move,
	};
}
