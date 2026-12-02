import type {
	HighlightSegment,
	QuickAddTokenKind,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { StyleSheet, Text, TextInput } from "react-native";
import { fontFamilies } from "../fonts";

export type HighlightInputProps = {
	text: string;
	segments: HighlightSegment[];
	onTextChange: (text: string) => void;
	onSubmit: () => void;
	errorText?: string;
};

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

function content(text: string, segments: HighlightSegment[]): React.ReactNode {
	if (text === "") return null;
	if (segments.map((segment) => segment.text).join("") !== text) {
		return <Text>{text}</Text>;
	}
	return segments.map((segment, index) => {
		const { kind } = segment;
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
			{content(text, segments)}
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
