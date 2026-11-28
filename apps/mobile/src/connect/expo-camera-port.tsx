import { CameraView, useCameraPermissions } from "expo-camera";
import { StyleSheet } from "react-native";
import type { CameraPort } from "./camera-port";

function Preview({
	active,
	onScanned,
	onError,
}: React.ComponentProps<CameraPort["Preview"]>) {
	return (
		<CameraView
			style={StyleSheet.absoluteFill}
			active={active}
			barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
			onBarcodeScanned={({ data }) => onScanned(data)}
			onMountError={() => onError()}
		/>
	);
}

export const expoCamera: CameraPort = {
	usePermission: useCameraPermissions,
	Preview,
};
