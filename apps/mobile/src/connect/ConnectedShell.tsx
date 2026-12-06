import { theme } from "@waw/design-tokens";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";

export type ConnectedShellProps = {
	limited: boolean;
	persisted: boolean;
	onSignOut(): void;
	signOutPending: boolean;
	signOutError?: string;
	onCheckAgain(): void;
	onOpenGallery?: () => void;
	onAddTask?: () => void;
	notice?: string;
	/** Navigation on (projects): the header keeps "WAW Tasks" and drops Add task and Sign out. */
	nav?: boolean;
	/** Default true. False: no ScrollView, so a list in the children fills the screen and scrolls itself. */
	scrolls?: boolean;
	children?: ReactNode;
};

export function ConnectedShell({
	limited,
	persisted,
	onSignOut,
	signOutPending,
	signOutError,
	onCheckAgain,
	onOpenGallery,
	onAddTask,
	notice,
	nav,
	scrolls = true,
	children,
}: ConnectedShellProps): React.JSX.Element {
	const body = (
		<>
			<View style={styles.header}>
				<Text accessibilityRole="header" style={styles.heading}>
					WAW Tasks
				</Text>
				{nav ? null : (
					<View style={styles.actions}>
						{onAddTask ? (
							<Button
								variant="secondary"
								size="compact"
								label="Add task"
								onPress={onAddTask}
							/>
						) : null}
						<Button
							variant="secondary"
							size="compact"
							label="Sign out"
							disabled={signOutPending}
							onPress={onSignOut}
						/>
					</View>
				)}
			</View>
			{notice ? (
				<Text
					testID="quick-add-notice"
					accessibilityLiveRegion="polite"
					style={styles.notice}
				>
					{notice}
				</Text>
			) : null}
			{signOutError ? (
				<Text accessibilityRole="alert" style={styles.error}>
					{signOutError}
				</Text>
			) : null}
			{!persisted && (
				<Banner
					tone="warning"
					title="This phone could not save the connection"
					message="You will need to connect again after the app restarts."
				/>
			)}
			{limited && (
				<Banner
					tone="update"
					title="Your server needs an update"
					message="Newer features stay off until the server is updated."
					action={{ label: "Check again", onPress: onCheckAgain }}
				/>
			)}
			{children}
			{onOpenGallery && (
				<Button
					variant="text"
					label="Component gallery"
					onPress={onOpenGallery}
				/>
			)}
		</>
	);
	if (!scrolls) {
		return <View style={[styles.screen, styles.content]}>{body}</View>;
	}
	return (
		<ScrollView
			style={styles.screen}
			contentContainerStyle={styles.content}
			keyboardShouldPersistTaps="handled"
		>
			{body}
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	content: {
		gap: theme.space.dialogPadding,
		// Clears the status bar, as in the UpdateServer mockup.
		paddingTop: 72,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.sheetPadding,
	},
	header: {
		flexDirection: "row",
		flexWrap: "wrap",
		alignItems: "center",
		justifyContent: "space-between",
		gap: theme.space.swatchGap,
	},
	actions: {
		flexDirection: "row",
		gap: theme.space.swatchGap,
	},
	notice: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color["accent-text"],
	},
});
