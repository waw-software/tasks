import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import {
	checkProjectName,
	nextProjectColor,
	type ProjectView as ProjectData,
	type ProjectListView,
	type ProjectPatch,
	parentOptions,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useRef, useState } from "react";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { Button } from "../ui/Button.tsx";
import { Checkbox } from "../ui/Checkbox.tsx";
import { ColorSwatchPicker } from "../ui/ColorSwatchPicker.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import "../ui/TextInput.css";
import { DeleteProjectDialog } from "./DeleteProjectDialog.tsx";

export type EditPanelLayout = "panel" | "full";

export type EditPanelFrameProps = {
	title: string;
	layout: EditPanelLayout;
	onClose(): void;
	action?: React.ReactNode;
	children: React.ReactNode;
	footer?: React.ReactNode;
};

export const PROJECT_NAME_TAKEN_TEXT = "A project with this name exists";
export const PROJECT_LIMIT_TEXT = "You can have at most 500 projects.";

const headingStyle: React.CSSProperties = {
	flex: 1,
	minWidth: 0,
	margin: 0,
	fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
	fontSize: theme.type.detailTitle,
	fontWeight: theme.font.semibold,
	overflowWrap: "anywhere",
};

const iconButtonStyle: React.CSSProperties = {
	display: "flex",
	flex: "none",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	borderRadius: theme.radius.button,
	background: "transparent",
	color: theme.color.ink,
	cursor: "pointer",
};

export function EditPanelFrame({
	title,
	layout,
	onClose,
	action,
	children,
	footer,
}: EditPanelFrameProps): React.JSX.Element {
	const titleId = useId();
	const full = layout === "full";
	return (
		<aside
			aria-labelledby={titleId}
			onKeyDown={(event) => {
				if (!full && event.key === "Escape") onClose();
			}}
			style={{
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.overlayGap,
				width: full ? "100%" : theme.size.detailPreferred,
				minWidth: full ? 0 : theme.size.detailMin,
				maxWidth: full ? "100%" : theme.size.detailMax,
				height: "100%",
				minHeight: 0,
				padding: `${theme.space.detailPadding}px ${theme.space.detailPadding}px ${theme.space.detailBottom}px`,
				borderLeft: full
					? "none"
					: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
				backgroundColor: theme.color.bg,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: theme.space.overlayGap,
				}}
			>
				{full ? (
					<button
						type="button"
						aria-label="Back"
						onClick={() => onClose()}
						style={iconButtonStyle}
					>
						<svg
							aria-hidden="true"
							width={theme.size.navIcon}
							height={theme.size.navIcon}
							viewBox="0 0 20 20"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
						>
							<path d="M12 4l-6 6 6 6" />
						</svg>
					</button>
				) : null}
				<h1 id={titleId} style={headingStyle}>
					{title}
				</h1>
				{full ? (
					action
				) : (
					<button
						type="button"
						aria-label="Close panel"
						onClick={() => onClose()}
						style={iconButtonStyle}
					>
						<svg
							aria-hidden="true"
							width={theme.size.navIcon}
							height={theme.size.navIcon}
							viewBox="0 0 20 20"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
						>
							<path d="M5 5l10 10M15 5L5 15" />
						</svg>
					</button>
				)}
			</div>
			<div
				style={{
					display: "flex",
					flex: 1,
					flexDirection: "column",
					gap: theme.space.overlayGap,
					minHeight: 0,
					overflowY: "auto",
				}}
			>
				{children}
			</div>
			{footer ? <div style={{ flex: "none" }}>{footer}</div> : null}
		</aside>
	);
}

export type EditProjectPanelProps = {
	mode: { kind: "new" } | { kind: "edit"; project: ProjectData };
	list: ProjectListView;
	projects: Pick<ProjectsBridge, "create" | "update" | "remove" | "cascade">;
	layout: EditPanelLayout;
	onChanged(): void;
	onSaved(project: ProjectData): void;
	onDeleted(): void;
	onClose(): void;
	onUnauthorized(): void;
	initialConfirmDelete?: boolean;
};

const selectStyle: React.CSSProperties = {
	boxSizing: "border-box",
	width: "100%",
	minHeight: theme.size.desktopInput,
	paddingInline: theme.space.inputInline,
	borderWidth: theme.size.controlBorder,
	borderStyle: "solid",
	borderColor: theme.color.muted,
	borderRadius: theme.radius.input,
	background: theme.color.surface,
	color: theme.color.ink,
	fontFamily: theme.font.body,
	fontSize: theme.type.bodyMax,
};

const labelStyle: React.CSSProperties = {
	fontFamily: theme.font.body,
	fontSize: theme.type.meta,
	fontWeight: theme.font.medium,
	color: theme.color.muted,
};

