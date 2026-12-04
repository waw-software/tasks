import type { TaskDetailView, TaskView } from "@waw/api-contract/today";
import { dueText, priorityText, repeatFooter } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Checkbox } from "../ui/Checkbox";
import { LabelChip } from "../ui/LabelChip";
import { TabBarIcon } from "../ui/TabBarIcons";
import { DeleteTaskConfirm } from "./DeleteTaskConfirm";
import { SubtaskList } from "./SubtaskList";

export type TaskDetailScreenProps = {
	detail: TaskDetailView;
	today: string;
	onClose(): void;
	onTitleSave(title: string): void;
	onDescriptionSave(description: string | null): void;
	onToggleCompleted(completed: boolean): void;
	onOpenDue(): void;
	onOpenPriority(): void;
	onOpenLabels(): void;
	onAddSubtask(title: string): void;
	onSubtaskToggle(id: string, completed: boolean): void;
	onSubtaskRename(id: string, title: string): void;
	onSubtaskDelete(id: string): void;
	onDelete(): void;
	next: TaskView | null;
	error?: string;
	pending?: boolean;
};

export function TaskDetailScreen(p: TaskDetailScreenProps): React.JSX.Element {
	const [confirmOpen, setConfirmOpen] = useState(false);
	const { detail } = p;
	const footer = repeatFooter(detail, p.today, p.next);

	return (
		<>
			<ScrollView
				testID="task-detail-screen"
				accessibilityState={{ busy: p.pending === true }}
				contentInsetAdjustmentBehavior="automatic"
				keyboardShouldPersistTaps="handled"
				style={styles.screen}
				contentContainerStyle={styles.content}
			>
				{p.error !== undefined && (
					<Text accessibilityRole="alert" style={styles.error}>
						{p.error}
					</Text>
				)}
				<View style={styles.header}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Back"
						onPress={p.onClose}
						style={styles.touch}
					>
						<Text style={styles.backIcon}>‹</Text>
					</Pressable>
					<View style={styles.spacer} />
					<MoreMenu onDeleteTask={() => setConfirmOpen(true)} />
				</View>
				<TitleLine
					title={detail.title}
					completed={detail.completedAt !== null}
					onSave={p.onTitleSave}
					onToggle={p.onToggleCompleted}
				/>
				<DescriptionField
					description={detail.description}
					onSave={p.onDescriptionSave}
				/>
				<View style={styles.card}>
					<Row
						label="Due"
						valueText={dueText(detail, p.today)}
						onPress={p.onOpenDue}
						icon={<TabBarIcon icon="today" color={theme.color.muted} />}
					>
						<Text style={styles.value}>{dueText(detail, p.today)}</Text>
					</Row>
					<Row
						label="Priority"
						valueText={priorityText(detail.priority)}
						onPress={p.onOpenPriority}
						divided
						icon={<FlagIcon color={theme.priority[detail.priority]} />}
					>
						<Text
							style={[styles.value, { color: theme.priority[detail.priority] }]}
						>
							{priorityText(detail.priority)}
						</Text>
					</Row>
					<Row
						label="Labels"
						valueText={
							detail.labels.length === 0
								? "No labels"
								: detail.labels.map((l) => `@${l.name}`).join(" ")
						}
						onPress={p.onOpenLabels}
						divided
						icon={<TagIcon />}
					>
						{detail.labels.length === 0 ? (
							<Text style={styles.muted}>No labels</Text>
						) : (
							<View style={styles.chips}>
								{detail.labels.map((l) => (
									<LabelChip key={l.id} name={`@${l.name}`} color={l.color} />
								))}
							</View>
						)}
					</Row>
				</View>
				<SubtaskList
					items={detail.subtaskItems}
					onAdd={p.onAddSubtask}
					onToggle={p.onSubtaskToggle}
					onRename={p.onSubtaskRename}
					onDelete={p.onSubtaskDelete}
				/>
				{footer !== null && <Text style={styles.footer}>{footer}</Text>}
			</ScrollView>
			<DeleteTaskConfirm
				open={confirmOpen}
				title={detail.title}
				subtasks={detail.subtaskItems.length}
				onCancel={() => setConfirmOpen(false)}
				onConfirm={() => {
					setConfirmOpen(false);
					p.onDelete();
				}}
			/>
		</>
	);
}

