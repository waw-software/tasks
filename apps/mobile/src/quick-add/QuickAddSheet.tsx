import {
	type HighlightSegment,
	LABEL_HUES,
	type LabelCountView,
	labelKey,
	type ManualFields,
	type QuickAddChip,
	recurrenceText,
} from "@waw/api-contract/today";
import { type LabelColor, theme } from "@waw/design-tokens";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { PriorityLabelsScreen } from "../task-detail/PriorityLabelsScreen";
import { RepeatScreen } from "../task-detail/RepeatScreen";
import { Button } from "../ui/Button";
import { ProjectMarker } from "../ui/ProjectMarker";
import { Sheet } from "../ui/Sheet";
import { TabBarIcon } from "../ui/TabBarIcons";
import { DuePicker } from "./DuePicker";
import { HighlightInput, highlightStyle, labelColors } from "./HighlightInput";
import { PriorityPicker } from "./PriorityPicker";

export const QUICK_ADD_HINT = "Type it the way you say it: dates, p1 to p4.";

export type QuickAddPicker = "date" | "priority" | "labels" | "repeat";

export type QuickAddDetailProps = {
	/** The known labels: their colours and the picker rows. */
	labels: LabelCountView[];
};

export type QuickAddSheetProps = {
	open: boolean;
	onAfterClose?: () => void;
	text: string;
	onTextChange: (text: string) => void;
	segments: HighlightSegment[];
	chips: QuickAddChip[];
	manual: ManualFields;
	onManualChange: (manual: ManualFields) => void;
	showTime: boolean;
	today: string;
	hintText: string;
	shortcutBadge?: string;
	pending: boolean;
	error?: string;
	onSubmit: () => void;
	onCancel: () => void;
	/** Controlled when given; otherwise the sheet keeps the open picker itself. */
	picker?: QuickAddPicker | null;
	onPickerChange?: (picker: QuickAddPicker | null) => void;
	/** Present only with the capability task-detail. */
	detail?: QuickAddDetailProps;
	/** What the parser understood of the current text (null each when none or stale); with `detail`. */
	parsed?: QuickAddParsed;
};

export type QuickAddParsed = {
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
};

