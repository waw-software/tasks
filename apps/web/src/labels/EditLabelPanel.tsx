import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import {
	checkLabelName,
	deleteLabelConfirm,
	type LabelCountView,
	type LabelPatch,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useRef, useState } from "react";
import {
	EditPanelFrame,
	type EditPanelLayout,
} from "../projects/EditProjectPanel.tsx";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { Button } from "../ui/Button.tsx";
import { ColorSwatchPicker } from "../ui/ColorSwatchPicker.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import "../ui/TextInput.css";

export const LABEL_NAME_TAKEN_TEXT = "A label with this name exists";
// The same text as NAME_RULE_TEXT in task-detail/LabelPicker.tsx (not exported there).
const LABEL_NAME_RULE_TEXT = "Use letters, digits, _ and - (up to 64).";

export type EditLabelPanelProps = {
	label: LabelCountView;
	layout: EditPanelLayout;
	labels(): Promise<ConnectResult<LabelCountView[]>>;
	projects: Pick<ProjectsBridge, "updateLabel" | "removeLabel">;
	onChanged(): void;
	onSaved(): void;
	onDeleted(): void;
	onClose(): void;
	onUnauthorized(): void;
	/** With it, the footer offers Show tasks. */
	onShowTasks?: () => void;
};

const labelStyle: React.CSSProperties = {
	fontFamily: theme.font.body,
	fontSize: theme.type.meta,
	fontWeight: theme.font.medium,
	color: theme.color.muted,
};

const errorLine: React.CSSProperties = {
	margin: 0,
	color: theme.color["accent-text"],
	fontSize: theme.type.meta,
};

