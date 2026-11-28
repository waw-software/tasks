import { theme } from "@waw/design-tokens";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { createCredentialStore } from "./credential-store";
import {
	CHECK_KEY,
	engineName,
	runFetchCheck,
	runReplyCheck,
	runStoreCheck,
	runUrlCheck,
} from "./runtime-check";
import type { CredentialStore } from "./types";

export default function RuntimeCheck(props: { store?: CredentialStore }) {
	const [store] = useState(
		() => props.store ?? createCredentialStore({ key: CHECK_KEY }),
	);
	const [urls] = useState(() => runUrlCheck());
	const [roundTrip, setRoundTrip] = useState("checking…");

	const [replyLimit, setReplyLimit] = useState("checking…");
	const [metroFetch, setMetroFetch] = useState("checking…");

	useEffect(() => {
		runStoreCheck(store).then((result) =>
			setRoundTrip(result.ok ? "passed" : `failed at ${result.step}`),
		);
	}, [store]);

	useEffect(() => {
		runReplyCheck().then((result) =>
			setReplyLimit(
				`${result.ok ? "passed" : `failed at ${result.step}`} (${result.path})`,
			),
		);
		runFetchCheck().then((result) =>
			setMetroFetch(result.ok ? "passed" : `failed at ${result.step}`),
		);
	}, []);

	return (
		<View style={styles.screen}>
			<Text accessibilityRole="header" style={styles.heading}>
				Runtime check
			</Text>
			<Text style={styles.line}>
				{`URL check: ${urls.passed}/${urls.total} passed`}
			</Text>
			{urls.failed.map((name) => (
				<Text key={name} style={styles.line}>{`Failed: ${name}`}</Text>
			))}
			<Text style={styles.line}>{`Secure store round trip: ${roundTrip}`}</Text>
			<Text style={styles.line}>{`Reply limit check: ${replyLimit}`}</Text>
			<Text style={styles.line}>{`Fetch check: ${metroFetch}`}</Text>
			<Text style={styles.line}>{`Engine: ${engineName()}`}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
		paddingTop: theme.size.touchTarget + theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogInset,
		paddingBottom: theme.space.dialogInset,
		gap: theme.space.optionGap,
	},
	heading: {
		color: theme.color.ink,
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.sectionMin,
	},
	line: {
		color: theme.color.ink,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
	},
});
