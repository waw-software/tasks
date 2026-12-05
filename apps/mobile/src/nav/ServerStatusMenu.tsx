import type { ServerStatus } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";

export type ServerStatusMenuProps = {
	status: ServerStatus;
	onSignOut(): void;
	signOutPending: boolean;
	onPairPhone?: (() => void) | undefined;
};

export function statusText(s: ServerStatus): string {
	if (s.state === "connected") return `${s.host} · connected`;
	if (s.state === "not-reachable") return `${s.host} · not reachable`;
	return s.host;
}

const dotColor = {
	connected: theme.color.success,
	"not-reachable": theme.color.warning,
	unknown: theme.color.muted,
} as const;

export function ServerStatusMenu(p: ServerStatusMenuProps): React.JSX.Element {
	const [open, setOpen] = useState(false);
	const text = statusText(p.status);

	return (
		<View style={styles.anchor}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={text}
				accessibilityState={{ expanded: open }}
				onPress={() => setOpen(!open)}
				style={styles.pill}
			>
				<View
					accessibilityElementsHidden
					style={[styles.dot, { backgroundColor: dotColor[p.status.state] }]}
				/>
				<Text style={styles.pillText}>{text}</Text>
			</Pressable>
			{open && (
				<View accessibilityRole="menu" style={styles.menu}>
					{p.onPairPhone !== undefined && (
						<Pressable
							accessibilityRole="menuitem"
							accessibilityLabel="Pair a phone"
							onPress={p.onPairPhone}
							style={styles.menuItem}
						>
							<Text style={styles.itemText}>Pair a phone</Text>
						</Pressable>
					)}
					<Pressable
						accessibilityRole="menuitem"
						accessibilityLabel="Sign out"
						accessibilityState={{ disabled: p.signOutPending }}
						onPress={() => {
							if (!p.signOutPending) p.onSignOut();
						}}
						style={styles.menuItem}
					>
						<Text
							style={[styles.itemText, p.signOutPending && styles.itemDisabled]}
						>
							Sign out
						</Text>
					</Pressable>
				</View>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	anchor: {
		alignSelf: "flex-start",
		gap: theme.space.segmentIconGap,
	},
	pill: {
		flexDirection: "row",
		alignItems: "center",
		alignSelf: "flex-start",
		gap: theme.space.taskRowMetaColumnGap,
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.optionInline,
		borderRadius: theme.radius.pill,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		backgroundColor: theme.color.surface,
	},
	dot: {
		width: theme.size.projectMarker,
		height: theme.size.projectMarker,
		borderRadius: theme.radius.pill,
	},
	pillText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.controlSupport,
		color: theme.color.ink,
	},
	menu: {
		borderRadius: theme.radius.card,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		backgroundColor: theme.color.bg,
		overflow: "hidden",
	},
	menuItem: {
		minHeight: theme.size.touchTarget,
		justifyContent: "center",
		paddingHorizontal: theme.space.optionInline,
	},
	itemText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	itemDisabled: {
		color: theme.color.muted,
	},
});
