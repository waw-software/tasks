import { theme } from "@waw/design-tokens";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";

export type TodayCardProps =
	| { variant: "empty" }
	| {
			variant: "all-done";
			tomorrowSentence: string | null;
			showCompleted: boolean;
			onShowCompleted(): void;
			/** Given with the capability upcoming. */
			onPlanWeek?: () => void;
	  };

export function TodayCard(props: TodayCardProps): React.JSX.Element {
	const allDone = props.variant === "all-done";
	return (
		<View
			testID="today-card"
			style={[styles.card, allDone ? styles.allDone : styles.empty]}
		>
			{allDone ? (
				<View
					accessibilityElementsHidden
					importantForAccessibility="no-hide-descendants"
					style={styles.mark}
				>
					<View style={styles.tick} />
				</View>
			) : null}
			<Text accessibilityRole="header" style={styles.title}>
				{allDone ? "Nothing left for today" : "Nothing planned for today"}
			</Text>
			{props.variant === "all-done" ? (
				<>
					<Text style={styles.body}>You closed everything on the list.</Text>
					{props.tomorrowSentence !== null ? (
						<Text style={styles.body}>{props.tomorrowSentence}</Text>
					) : null}
					{props.onPlanWeek ? (
						<Button
							variant="secondary"
							label="Plan the week"
							onPress={props.onPlanWeek}
						/>
					) : null}
					{props.showCompleted ? null : (
						<Button
							variant="secondary"
							label="Show completed"
							onPress={props.onShowCompleted}
						/>
					)}
				</>
			) : null}
		</View>
	);
}

// The tick of ui/Checkbox.tsx, enlarged as much as the mark is than the checkbox.
const checkboxTick = { width: 6, height: 11, lift: 2, stroke: 2 } as const;
const tickScale = theme.size.touchTarget / theme.size.checkbox;

const styles = StyleSheet.create({
	card: {
		flexDirection: "column",
		alignItems: "flex-start",
		gap: theme.space.overlayGap,
		padding: theme.space.dialogPadding,
		borderRadius: theme.radius.card,
	},
	allDone: {
		backgroundColor: theme.color["success-tint"],
	},
	empty: {
		backgroundColor: theme.color.surface,
	},
	mark: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.radius.card,
		backgroundColor: theme.color.success,
	},
	tick: {
		width: checkboxTick.width * tickScale,
		height: checkboxTick.height * tickScale,
		marginBottom: checkboxTick.lift * tickScale,
		borderRightWidth: checkboxTick.stroke * tickScale,
		borderBottomWidth: checkboxTick.stroke * tickScale,
		borderColor: theme.color.bg,
		transform: [{ rotate: "45deg" }],
	},
	title: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.sectionMin,
		color: theme.color.ink,
	},
	body: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
});
