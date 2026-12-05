import {
	checkTaskDescription,
	checkTaskTitle,
	dueText,
	type ProjectColorName,
	priorityText,
	repeatFooter,
	type TaskDetailView as TaskDetailData,
	type TaskView,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { TITLE_ERROR_TEXT } from "../quick-add/useQuickAdd.ts";
import { Checkbox } from "../ui/Checkbox.tsx";
import { LabelChip } from "../ui/LabelChip.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import { DeleteTaskDialog } from "./DeleteTaskDialog.tsx";
import { SubtaskList } from "./SubtaskList.tsx";
import "./task-detail.css";
import type { TaskDetailUnsaved } from "./useTaskDetail.ts";

export type TaskDetailViewProps = {
	detail: TaskDetailData;
	today: string;
	layout: "panel" | "full";
	onClose(): void;
	onTitleSave(title: string): void;
	onDescriptionSave(description: string | null): void;
	onToggleCompleted(completed: boolean): void;
	onOpenDue(): void;
	onOpenPriority(): void;
	onOpenLabels(): void;
	onAddSubtask(title: string): void;
	onSubtaskToggle(id: string, completed: boolean): void;
	onSubtaskRename(id: string, title: string): void;
	onSubtaskDelete(id: string): void;
	onDelete(): void;
	next: TaskView | null;
	error?: string;
	pending?: boolean;
	unsaved?: TaskDetailUnsaved;
	breadcrumb?: {
		text: string;
		color: ProjectColorName | null;
		onPress(): void;
	};
};

const DESCRIPTION_ERROR_TEXT = {
	"too-long": "The description is too long. Use at most 10,000 characters.",
	"control-character": "The description has characters that cannot be saved.",
	malformed: "The description has characters that cannot be saved.",
} as const;

const bodyFont = `${theme.font.body}, system-ui, sans-serif`;

// Colours of the state rules in task-detail.css; inherited by the whole view.
const cssVars = {
	"--waw-bg": theme.color.bg,
	"--waw-ink": theme.color.ink,
	"--waw-bg-hover": theme.color.surface,
	"--waw-bg-active": theme.color.divider,
	"--waw-border": theme.color.border,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	"--waw-radius": `${theme.radius.button}px`,
	"--waw-radius-small": `${theme.radius.chip}px`,
	"--waw-menu-shadow": theme.overlay.dialogShadow,
} as React.CSSProperties;

const bareButton: React.CSSProperties = {
	padding: 0,
	border: "none",
	background: "transparent",
	color: "inherit",
	textAlign: "start",
};

const iconButton: React.CSSProperties = {
	display: "flex",
	flex: "none",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.ink,
};

const fieldStyle: React.CSSProperties = {
	boxSizing: "border-box",
	width: "100%",
	padding: `${theme.space.chipBlock * 2}px ${theme.space.chipInline}px`,
	border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
	borderRadius: theme.radius.input,
	background: theme.color.bg,
	color: theme.color.ink,
	fontFamily: bodyFont,
};

const errorStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

function Icon({ d, size }: { d: string; size?: number }) {
	const s = size ?? theme.size.navIcon;
	return (
		<svg
			aria-hidden="true"
			width={s}
			height={s}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={d} />
		</svg>
	);
}

const menuItemStyle: React.CSSProperties = {
	display: "block",
	width: "100%",
	minHeight: theme.size.touchTarget,
	padding: `0 ${theme.space.buttonInline}px`,
	borderRadius: theme.radius.nav,
	textAlign: "start",
	fontSize: theme.type.bodyMax,
};

function MoreMenu({
	onDelete,
	onMove,
}: {
	onDelete: () => void;
	onMove?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const wrap = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!open) return;
		const away = (event: MouseEvent) => {
			if (!wrap.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("mousedown", away);
		return () => document.removeEventListener("mousedown", away);
	}, [open]);
	function closeOnEscape(event: React.KeyboardEvent) {
		if (event.key !== "Escape" || !open) return;
		event.preventDefault();
		setOpen(false);
		trigger.current?.focus();
	}
	return (
		<div ref={wrap} style={{ position: "relative", flex: "none" }}>
			<button
				ref={trigger}
				onKeyDown={closeOnEscape}
				type="button"
				className="waw-task-detail-icon-button"
				aria-label="More actions"
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				style={iconButton}
			>
				<svg
					aria-hidden="true"
					width={theme.size.navIcon}
					height={theme.size.navIcon}
					viewBox="0 0 24 24"
					fill="currentColor"
				>
					<circle cx="5" cy="12" r="1.6" />
					<circle cx="12" cy="12" r="1.6" />
					<circle cx="19" cy="12" r="1.6" />
				</svg>
			</button>
			{open ? (
				<div
					role="menu"
					aria-label="More actions"
					onKeyDown={closeOnEscape}
					className="waw-task-detail-menu"
				>
					{onMove ? (
						<button
							type="button"
							role="menuitem"
							onClick={() => {
								setOpen(false);
								onMove();
							}}
							style={menuItemStyle}
						>
							Move
						</button>
					) : null}
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							setOpen(false);
							onDelete();
						}}
						style={menuItemStyle}
					>
						Delete task
					</button>
				</div>
			) : null}
		</div>
	);
}

