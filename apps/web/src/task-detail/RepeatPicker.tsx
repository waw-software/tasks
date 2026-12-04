import {
	type CustomRepeat,
	nextDueDate as computeNextDueDate,
	customRule,
	nextOccurrenceLine,
	parseCustom,
	repeatOptions,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { OptionList } from "../ui/OptionList.tsx";
import "./task-detail.css";

export type RepeatPickerProps = {
	dueDate: string | null;
	dueTime: string | null;
	rule: string | null;
	today: string;
	/** The server's next date of the saved `rule` with the saved `dueDate`. */
	nextDueDate?: string | null;
	onDone(rule: string | null): void;
	onCancel(): void;
};

type Unit = CustomRepeat["unit"];
type Weekday = NonNullable<CustomRepeat["weekday"]>;

const UNITS: readonly Unit[] = ["days", "weeks", "months", "years"];
const WEEKDAYS: readonly { code: Weekday; name: string }[] = [
	{ code: "MO", name: "Monday" },
	{ code: "TU", name: "Tuesday" },
	{ code: "WE", name: "Wednesday" },
	{ code: "TH", name: "Thursday" },
	{ code: "FR", name: "Friday" },
	{ code: "SA", name: "Saturday" },
	{ code: "SU", name: "Sunday" },
	{ code: "weekdays", name: "Weekdays" },
];
const CODE_OF_DAY: readonly Weekday[] = [
	"SU",
	"MO",
	"TU",
	"WE",
	"TH",
	"FR",
	"SA",
];
const UNDATED_LABELS = [
	"Never",
	"Every day",
	"Every week",
	"Every month",
	"Custom",
];
const CUSTOM = "4";

// Colours of the state rules in task-detail.css, as in TaskDetailView.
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

const fieldStyle: React.CSSProperties = {
	boxSizing: "border-box",
	minHeight: theme.size.touchTarget,
	padding: `${theme.space.chipBlock * 2}px ${theme.space.chipInline}px`,
	border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
	borderRadius: theme.radius.input,
	background: theme.color.bg,
	color: theme.color.ink,
	fontFamily: `${theme.font.body}, system-ui, sans-serif`,
	fontSize: theme.type.bodyMin,
};

const rowStyle: React.CSSProperties = {
	display: "flex",
	alignItems: "center",
	gap: theme.space.optionGap,
	color: theme.color.ink,
	fontSize: theme.type.bodyMin,
};

export function RepeatPicker(props: RepeatPickerProps): React.JSX.Element {
	const { dueDate, dueTime, rule, today, onDone, onCancel } = props;
	const everyId = useId();
	const anchor = dueDate === null ? null : new Date(`${dueDate}T00:00:00Z`);
	const options =
		dueDate === null
			? UNDATED_LABELS.map((label) => ({ label, rule: null as string | null }))
			: repeatOptions(dueDate);

	const initialIndex = (): number => {
		if (dueDate === null || rule === null) return 0;
		const found = options.findIndex(
			(o) => o.rule === rule && o.rule !== "custom",
		);
		if (found >= 0) return found;
		return parseCustom(rule) === null ? 0 : Number(CUSTOM);
	};
	const saved = rule === null ? null : parseCustom(rule);
	const [touched, setTouched] = useState(false);
	const [choice, setChoiceState] = useState(String(initialIndex()));
	const [text, setTextState] = useState(saved === null ? "1" : String(saved.n));
	const [unit, setUnitState] = useState<Unit>(saved?.unit ?? "weeks");
	const [weekday, setWeekdayState] = useState<Weekday>(
		saved?.weekday ?? CODE_OF_DAY[anchor?.getUTCDay() ?? 1] ?? "MO",
	);
	const [monthDay, setMonthDayState] = useState(
		saved?.monthDay ?? anchor?.getUTCDate() ?? 1,
	);
	// Any edit hands the rule over from the saved one to the one the fields describe.
	const edit =
		<T,>(set: (value: T) => void) =>
		(value: T): void => {
			setTouched(true);
			set(value);
		};
	const setChoice = edit(setChoiceState);
	const setText = edit(setTextState);
	const setUnit = edit(setUnitState);
	const setWeekday = edit(setWeekdayState);
	const setMonthDay = edit(setMonthDayState);

	const custom = choice === CUSTOM;
	const single = Number(text) === 1;
	const customValue = customRule({
		n: text.trim() === "" ? Number.NaN : Number(text),
		unit,
		...(unit === "weeks" && single ? { weekday } : {}),
		...(unit === "months" && single ? { monthDay } : {}),
	});
	const currentRule: string | null = custom
		? customValue
		: (options[Number(choice)]?.rule ?? null);
	const effectiveRule = dueDate === null ? null : touched ? currentRule : rule;

	let next: string | null = null;
	if (dueDate !== null && effectiveRule !== null) {
		next =
			effectiveRule === rule && typeof props.nextDueDate === "string"
				? props.nextDueDate
				: computeNextDueDate(effectiveRule, dueDate, today);
	}
	const dueOption = options[3]?.label.replace(/^Every month /, "") ?? "";
	const weekOption = options[2]?.label.replace(/^Every week /, "") ?? "";
	let helper: string | undefined;
	if (dueDate === null) helper = "Pick a date first.";
	else if (next !== null) helper = nextOccurrenceLine(next, dueTime, today);

	return (
		<div
			style={{
				...cssVars,
				display: "flex",
				flexDirection: "column",
				gap: theme.space.segmentGap,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
				color: theme.color.ink,
			}}
		>
			<header style={{ display: "flex", alignItems: "center" }}>
				<button
					type="button"
					className="waw-task-detail-icon-button"
					aria-label="Back"
					onClick={onCancel}
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						width: theme.size.touchTarget,
						height: theme.size.touchTarget,
						padding: 0,
						border: "none",
						background: "transparent",
						color: theme.color.ink,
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
						strokeLinejoin="round"
					>
						<path d="M15 18l-6-6 6-6" />
					</svg>
				</button>
				<h1
					style={{
						margin: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.sectionMax,
						fontWeight: theme.font.semibold,
					}}
				>
					Repeat
				</h1>
			</header>
			<OptionList
				mode="single"
				label="Repeat"
				value={choice}
				onValueChange={setChoice}
				{...(helper === undefined ? {} : { helperText: helper })}
				options={options.map((o, i) => ({
					value: String(i),
					label: o.label,
					disabled: dueDate === null,
				}))}
			/>
			{custom && dueDate !== null ? (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.segmentGap,
					}}
				>
					<div style={rowStyle}>
						<label htmlFor={everyId}>Every</label>
						<input
							id={everyId}
							type="number"
							min={1}
							max={999}
							value={text}
							onChange={(e) => setText(e.target.value)}
							style={{ ...fieldStyle, width: theme.size.touchTarget * 2 }}
						/>
						<select
							aria-label="Unit"
							value={unit}
							onChange={(e) => setUnit(e.target.value as Unit)}
							style={fieldStyle}
						>
							{UNITS.map((u) => (
								<option key={u} value={u}>
									{u}
								</option>
							))}
						</select>
					</div>
					{unit === "weeks" && single ? (
						<select
							aria-label="On"
							value={weekday}
							onChange={(e) => setWeekday(e.target.value as Weekday)}
							style={fieldStyle}
						>
							{WEEKDAYS.map((w) => (
								<option key={w.code} value={w.code}>
									{w.name}
								</option>
							))}
						</select>
					) : null}
					{unit === "months" && single ? (
						<select
							aria-label="Day"
							value={monthDay}
							onChange={(e) => setMonthDay(Number(e.target.value))}
							style={fieldStyle}
						>
							{Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
								<option key={d} value={d}>
									{d}
								</option>
							))}
						</select>
					) : null}
					{unit === "weeks" && !single ? (
						<span style={rowStyle}>{weekOption}</span>
					) : null}
					{unit === "months" && !single ? (
						<span style={rowStyle}>{dueOption}</span>
					) : null}
				</div>
			) : null}
			<Button
				variant="primary"
				label="Done"
				fullWidth
				disabled={dueDate === null || (custom && customValue === null)}
				onPress={() => onDone(effectiveRule)}
			/>
		</div>
	);
}
