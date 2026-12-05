import {
	deleteSectionConfirm,
	type SectionView,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { TextInput } from "../ui/TextInput.tsx";

export type SectionHeaderProps = {
	title: string;
	count: number;
	deleteCount: number;
	section: SectionView | null;
	readOnly: boolean;
	onRename(name: string): Promise<string | null>;
	onDelete(): Promise<string | null>;
};

const menuButton: React.CSSProperties = {
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.muted,
	cursor: "pointer",
};

const menuItem: React.CSSProperties = {
	display: "block",
	width: "100%",
	minHeight: theme.size.touchTarget,
	padding: `0 ${theme.space.buttonInline}px`,
	border: "none",
	borderRadius: theme.radius.nav,
	background: theme.color.bg,
	color: theme.color.ink,
	font: "inherit",
	fontSize: theme.type.bodyMax,
	textAlign: "start",
	cursor: "pointer",
};

const errorLine: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color["accent-text"],
};

function SectionMenu({
	title,
	onRename,
	onDelete,
}: {
	title: string;
	onRename(): void;
	onDelete(): void;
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
				type="button"
				aria-label={`Section actions for ${title}`}
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				onKeyDown={closeOnEscape}
				style={menuButton}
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
					aria-label={`Section actions for ${title}`}
					onKeyDown={closeOnEscape}
					style={{
						position: "absolute",
						top: "100%",
						right: 0,
						zIndex: 1,
						minWidth: 160,
						padding: theme.space.chipBlock,
						border: `${theme.size.controlBorder}px solid ${theme.color.border}`,
						borderRadius: theme.radius.button,
						background: theme.color.bg,
						boxShadow: theme.overlay.dialogShadow,
					}}
				>
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							setOpen(false);
							onRename();
						}}
						style={menuItem}
					>
						Rename
					</button>
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							setOpen(false);
							onDelete();
						}}
						style={menuItem}
					>
						Delete
					</button>
				</div>
			) : null}
		</div>
	);
}

function RenameField({
	initial,
	onRename,
	onDone,
}: {
	initial: string;
	onRename(name: string): Promise<string | null>;
	onDone(): void;
}) {
	const [value, setValue] = useState(initial);
	const [error, setError] = useState<string | undefined>(undefined);
	const [pending, setPending] = useState(false);
	async function submit() {
		const name = value.trim();
		if (name === "" || pending) return;
		setPending(true);
		const result = await onRename(name);
		setPending(false);
		if (result === null) onDone();
		else setError(result);
	}
	return (
		<fieldset
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "Enter") {
					event.preventDefault();
					void submit();
				} else if (event.key === "Escape") {
					event.preventDefault();
					onDone();
				}
			}}
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.fieldGap,
				flex: 1,
				minWidth: 0,
				margin: 0,
				padding: 0,
				border: "none",
			}}
		>
			<TextInput
				label="Section name"
				value={value}
				onValueChange={setValue}
				{...(error === undefined ? {} : { errorText: error })}
			/>
			<div style={{ display: "flex", gap: theme.space.overlayGap }}>
				<Button
					variant="primary"
					size="compact"
					label="Rename"
					disabled={pending}
					onPress={() => void submit()}
				/>
				<Button
					variant="secondary"
					size="compact"
					label="Cancel"
					onPress={onDone}
				/>
			</div>
		</fieldset>
	);
}

export function SectionHeader(p: SectionHeaderProps): React.JSX.Element | null {
	const [renaming, setRenaming] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);

	if (p.section === null && p.title === "") return null;

	async function confirmDelete() {
		if (deleting) return;
		setDeleting(true);
		const result = await p.onDelete();
		setDeleting(false);
		if (result === null) {
			setConfirming(false);
			setDeleteError(null);
		} else {
			setDeleteError(result);
		}
	}
	function cancelDelete() {
		setConfirming(false);
		setDeleteError(null);
	}

	const menu = p.section !== null && !p.readOnly;
	if (renaming && menu) {
		return (
			<RenameField
				initial={p.title}
				onRename={p.onRename}
				onDone={() => setRenaming(false)}
			/>
		);
	}
	return (
		<div style={{ display: "flex", alignItems: "center" }}>
			<h2
				style={{
					display: "flex",
					alignItems: "center",
					gap: theme.space.overlayGap,
					flex: 1,
					minWidth: 0,
					margin: 0,
					fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
					fontSize: theme.type.bodyMax,
					fontWeight: theme.font.semibold,
					color: theme.color.ink,
				}}
			>
				<span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
					{p.title}
				</span>{" "}
				<span
					style={{ color: theme.color.muted, fontWeight: theme.font.regular }}
				>
					{p.count}
				</span>
			</h2>
			{menu ? (
				<>
					<SectionMenu
						title={p.title}
						onRename={() => setRenaming(true)}
						onDelete={() => setConfirming(true)}
					/>
					<Dialog
						open={confirming}
						title={deleteSectionConfirm(p.title, p.deleteCount)}
						onDismiss={cancelDelete}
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
									onPress={cancelDelete}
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
						{deleteError === null ? null : (
							<p role="alert" style={errorLine}>
								{deleteError}
							</p>
						)}
					</Dialog>
				</>
			) : null}
		</div>
	);
}
