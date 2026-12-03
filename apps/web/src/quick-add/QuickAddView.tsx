import type {
	HighlightSegment,
	ManualFields,
	QuickAddChip,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { DuePicker, type ParsedManual } from "./DuePicker.tsx";
import { HighlightField, highlightStyle } from "./HighlightField.tsx";
import { PriorityPicker } from "./PriorityPicker.tsx";

export type { ParsedManual } from "./DuePicker.tsx";

export const QUICK_ADD_HINT = "Type it the way you say it: dates, p1 to p4.";
export const DESKTOP_SHORTCUT_HINT =
	"Type it the way you say it: dates, p1 to p4. The shortcut works from any app while WAW Tasks is running.";
export const DESKTOP_SHORTCUT_BADGE = "Ctrl or Cmd + Shift + A";

export type QuickAddViewProps = {
	text: string;
	onTextChange(text: string): void;
	segments: HighlightSegment[];
	chips: QuickAddChip[];
	manual: ManualFields;
	onManualChange(manual: ManualFields): void;
	showTime: boolean;
	today: string;
	parsed?: ParsedManual;
	hintText: string;
	shortcutBadge?: string;
	pending: boolean;
	error?: string;
	onSubmit(): void;
	onCancel(): void;
};

const metaStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

const groupStyle: React.CSSProperties = {
	...metaStyle,
	fontSize: theme.type.group,
	fontWeight: theme.font.semibold,
	letterSpacing: theme.type.groupLetterSpacing,
};

const badgeStyle: React.CSSProperties = {
	alignSelf: "flex-end",
	fontFamily: theme.font.mono,
	fontSize: theme.type.meta,
	color: theme.color.muted,
	border: `${theme.size.controlBorder}px solid ${theme.color.border}`,
	borderRadius: theme.radius.chip,
	padding: `${theme.space.chipBlock}px ${theme.space.chipInline}px`,
};

const chipStyle: React.CSSProperties = {
	display: "inline-flex",
	alignItems: "center",
	padding: `${theme.space.chipBlock}px ${theme.space.chipInline}px`,
	borderRadius: theme.radius.chip,
	fontSize: theme.type.chip,
	fontWeight: theme.font.medium,
};

const NO_PARSE: ParsedManual = { dueDate: null, dueTime: null, priority: null };

const calendarPath =
	"M6 5h12a2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2z M4 10h16 M9 3v4 M15 3v4";
const flagPath = "M6 21V4h11l-2.5 4L17 12H6";

const toggleStyle = {
	"--waw-bg": theme.color.bg,
	"--waw-ink": theme.color.ink,
	"--waw-edge": theme.color["border-strong"],
	"--waw-edge-open": theme.color.ink,
	"--waw-edge-width": `${theme.size.controlBorder}px`,
	"--waw-bg-hover": theme.color.surface,
	"--waw-bg-active": theme.color.divider,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	boxSizing: "border-box",
	borderRadius: theme.radius.button,
} as React.CSSProperties;

const rootStyle = {
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	display: "flex",
	flexDirection: "column",
	gap: theme.space.overlayGap,
} as React.CSSProperties;

function ToggleIcon({ d }: { d: string }): React.JSX.Element {
	return (
		<svg
			aria-hidden="true"
			focusable="false"
			width={theme.size.navIcon}
			height={theme.size.navIcon}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={2}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={d} />
		</svg>
	);
}

export function QuickAddView({
	text,
	onTextChange,
	segments,
	chips,
	manual,
	onManualChange,
	showTime,
	today,
	parsed = NO_PARSE,
	hintText,
	shortcutBadge,
	pending,
	error,
	onSubmit,
	onCancel,
}: QuickAddViewProps): React.JSX.Element {
	const errorId = useId();
	const dateId = useId();
	const priorityId = useId();
	const [open, setOpen] = useState<"date" | "priority" | null>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const toggle = (which: "date" | "priority") =>
		setOpen((current) => (current === which ? null : which));
	useEffect(() => {
		if (open === null) return;
		const panel = panelRef.current;
		const target =
			panel?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ??
			panel?.querySelector<HTMLInputElement>(
				'input[type="radio"]:not(:disabled)',
			);
		target?.focus();
	}, [open]);
	const canSubmit = !pending && text.trim() !== "";
	const submit = () => {
		if (canSubmit) onSubmit();
	};
	return (
		<div className="waw-quick-add" style={rootStyle}>
			{shortcutBadge === undefined ? null : (
				<kbd style={badgeStyle}>{shortcutBadge}</kbd>
			)}
			<HighlightField
				text={text}
				segments={segments}
				onTextChange={onTextChange}
				onSubmit={submit}
				onCancel={onCancel}
				{...(error === undefined
					? {}
					: { invalid: true, describedBy: errorId })}
			/>
			{error === undefined ? null : (
				<p
					id={errorId}
					role="alert"
					style={{ ...metaStyle, color: theme.color["accent-text"] }}
				>
					{error}
				</p>
			)}
			{chips.length === 0 ? null : (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.bannerGap,
					}}
				>
					<p style={groupStyle}>UNDERSTOOD AS</p>
					<ul
						aria-label="Understood as"
						style={{
							margin: 0,
							padding: 0,
							listStyle: "none",
							display: "flex",
							flexWrap: "wrap",
							gap: theme.space.bannerGap,
						}}
					>
						{chips.map(({ kind, priority, text: chipText }, index) => (
							<li
								// biome-ignore lint/suspicious/noArrayIndexKey: chips have no id
								key={`${kind}-${index}`}
								data-kind={kind}
								data-priority={priority}
								style={{ ...chipStyle, ...highlightStyle(kind, priority) }}
							>
								{chipText}
							</li>
						))}
					</ul>
				</div>
			)}
			<p style={metaStyle}>{hintText}</p>
			{open === "date" ? (
				<div id={dateId} ref={panelRef}>
					<DuePicker
						today={today}
						manual={manual}
						parsed={parsed}
						showTime={showTime}
						onManualChange={onManualChange}
					/>
				</div>
			) : null}
			{open === "priority" ? (
				<div id={priorityId} ref={panelRef}>
					<PriorityPicker
						priority={manual.priority ?? parsed.priority}
						onPriorityChange={(priority) =>
							onManualChange({ ...manual, priority })
						}
					/>
				</div>
			) : null}
			<div
				style={{
					display: "flex",
					flexWrap: "wrap",
					justifyContent: "flex-end",
					gap: theme.space.swatchGap,
				}}
			>
				<div
					style={{
						display: "flex",
						gap: theme.space.swatchGap,
						marginRight: "auto",
					}}
				>
					<button
						type="button"
						className="waw-quick-add-toggle"
						aria-label="Set date"
						aria-expanded={open === "date"}
						{...(open === "date" ? { "aria-controls": dateId } : {})}
						onClick={() => toggle("date")}
						style={toggleStyle}
					>
						<ToggleIcon d={calendarPath} />
					</button>
					<button
						type="button"
						className="waw-quick-add-toggle"
						aria-label="Set priority"
						aria-expanded={open === "priority"}
						{...(open === "priority" ? { "aria-controls": priorityId } : {})}
						onClick={() => toggle("priority")}
						style={toggleStyle}
					>
						<ToggleIcon d={flagPath} />
					</button>
				</div>
				<Button variant="secondary" label="Cancel" onPress={onCancel} />
				<Button
					variant="primary"
					label="Add task"
					disabled={!canSubmit}
					onPress={submit}
				/>
			</div>
		</div>
	);
}
