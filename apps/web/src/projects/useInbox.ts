import type {
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { InboxView } from "@waw/api-contract/today";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import type { MoveChoice } from "./MovePicker.tsx";

export type InboxState =
	| { status: "loading" }
	| { status: "ready"; view: InboxView }
	| { status: "error" };

export type UseInboxOptions = {
	projects: ProjectsBridge;
	tasks: TasksBridge;
	today(): string;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
};

export type UseInbox = {
	state: InboxState;
	reload(): void;
	toggle(id: string, completed: boolean): Promise<string | null>;
	move(taskId: string, choice: MoveChoice): Promise<ConnectResult<unknown>>;
};

export function useInbox(o: UseInboxOptions): UseInbox {
	const latest = useRef(o);
	latest.current = o;
	const generation = useRef(0);
	const [state, setState] = useState<InboxState>({ status: "loading" });

	const load = useCallback(async () => {
		const mine = ++generation.current;
		const result = await latest.current.projects.inbox();
		if (mine !== generation.current) return;
		if (result.ok) {
			setState({ status: "ready", view: result.value });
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
		void load();
		return () => {
			generation.current += 1;
		};
	}, [load]);

	const reload = useCallback(() => {
		void load();
	}, [load]);

	const toggle = useCallback(
		async (id: string, completed: boolean) => {
			const result = await latest.current.tasks.setCompleted(
				id,
				completed,
				latest.current.today(),
			);
			reload();
			latest.current.onChanged();
			if (result.ok) return null;
			if (result.error === "unauthorized") void latest.current.onUnauthorized();
			return SAVE_ERROR_TEXT;
		},
		[reload],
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

	return { state, reload, toggle, move };
}
