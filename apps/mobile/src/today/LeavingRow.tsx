import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet } from "react-native";
import { TaskRow } from "../ui/TaskRow";
import type { Leaving, LeavingGroup } from "./today-leaving";

export const LEAVE_MS = 200;

export function LeavingRow({
	leaving,
	onLeft,
}: {
	leaving: Leaving;
	onLeft(): void;
}): React.JSX.Element {
	const progress = useRef(new Animated.Value(1)).current;
	// A new onLeft must not restart the animation.
	const onLeftRef = useRef(onLeft);
	onLeftRef.current = onLeft;
	const [height, setHeight] = useState<number | null>(null);

	useEffect(() => {
		const animation = Animated.timing(progress, {
			toValue: 0,
			duration: LEAVE_MS,
			easing: Easing.in(Easing.ease),
			useNativeDriver: false,
		});
		animation.start(({ finished }) => {
			if (finished) onLeftRef.current();
		});
		return () => animation.stop();
	}, [progress]);

	// The copy is hidden from VoiceOver and takes no touches while it leaves.
	return (
		<Animated.View
			testID={`leaving-${leaving.id}`}
			accessibilityElementsHidden
			importantForAccessibility="no-hide-descendants"
			pointerEvents="none"
			onLayout={(event) => {
				// The first layout only: the full height, before the collapse shrinks it.
				const measured = event.nativeEvent.layout.height;
				setHeight((old) => old ?? measured);
			}}
			style={[
				styles.leaving,
				{ opacity: progress },
				height === null
					? null
					: {
							maxHeight: progress.interpolate({
								inputRange: [0, 1],
								outputRange: [0, height],
							}),
						},
			]}
		>
			<TaskRow
				title={leaving.task.title}
				priority={leaving.task.priority}
				checked={leaving.group !== "completed"}
				onCheckedChange={() => {}}
			/>
		</Animated.View>
	);
}

/** The rows of a group, with the leaving copy at its old place. */
export function withLeaving(
	rows: React.JSX.Element[],
	group: LeavingGroup,
	leaving: Leaving | null,
	onLeft: () => void,
): React.JSX.Element[] {
	if (leaving?.group !== group) return rows;
	const copy = (
		<LeavingRow
			key={`leaving-${leaving.id}`}
			leaving={leaving}
			onLeft={onLeft}
		/>
	);
	// An index past the end appends.
	return [...rows.slice(0, leaving.index), copy, ...rows.slice(leaving.index)];
}

const styles = StyleSheet.create({
	leaving: {
		overflow: "hidden",
	},
});
