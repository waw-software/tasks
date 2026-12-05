import {
	checkTaskTitle,
	type SubtaskView,
	subtasksHeader,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useLayoutEffect, useRef, useState } from "react";
import { Checkbox } from "../ui/Checkbox.tsx";

export type SubtaskListProps = {
	items: SubtaskView[];
	headingLevel: 2 | 3;
	onAdd(title: string): void;
	onToggle(id: string, completed: boolean): void;
	onRename(id: string, title: string): void;
	onDelete(id: string): void;
};

const fieldStyle: React.CSSProperties = {
	flex: 1,
	minWidth: 0,
	boxSizing: "border-box",
	minHeight: theme.size.touchTarget,
	padding: `0 ${theme.space.buttonInline}px`,
	border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
	borderRadius: theme.radius.button,
	background: theme.color.bg,
	color: theme.color.ink,
	fontFamily: `${theme.font.body}, system-ui, sans-serif`,
	fontSize: theme.type.bodyMax,
};

function RenameField({
	initial,
	onCommit,
	onCancel,
}: {
	initial: string;
	onCommit: (draft: string) => void;
	onCancel: () => void;
}): React.JSX.Element {
	const [draft, setDraft] = useState(initial);
	const ref = useRef<HTMLInputElement>(null);
	// Cleared by the first commit or cancel, so the blur that follows does nothing.
	const live = useRef(true);
	useLayoutEffect(() => {
		ref.current?.focus();
	}, []);
	return (
		<input
			ref={ref}
			type="text"
			aria-label="Subtask title"
			value={draft}
			onChange={(event) => setDraft(event.target.value)}
			onKeyDown={(event) => {
				if (event.key === "Enter" && !event.nativeEvent.isComposing) {
					event.preventDefault();
					if (!live.current) return;
					live.current = false;
					onCommit(draft);
				} else if (event.key === "Escape" && !event.nativeEvent.isComposing) {
					event.preventDefault();
					if (!live.current) return;
					live.current = false;
					onCancel();
				}
			}}
			onBlur={() => {
				if (!live.current) return;
				live.current = false;
				onCommit(draft);
			}}
			style={fieldStyle}
		/>
	);
}

function AddField({ onAdd }: { onAdd: (title: string) => void }) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const ref = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (open) ref.current?.focus();
	}, [open]);
	if (!open) {
		return (
			<button
				type="button"
				className="waw-task-detail-add"
				onClick={() => setOpen(true)}
				style={{
					display: "flex",
					alignItems: "center",
					gap: theme.space.overlayGap,
					minHeight: theme.size.touchTarget,
					padding: 0,
					border: "none",
					background: "transparent",
					color: theme.color["accent-text"],
					fontFamily: `${theme.font.body}, system-ui, sans-serif`,
					fontSize: theme.type.bodyMax,
					fontWeight: theme.font.medium,
				}}
			>
				<svg
					aria-hidden="true"
					width={theme.size.navIcon}
					height={theme.size.navIcon}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
				>
					<path d="M12 5v14M5 12h14" />
				</svg>
				Add subtask
			</button>
		);
	}
	return (
		<input
			ref={ref}
			type="text"
			aria-label="New subtask"
			value={draft}
			onChange={(event) => setDraft(event.target.value)}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "Enter") {
					event.preventDefault();
					const title = draft.trim();
					if (title === "") return;
					onAdd(title);
					setDraft("");
				} else if (event.key === "Escape") {
					event.preventDefault();
					setOpen(false);
					setDraft("");
				}
			}}
			style={fieldStyle}
		/>
	);
}

export function SubtaskList({
	items,
	headingLevel,
	onAdd,
	onToggle,
	onRename,
	onDelete,
}: SubtaskListProps): React.JSX.Element {
	const [renaming, setRenaming] = useState<string | null>(null);
	const Heading = headingLevel === 2 ? "h2" : "h3";
	const done = items.filter((item) => item.completedAt !== null).length;

	return (
		<section style={{ display: "flex", flexDirection: "column" }}>
			<Heading
				style={{
					margin: 0,
					fontSize: theme.type.meta,
					fontWeight: theme.font.semibold,
					color: theme.color.muted,
				}}
			>
				{subtasksHeader(done, items.length)}
			</Heading>
			{items.map((item) => {
				const checked = item.completedAt !== null;
				return (
					<div key={item.id} style={{ display: "flex", alignItems: "center" }}>
						<Checkbox
							checked={checked}
							label={item.title}
							onCheckedChange={(next) => onToggle(item.id, next)}
						/>
						{renaming === item.id ? (
							<RenameField
								initial={item.title}
								onCancel={() => setRenaming(null)}
								onCommit={(draft) => {
									const check = checkTaskTitle(draft);
									if (check.ok && check.title !== item.title) {
										onRename(item.id, check.title);
									}
									setRenaming(null);
								}}
							/>
						) : (
							<button
								type="button"
								className="waw-task-detail-text-button"
								onClick={() => setRenaming(item.id)}
								style={{
									flex: 1,
									minWidth: 0,
									minHeight: theme.size.touchTarget,
									padding: 0,
									border: "none",
									background: "transparent",
									textAlign: "start",
									overflowWrap: "anywhere",
									fontFamily: `${theme.font.body}, system-ui, sans-serif`,
									fontSize: theme.type.bodyMax,
									color: checked ? theme.color.muted : theme.color.ink,
									textDecoration: checked ? "line-through" : "none",
								}}
							>
								{item.title}
							</button>
						)}
						<button
							type="button"
							className="waw-task-detail-icon-button"
							aria-label={`Delete subtask “${item.title}”`}
							onClick={() => onDelete(item.id)}
							style={{
								display: "flex",
								flexShrink: 0,
								alignItems: "center",
								justifyContent: "center",
								width: theme.size.touchTarget,
								height: theme.size.touchTarget,
								padding: 0,
								border: "none",
								background: "transparent",
								color: theme.color.muted,
							}}
						>
							<svg
								aria-hidden="true"
								width={theme.size.navIcon}
								height={theme.size.navIcon}
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
							>
								<path d="M6 6l12 12M18 6L6 18" />
							</svg>
						</button>
					</div>
				);
			})}
			<AddField onAdd={onAdd} />
		</section>
	);
}
