import {
	dueDayLabel,
	type ManualDateChoice,
	type ManualFields,
	manualDueDate,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId } from "react";
import { MonthCalendar } from "../task-detail/MonthCalendar.tsx";
import "../task-detail/task-detail.css";
import { SegmentedChoice } from "../ui/SegmentedChoice.tsx";

export type ParsedManual = {
	dueDate: string | null;
	dueTime: string | null;
	priority: 1 | 2 | 3 | 4 | null;
};

export type DuePickerProps = {
	today: string;
	manual: ManualFields;
	parsed: ParsedManual;
	showTime: boolean;
	onManualChange(manual: ManualFields): void;
	calendar?: { month: string; onMonthChange(month: string): void };
	repeat?: { text: string; onOpen(): void };
};

const shortcuts: readonly { value: ManualDateChoice; label: string }[] = [
	{ value: "today", label: "Today" },
	{ value: "tomorrow", label: "Tomorrow" },
	{ value: "this-weekend", label: "This weekend" },
	{ value: "next-week", label: "Next week" },
];

// Two columns in the 390 px sheet, four in the desktop dialog.
const DATE_OPTION_MIN_WIDTH = 120;

const metaStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

const timeInputStyle: React.CSSProperties = {
	minHeight: theme.size.touchTarget,
	boxSizing: "border-box",
	border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
	borderRadius: theme.radius.input,
	padding: `0 ${theme.space.inputInline}px`,
	font: "inherit",
	color: theme.color.ink,
	background: theme.color.bg,
};

// The row uses the state classes of task-detail.css, which read these variables.
const repeatRowStyle = {
	"--waw-bg": theme.color.bg,
	"--waw-ink": theme.color.ink,
	"--waw-bg-hover": theme.color.surface,
	"--waw-bg-active": theme.color.divider,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	display: "flex",
	alignItems: "center",
	justifyContent: "space-between",
	minHeight: theme.size.touchTarget,
	boxSizing: "border-box",
	padding: `0 ${theme.space.inputInline}px`,
	borderRadius: theme.radius.button,
	textAlign: "start",
} as React.CSSProperties;

export function DuePicker({
	today,
	manual,
	parsed,
	showTime,
	onManualChange,
	calendar,
	repeat,
}: DuePickerProps): React.JSX.Element {
	const timeId = useId();
	const date =
		manual.dueDate === "none" ? null : (manual.dueDate ?? parsed.dueDate);
	let selected: ManualDateChoice | "none" | null = null;
	if (manual.dueDate === "none") selected = "none";
	else if (date !== null) {
		selected =
			shortcuts.find(({ value }) => manualDueDate(value, today) === date)
				?.value ?? null;
	}
	const options: readonly {
		value: ManualDateChoice | "none";
		label: string;
		disabled?: boolean;
	}[] = [
		...shortcuts.map(({ value, label }) => ({
			value,
			label,
			disabled: manualDueDate(value, today) === null,
		})),
		{ value: "none", label: "No date" },
	];
	const choose = (value: ManualDateChoice | "none") => {
		if (value === "none") {
			onManualChange(
				manual.priority === undefined
					? { dueDate: "none" }
					: { dueDate: "none", priority: manual.priority },
			);
			return;
		}
		const next = manualDueDate(value, today);
		if (next !== null) onManualChange({ ...manual, dueDate: next });
	};
	const timeValue =
		date === null || manual.dueTime === "none"
			? ""
			: (manual.dueTime ?? parsed.dueTime ?? "");
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.segmentGap,
			}}
		>
			<SegmentedChoice<ManualDateChoice | "none">
				label="Due date"
				options={options}
				value={selected}
				onValueChange={choose}
				minOptionWidth={DATE_OPTION_MIN_WIDTH}
			/>
			<p role="status" style={metaStyle}>
				{date === null ? "No date" : `Due ${dueDayLabel(date, today)}`}
			</p>
			{calendar === undefined ? null : (
				<MonthCalendar
					month={calendar.month}
					selected={date}
					today={today}
					onSelect={(day) => onManualChange({ ...manual, dueDate: day })}
					onMonthChange={calendar.onMonthChange}
				/>
			)}
			{showTime ? (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.segmentGap,
					}}
				>
					<label htmlFor={timeId} style={metaStyle}>
						Time
					</label>
					<input
						id={timeId}
						type="time"
						className="waw-quick-add-time"
						value={timeValue}
						disabled={date === null}
						onChange={(event) =>
							onManualChange({
								...manual,
								dueTime:
									event.target.value === "" ? "none" : event.target.value,
							})
						}
						style={timeInputStyle}
					/>
				</div>
			) : null}
			{repeat === undefined ? null : (
				<button
					type="button"
					className="waw-task-detail-row"
					onClick={repeat.onOpen}
					style={repeatRowStyle}
				>
					<span>Repeat</span>
					<span style={{ color: theme.color.muted }}>
						{repeat.text}
						<svg
							aria-hidden="true"
							width={theme.size.navIcon}
							height={theme.size.navIcon}
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth={2}
							strokeLinecap="round"
							strokeLinejoin="round"
							style={{ verticalAlign: "middle" }}
						>
							<path d="M9 6l6 6-6 6" />
						</svg>
					</span>
				</button>
			)}
		</div>
	);
}