function TitleLine({
	title,
	completed,
	level,
	id,
	unsaved,
	onToggle,
	onSave,
}: {
	title: string;
	completed: boolean;
	level: 1 | 2;
	id: string;
	unsaved: boolean;
	onToggle: (completed: boolean) => void;
	onSave: (title: string) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(title);
	const [error, setError] = useState<string | null>(null);
	const input = useRef<HTMLInputElement>(null);
	// Cleared once a commit or a cancel is done, so the blur that follows does nothing.
	const live = useRef(false);
	useLayoutEffect(() => {
		if (editing) input.current?.focus();
	}, [editing]);
	const Heading = level === 1 ? "h1" : "h2";

	function close() {
		live.current = false;
		setEditing(false);
		setError(null);
	}
	function commit() {
		if (!live.current) return;
		const check = checkTaskTitle(draft);
		if (!check.ok) {
			setError(
				check.error === "blank"
					? "Title can't be empty."
					: TITLE_ERROR_TEXT[check.error],
			);
			return;
		}
		if (check.title !== title || unsaved) onSave(check.title);
		close();
	}

	return (
		<div style={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
			<Checkbox
				checked={completed}
				label="Completed"
				onCheckedChange={onToggle}
			/>
			<div style={{ flex: 1, minWidth: 0 }}>
				<Heading
					id={id}
					style={{
						margin: 0,
						minHeight: theme.size.touchTarget,
						display: "flex",
						alignItems: "center",
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.detailTitle,
						fontWeight: theme.font.semibold,
						overflowWrap: "anywhere",
					}}
				>
					{editing ? (
						<input
							ref={input}
							type="text"
							aria-label="Title"
							value={draft}
							onChange={(event) => setDraft(event.target.value)}
							onKeyDown={(event) => {
								if (event.nativeEvent.isComposing) return;
								if (event.key === "Enter") {
									event.preventDefault();
									commit();
								} else if (event.key === "Escape") {
									event.preventDefault();
									close();
								}
							}}
							onBlur={commit}
							style={{ ...fieldStyle, font: "inherit" }}
						/>
					) : (
						<button
							type="button"
							className="waw-task-detail-text-button"
							onClick={() => {
								setDraft(title);
								setError(null);
								live.current = true;
								setEditing(true);
							}}
							style={{
								...bareButton,
								minHeight: theme.size.touchTarget,
								font: "inherit",
								textDecoration: completed ? "line-through" : "none",
							}}
						>
							{title}
						</button>
					)}
				</Heading>
				{error ? (
					<p role="alert" style={errorStyle}>
						{error}
					</p>
				) : null}
			</div>
		</div>
	);
}

function DescriptionField({
	description,
	unsaved,
	onSave,
}: {
	description: string | null;
	unsaved: boolean;
	onSave: (description: string | null) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(description ?? "");
	const [error, setError] = useState<string | null>(null);
	const area = useRef<HTMLTextAreaElement>(null);
	const live = useRef(false);
	useLayoutEffect(() => {
		if (editing) area.current?.focus();
	}, [editing]);

	function close() {
		live.current = false;
		setEditing(false);
		setError(null);
	}
	function commit() {
		if (!live.current) return;
		const check = checkTaskDescription(draft);
		if (!check.ok) {
			setError(DESCRIPTION_ERROR_TEXT[check.error]);
			return;
		}
		if (check.description !== description || unsaved) onSave(check.description);
		close();
	}

	if (!editing) {
		return (
			<button
				type="button"
				className="waw-task-detail-text-button"
				onClick={() => {
					setDraft(description ?? "");
					live.current = true;
					setEditing(true);
				}}
				style={{
					...bareButton,
					minHeight: theme.size.touchTarget,
					whiteSpace: "pre-wrap",
					overflowWrap: "anywhere",
					fontFamily: bodyFont,
					fontSize: theme.type.bodyMax,
					color: theme.color.muted,
				}}
			>
				{description ?? "Add a description"}
			</button>
		);
	}
	return (
		<div>
			<textarea
				ref={area}
				aria-label="Description"
				rows={4}
				value={draft}
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						commit();
					} else if (event.key === "Escape") {
						event.preventDefault();
						close();
					}
				}}
				onBlur={commit}
				style={{
					...fieldStyle,
					fontSize: theme.type.bodyMax,
					resize: "vertical",
				}}
			/>
			{error ? (
				<p role="alert" style={errorStyle}>
					{error}
				</p>
			) : null}
		</div>
	);
}

