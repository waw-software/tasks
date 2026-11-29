import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

export function useReducedMotion(): boolean {
	// Until the system answers, motion is treated as reduced (no animation).
	const [reduced, setReduced] = useState(true);

	useEffect(() => {
		let active = true;
		let heard = false;
		const subscription = AccessibilityInfo.addEventListener(
			"reduceMotionChanged",
			(on) => {
				heard = true;
				if (active) setReduced(on);
			},
		);
		const apply = (on: boolean) => {
			if (active && !heard) setReduced(on);
		};
		AccessibilityInfo.isReduceMotionEnabled().then(apply, () => apply(true));
		return () => {
			active = false;
			subscription.remove();
		};
	}, []);

	return reduced;
}
