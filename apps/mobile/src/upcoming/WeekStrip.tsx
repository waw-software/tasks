import { swipeStep, type WeekPage } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";

export type WeekStripProps = {
	page: WeekPage;
	/** The date of the pressed day; null when the page has no open day. */
	pressed: string | null;
	onPressDay(date: string): void;
	onPreviousWeek(): void;
	onNextWeek(): void;
};

/** The seven day buttons of a week; a horizontal swipe pages like Previous and Next week. */
export function WeekStrip({
	page,
	pressed,
	onPressDay,
	onPreviousWeek,
	onNextWeek,
}: WeekStripProps): React.JSX.Element {
	const latest = useRef({ onPreviousWeek, onNextWeek });
	latest.current = { onPreviousWeek, onNextWeek };
	// A day button is deeper and takes a tap first.
	const responder = useRef(
		PanResponder.create({
			onStartShouldSetPanResponder: () => true,
			// Captured: a horizontal move on a day button is taken from the button; a tap stays its own.
			onMoveShouldSetPanResponderCapture: (_event, gesture) =>
				swipeStep(gesture.dx, gesture.dy) !== 0,
			onPanResponderRelease: (_event, gesture) => {
				const step = swipeStep(gesture.dx, gesture.dy);
				if (step === 1) latest.current.onNextWeek();
				if (step === -1) latest.current.onPreviousWeek();
			},
		}),
	).current;

	return (
		<View testID="week-strip" style={styles.strip} {...responder.panHandlers}>
			{page.days.map((day, index) => {
				const open = day.state === "open";
				const selected = open && day.date === pressed;
				return (
					<Pressable
						// A day past 9999-12-31 has no date.
						key={day.date || `out-${index}`}
						accessibilityRole="button"
						accessibilityLabel={day.fullLabel}
						accessibilityState={{ selected, disabled: !open }}
						disabled={!open}
						onPress={() => onPressDay(day.date)}
						style={[
							styles.day,
							selected && styles.pressed,
							!open && styles.dimmed,
						]}
					>
						<Text style={[styles.dayName, selected && styles.pressedText]}>
							{day.stripDay}
						</Text>
						<Text style={[styles.dayNumber, selected && styles.pressedText]}>
							{day.stripNumber}
						</Text>
					</Pressable>
				);
			})}
		</View>
	);
}

const styles = StyleSheet.create({
	strip: {
		flexDirection: "row",
		gap: theme.space.tabIconGap,
	},
	day: {
		flex: 1,
		minHeight: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.radius.card,
	},
	pressed: {
		backgroundColor: theme.color.accent,
	},
	dimmed: {
		opacity: 0.4,
	},
	dayName: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	dayNumber: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	pressedText: {
		color: theme.color.bg,
	},
});