export function QuickAddSheet({
	open,
	onAfterClose,
	text,
	onTextChange,
	segments,
	chips,
	manual,
	onManualChange,
	showTime,
	today,
	hintText,
	shortcutBadge,
	pending,
	error,
	onSubmit,
	onCancel,
	picker: controlledPicker,
	onPickerChange,
	detail,
	parsed,
}: QuickAddSheetProps): React.JSX.Element {
	const [ownPicker, setOwnPicker] = useState<QuickAddPicker | null>(null);
	const picker = controlledPicker === undefined ? ownPicker : controlledPicker;
	const setPicker = (next: QuickAddPicker | null) => {
		if (controlledPicker === undefined) setOwnPicker(next);
		onPickerChange?.(next);
	};
	const toggle = (next: QuickAddPicker) =>
		setPicker(picker === next ? null : next);
	const [localLabels, setLocalLabels] = useState<LabelCountView[]>([]);
	const [monthPick, setMonthPick] = useState<string | null>(null);
	const [timeInvalid, setTimeInvalid] = useState(false);
	const knownLabels =
		detail === undefined ? undefined : [...detail.labels, ...localLabels];
	const manualDate =
		manual.dueDate === undefined || manual.dueDate === "none"
			? null
			: manual.dueDate;
	const parsedDate = chips.some(
		(chip) => chip.kind === "date" || chip.kind === "recurrence",
	);
	const effectiveDate =
		manualDate ??
		(manual.dueDate === "none"
			? null
			: parsed !== undefined
				? parsed.dueDate
				: parsedDate
					? today
					: null);
	const month = monthPick ?? (effectiveDate ?? today).slice(0, 7);
	const manualRule =
		manual.recurrence === undefined || manual.recurrence === "none"
			? null
			: manual.recurrence;
	const repeatRule =
		manualRule ??
		(manual.recurrence === "none" || manual.dueDate === "none"
			? null
			: (parsed?.recurrence ?? null));
	const repeatTime =
		manual.dueTime === "none"
			? null
			: (manual.dueTime ?? parsed?.dueTime ?? null);
	const parsedRepeat = chips.find((chip) => chip.kind === "recurrence")?.text;
	const repeatText =
		manual.recurrence === "none"
			? "Never"
			: manual.recurrence !== undefined
				? (recurrenceText(manual.recurrence) ?? "Custom")
				: manual.dueDate === "none"
					? "Never"
					: (parsedRepeat ?? "Never");
	const parsedPriority = chips.find(
		(chip) => chip.kind === "priority",
	)?.priority;
	const changeManual = (next: ManualFields) => {
		if (detail !== undefined && next.dueDate === "none") {
			const kept: ManualFields = { dueDate: "none" };
			if (next.priority !== undefined) kept.priority = next.priority;
			if (manual.labels !== undefined) kept.labels = manual.labels;
			onManualChange(kept);
			return;
		}
		onManualChange(next);
	};
	const toggleLabel = (name: string) => {
		const current = manual.labels ?? [];
		const key = labelKey(name);
		onManualChange({
			...manual,
			labels: current.some((label) => labelKey(label) === key)
				? current.filter((label) => labelKey(label) !== key)
				: [...current, name],
		});
	};
	const createLabel = (name: string) => {
		const current = manual.labels ?? [];
		if (knownLabels !== undefined) {
			const key = labelKey(name);
			if (!knownLabels.some((label) => labelKey(label.name) === key)) {
				setLocalLabels([
					...localLabels,
					{
						id: `local-${key}`,
						name,
						color: LABEL_HUES[
							knownLabels.length % LABEL_HUES.length
						] as LabelColor,
						openTasks: 0,
					},
				]);
			}
		}
		if (!current.some((label) => labelKey(label) === labelKey(name))) {
			onManualChange({ ...manual, labels: [...current, name] });
		}
	};
	const canSubmit = !pending && !timeInvalid && text.trim() !== "";
	const submit = () => {
		if (canSubmit) onSubmit();
	};

	return (
		<Sheet
			open={open}
			title="New task"
			onDismiss={() => onCancel()}
			{...(onAfterClose ? { onAfterClose } : {})}
		>
			<View style={styles.content}>
				{shortcutBadge === undefined ? null : (
					<Text style={styles.badge}>{shortcutBadge}</Text>
				)}
				<HighlightInput
					text={text}
					segments={segments}
					onTextChange={onTextChange}
					onSubmit={submit}
					{...(knownLabels === undefined ? {} : { labels: knownLabels })}
					{...(error === undefined ? {} : { errorText: error })}
				/>
				{error === undefined ? null : (
					<Text accessibilityRole="alert" style={styles.error}>
						{error}
					</Text>
				)}
				{chips.length === 0 ? null : (
					<View style={styles.chipGroup}>
						<Text style={styles.caption}>UNDERSTOOD AS</Text>
						<View
							accessibilityRole="list"
							accessibilityLabel="Understood as"
							style={styles.chips}
						>
							{chips.map(({ kind, priority, color, text: chipText }, index) => {
								const colours =
									kind === "label" && knownLabels !== undefined
										? labelColors(chipText.replace(/^@/, ""), knownLabels)
										: highlightStyle(kind, priority);
								return (
									<View
										// biome-ignore lint/suspicious/noArrayIndexKey: chips have no id
										key={`${kind}-${index}`}
										testID={`chip-${kind}`}
										style={[
											styles.chip,
											{ backgroundColor: colours.backgroundColor },
										]}
									>
										{kind === "project" && color !== undefined ? (
											<ProjectMarker color={color} />
										) : null}
										<Text style={[styles.chipText, { color: colours.color }]}>
											{chipText}
										</Text>
									</View>
								);
							})}
						</View>
					</View>
				)}
				<View style={styles.actions}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Set date"
						accessibilityState={{ expanded: picker === "date" }}
						onPress={() => toggle("date")}
						style={styles.action}
					>
						<TabBarIcon icon="today" color={theme.color.ink} />
					</Pressable>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Set priority"
						accessibilityState={{ expanded: picker === "priority" }}
						onPress={() => toggle("priority")}
						style={styles.action}
					>
						<View
							accessibilityElementsHidden
							importantForAccessibility="no-hide-descendants"
							style={styles.flag}
						>
							<View style={styles.flagPole} />
							<View style={styles.flagCloth} />
						</View>
					</Pressable>
					{detail === undefined ? null : (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Set labels"
							onPress={() => setPicker("labels")}
							style={styles.action}
						>
							<Text style={styles.labelMark}>@</Text>
						</Pressable>
					)}
					<View style={styles.spacer} />
					<Button
						variant="primary"
						label="Add task"
						disabled={!canSubmit}
						onPress={submit}
					/>
				</View>
				{picker === "date" ? (
					<DuePicker
						today={today}
						manual={manual}
						parsedDate={parsedDate}
						parsedTime={
							chips.find((chip) => chip.kind === "time")?.text ?? null
						}
						showTime={showTime}
						onManualChange={changeManual}
						onTimeInvalidChange={setTimeInvalid}
						{...(detail === undefined
							? {}
							: {
									calendar: { month, onMonthChange: setMonthPick },
									repeat: {
										text: repeatText,
										onOpen: () => setPicker("repeat"),
									},
								})}
					/>
				) : null}
				{picker === "priority" ? (
					<PriorityPicker
						priority={manual.priority}
						onPriorityChange={(priority) =>
							onManualChange({ ...manual, priority })
						}
					/>
				) : null}
				<Text style={styles.hint}>{hintText}</Text>
				{detail === undefined || knownLabels === undefined ? null : (
					<>
						<Modal
							animationType="slide"
							presentationStyle="fullScreen"
							visible={picker === "labels"}
							onRequestClose={() => setPicker(null)}
						>
							<PriorityLabelsScreen
								priority={manual.priority ?? parsedPriority ?? 4}
								onPriorityChange={(priority) =>
									onManualChange({ ...manual, priority })
								}
								labels={knownLabels}
								selected={manual.labels ?? []}
								pending={false}
								onToggle={toggleLabel}
								onCreate={createLabel}
								onDone={() => setPicker(null)}
								onBack={() => setPicker(null)}
							/>
						</Modal>
						<Modal
							animationType="slide"
							presentationStyle="fullScreen"
							visible={picker === "repeat"}
							onRequestClose={() => setPicker("date")}
						>
							<RepeatScreen
								dueDate={effectiveDate}
								dueTime={repeatTime}
								rule={repeatRule}
								today={today}
								onDone={(rule) => {
									onManualChange({ ...manual, recurrence: rule ?? "none" });
									setPicker("date");
								}}
								onCancel={() => setPicker("date")}
							/>
						</Modal>
					</>
				)}
			</View>
		</Sheet>
	);
}

