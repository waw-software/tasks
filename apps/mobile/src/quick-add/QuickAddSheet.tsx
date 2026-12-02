import type {
	HighlightSegment,
	ManualFields,
	QuickAddChip,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { TabBarIcon } from "../ui/TabBarIcons";
import { DuePicker } from "./DuePicker";
import { HighlightInput, highlightStyle } from "./HighlightInput";
import { PriorityPicker } from "./PriorityPicker";

export const QUICK_ADD_HINT = "Type it the way you say it: dates, p1 to p4.";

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
};

type Picker = "date" | "priority";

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
}: QuickAddSheetProps): React.JSX.Element {
	const [picker, setPicker] = useState<Picker | null>(null);
	const toggle = (next: Picker) =>
		setPicker((current) => (current === next ? null : next));
	const [timeInvalid, setTimeInvalid] = useState(false);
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
							{chips.map(({ kind, priority, text: chipText }, index) => {
								const colours = highlightStyle(kind, priority);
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
						parsedDate={chips.some(
							(chip) => chip.kind === "date" || chip.kind === "recurrence",
						)}
						parsedTime={
							chips.find((chip) => chip.kind === "time")?.text ?? null
						}
						showTime={showTime}
						onManualChange={onManualChange}
						onTimeInvalidChange={setTimeInvalid}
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