function Row({
	label,
	icon,
	divided,
	onClick,
	children,
}: {
	label: string;
	icon: string | null;
	divided?: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			className="waw-task-detail-row"
			onClick={onClick}
			style={{
				display: "flex",
				alignItems: "center",
				gap: theme.space.overlayGap,
				minHeight: theme.size.touchTarget,
				padding: `0 ${theme.space.buttonInline}px`,
				borderTop: divided ? `1px solid ${theme.color.divider}` : undefined,
				textAlign: "start",
				fontFamily: bodyFont,
				fontSize: theme.type.bodyMax,
			}}
		>
			{icon ? <Icon d={icon} /> : null}
			<span style={{ color: theme.color.muted, minWidth: 64 }}>{label}</span>{" "}
			<span
				style={{
					display: "flex",
					flexWrap: "wrap",
					gap: 6,
					flex: 1,
					minWidth: 0,
					overflowWrap: "anywhere",
				}}
			>
				{children}
			</span>
		</button>
	);
}

export function TaskDetailView(p: TaskDetailViewProps): React.JSX.Element {
	const { detail, layout } = p;
	const titleId = useId();
	const [confirmOpen, setConfirmOpen] = useState(false);
	const footer = repeatFooter(detail, p.today, p.next);
	const full = layout === "full";
	const Root = full ? "section" : "aside";

	return (
		<>
			<Root
				aria-labelledby={titleId}
				aria-busy={p.pending || undefined}
				onKeyDown={(event) => {
					if (
						!full &&
						event.key === "Escape" &&
						!event.defaultPrevented &&
						!event.nativeEvent.isComposing
					) {
						p.onClose();
					}
				}}
				style={{
					...cssVars,
					boxSizing: "border-box",
					display: "flex",
					flexDirection: "column",
					gap: theme.space.overlayGap,
					padding: `${theme.space.detailPadding}px ${theme.space.detailPadding}px ${theme.space.detailBottom}px`,
					backgroundColor: theme.color.bg,
					color: theme.color.ink,
					fontFamily: bodyFont,
					...(full
						? { width: "100%", minHeight: "100dvh" }
						: {
								width: theme.size.detailPreferred,
								minWidth: theme.size.detailMin,
								maxWidth: theme.size.detailMax,
								height: "100%",
								overflowY: "auto",
								borderLeft: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
							}),
				}}
			>
				{p.error ? (
					<p role="alert" style={{ ...errorStyle, color: theme.color.ink }}>
						{p.error}
					</p>
				) : null}
				<div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
					{full ? (
						<button
							type="button"
							className="waw-task-detail-icon-button"
							aria-label="Back"
							onClick={() => p.onClose()}
							style={iconButton}
						>
							<Icon d="M15 5l-7 7 7 7" />
						</button>
					) : null}
					{p.breadcrumb ? (
						<button
							type="button"
							className="waw-task-detail-text-button"
							onClick={p.breadcrumb.onPress}
							style={{
								...bareButton,
								display: "flex",
								flex: 1,
								minWidth: 0,
								alignItems: "center",
								gap: theme.space.sidebarChipGap,
								minHeight: theme.size.touchTarget,
								// The marker lines up with the face of the title's checkbox.
								marginInlineStart: full
									? 0
									: (theme.size.touchTarget - theme.size.checkbox) / 2,
								fontFamily: bodyFont,
								fontSize: theme.type.bodyMin,
								color: theme.color.ink,
							}}
						>
							{p.breadcrumb.color === null ? null : (
								<ProjectMarker color={p.breadcrumb.color} />
							)}
							<span
								style={{
									minWidth: 0,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
								}}
							>
								{p.breadcrumb.text}
							</span>
						</button>
					) : (
						<div style={{ flex: 1 }} />
					)}
					<MoreMenu
						onDelete={() => setConfirmOpen(true)}
						{...(p.breadcrumb ? { onMove: p.breadcrumb.onPress } : {})}
					/>
					{full ? null : (
						<button
							type="button"
							className="waw-task-detail-icon-button"
							aria-label="Close panel"
							onClick={() => p.onClose()}
							style={iconButton}
						>
							<Icon d="M6 6l12 12M18 6L6 18" />
						</button>
					)}
				</div>
				<TitleLine
					title={detail.title}
					completed={detail.completedAt !== null}
					level={full ? 1 : 2}
					id={titleId}
					unsaved={p.unsaved?.title === true}
					onToggle={p.onToggleCompleted}
					onSave={p.onTitleSave}
				/>
				<div style={{ flexShrink: 0, paddingLeft: theme.size.touchTarget }}>
					<DescriptionField
						description={detail.description}
						unsaved={p.unsaved?.description === true}
						onSave={p.onDescriptionSave}
					/>
				</div>
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						flexShrink: 0,
						border: `${theme.size.controlBorder}px solid ${theme.color.border}`,
						borderRadius: theme.radius.card,
						overflow: "hidden",
					}}
				>
					<Row
						label="Due"
						icon={full ? "M4 7h16M4 7v13h16V7M8 3v4M16 3v4" : null}
						onClick={p.onOpenDue}
					>
						{dueText(detail, p.today)}
					</Row>
					<Row
						label="Priority"
						divided
						icon={full ? "M5 21V4M5 4h12l-2 4 2 4H5" : null}
						onClick={p.onOpenPriority}
					>
						<span style={{ color: theme.priority[detail.priority] }}>
							{priorityText(detail.priority)}
						</span>
					</Row>
					<Row
						label="Labels"
						divided
						icon={full ? "M3 12V4h8l9 9-8 8-9-9zM7.5 8h.01" : null}
						onClick={p.onOpenLabels}
					>
						{detail.labels.length === 0 ? (
							<span style={{ color: theme.color.muted }}>No labels</span>
						) : (
							detail.labels.map((label) => (
								<LabelChip
									key={label.id}
									name={`@${label.name}`}
									color={label.color}
								/>
							))
						)}
					</Row>
				</div>
				<div style={{ flexShrink: 0 }}>
					<SubtaskList
						items={detail.subtaskItems}
						headingLevel={full ? 2 : 3}
						onAdd={p.onAddSubtask}
						onToggle={p.onSubtaskToggle}
						onRename={p.onSubtaskRename}
						onDelete={p.onSubtaskDelete}
					/>
				</div>
				{footer === null ? null : (
					<p
						style={{
							margin: 0,
							marginTop: "auto",
							flexShrink: 0,
							fontSize: theme.type.meta,
							color: theme.color.muted,
						}}
					>
						{footer}
					</p>
				)}
			</Root>
			<DeleteTaskDialog
				open={confirmOpen}
				title={detail.title}
				subtasks={detail.subtaskItems.length}
				onCancel={() => setConfirmOpen(false)}
				onConfirm={() => {
					setConfirmOpen(false);
					p.onDelete();
				}}
			/>
		</>
	);
}
