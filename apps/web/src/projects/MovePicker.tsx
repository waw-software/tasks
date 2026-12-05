import type { ConnectResult } from "@waw/api-contract/connect";
import {
	createSectionLoader,
	type MoveRow,
	moveRows,
	type ProjectListView,
	type ProjectRefView,
	type SectionsPort,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import {
	useEffect,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Button } from "../ui/Button.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import { Sheet } from "../ui/Sheet.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";

export const MOVE_ERROR_TEXT =
	"Couldn't move the task. Check the connection and try again.";
export const SECTIONS_ERROR_TEXT = "Couldn't load all sections.";

export type MoveChoice = {
	projectId: string | null;
	sectionId: string | null;
	project: ProjectRefView | null;
	section: { id: string; name: string } | null;
};

export type MovePickerProps = {
	open: boolean;
	list: ProjectListView | null;
	sections: SectionsPort;
	current: { projectId: string | null; sectionId: string | null };
	onMove(choice: MoveChoice): Promise<ConnectResult<unknown>>;
	onClose(): void;
	align?: "start" | "end";
};

const noteStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

function isCurrent(row: MoveRow, current: MovePickerProps["current"]): boolean {
	switch (row.kind) {
		case "inbox":
			return current.projectId === null;
		case "project":
			return current.projectId === row.id && current.sectionId === null;
		case "section":
			return current.sectionId === row.id;
	}
}

function rowKey(row: MoveRow): string {
	return row.kind === "inbox" ? "inbox" : `${row.kind}:${row.id}`;
}

function PickerRow({
	row,
	indent,
	current,
	disabled,
	onPress,
}: {
	row: MoveRow;
	indent: number;
	current: boolean;
	disabled: boolean;
	onPress: () => void;
}): React.JSX.Element {
	const name = row.kind === "inbox" ? "Inbox" : row.name;
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={onPress}
			style={{
				boxSizing: "border-box",
				display: "flex",
				alignItems: "center",
				gap: theme.space.sidebarChipGap,
				width: "100%",
				minHeight: theme.size.touchTarget,
				paddingBlock: 0,
				paddingInlineEnd: theme.space.sidebarRowInline,
				paddingInlineStart: theme.space.sidebarRowInline + indent,
				border: "none",
				borderRadius: theme.radius.button,
				background: "transparent",
				color: disabled ? theme.color.muted : theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
				fontSize: theme.type.bodyMin,
				textAlign: "start",
			}}
		>
			{row.kind === "project" ? <ProjectMarker color={row.color} /> : null}
			<span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
				{name}
			</span>
			{current ? (
				<span style={{ fontSize: theme.type.meta, color: theme.color.muted }}>
					Current
				</span>
			) : null}
		</button>
	);
}

