// The connect screens over fixtures, for the dev links of the screen captures.
import { theme } from "@waw/design-tokens";
import { StyleSheet, Text, View } from "react-native";
import { ConnectScreen } from "../connect/ConnectScreen";
import type { CameraPermission, CameraPort } from "../connect/camera-port";
import { ScanQrScreen } from "../connect/ScanQrScreen";
import { UpdateServerScreen } from "../connect/UpdateServerScreen";
import { fontFamilies } from "../fonts";
import {
	FIXTURE_SERVER_URL,
	FIXTURE_UPDATE,
	fixtureProbe,
} from "./dev-fixtures";
import type { DevScreenName } from "./dev-routes";

function Preview() {
	return (
		<View style={styles.preview}>
			<Text style={styles.previewText}>Simulated camera</Text>
		</View>
	);
}

async function unchanged() {}

/** A camera with a fixed permission, which sees no code. */
export function simulatedCamera(status: "granted" | "denied"): CameraPort {
	// Denied as iOS leaves it: only Settings can change it.
	const permission: CameraPermission = {
		status,
		canAskAgain: status === "granted",
	};
	return {
		usePermission: () => [permission, unchanged, unchanged],
		Preview,
	};
}

// Made once: the screen's effects depend on the functions of its camera.
const grantedCamera = simulatedCamera("granted");
const deniedCamera = simulatedCamera("denied");

function ignore() {}

export function DevScreen({
	screen,
	onBack,
}: {
	screen: DevScreenName;
	onBack(): void;
}): React.JSX.Element {
	switch (screen) {
		case "connect":
			return (
				<ConnectScreen
					pending={false}
					initialServerUrl={FIXTURE_SERVER_URL}
					probe={fixtureProbe}
					probeDelayMs={0}
					onSubmit={onBack}
					onScan={onBack}
				/>
			);
		case "scan-qr":
		case "scan-qr-denied":
			return (
				<ScanQrScreen
					camera={screen === "scan-qr" ? grantedCamera : deniedCamera}
					pending={false}
					onScanned={ignore}
					onManual={onBack}
					onBack={onBack}
				/>
			);
		case "update-server":
			return (
				<UpdateServerScreen
					{...FIXTURE_UPDATE}
					pending={false}
					onRetry={onBack}
					onContinue={onBack}
				/>
			);
	}
}

const styles = StyleSheet.create({
	preview: {
		flex: 1,
		alignItems: "center",
		justifyContent: "flex-end",
		padding: theme.space.dialogPadding,
		backgroundColor: theme.color.ink,
	},
	previewText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.bg,
	},
});
