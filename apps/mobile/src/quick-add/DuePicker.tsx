import type { ManualDateChoice, ManualFields } from "@waw/api-contract/today";
import { manualDueDate } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useState } from "react";
import {
	TextInput as NativeTextInput,
	Pressable,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";

export type DuePickerProps = {
	today: string;
	manual: ManualFields;
	parsedDate: boolean;
	parsedTime: string | null;
	showTime: boolean;
	onManualChange: (manual: ManualFields) => void;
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

export function DuePicker({
	today,
	manual,
	parsedDate,
	parsedTime,
	showTime,
	onManualChange,
}: DuePickerProps) {
	const dates = choices.map(({ choice, label }) => ({
		choice,
		label,
		date: manualDueDate(choice, today),
	}));
	const noDate = manual.dueDate === "none";
	const hasDate =
		manual.dueDate === undefined ? parsedDate : manual.dueDate !== "none";

	const [draft, setDraft] = useState(
		manual.dueTime && manual.dueTime !== "none" ? manual.dueTime : "",
	);
	useEffect(() => {
		setDraft(manual.dueTime && manual.dueTime !== "none" ? manual.dueTime : "");
	}, [manual.dueTime]);

	const pressNoDate = () => {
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

	return (
		<View style={styles.group}>
			<Text accessibilityRole="header" style={styles.header}>
				Due date
			</Text>
			<View
				accessibilityRole="radiogroup"
				accessibilityLabel="Due date"
				style={styles.choices}
			>
				{dates.map(({ choice, label, date }) => {
					const checked = date !== null && manual.dueDate === date;
					const disabled = date === null;
					return (
						<Pressable
							key={choice}
							accessibilityRole="radio"
							accessibilityLabel={label}
							accessibilityState={{ checked, disabled }}
							disabled={disabled}
							onPress={() => {
								if (date !== null) onManualChange({ ...manual, dueDate: date });
							}}
							style={[
								styles.card,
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
			</View>
			{showTime && (
				<View style={styles.timeRow}>
					<Text style={styles.timeLabel}>Time</Text>
					<NativeTextInput
						testID="quick-add-time"
						accessibilityLabel="Time"
						accessibilityState={{ disabled: !hasDate }}
						editable={hasDate}
						value={draft}
						onChangeText={changeTime}
						placeholder={parsedTime ?? "HH:MM"}
						placeholderTextColor={theme.color.muted}
						keyboardType="numbers-and-punctuation"
						maxLength={5}
						style={[styles.input, !hasDate && styles.inputDisabled]}
					/>
				</View>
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
	inputDisabled: {
		color: theme.color.muted,
	},
});
