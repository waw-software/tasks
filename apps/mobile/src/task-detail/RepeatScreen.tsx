import {
	type CustomRepeat,
	nextDueDate as computeNextDueDate,
	customRule,
	nextOccurrenceLine,
	parseCustom,
	repeatOptions,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import {
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";
import { OptionList } from "../ui/OptionList";
import { SegmentedChoice } from "../ui/SegmentedChoice";

export type RepeatScreenProps = {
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

export function RepeatScreen(props: RepeatScreenProps): React.JSX.Element {
	const { dueDate, dueTime, rule, today, onDone, onCancel } = props;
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
	const [dayText, setDayTextState] = useState(
		String(saved?.monthDay ?? anchor?.getUTCDate() ?? 1),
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
	const setDayText = edit(setDayTextState);

	const custom = choice === CUSTOM;
	const single = Number(text) === 1;
	const monthDay = dayText.trim() === "" ? Number.NaN : Number(dayText);
	const monthDayValid =
		Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31;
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
	let line: string | null = null;
	if (dueDate === null) line = "Pick a date first.";
	else if (next !== null) line = nextOccurrenceLine(next, dueTime, today);
	const monthSingle = unit === "months" && single;
	const doneDisabled =
		dueDate === null ||
		(custom && (customValue === null || (monthSingle && !monthDayValid)));

	return (
		<View style={styles.screen}>
			<ScrollView
				contentInsetAdjustmentBehavior="automatic"
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={styles.content}
				style={styles.scroll}
			>
				<View style={styles.header}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Back"
						onPress={onCancel}
						style={({ pressed }) => [styles.back, pressed && styles.pressed]}
					>
						<View style={[styles.stroke, styles.strokeDown]} />
						<View style={[styles.stroke, styles.strokeUp]} />
					</Pressable>
					<Text accessibilityRole="header" style={styles.title}>
						Repeat
					</Text>
				</View>
				<OptionList
					mode="single"
					label="REPEAT"
					value={choice}
					onValueChange={setChoice}
					options={options.map((o, i) => ({
						value: String(i),
						label: o.label,
						disabled: dueDate === null,
					}))}
				/>
				{line === null ? null : <Text style={styles.line}>{line}</Text>}
				{custom && dueDate !== null ? (
					<View style={styles.custom}>
						<View style={styles.row}>
							<Text style={styles.rowLabel}>Every</Text>
							<TextInput
								accessibilityLabel="Every"
								keyboardType="numeric"
								maxLength={4}
								value={text}
								onChangeText={setText}
								style={[styles.field, styles.everyField]}
							/>
						</View>
						<SegmentedChoice
							label="Unit"
							value={unit}
							onValueChange={setUnit}
							options={UNITS.map((u) => ({ value: u, label: u }))}
						/>
						{unit === "weeks" && single ? (
							<OptionList
								mode="single"
								label="On"
								value={weekday}
								onValueChange={setWeekday}
								options={WEEKDAYS.map((w) => ({
									value: w.code,
									label: w.name,
								}))}
							/>
						) : null}
						{monthSingle ? (
							<View style={styles.row}>
								<Text style={styles.rowLabel}>Day</Text>
								<TextInput
									accessibilityLabel="Day"
									keyboardType="numeric"
									maxLength={2}
									value={dayText}
									onChangeText={setDayText}
									style={[styles.field, styles.everyField]}
								/>
							</View>
						) : null}
						{unit === "weeks" && !single ? (
							<Text style={styles.rowLabel}>{weekOption}</Text>
						) : null}
						{unit === "months" && !single ? (
							<Text style={styles.rowLabel}>{dueOption}</Text>
						) : null}
					</View>
				) : null}
			</ScrollView>
			<View style={styles.footer}>
				<Button
					variant="primary"
					label="Done"
					fullWidth
					disabled={doneDisabled}
					onPress={() => onDone(effectiveRule)}
				/>
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	scroll: {
		flex: 1,
	},
	content: {
		gap: theme.space.overlayGap,
		padding: theme.space.sheetPadding,
	},
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.overlayGap,
	},
	back: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.radius.nav,
	},
	pressed: {
		backgroundColor: theme.color.divider,
	},
	// A chevron drawn with two strokes, as Sheet draws its close mark.
	stroke: {
		position: "absolute",
		width: theme.size.navIcon / 2,
		height: theme.size.focusRing,
		backgroundColor: theme.color.ink,
	},
	strokeDown: {
		transform: [{ translateY: -4 }, { rotate: "-45deg" }],
	},
	strokeUp: {
		transform: [{ translateY: 4 }, { rotate: "45deg" }],
	},
	title: {
		flex: 1,
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.sectionMin,
		color: theme.color.ink,
	},
	line: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	custom: {
		gap: theme.space.overlayGap,
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.optionGap,
	},
	rowLabel: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	field: {
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.chipInline,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.input,
		backgroundColor: theme.color.bg,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	everyField: {
		width: theme.size.touchTarget * 2,
	},
	footer: {
		paddingHorizontal: theme.space.sheetPadding,
		paddingTop: theme.space.overlayGap,
		paddingBottom: theme.space.sheetBottom,
	},
});