export function EditProjectPanel({
	mode,
	list,
	projects,
	layout,
	onChanged,
	onSaved,
	onDeleted,
	onClose,
	onUnauthorized,
	initialConfirmDelete = false,
}: EditProjectPanelProps): React.JSX.Element {
	// Captured once: a later refresh of the list never changes what a retry sends (T18).
	const [base] = useState(() => (mode.kind === "edit" ? mode.project : null));
	const editId = base?.id ?? null;
	const full = layout === "full";
	const [name, setName] = useState(base?.name ?? "");
	const [color, setColor] = useState(
		base?.color ?? nextProjectColor(list.projects.length),
	);
	const [parentId, setParentId] = useState(base?.parentId ?? "");
	const [pinned, setPinned] = useState(base?.pinned ?? false);
	const [pending, setPending] = useState(false);
	const [nameError, setNameError] = useState<string | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [confirmDelete, setConfirmDelete] = useState(initialConfirmDelete);
	const alive = useRef(true);
	const latest = useRef({ onChanged, onSaved, onUnauthorized });
	latest.current = { onChanged, onSaved, onUnauthorized };
	const selectId = useId();
	const nameId = useId();
	const nameErrorId = useId();

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	const parents = parentOptions(list, editId);
	const hasSubProjects =
		editId !== null && list.projects.some((p) => p.parentId === editId);

	async function write(
		send: () => Promise<ConnectResult<ProjectData>>,
	): Promise<void> {
		setPending(true);
		setError(undefined);
		setNameError(undefined);
		const result = await send();
		latest.current.onChanged();
		if (!alive.current) return;
		setPending(false);
		if (result.ok) {
			latest.current.onSaved(result.value);
			return;
		}
		if (result.error === "name-taken") setNameError(PROJECT_NAME_TAKEN_TEXT);
		else if (result.error === "limit-reached") setError(PROJECT_LIMIT_TEXT);
		else if (result.error === "unauthorized") latest.current.onUnauthorized();
		else setError(SAVE_ERROR_TEXT);
	}

	function save(): void {
		if (pending || name.trim() === "") return;
		const checked = checkProjectName(name);
		if (!checked.ok) {
			setError(SAVE_ERROR_TEXT);
			return;
		}
		if (base === null) {
			void write(() =>
				projects.create({
					name: checked.name,
					color,
					...(parentId === "" ? {} : { parentId }),
					...(pinned ? { pinned } : {}),
				}),
			);
			return;
		}
		const patch: ProjectPatch = {};
		if (checked.name !== base.name) patch.name = checked.name;
		if (color !== base.color) patch.color = color;
		if (parentId !== (base.parentId ?? "")) {
			patch.parentId = parentId === "" ? null : parentId;
		}
		if (pinned !== base.pinned) patch.pinned = pinned;
		if (Object.keys(patch).length === 0) {
			onClose();
			return;
		}
		const id = base.id;
		void write(() => projects.update(id, patch));
	}

	function archive(): void {
		if (pending || base === null) return;
		const id = base.id;
		void write(() => projects.update(id, { archived: true }));
	}

	const saveLabel =
		base === null ? "Add project" : full ? "Save" : "Save changes";
	const saveButton = (
		<Button
			variant="primary"
			label={saveLabel}
			onPress={save}
			disabled={pending}
			fullWidth={!full}
		/>
	);

	return (
		<>
			<EditPanelFrame
				title={base === null ? "New project" : "Edit project"}
				layout={layout}
				onClose={onClose}
				action={full ? saveButton : undefined}
				footer={
					base === null ? undefined : (
						<div
							style={{
								display: "flex",
								flexDirection: full ? "row" : "column",
								gap: theme.space.overlayGap,
							}}
						>
							<Button
								variant="secondary"
								label="Archive"
								onPress={archive}
								disabled={pending}
								fullWidth
							/>
							<Button
								variant="secondary"
								label="Delete project"
								onPress={() => setConfirmDelete(true)}
								fullWidth
							/>
						</div>
					)
				}
			>
				{full && base !== null ? (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: theme.space.overlayGap,
							padding: theme.space.overlayGap,
							borderRadius: theme.radius.input,
							background: theme.color.surface,
						}}
					>
						<ProjectMarker color={base.color} />
						<span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
							{base.name}
						</span>
						<span style={{ color: theme.color.muted }}>
							{base.openTasks} tasks
						</span>
					</div>
				) : null}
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
								...selectStyle,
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
						<p
							id={nameErrorId}
							style={{
								margin: 0,
								color: theme.color["accent-text"],
								fontSize: theme.type.meta,
							}}
						>
							{nameError}
						</p>
					) : null}
				</div>
				<ColorSwatchPicker
					palette="project"
					label="Color"
					value={color}
					onValueChange={setColor}
				/>
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.fieldGap,
					}}
				>
					<label htmlFor={selectId} style={labelStyle}>
						Inside another project
					</label>
					<select
						id={selectId}
						value={parentId}
						disabled={hasSubProjects}
						onChange={(event) => setParentId(event.target.value)}
						style={selectStyle}
					>
						<option value="">None, top level</option>
						{parents.map((option) => (
							<option key={option.id} value={option.id}>
								{option.name}
							</option>
						))}
					</select>
				</div>
				<div style={{ display: "flex", alignItems: "center" }}>
					<Checkbox
						checked={pinned}
						label={
							full
								? "Pin to the top of Browse"
								: "Pin to the top of the sidebar"
						}
						onCheckedChange={setPinned}
					/>
					<span aria-hidden="true">
						{full
							? "Pin to the top of Browse"
							: "Pin to the top of the sidebar"}
					</span>
				</div>
				{error ? (
					<p
						role="alert"
						style={{
							margin: 0,
							color: theme.color["accent-text"],
							fontSize: theme.type.meta,
						}}
					>
						{error}
					</p>
				) : null}
				{full ? null : saveButton}
			</EditPanelFrame>
			{base === null ? null : (
				<DeleteProjectDialog
					open={confirmDelete}
					project={{ id: base.id, name: base.name }}
					projects={projects}
					onCancel={() => setConfirmDelete(false)}
					onChanged={onChanged}
					onDeleted={onDeleted}
					onUnauthorized={onUnauthorized}
				/>
			)}
		</>
	);
}
