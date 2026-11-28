import {
	type ConnectError,
	type ConnectInput,
	normalizeServerOrigin,
} from "@waw/api-contract/connect";
import type { ClientConnection } from "@waw/api-contract/connection";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner, type BannerProps } from "../ui/Banner";
import { Button } from "../ui/Button";
import { TextInput } from "../ui/TextInput";
import {
	connectErrorText,
	holdsCredential,
	isPairingText,
	MAX_INPUT_LENGTH,
	TOKEN_ERRORS,
} from "./connect-text";
import { type ProbeState, useServerProbe } from "./useServerProbe";

export type ConnectScreenProps = {
	pending: boolean;
	error?: ConnectError;
	onSubmit(input: ConnectInput): void;
	onScan(): void;
	probe: ClientConnection["probe"];
	probeDelayMs?: number;
	initialServerUrl?: string;
};

function probeBanner(
	state: ProbeState,
): Pick<BannerProps, "tone" | "title"> | null {
	switch (state.kind) {
		case "reachable":
			return {
				tone: "success",
				title: `Server reachable · API v${state.apiVersion}`,
			};
		case "unreachable":
			return { tone: "warning", title: "Can't reach the server" };
		case "failed":
			return { tone: "warning", title: "Something went wrong. Try again." };
		default:
			return null;
	}
}

/**
 * The server `address` names, or null. Unlike a probe target, it is also given
 * for an origin that is never probed.
 */
function canonicalOrigin(address: string): string | null {
	const origin = normalizeServerOrigin(address);
	return origin.ok ? origin.value : null;
}

/** The app mark and name above a connect screen. */
export function Brand(): React.JSX.Element {
	return (
		<View style={styles.brand}>
			<View
				accessibilityElementsHidden
				importantForAccessibility="no-hide-descendants"
				style={styles.mark}
			>
				<Text style={styles.markIcon}>✓</Text>
			</View>
			<Text style={styles.wordmark}>WAW Tasks</Text>
		</View>
	);
}

export function ConnectScreen({
	pending,
	error,
	onSubmit,
	onScan,
	probe,
	probeDelayMs,
	initialServerUrl = "",
}: ConnectScreenProps): React.JSX.Element {
	// What is typed, the token and the pairing link included, lives in this state only.
	const [address, setAddress] = useState(initialServerUrl);
	const [token, setToken] = useState("");
	// The server the address last named at a token edit or submit, if it named one.
	const [tokenOrigin, setTokenOrigin] = useState<string | null>(null);
	const status = probeBanner(useServerProbe(address, probe, probeDelayMs));

	const pairing = isPairingText(address);
	const input: ConnectInput = pairing
		? { kind: "pairing", link: address }
		: { kind: "manual", serverUrl: address, token };
	const entered = pairing ? [address] : [address, token];
	const blocked =
		pending ||
		entered.some(
			(value) => value.trim() === "" || value.length > MAX_INPUT_LENGTH,
		);

	const errorText = error ? connectErrorText(error) : undefined;
	const underToken = !pairing && error !== undefined && TOKEN_ERRORS.has(error);

	// An address that names no server keeps the token bound to the earlier one.
	const bindToken = () => {
		const origin = canonicalOrigin(address);
		if (origin !== null) setTokenOrigin(origin);
	};

	const submit = () => {
		if (input.kind === "manual") bindToken();
		onSubmit(input);
	};

	const editToken = (value: string) => {
		setToken(value);
		if (value === "") setTokenOrigin(null);
		else bindToken();
	};

	// A token typed for one server is never offered to another.
	const editAddress = (value: string) => {
		setAddress(value);
		const origin = canonicalOrigin(value);
		const otherServer =
			tokenOrigin !== null && origin !== null && origin !== tokenOrigin;
		if (isPairingText(value) || otherServer) {
			setToken("");
			setTokenOrigin(null);
		}
	};

	return (
		<ScrollView
			style={styles.screen}
			contentContainerStyle={styles.content}
			automaticallyAdjustKeyboardInsets
			keyboardShouldPersistTaps="handled"
		>
			<Brand />
			<View style={styles.intro}>
				<Text accessibilityRole="header" style={styles.heading}>
					Connect to your server
				</Text>
				<Text style={styles.subtitle}>
					Your tasks live on a machine you control. Enter its address to
					continue.
				</Text>
			</View>
			<View style={styles.fields}>
				<TextInput
					label="Server URL"
					kind={holdsCredential(address) ? "token" : "url"}
					value={address}
					onValueChange={editAddress}
					{...(errorText && !underToken ? { errorText } : {})}
				/>
				{pairing ? null : (
					<TextInput
						label="Access token"
						kind="token"
						value={token}
						onValueChange={editToken}
						{...(errorText && underToken ? { errorText } : {})}
					/>
				)}
				{status ? <Banner {...status} /> : null}
			</View>
			<View style={styles.actions}>
				<Button
					variant="primary"
					fullWidth
					label="Connect"
					disabled={blocked}
					onPress={submit}
				/>
				<Button
					variant="secondary"
					fullWidth
					label="Scan QR code"
					disabled={pending}
					onPress={onScan}
				/>
			</View>
		</ScrollView>
	);
}

// Sizes without a token come from the Connect mockup.
const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	content: {
		gap: 28,
		paddingTop: 72,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogPadding,
	},
	brand: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.swatchGap,
	},
	mark: {
		alignItems: "center",
		justifyContent: "center",
		width: 36,
		height: 36,
		borderRadius: 10,
		backgroundColor: theme.color.accent,
	},
	markIcon: {
		fontSize: 20,
		fontWeight: "700",
		color: theme.color.bg,
	},
	wordmark: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: 18,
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
	fields: {
		gap: theme.space.overlayGap,
	},
	actions: {
		gap: theme.space.optionGap,
	},
});
