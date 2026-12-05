import type { ManualDateChoice, ManualFields } from "@waw/api-contract/today";
import { manualDueDate } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import {
	TextInput as NativeTextInput,
	Pressable,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { MonthCalendar } from "../task-detail/MonthCalendar";

export type DuePickerProps = {
	today: string;
	manual: ManualFields;
	parsedDate: boolean;
	parsedTime: string | null;
	showTime: boolean;
	onManualChange: (manual: ManualFields) => void;
	onTimeInvalidChange: (invalid: boolean) => void;
	calendar?: { month: string; onMonthChange: (month: string) => void };
	repeat?: { text: string; onOpen: () => void };
	showHeading?: boolean;
};

const choices: readonly { choice: ManualDateChoice; label: string }[] = [
	{ choice: "today", label: "Today" },
	{ choice: "tomorrow", label: "Tomorrow" },
	{ choice: "this-weekend", label: "This weekend" },
	{ choice: "next-week", label: "Next week" },
];

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

const timePattern = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const timeError = "Enter a time as HH:MM.";

function detailOf(choice: ManualDateChoice, date: string): string {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	if (choice === "next-week") return `${day} ${months[month - 1]}`;
	const value = new Date(0);
	value.setUTCFullYear(year, month - 1, day);
	return weekdays[value.getUTCDay()] as string;
}

export function dayText(date: string, today: string): string {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const value = new Date(0);
	value.setUTCFullYear(year, month - 1, day);
	const text = `${weekdays[value.getUTCDay()]} ${day} ${months[month - 1]}`;
	return date.slice(0, 4) === today.slice(0, 4) ? text : `${text} ${year}`;
}

export function DuePicker({
	today,
	manual,
	parsedDate,
	parsedTime,
	showTime,
	onManualChange,
	onTimeInvalidChange,
	calendar,
	repeat,
	showHeading = true,
}: DuePickerProps) {
	const dates = choices.map(({ choice, label }) => ({
		choice,
		label,
		date: manualDueDate(choice, today),
	}));
	const [pressed, setPressed] = useState<ManualDateChoice | null>(null);
	const matching = dates.filter(
		({ date }) => date !== null && date === manual.dueDate,
	);
	const shown =
		matching.find(({ choice }) => choice === pressed)?.choice ??
		matching[0]?.choice ??
		null;
	const noDate = manual.dueDate === "none";
	const hasDate =
		manual.dueDate === undefined ? parsedDate : manual.dueDate !== "none";

	const keptTime =
		manual.dueTime && manual.dueTime !== "none" ? manual.dueTime : "";
	const [draft, setDraft] = useState(keptTime);
	useEffect(() => {
		setDraft(keptTime);
	}, [keptTime]);
	const invalid = draft.trim() !== "" && !timePattern.test(draft.trim());
	const reportInvalid = useRef(onTimeInvalidChange);
	reportInvalid.current = onTimeInvalidChange;
	useEffect(() => {
		reportInvalid.current(invalid);
		return () => reportInvalid.current(false);
	}, [invalid]);

	const pressNoDate = () => {
		setPressed(null);
		const next: ManualFields = { dueDate: "none" };
		if (manual.priority !== undefined) next.priority = manual.priority;
		onManualChange(next);
	};

	const changeTime = (value: string) => {
		setDraft(value);
		const trimmed = value.trim();
		if (trimmed === "") {
			onManualChange({ ...manual, dueTime: "none" });
			return;
		}
		const match = timePattern.exec(trimmed);
		if (match) {
			onManualChange({
				...manual,
				dueTime: `${(match[1] as string).padStart(2, "0")}:${match[2]}`,
			});
		}
	};

	const timeRow = showTime && (
		<View style={styles.timeRow}>
			<Text style={styles.timeLabel}>Time</Text>
			<NativeTextInput
				testID="quick-add-time"
				accessibilityLabel="Time"
				accessibilityState={{ disabled: !hasDate }}
				editable={hasDate}
				value={draft}
				accessibilityHint={invalid ? timeError : undefined}
				onChangeText={changeTime}
				onEndEditing={() => setDraft(keptTime)}
				placeholder={
					manual.dueTime === "none" ? "HH:MM" : (parsedTime ?? "HH:MM")
				}
				placeholderTextColor={theme.color.muted}
				keyboardType="numbers-and-punctuation"
				maxLength={5}
				style={[styles.input, !hasDate && styles.inputDisabled]}
			/>
			{invalid && <Text style={styles.timeError}>{timeError}</Text>}
		</View>
	);
	const selectedDate =
		typeof manual.dueDate === "string" &&
		/^\d{4}-\d{2}-\d{2}$/.test(manual.dueDate)
			? manual.dueDate
			: null;

	return (
		<View style={styles.group}>
			{calendar ? (
				<View style={styles.topRow}>
					{showHeading ? (
						<Text accessibilityRole="header" style={styles.header}>
							Due date
						</Text>
					) : null}
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="No date"
						onPress={pressNoDate}
						style={styles.noDateButton}
					>
						<Text style={styles.noDateText}>No date</Text>
					</Pressable>
				</View>
			) : (
				<Text accessibilityRole="header" style={styles.header}>
					Due date
				</Text>
			)}
			<View
				accessibilityRole="radiogroup"
				accessibilityLabel="Due date"
				style={styles.choices}
			>
				{dates.map(({ choice, label, date }) => {
					const checked = choice === shown;
					const disabled = date === null;
					return (
						<Pressable
							key={choice}
							accessibilityRole="radio"
							accessibilityLabel={label}
							accessibilityState={{ checked, disabled }}
							disabled={disabled}
							onPress={() => {
								if (date === null) return;
								setPressed(choice);
								onManualChange({ ...manual, dueDate: date });
							}}
							style={[
								styles.card,
								calendar && styles.cardRow,
								checked && styles.cardChecked,
								disabled && styles.cardDisabled,
							]}
						>
							<Text
								style={[
									styles.cardLabel,
									checked && styles.cardTextChecked,
									disabled && styles.mutedText,
								]}
							>
								{label}
							</Text>
							{date !== null && (
								<Text
									style={[styles.detail, checked && styles.cardTextChecked]}
								>
									{detailOf(choice, date)}
								</Text>
							)}
						</Pressable>
					);
				})}
				{!calendar && (
					<Pressable
						accessibilityRole="radio"
						accessibilityLabel="No date"
						accessibilityState={{ checked: noDate, disabled: false }}
						onPress={pressNoDate}
						style={[styles.noDate, noDate && styles.cardChecked]}
					>
						<Text style={[styles.cardLabel, noDate && styles.cardTextChecked]}>
							No date
						</Text>
					</Pressable>
				)}
			</View>
			{calendar && (
				<MonthCalendar
					month={calendar.month}
					selected={selectedDate}
					today={today}
					onSelect={(date) => {
						setPressed(null);
						onManualChange({ ...manual, dueDate: date });
					}}
					onMonthChange={calendar.onMonthChange}
				/>
			)}
			{repeat ? (
				<View style={styles.optionsCard}>
					{timeRow}
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={`Repeat ${repeat.text}`}
						onPress={repeat.onOpen}
						style={styles.repeatRow}
					>
						<Text style={styles.repeatLabel}>Repeat</Text>
						<Text style={styles.repeatValue}>{repeat.text}</Text>
						<View style={styles.chevron} />
					</Pressable>
				</View>
			) : (
				timeRow
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	group: {
		gap: theme.space.segmentGap,
	},
	header: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.group,
		letterSpacing: theme.type.groupLetterSpacing,
		color: theme.color.muted,
	},
	choices: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: theme.space.segmentGap,
	},
	card: {
		flexBasis: "48%",
		flexGrow: 1,
		minHeight: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.card,
		borderColor: theme.color["border-strong"],
		backgroundColor: theme.color.bg,
	},
	cardChecked: {
		backgroundColor: theme.color.ink,
	},
	cardRow: {
		flexDirection: "row",
		justifyContent: "space-between",
		paddingHorizontal: theme.space.inputInline,
	},
	topRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	noDateButton: {
		minHeight: theme.size.touchTarget,
		marginLeft: "auto",
		justifyContent: "center",
		paddingHorizontal: theme.space.textButtonInline,
	},
	noDateText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color["accent-text"],
	},
	optionsCard: {
		gap: theme.space.fieldGap,
		padding: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.card,
		borderColor: theme.color["border-strong"],
		backgroundColor: theme.color.bg,
	},
	repeatRow: {
		minHeight: theme.size.touchTarget,
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.fieldGap,
	},
	repeatLabel: {
		flex: 1,
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.controlSupport,
		color: theme.color.ink,
	},
	repeatValue: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	chevron: {
		width: theme.size.focusRing * 4,
		height: theme.size.focusRing * 4,
		borderTopWidth: theme.size.focusRing,
		borderRightWidth: theme.size.focusRing,
		borderColor: theme.color.muted,
		transform: [{ rotate: "45deg" }],
	},
	cardDisabled: {
		borderStyle: "dashed",
		backgroundColor: theme.color.surface,
	},
	noDate: {
		flexBasis: "100%",
		minHeight: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.card,
		borderColor: theme.color["border-strong"],
		backgroundColor: theme.color.bg,
	},
	cardLabel: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.controlSupport,
		color: theme.color.ink,
	},
	detail: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	cardTextChecked: {
		color: theme.color.bg,
	},
	mutedText: {
		color: theme.color.muted,
	},
	timeRow: {
		gap: theme.space.fieldGap,
	},
	timeLabel: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	input: {
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.input,
		borderColor: theme.color["border-strong"],
		backgroundColor: theme.color.surface,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	timeError: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color["accent-text"],
	},
	inputDisabled: {
		color: theme.color.muted,
	},
});
