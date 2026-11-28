import {
	CAPABILITY_LABELS,
	type HealthResponse,
	missingCapabilities,
} from "@waw/api-contract/connect";
import { theme } from "@waw/design-tokens";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";

export type UpdateServerScreenProps = {
	health: HealthResponse;
	appApiVersion: number;
	pending: boolean;
	onRetry(): void;
	onContinue(): void;
};

/** A command to run on the server; a long line wraps, so that all of it shows. */
export function CodeBlock({ code }: { code: string }): React.JSX.Element {
	return (
		<View style={styles.codeBlock}>
			<Text selectable style={styles.code}>
				{code}
			</Text>
		</View>
	);
}

function VersionCard({ label, version }: { label: string; version: number }) {
	return (
		<View
			accessible
			accessibilityLabel={`${label}: API v${version}`}
			style={styles.card}
		>
			<Text style={styles.cardLabel}>{label}</Text>
			<Text style={styles.cardVersion}>{`API v${version}`}</Text>
		</View>
	);
}

export function UpdateServerScreen({
	health,
	appApiVersion,
	pending,
	onRetry,
	onContinue,
}: UpdateServerScreenProps): React.JSX.Element {
	const missing = missingCapabilities(health);

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<View
				accessibilityElementsHidden
				importantForAccessibility="no-hide-descendants"
				style={styles.iconTile}
			>
				<Text style={styles.icon}>↻</Text>
			</View>
			<View style={styles.intro}>
				<Text accessibilityRole="header" style={styles.heading}>
					Your server needs an update
				</Text>
				<Text style={styles.subtitle}>
					Your tasks are safe. Newer features stay off until the server is
					updated.
				</Text>
			</View>
			<View style={styles.cards}>
				<VersionCard label="Your server" version={health.apiVersion} />
				<VersionCard label="This app supports" version={appApiVersion} />
			</View>
			{missing.length > 0 && (
				<View style={styles.section}>
					<Text style={styles.sectionLabel}>Waiting for the update</Text>
					{missing.map((name) => (
						<Text key={name} style={styles.capability}>
							{CAPABILITY_LABELS[name]}
						</Text>
					))}
				</View>
			)}
			<View style={styles.section}>
				<Text style={styles.sectionLabel}>Run this on the server</Text>
				<CodeBlock code={"docker compose pull\ndocker compose up -d"} />
			</View>
			<View style={styles.actions}>
				<Button
					variant="primary"
					fullWidth
					label="Check again"
					disabled={pending}
					onPress={onRetry}
				/>
				<Button
					variant="secondary"
					fullWidth
					label="Continue with limited features"
					disabled={pending}
					onPress={onContinue}
				/>
			</View>
		</ScrollView>
	);
}

// Sizes without a token come from the UpdateServer mockup.
const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	content: {
		flexGrow: 1,
		gap: theme.space.dialogPadding,
		paddingTop: 72,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogPadding,
	},
	iconTile: {
		alignItems: "center",
		justifyContent: "center",
		width: 52,
		height: 52,
		borderRadius: theme.radius.overlayMin,
		backgroundColor: theme.color["accent-tint"],
	},
	icon: {
		fontSize: 26,
		color: theme.color["accent-text"],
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
	cards: {
		flexDirection: "row",
		gap: theme.space.swatchGap,
	},
	card: {
		flex: 1,
		gap: theme.space.fieldGap,
		padding: theme.space.optionInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.card,
		borderColor: theme.color.border,
	},
	cardLabel: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	cardVersion: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.sectionMin,
		color: theme.color.ink,
	},
	section: {
		gap: theme.space.fieldGap,
	},
	sectionLabel: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	capability: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color["ink-2"],
	},
	codeBlock: {
		padding: theme.space.optionInline,
		borderRadius: theme.radius.input,
		backgroundColor: theme.color.ink,
	},
	code: {
		fontFamily: "ui-monospace",
		fontSize: theme.type.meta,
		lineHeight: 20,
		color: theme.color.bg,
	},
	actions: {
		marginTop: "auto",
		gap: theme.space.optionGap,
	},
});
