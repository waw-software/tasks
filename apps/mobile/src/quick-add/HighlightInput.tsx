import {
	type HighlightSegment,
	LABEL_HUES,
	labelKey,
	type QuickAddTokenKind,
} from "@waw/api-contract/today";
import { type LabelColor, theme } from "@waw/design-tokens";
import { StyleSheet, Text, TextInput } from "react-native";
import { fontFamilies } from "../fonts";

type KnownLabel = { name: string; color: LabelColor };

export type HighlightInputProps = {
	text: string;
	segments: HighlightSegment[];
	onTextChange: (text: string) => void;
	onSubmit: () => void;
	errorText?: string;
	/** The known labels: with them, `@label` segments are painted (task-detail only). */
	labels?: readonly KnownLabel[];
};

/** The colours of a label by name (without "@"): a known label its own, an unknown one the next hue. */
export function labelColors(
	name: string,
	labels: readonly KnownLabel[],
): { backgroundColor: string; color: string } {
	const key = labelKey(name);
	const known = labels.find((label) => labelKey(label.name) === key);
	const hue =
		known?.color ??
		(LABEL_HUES[labels.length % LABEL_HUES.length] as LabelColor);
	return { backgroundColor: theme.label[hue].bg, color: theme.label[hue].ink };
}

/** Colours of a highlight or chip, from DESIGN §4. */
export function highlightStyle(
	kind: QuickAddTokenKind,
	priority?: 1 | 2 | 3 | 4,
): { backgroundColor: string; color: string } {
	if (kind === "priority") {
		switch (priority) {
			case 1:
				return {
					backgroundColor: theme.color["accent-tint"],
					color: theme.color["accent-dark"],
				};
			case 2:
				return {
					backgroundColor: theme.color["warning-tint"],
					color: theme.priority[2],
				};
			case 3:
				return {
					backgroundColor: theme.label.blue.bg,
					color: theme.priority[3],
				};
			default:
				return {
					backgroundColor: theme.color.surface,
					color: theme.priority[4],
				};
		}
	}
	return { backgroundColor: theme.color.surface, color: theme.color.ink };
}

function priorityOf(text: string): 1 | 2 | 3 | 4 | undefined {
	const digit = /^p([1-4])$/i.exec(text)?.[1];
	return digit === undefined ? undefined : (Number(digit) as 1 | 2 | 3 | 4);
}

function content(
	text: string,
	segments: HighlightSegment[],
	labels: readonly KnownLabel[] | undefined,
): React.ReactNode {
	if (text === "") return null;
	if (segments.map((segment) => segment.text).join("") !== text) {
		return <Text>{text}</Text>;
	}
	return segments.map((segment, index) => {
		const { kind } = segment;
		if (kind === "label" && labels !== undefined) {
			return (
				<Text
					// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
					key={index}
					testID="segment-label"
					style={labelColors(segment.text.replace(/^@/, ""), labels)}
				>
					{segment.text}
				</Text>
			);
		}
		if (kind === "project" && segment.color !== undefined) {
			return (
				<Text
					// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
					key={index}
					testID="segment-project"
					style={{
						backgroundColor: theme.color.surface,
						color: theme.project[segment.color],
					}}
				>
					{segment.text}
				</Text>
			);
		}
		if (kind === null || kind === "project" || kind === "label") {
			// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
			return <Text key={index}>{segment.text}</Text>;
		}
		const priority = kind === "priority" ? priorityOf(segment.text) : undefined;
		return (
			<Text
				// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
				key={index}
				testID={`segment-${kind}`}
				style={highlightStyle(kind, priority)}
			>
				{segment.text}
			</Text>
		);
	});
}

export function HighlightInput({
	text,
	segments,
	onTextChange,
	onSubmit,
	errorText,
	labels,
}: HighlightInputProps): React.JSX.Element {
	return (
		<TextInput
			testID="quick-add-input"
			accessibilityLabel="New task"
			{...(errorText === undefined ? {} : { accessibilityHint: errorText })}
			multiline
			submitBehavior="submit"
			returnKeyType="done"
			spellCheck={false}
			onSubmitEditing={onSubmit}
			onChangeText={(value) => onTextChange(value.replace(/[\r\n]/g, " "))}
			style={[styles.field, errorText !== undefined && styles.fieldError]}
		>
			{content(text, segments, labels)}
		</TextInput>
	);
}

const styles = StyleSheet.create({
	field: {
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.input,
		borderColor: theme.color["border-strong"],
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		lineHeight: theme.type.taskTitleLineHeight,
		color: theme.color.ink,
	},
	fieldError: {
		borderColor: theme.color["accent-text"],
	},
});
