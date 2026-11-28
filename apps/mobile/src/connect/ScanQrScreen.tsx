import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	AppState,
	Linking,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import type { CameraPort } from "./camera-port";

export type ScanQrScreenProps = {
	camera: CameraPort;
	pending: boolean;
	connectingHost?: string;
	error?: string;
	onScanned(data: string): void;
	onManual(): void;
	onBack(): void;
	openSettings?: () => void;
};

function openSystemSettings() {
	void Linking.openSettings();
}

export function ScanQrScreen({
	camera,
	pending,
	connectingHost,
	error,
	onScanned,
	onManual,
	onBack,
	openSettings = openSystemSettings,
}: ScanQrScreenProps): React.JSX.Element {
	const [permission, request, refresh] = camera.usePermission();
	const [failed, setFailed] = useState(false);
	const requestedOnEntry = useRef(false);
	// The last forwarded code: a camera reports the code in view again and again.
	const last = useRef<string | null>(null);

	const askForCamera = useCallback(() => {
		request().catch(() => setFailed(true));
	}, [request]);

	useEffect(() => {
		if (permission === null || requestedOnEntry.current) {
			return;
		}
		requestedOnEntry.current = true;
		if (permission.status !== "granted" && permission.canAskAgain) {
			askForCamera();
		}
	}, [permission, askForCamera]);

	// The permission can change in Settings while the app is in the background.
	useEffect(() => {
		const subscription = AppState.addEventListener("change", (state) => {
			if (state === "active") {
				refresh().catch(() => setFailed(true));
			}
		});
		return () => subscription.remove();
	}, [refresh]);

	function forward(data: string) {
		if (pending || data === last.current) {
			return;
		}
		last.current = data;
		onScanned(data);
	}

	function frameContent() {
		if (failed) {
			return (
				<Text style={styles.frameMessage}>
					The camera could not start. Enter the URL manually.
				</Text>
			);
		}
		if (permission === null) {
			return null;
		}
		if (permission.status === "granted") {
			return (
				<>
					<View style={StyleSheet.absoluteFill}>
						<camera.Preview
							active={!pending}
							onScanned={forward}
							onError={() => setFailed(true)}
						/>
					</View>
					<View pointerEvents="none" style={styles.target} />
				</>
			);
		}
		return (
			<>
				<Text style={styles.frameTitle}>Camera access is off</Text>
				<Text style={styles.frameMessage}>
					Allow camera access to scan the code, or enter the URL manually.
				</Text>
				{permission.canAskAgain ? (
					<Button
						variant="secondary"
						label="Allow camera"
						onPress={askForCamera}
					/>
				) : (
					<Button
						variant="secondary"
						label="Open Settings"
						onPress={openSettings}
					/>
				)}
			</>
		);
	}

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Back"
				onPress={onBack}
				style={styles.back}
			>
				<Text style={styles.backIcon}>‹</Text>
			</Pressable>
			<View style={styles.intro}>
				<Text accessibilityRole="header" style={styles.heading}>
					Scan the QR code
				</Text>
				<Text style={styles.subtitle}>
					Open your WAW Tasks server in a browser and point the camera at the
					code on its setup page.
				</Text>
			</View>
			<View style={styles.frame}>{frameContent()}</View>
			{pending && connectingHost !== undefined && (
				<Text accessibilityLiveRegion="polite" style={styles.connecting}>
					{`Connecting to ${connectingHost}…`}
				</Text>
			)}
			{error !== undefined && (
				<Banner
					tone="warning"
					title={error}
					action={{
						label: "Scan again",
						onPress: () => {
							last.current = null;
						},
					}}
				/>
			)}
			<View style={styles.note}>
				<Text
					accessibilityElementsHidden
					importantForAccessibility="no"
					style={styles.noteIcon}
				>
					ⓘ
				</Text>
				<Text style={styles.noteText}>
					The code holds the server URL and a one-time token, so there is
					nothing to type.
				</Text>
			</View>
			<View style={styles.actions}>
				<Button
					variant="secondary"
					fullWidth
					label="Enter URL manually"
					onPress={onManual}
				/>
			</View>
		</ScrollView>
	);
}

// Sizes without a token come from the ScanQR mockup.
const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	content: {
		flexGrow: 1,
		gap: 22,
		paddingTop: 56,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogPadding,
	},
	back: {
		alignItems: "center",
		justifyContent: "center",
		alignSelf: "flex-start",
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		marginLeft: -10,
	},
	backIcon: {
		fontSize: 34,
		lineHeight: 38,
		color: theme.color.ink,
	},
	intro: {
		gap: theme.space.swatchGap,
	},
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		lineHeight: 36,
		color: theme.color.ink,
	},
	subtitle: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		lineHeight: 24,
		color: theme.color.muted,
	},
	frame: {
		alignItems: "center",
		justifyContent: "center",
		gap: theme.space.swatchGap,
		width: "100%",
		aspectRatio: 1,
		padding: theme.space.dialogPadding,
		overflow: "hidden",
		borderRadius: 24,
		backgroundColor: theme.color.ink,
	},
	target: {
		width: 210,
		height: 210,
		borderWidth: 3,
		borderRadius: 20,
		borderColor: theme.color.bg,
	},
	frameTitle: {
		textAlign: "center",
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.bg,
	},
	frameMessage: {
		textAlign: "center",
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		lineHeight: 21,
		color: theme.color.bg,
	},
	connecting: {
		textAlign: "center",
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	note: {
		flexDirection: "row",
		gap: theme.space.swatchGap,
		padding: theme.space.optionInline,
		borderRadius: theme.radius.card,
		backgroundColor: theme.color.surface,
	},
	noteIcon: {
		fontSize: 18,
		lineHeight: 21,
		color: theme.color.ink,
	},
	noteText: {
		flex: 1,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		lineHeight: 21,
		color: theme.color["ink-2"],
	},
	actions: {
		marginTop: "auto",
	},
});
