import {
	checkLabelName,
	type LabelCountView,
	labelPickerRows,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { type ComponentRef, useRef, useState } from "react";
import {
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { PriorityPicker } from "../quick-add/PriorityPicker";
import { Button } from "../ui/Button";
import { OptionList } from "../ui/OptionList";

export type PriorityLabelsScreenProps = {
	priority: 1 | 2 | 3 | 4;
	onPriorityChange(p: 1 | 2 | 3 | 4): void;
	labels: LabelCountView[];
	selected: string[];
	pending: boolean;
	onToggle(name: string): void;
	onCreate(name: string): void;
	onDone(): void;
	onBack(): void;
	error?: string;
};

const NAME_RULE_TEXT = "Use letters, digits, _ and - (up to 64).";
const SEARCH_LABEL = "Find or create a label";

export function PriorityLabelsScreen({
	priority,
	onPriorityChange,
	labels,
	selected,
	pending,
	onToggle,
	onCreate,
	onDone,
	onBack,
	error,
}: PriorityLabelsScreenProps): React.JSX.Element {
	const [query, setQuery] = useState("");
	const searchRef = useRef<ComponentRef<typeof TextInput>>(null);
	const { rows, create, full } = labelPickerRows(labels, selected, query);
	const checkedNames = rows.filter((r) => r.checked).map((r) => r.label.name);
	const trimmed = query.trim();
	const cleaned = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
	const invalid = cleaned !== "" && !checkLabelName(cleaned).ok;
	const canCreate = !full && !pending;

	function createLabel() {
		if (!canCreate) return;
		if (create !== null) {
			onCreate(create);
			setQuery("");
			return;
		}
		if (cleaned === "") searchRef.current?.focus();
	}

	return (
		<View style={styles.screen}>
			<ScrollView
				contentInsetAdjustmentBehavior="automatic"
				keyboardShouldPersistTaps="handled"
				style={styles.body}
				contentContainerStyle={styles.content}
			>
				<View style={styles.header}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Back"
						onPress={onBack}
						style={({ pressed }) => [styles.back, pressed && styles.pressed]}
					>
						<View style={[styles.stroke, styles.strokeDown]} />
						<View style={[styles.stroke, styles.strokeUp]} />
					</Pressable>
					<Text accessibilityRole="header" style={styles.title}>
						Priority and labels
					</Text>
				</View>
				<PriorityPicker
					priority={priority}
					onPriorityChange={onPriorityChange}
				/>
				<View style={styles.search}>
					<View accessible={false} style={styles.glass}>
						<View style={styles.lens} />
						<View style={styles.handle} />
					</View>
					<TextInput
						ref={searchRef}
						accessibilityLabel={SEARCH_LABEL}
						placeholder={SEARCH_LABEL}
						placeholderTextColor={theme.color.muted}
						value={query}
						onChangeText={setQuery}
						onSubmitEditing={createLabel}
						autoCapitalize="none"
						autoCorrect={false}
						returnKeyType="done"
						style={styles.input}
					/>
				</View>
				<OptionList
					mode="multiple"
					label="LABELS"
					options={rows.map(({ label, checked }) => ({
						value: label.name,
						label: `@${label.name}`,
						labelColor: label.color,
						detail:
							label.openTasks === 1 ? "1 task" : `${label.openTasks} tasks`,
						disabled: full && !checked,
					}))}
					value={checkedNames}
					onValueChange={(next) => {
						const added = next.find((name) => !checkedNames.includes(name));
						const removed = checkedNames.find((name) => !next.includes(name));
						const name = added ?? removed;
						if (name !== undefined) onToggle(name);
					}}
					{...(full ? { helperText: "Up to 20 labels." } : {})}
					{...(canCreate
						? { action: { label: "New label", onPress: createLabel } }
						: {})}
				/>
				{invalid ? (
					<Text accessibilityRole="alert" style={styles.alert}>
						{NAME_RULE_TEXT}
					</Text>
				) : null}
				{error ? (
					<Text accessibilityRole="alert" style={styles.alert}>
						{error}
					</Text>
				) : null}
			</ScrollView>
			<View style={styles.footer}>
				<Button
					variant="primary"
					label="Done"
					fullWidth
					disabled={pending}
					onPress={onDone}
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
	body: {
		flex: 1,
	},
	content: {
		gap: theme.space.overlayGap,
		padding: theme.space.sheetPadding,
	},
	search: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.fieldGap,
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.buttonInline,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.input,
		backgroundColor: theme.color.bg,
	},
	glass: {
		width: theme.size.navIcon,
		height: theme.size.navIcon,
	},
	lens: {
		width: theme.size.navIcon * 0.7,
		height: theme.size.navIcon * 0.7,
		borderWidth: theme.size.focusRing,
		borderRadius: theme.radius.pill,
		borderColor: theme.color.muted,
	},
	handle: {
		position: "absolute",
		right: 0,
		bottom: 2,
		width: theme.size.focusRing,
		height: theme.size.navIcon * 0.35,
		backgroundColor: theme.color.muted,
		transform: [{ rotate: "-45deg" }],
	},
	input: {
		flex: 1,
		minHeight: theme.size.touchTarget,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	alert: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.ink,
	},
	footer: {
		paddingHorizontal: theme.space.sheetPadding,
		paddingTop: theme.space.fieldGap,
		paddingBottom: theme.space.sheetBottom,
	},
});