const styles = StyleSheet.create({
	content: {
		gap: theme.space.overlayGap,
	},
	badge: {
		alignSelf: "flex-end",
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		borderRadius: theme.radius.chip,
		paddingVertical: theme.space.chipBlock,
		paddingHorizontal: theme.space.chipInline,
	},
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color["accent-text"],
	},
	chipGroup: {
		gap: theme.space.chipInline,
	},
	caption: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.group,
		letterSpacing: theme.type.groupLetterSpacing,
		color: theme.color.muted,
	},
	chips: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: theme.space.chipInline,
	},
	chip: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.chipBlock,
		paddingVertical: theme.space.chipBlock,
		paddingHorizontal: theme.space.chipInline,
		borderRadius: theme.radius.chip,
	},
	chipText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.chip,
	},
	actions: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.chipInline,
	},
	action: {
		minWidth: theme.size.touchTarget,
		minHeight: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		borderRadius: theme.radius.card,
	},
	spacer: {
		flex: 1,
	},
	labelMark: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	flag: {
		width: theme.size.pickerMark,
		height: theme.size.pickerMark,
	},
	flagPole: {
		position: "absolute",
		top: 1,
		bottom: 1,
		left: 2,
		width: 2,
		backgroundColor: theme.color.ink,
	},
	flagCloth: {
		position: "absolute",
		top: 2,
		left: 4,
		width: 10,
		height: 7,
		backgroundColor: theme.color.ink,
	},
	hint: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
});
