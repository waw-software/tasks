import {
	dueDayLabel,
	type ManualDateChoice,
	type ManualFields,
	manualDueDate,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId } from "react";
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

export function DuePicker({
	today,
	manual,
	parsed,
	showTime,
	onManualChange,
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
		</div>
	);
}
