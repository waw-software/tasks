import {
	archivedRows,
	type NavSnapshot,
	projectRows,
	type SidebarProjectRow,
} from "@waw/api-contract/today";
import { type LabelColor, theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { GroupHeader } from "../ui/GroupHeader";
import { LabelChip } from "../ui/LabelChip";
import { ProjectMarker } from "../ui/ProjectMarker";
import { ServerStatusMenu } from "./ServerStatusMenu";

export type BrowseScreenProps = {
	snapshot: NavSnapshot;
	onOpenInbox(): void;
	onRetry(): void;
	onSignOut(): void;
	signOutPending: boolean;
	onPairPhone?: () => void;
	onOpenProject?: (id: string) => void;
	onNewProject?: () => void;
	onEditLabel?: (id: string) => void;
};

export function BrowseScreen(p: BrowseScreenProps): React.JSX.Element {
	const [archivedOpen, setArchivedOpen] = useState(false);
	const { snapshot } = p;
	const list = snapshot.projects;
	const archived = list === null ? [] : archivedRows(list);

	return (
		<ScrollView
			contentInsetAdjustmentBehavior="automatic"
			style={styles.screen}
			contentContainerStyle={styles.content}
		>
			<Text accessibilityRole="header" style={styles.title}>
				Browse
			</Text>
			<ServerStatusMenu
				status={snapshot.status}
				onSignOut={p.onSignOut}
				signOutPending={p.signOutPending}
				onPairPhone={p.onPairPhone}
			/>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Inbox"
				onPress={p.onOpenInbox}
				style={styles.inbox}
			>
				<Text style={styles.inboxName}>Inbox</Text>
				{list !== null && <Text style={styles.count}>{list.counts.inbox}</Text>}
			</Pressable>
			{list === null ? (
				snapshot.status.state === "not-reachable" ? (
					<Banner
						tone="warning"
						title="The server did not answer. Try again."
						action={{ label: "Retry", onPress: p.onRetry }}
					/>
				) : (
					<Text style={styles.muted}>Loading…</Text>
				)
			) : (
				<View style={styles.group}>
					<GroupHeader label="Projects" />
					<View>
						{projectRows(list).map((row) => (
							<ProjectRow
								key={row.id}
								row={row}
								onOpenProject={p.onOpenProject}
							/>
						))}
					</View>
					{archived.length > 0 && (
						<>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={`Archived (${archived.length})`}
								accessibilityState={{ expanded: archivedOpen }}
								onPress={() => setArchivedOpen(!archivedOpen)}
								style={styles.row}
							>
								<Text style={styles.mutedName}>
									Archived ({archived.length})
								</Text>
							</Pressable>
							{archivedOpen &&
								archived.map((row) => (
									<ProjectRow
										key={row.id}
										row={row}
										onOpenProject={p.onOpenProject}
									/>
								))}
						</>
					)}
					{p.onNewProject !== undefined && (
						<Button
							variant="text"
							size="compact"
							label="New project"
							onPress={p.onNewProject}
						/>
					)}
				</View>
			)}
			{snapshot.labels.length > 0 && (
				<View style={styles.group}>
					<GroupHeader label="Labels" />
					<View style={styles.chips}>
						{snapshot.labels.map((label) => (
							<LabelItem
								key={label.id}
								id={label.id}
								name={label.name}
								color={label.color}
								onEditLabel={p.onEditLabel}
							/>
						))}
					</View>
				</View>
			)}
		</ScrollView>
	);
}

function LabelItem({
	id,
	name,
	color,
	onEditLabel,
}: {
	id: string;
	name: string;
	color: LabelColor;
	onEditLabel?: ((id: string) => void) | undefined;
}) {
	const chip = <LabelChip name={`@${name}`} color={color} />;

	if (onEditLabel === undefined) return <View>{chip}</View>;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`@${name}`}
			onPress={() => onEditLabel(id)}
		>
			{chip}
		</Pressable>
	);
}

function ProjectRow({
	row,
	onOpenProject,
}: {
	row: SidebarProjectRow;
	onOpenProject?: ((id: string) => void) | undefined;
}) {
	const body = (
		<View
			testID={row.depth === 0 ? "project-row" : "project-subrow"}
			style={[styles.row, row.depth === 1 && styles.subrow]}
		>
			<ProjectMarker color={row.color} />
			<Text style={styles.name}>{row.name}</Text>
			<Text style={styles.count}>{row.count}</Text>
		</View>
	);

	if (onOpenProject === undefined) return body;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={row.name}
			onPress={() => onOpenProject(row.id)}
		>
			{body}
		</Pressable>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	content: {
		gap: theme.space.sidebarGroupGap,
		paddingTop: theme.space.sidebarBlock,
		paddingHorizontal: theme.space.tabInline + theme.space.segmentIconGap,
		paddingBottom: theme.space.detailBottom,
	},
	title: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	inbox: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.optionInline,
		borderRadius: theme.radius.card,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		backgroundColor: theme.color.bg,
	},
	inboxName: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	group: {
		gap: theme.space.fieldGap,
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.optionGap,
		minHeight: theme.size.touchTarget,
	},
	subrow: {
		paddingLeft: theme.space.dialogInset,
	},
	name: {
		flex: 1,
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	mutedName: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	count: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	chips: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: theme.space.sidebarChipGap,
	},
});