function MoreMenu({ onDeleteTask }: { onDeleteTask(): void }) {
	const [open, setOpen] = useState(false);

	return (
		<View style={styles.menuAnchor}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="More actions"
				accessibilityState={{ expanded: open }}
				onPress={() => setOpen(!open)}
				style={styles.more}
			>
				<View accessibilityElementsHidden style={styles.dot} />
				<View accessibilityElementsHidden style={styles.dot} />
				<View accessibilityElementsHidden style={styles.dot} />
			</Pressable>
			{open && (
				<View accessibilityRole="menu" style={styles.menu}>
					<Pressable
						accessibilityRole="menuitem"
						accessibilityLabel="Delete task"
						onPress={() => {
							setOpen(false);
							onDeleteTask();
						}}
						style={styles.menuItem}
					>
						<Text style={styles.value}>Delete task</Text>
					</Pressable>
				</View>
			)}
		</View>
	);
}

type TitleLineProps = {
	title: string;
	completed: boolean;
	onSave(title: string): void;
	onToggle(completed: boolean): void;
};

function TitleLine({ title, completed, onToggle }: TitleLineProps) {
	return (
		<View style={styles.titleLine}>
			<Checkbox
				checked={completed}
				label="Completed"
				onCheckedChange={onToggle}
			/>
			<View style={styles.spacer}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={title}
					style={styles.titleButton}
				>
					<Text
						accessibilityRole="header"
						style={[styles.title, completed && styles.struck]}
					>
						{title}
					</Text>
				</Pressable>
			</View>
		</View>
	);
}

type DescriptionFieldProps = {
	description: string | null;
	onSave(description: string | null): void;
};

function DescriptionField({ description }: DescriptionFieldProps) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={description ?? "Add a description"}
			style={styles.description}
		>
			<Text style={styles.descriptionText}>
				{description ?? "Add a description"}
			</Text>
		</Pressable>
	);
}

function Row({
	label,
	valueText,
	onPress,
	icon,
	divided = false,
	children,
}: {
	label: string;
	valueText: string;
	onPress(): void;
	icon: React.JSX.Element;
	divided?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`${label} ${valueText}`}
			onPress={onPress}
			style={divided ? [styles.row, styles.rowDivided] : styles.row}
		>
			{icon}
			<Text style={styles.rowLabel}>{label}</Text>
			{children}
		</Pressable>
	);
}

function FlagIcon({ color }: { color: string }) {
	return (
		<View accessibilityElementsHidden style={styles.flagBox}>
			<View style={[styles.flagPole, { backgroundColor: color }]} />
			<View style={[styles.flagCloth, { borderColor: color }]} />
		</View>
	);
}

function TagIcon() {
	return (
		<View accessibilityElementsHidden style={styles.flagBox}>
			<View style={styles.tag} />
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg },
	content: {
		flexGrow: 1,
		gap: theme.space.overlayGap,
		paddingHorizontal: 20,
		paddingBottom: theme.space.detailBottom,
	},
	error: { fontSize: theme.type.meta, color: theme.color.ink },
	header: { flexDirection: "row", alignItems: "center", zIndex: 1 },
	touch: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: { fontSize: 34, lineHeight: 38, color: theme.color.ink },
	spacer: { flex: 1 },
	menuAnchor: { position: "relative" },
	more: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
		flexDirection: "row",
		gap: 3,
	},
	dot: {
		width: 4,
		height: 4,
		borderRadius: 2,
		backgroundColor: theme.color.ink,
	},
	menu: {
		position: "absolute",
		top: 44,
		right: 0,
		minWidth: 180,
		backgroundColor: theme.color.bg,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		borderRadius: theme.radius.card,
		paddingVertical: 4,
	},
	menuItem: {
		minHeight: 44,
		justifyContent: "center",
		paddingHorizontal: theme.space.buttonInline,
	},
	titleLine: { flexDirection: "row", alignItems: "center" },
	titleButton: { minHeight: 44, justifyContent: "center" },
	title: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.detailTitle,
		color: theme.color.ink,
	},
	struck: { textDecorationLine: "line-through" },
	description: { minHeight: 44, paddingLeft: 44, justifyContent: "center" },
	descriptionText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
	card: {
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color.border,
		borderRadius: theme.radius.card,
		overflow: "hidden",
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.overlayGap,
		minHeight: 44,
		paddingHorizontal: theme.space.buttonInline,
		paddingVertical: 10,
	},
	rowDivided: { borderTopWidth: 1, borderTopColor: theme.color.divider },
	rowLabel: {
		minWidth: 64,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
	value: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
	chips: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 },
	flagBox: { width: 20, height: 20, alignItems: "center" },
	flagPole: { position: "absolute", left: 4, top: 1, width: 2, height: 18 },
	flagCloth: {
		position: "absolute",
		left: 6,
		top: 1,
		width: 10,
		height: 7,
		borderWidth: 1,
	},
	tag: {
		width: 12,
		height: 12,
		marginTop: 4,
		borderWidth: 1.5,
		borderColor: theme.color.muted,
		transform: [{ rotate: "45deg" }],
	},
	footer: {
		marginTop: "auto",
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
});