export function EditLabelPanel(p: EditLabelPanelProps): React.JSX.Element {
	const { layout, projects } = p;
	// Captured once: a later refresh of the list never changes what a retry sends (T18).
	const [label] = useState(() => p.label);
	const full = layout === "full";
	const [name, setName] = useState(label.name);
	const [color, setColor] = useState(label.color);
	const [pending, setPending] = useState(false);
	const [nameError, setNameError] = useState<string | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [listState, setListState] = useState<
		"idle" | "loading" | "failed" | "no-count"
	>("idle");
	const [confirmTasks, setConfirmTasks] = useState<number | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState(false);
	const alive = useRef(true);
	const generation = useRef(0);
	const latest = useRef(p);
	latest.current = p;
	const nameId = useId();
	const nameErrorId = useId();

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	async function write(patch: LabelPatch): Promise<void> {
		setPending(true);
		setError(undefined);
		setNameError(undefined);
		const result = await projects.updateLabel(label.id, patch);
		latest.current.onChanged();
		if (!alive.current) return;
		setPending(false);
		if (result.ok) {
			latest.current.onSaved();
			return;
		}
		if (result.error === "name-taken") setNameError(LABEL_NAME_TAKEN_TEXT);
		else if (result.error === "unauthorized") latest.current.onUnauthorized();
		else setError(SAVE_ERROR_TEXT);
	}

	function save(): void {
		if (pending || name.trim() === "") return;
		const checked = checkLabelName(name);
		if (!checked.ok) {
			setError(undefined);
			setNameError(LABEL_NAME_RULE_TEXT);
			return;
		}
		const patch: LabelPatch = {};
		if (checked.name !== label.name) patch.name = checked.name;
		if (color !== label.color) patch.color = color;
		if (Object.keys(patch).length === 0) {
			p.onClose();
			return;
		}
		void write(patch);
	}

	async function openDelete(): Promise<void> {
		generation.current += 1;
		const mine = generation.current;
		setListState("loading");
		setError(undefined);
		const result = await p.labels();
		if (!alive.current || generation.current !== mine) return;
		if (!result.ok) {
			if (result.error === "unauthorized") {
				setListState("idle");
				latest.current.onUnauthorized();
			} else {
				setListState("failed");
				setError(SAVE_ERROR_TEXT);
			}
			return;
		}
		const found = result.value.find((item) => item.id === label.id);
		if (found === undefined) {
			setListState("idle");
			latest.current.onChanged();
			latest.current.onClose();
			return;
		}
		if (found.tasks === undefined) {
			setListState("no-count");
			setError(SAVE_ERROR_TEXT);
			return;
		}
		setListState("idle");
		setDeleting(false);
		setDeleteError(false);
		setConfirmTasks(found.tasks);
	}

	async function confirmDelete(): Promise<void> {
		if (deleting) return;
		setDeleting(true);
		setDeleteError(false);
		const result = await projects.removeLabel(label.id);
		latest.current.onChanged();
		if (!alive.current) return;
		if (result.ok) {
			latest.current.onDeleted();
			return;
		}
		if (result.error === "unauthorized") {
			latest.current.onUnauthorized();
			return;
		}
		setDeleting(false);
		setDeleteError(true);
	}

	const saveButton = (
		<Button
			variant="primary"
			label="Save"
			onPress={save}
			disabled={pending}
			fullWidth={!full}
		/>
	);

	return (
		<>
			<EditPanelFrame
				title="Edit label"
				layout={layout}
				onClose={p.onClose}
				action={full ? saveButton : undefined}
				footer={
					<>
						{p.onShowTasks ? (
							<Button
								variant="secondary"
								label="Show tasks"
								onPress={p.onShowTasks}
								fullWidth
							/>
						) : null}
						<Button
							variant="secondary"
							label="Delete label"
							onPress={() => void openDelete()}
							disabled={listState === "loading" || listState === "no-count"}
							fullWidth
						/>
					</>
				}
			>
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.fieldGap,
					}}
				>
					<label htmlFor={nameId} style={labelStyle}>
						Name
					</label>
					<input
						id={nameId}
						className="waw-input"
						type="text"
						value={name}
						onChange={(event) => setName(event.target.value)}
						aria-invalid={nameError ? "true" : undefined}
						aria-describedby={nameError ? nameErrorId : undefined}
						style={
							{
								boxSizing: "border-box",
								width: "100%",
								minHeight: theme.size.desktopInput,
								paddingInline: theme.space.inputInline,
								borderWidth: theme.size.controlBorder,
								borderStyle: "solid",
								borderRadius: theme.radius.input,
								background: theme.color.surface,
								color: theme.color.ink,
								fontFamily: theme.font.body,
								fontSize: theme.type.bodyMax,
								"--waw-focus": theme.color["accent-text"],
								"--waw-focus-width": `${theme.size.focusRing}px`,
								"--waw-focus-offset": `${theme.space.focusOffset}px`,
								borderColor: nameError
									? theme.color["accent-text"]
									: theme.color.muted,
								margin: 0,
							} as React.CSSProperties
						}
					/>
					{nameError ? (
						<p id={nameErrorId} style={errorLine}>
							{nameError}
						</p>
					) : null}
				</div>
				<ColorSwatchPicker
					palette="label"
					label="Color"
					value={color}
					onValueChange={setColor}
				/>
				{error ? (
					<p role="alert" style={errorLine}>
						{error}
					</p>
				) : null}
				{listState === "failed" || listState === "no-count" ? (
					<div>
						<Button
							variant="secondary"
							label="Retry"
							onPress={() => void openDelete()}
						/>
					</div>
				) : null}
				{full ? null : saveButton}
			</EditPanelFrame>
			<Dialog
				open={confirmTasks !== null}
				title={deleteLabelConfirm(label.name, confirmTasks ?? 0)}
				onDismiss={() => setConfirmTasks(null)}
				footer={
					<div
						style={{
							display: "flex",
							justifyContent: "flex-end",
							gap: theme.space.overlayGap,
						}}
					>
						<Button
							variant="secondary"
							label="Cancel"
							onPress={() => setConfirmTasks(null)}
						/>
						<Button
							variant="primary"
							label="Delete"
							disabled={deleting}
							onPress={() => void confirmDelete()}
						/>
					</div>
				}
			>
				{deleteError ? (
					<p role="alert" style={errorLine}>
						{SAVE_ERROR_TEXT}
					</p>
				) : null}
			</Dialog>
		</>
	);
}
