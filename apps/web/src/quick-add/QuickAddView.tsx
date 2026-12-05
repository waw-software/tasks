import {
	type HighlightSegment,
	type LabelView,
	labelKey,
	type ManualFields,
	type QuickAddChip,
	recurrenceText,
	repeatOptions,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useRef, useState } from "react";
import {
	LabelPicker,
	type LabelPickerProps,
} from "../task-detail/LabelPicker.tsx";
import { RepeatPicker } from "../task-detail/RepeatPicker.tsx";
import { Button } from "../ui/Button.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import { DuePicker, type ParsedManual } from "./DuePicker.tsx";
import {
	HighlightField,
	highlightStyle,
	labelHues,
} from "./HighlightField.tsx";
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
	labels?: { known: readonly LabelView[]; picker: LabelPickerProps };
	calendar?: { month: string; onMonthChange(month: string): void };
	repeat?: { rule: string | null };
};

function repeatTextOf(rule: string | null, date: string | null): string {
	if (rule === null) return "Never";
	const named =
		date === null
			? undefined
			: repeatOptions(date).find((option) => option.rule === rule);
	return named?.label ?? recurrenceText(rule) ?? "Custom";
}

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
const tagPath =
	"M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z M7.5 7.5h.01";

type Panel = "date" | "priority" | "labels" | "repeat";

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
	labels,
	calendar,
	repeat,
}: QuickAddViewProps): React.JSX.Element {
	const errorId = useId();
	const dateId = useId();
	const priorityId = useId();
	const labelsId = useId();
	const [open, setOpen] = useState<Panel | null>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const toggle = (which: Panel) =>
		setOpen((current) => (current === which ? null : which));
	useEffect(() => {
		if (open === null) return;
		const panel = panelRef.current;
		const target =
			panel?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ??
			panel?.querySelector<HTMLInputElement>(
				'input[type="radio"]:not(:disabled)',
			) ??
			panel?.querySelector<HTMLInputElement>('input[type="search"]');
		target?.focus();
	}, [open]);
	const date =
		manual.dueDate === "none" ? null : (manual.dueDate ?? parsed.dueDate);
	const time =
		date === null || manual.dueTime === "none"
			? null
			: (manual.dueTime ?? parsed.dueTime);
	const onDueChange = (next: ManualFields) =>
		onManualChange(
			next.dueDate === "none" && manual.labels !== undefined
				? { ...next, labels: manual.labels }
				: next,
		);
	const hues =
		labels === undefined
			? undefined
			: labelHues(labels.known, [
					...segments.flatMap((segment) =>
						segment.kind === "label" ? [segment.text] : [],
					),
					...chips.flatMap((chip) =>
						chip.kind === "label" ? [chip.text] : [],
					),
				]);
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
				{...(labels === undefined ? {} : { labels: labels.known })}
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
						{chips.map(({ kind, priority, color, text: chipText }, index) => {
							const hue =
								kind === "label"
									? hues?.get(labelKey(chipText.replace(/^@/, "")))
									: undefined;
							return (
								<li
									// biome-ignore lint/suspicious/noArrayIndexKey: chips have no id
									key={`${kind}-${index}`}
									data-kind={kind}
									data-priority={priority}
									data-color={kind === "project" ? color : hue}
									style={{
										...chipStyle,
										...highlightStyle(kind, priority, hue),
										...(kind === "project" && color !== undefined
											? { gap: theme.space.chipBlock * 2 }
											: {}),
									}}
								>
									{kind === "project" && color !== undefined ? (
										<ProjectMarker color={color} />
									) : null}
									{chipText}
								</li>
							);
						})}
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
						onManualChange={onDueChange}
						{...(calendar === undefined ? {} : { calendar })}
						{...(repeat === undefined
							? {}
							: {
									repeat: {
										text: repeatTextOf(repeat.rule, date),
										onOpen: () => setOpen("repeat"),
									},
								})}
					/>
				</div>
			) : null}
			{open === "repeat" && repeat !== undefined ? (
				<div ref={panelRef}>
					<RepeatPicker
						dueDate={date}
						dueTime={time}
						rule={repeat.rule}
						today={today}
						onDone={(rule) => {
							onManualChange({ ...manual, recurrence: rule ?? "none" });
							setOpen("date");
						}}
						onCancel={() => setOpen("date")}
					/>
				</div>
			) : null}
			{open === "labels" && labels !== undefined ? (
				<div id={labelsId} ref={panelRef}>
					<LabelPicker
						{...labels.picker}
						onDone={() => {
							setOpen(null);
							labels.picker.onDone();
						}}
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
						aria-expanded={open === "date" || open === "repeat"}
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
					{labels === undefined ? null : (
						<button
							type="button"
							className="waw-quick-add-toggle"
							aria-label="Set labels"
							aria-expanded={open === "labels"}
							{...(open === "labels" ? { "aria-controls": labelsId } : {})}
							onClick={() => toggle("labels")}
							style={toggleStyle}
						>
							<ToggleIcon d={tagPath} />
						</button>
					)}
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
