import type { ProjectsBridge } from "@waw/api-contract/connect";
import {
	type CascadeCountsView,
	deleteProjectConfirm,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";

export type DeleteProjectDialogProps = {
	open: boolean;
	project: { id: string; name: string };
	projects: Pick<ProjectsBridge, "cascade" | "remove">;
	onCancel(): void;
	onChanged(): void;
	onDeleted(): void;
	onUnauthorized(): void;
};

type Counts = "loading" | "error" | CascadeCountsView;

const errorLine: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color["accent-text"],
};

const bodyLine: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.ink,
};

export function DeleteProjectDialog(
	p: DeleteProjectDialogProps,
): React.JSX.Element {
	const { open, project, projects } = p;
	const [counts, setCounts] = useState<Counts>("loading");
	const [deleting, setDeleting] = useState(false);
	const [error, setError] = useState(false);
	// Bumped on every load and on every close: a reply of an earlier one is dropped.
	const generation = useRef(0);
	const latest = useRef(p);
	latest.current = p;

	const load = useCallback(() => {
		generation.current += 1;
		const mine = generation.current;
		setCounts("loading");
		void projects.cascade(project.id).then((result) => {
			if (generation.current !== mine) return;
			if (result.ok) {
				setCounts(result.value);
			} else if (result.error === "unauthorized") {
				latest.current.onUnauthorized();
			} else {
				setCounts("error");
			}
		});
	}, [projects, project.id]);

	useEffect(() => {
		if (!open) return;
		setDeleting(false);
		setError(false);
		load();
		return () => {
			generation.current += 1;
		};
	}, [open, load]);

	async function confirmDelete(): Promise<void> {
		const mine = generation.current;
		setDeleting(true);
		setError(false);
		const result = await projects.remove(project.id);
		latest.current.onChanged();
		if (generation.current !== mine) return;
		if (result.ok) {
			latest.current.onDeleted();
			return;
		}
		if (result.error === "unauthorized") {
			latest.current.onUnauthorized();
			return;
		}
		setDeleting(false);
		setError(true);
	}

	const head = deleteProjectConfirm(project.name, null);
	const detail =
		typeof counts === "object"
			? deleteProjectConfirm(project.name, counts).slice(head.length).trim()
			: "";
	const failed = counts === "error";

	return (
		<Dialog
			open={open}
			title={head}
			onDismiss={p.onCancel}
			footer={
				<div
					style={{
						display: "flex",
						justifyContent: "flex-end",
						gap: theme.space.overlayGap,
					}}
				>
					<Button variant="secondary" label="Cancel" onPress={p.onCancel} />
					<Button
						variant="primary"
						label="Delete"
						disabled={counts === "loading" || failed || deleting}
						onPress={() => void confirmDelete()}
					/>
				</div>
			}
		>
			{detail === "" ? null : <p style={bodyLine}>{detail}</p>}
			{failed || error ? (
				<p role="alert" style={errorLine}>
					{SAVE_ERROR_TEXT}
				</p>
			) : null}
			{failed ? (
				<div>
					<Button variant="secondary" label="Retry" onPress={load} />
				</div>
			) : null}
		</Dialog>
	);
}
