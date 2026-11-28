import type { ComponentType } from "react";

export type CameraPermission = {
	status: "granted" | "denied" | "undetermined";
	canAskAgain: boolean;
};

/** What the Scan QR screen needs from a camera. */
export type CameraPort = {
	/** The permission (null while unread), a request for it, and a fresh read. */
	usePermission(): [
		CameraPermission | null,
		() => Promise<unknown>,
		() => Promise<unknown>,
	];
	Preview: ComponentType<{
		active: boolean;
		onScanned(data: string): void;
		onError(): void;
	}>;
};