function Body(p: MovePickerProps): React.JSX.Element {
	const { open, list, current, onMove, onClose } = p;
	const port = useRef(p.sections);
	port.current = p.sections;
	const [loader] = useState(() =>
		createSectionLoader({ sections: (after) => port.current.sections(after) }),
	);
	const load = useSyncExternalStore(loader.subscribe, loader.snapshot);
	const [pending, setPending] = useState(false);
	const [moveError, setMoveError] = useState(false);

	useEffect(() => {
		if (!open) return;
		setPending(false);
		setMoveError(false);
		loader.start();
		return () => loader.cancel();
	}, [open, loader]);

	const rows: MoveRow[] = list
		? moveRows(list, load.sections)
		: [{ kind: "inbox" }];
	const depthOf = new Map<string, number>();
	for (const row of rows) {
		if (row.kind === "project") depthOf.set(row.id, row.depth);
	}

	function choiceFor(row: MoveRow): MoveChoice {
		if (row.kind === "inbox") {
			return { projectId: null, sectionId: null, project: null, section: null };
		}
		const projectId = row.kind === "project" ? row.id : row.projectId;
		const found = list?.projects.find((project) => project.id === projectId);
		const project: ProjectRefView | null = found
			? { id: found.id, name: found.name, color: found.color }
			: null;
		return {
			projectId,
			sectionId: row.kind === "section" ? row.id : null,
			project,
			section: row.kind === "section" ? { id: row.id, name: row.name } : null,
		};
	}

	async function choose(row: MoveRow): Promise<void> {
		if (pending) return;
		if (isCurrent(row, current)) {
			onClose();
			return;
		}
		setPending(true);
		setMoveError(false);
		const result = await onMove(choiceFor(row));
		setPending(false);
		if (result.ok) onClose();
		else setMoveError(true);
	}

	function indentOf(row: MoveRow): number {
		const step = theme.space.sidebarGroupGap;
		if (row.kind === "project") return row.depth * step;
		if (row.kind === "section")
			return ((depthOf.get(row.projectId) ?? 0) + 1) * step;
		return 0;
	}

	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarRowGap,
			}}
		>
			{rows.map((row) => (
				<PickerRow
					key={rowKey(row)}
					row={row}
					indent={indentOf(row)}
					current={isCurrent(row, current)}
					disabled={pending}
					onPress={() => void choose(row)}
				/>
			))}
			{load.state === "loading" ? (
				<p style={{ ...noteStyle, padding: theme.space.sidebarRowInline }}>
					Loading sections…
				</p>
			) : null}
			{load.state === "error" ? (
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: theme.space.sidebarChipGap,
						padding: theme.space.sidebarRowInline,
					}}
				>
					<p role="alert" style={{ ...noteStyle, flex: 1 }}>
						{SECTIONS_ERROR_TEXT}
					</p>
					<Button
						variant="secondary"
						size="compact"
						label="Retry"
						onPress={() => loader.retry()}
					/>
				</div>
			) : null}
			{moveError ? (
				<p
					role="alert"
					style={{ ...noteStyle, padding: theme.space.sidebarRowInline }}
				>
					{MOVE_ERROR_TEXT}
				</p>
			) : null}
		</div>
	);
}

function Popover(p: MovePickerProps): React.JSX.Element | null {
	const { open, onClose, align = "start" } = p;
	const ref = useRef<HTMLDivElement>(null);
	const close = useRef(onClose);
	close.current = onClose;
	const titleId = useId();

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			close.current();
		};
		const onClick = (event: MouseEvent) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				close.current();
			}
		};
		// The click that opened the picker is still on its way to the document.
		const timer = window.setTimeout(() => {
			document.addEventListener("click", onClick);
		}, 0);
		document.addEventListener("keydown", onKey);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("click", onClick);
		};
	}, [open]);

	if (!open) return null;
	return (
		<div
			ref={ref}
			role="dialog"
			aria-labelledby={titleId}
			style={{
				position: "absolute",
				top: "100%",
				[align === "end" ? "right" : "left"]: 0,
				zIndex: 1,
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarRowGap,
				minWidth: theme.size.sidebar - theme.space.sidebarInline * 2,
				maxHeight: `${theme.size.sheetMaxHeightPercent}dvh`,
				overflowY: "auto",
				padding: theme.space.sidebarChipGap,
				background: theme.color.surface,
				color: theme.color.ink,
				borderRadius: theme.radius.card,
				boxShadow: theme.overlay.dialogShadow,
			}}
		>
			<h2
				id={titleId}
				style={{
					margin: 0,
					padding: theme.space.sidebarRowInline,
					fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
					fontSize: theme.type.bodyMin,
					fontWeight: theme.font.semibold,
				}}
			>
				Move to
			</h2>
			<Body {...p} />
		</div>
	);
}

export function MovePicker(p: MovePickerProps): React.JSX.Element | null {
	const narrow = useViewportBelow(theme.size.sidebarFrom);
	if (narrow) {
		return (
			<Sheet open={p.open} title="Move to" onDismiss={() => p.onClose()}>
				<Body {...p} />
			</Sheet>
		);
	}
	return <Popover {...p} />;
}
