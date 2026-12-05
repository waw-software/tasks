import type {
	ConnectError,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { ProjectTasksView, TaskView } from "@waw/api-contract/today";
import {
	deleteSectionConfirm,
	dueDayLabel,
	projectGroups,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { ProjectMarker } from "../ui/ProjectMarker";
import { TaskRow } from "../ui/TaskRow";
import {
	SectionHeader,
	type SectionMenu,
	SectionNameField,
} from "./SectionHeader";
import { type ProjectLoad, useProjectView } from "./useProjectView";

export const ARCHIVED_TEXT = "This project is archived.";
export const GONE_TEXT = "This project no longer exists.";
export const PROJECT_EMPTY = "No tasks in this project yet.";

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";

export type ProjectListProps = {
	load: ProjectLoad;
	today: string;
	pending: ReadonlySet<string>;
	completeFailed: boolean;
	onBack(): void;
	onRetry(): void;
	onComplete(id: string, completed: boolean): void;
	onOpen?: (id: string) => void;
	onEdit?: () => void;
	addSection?: (name: string) => Promise<string | null>;
	sectionMenu?: (section: { id: string; name: string }) => SectionMenu;
	onUnarchive?: () => Promise<string | null>;
};

function scheduleTextOf(task: TaskView, today: string): string {
	if (task.dueDate === null) return "No date";
	const day = dueDayLabel(task.dueDate, today);
	return task.dueTime ? `${day} ${task.dueTime}` : day;
}

function labelsOf(task: TaskView) {
	return (task.labels ?? []).map((label) => ({
		name: `@${label.name}`,
		color: label.color,
	}));
}

function ReadOnlyRow(p: { task: TaskView; today: string }) {
	const { task } = p;
	return (
		<View testID="task-row" style={styles.readRow}>
			<Text style={styles.readTitle}>{task.title}</Text>
			<Text style={styles.muted}>{scheduleTextOf(task, p.today)}</Text>
		</View>
	);
}

function UnarchiveBar(p: { onUnarchive: () => Promise<string | null> }) {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function press() {
		if (pending) return;
		setPending(true);
		setError(null);
		const result = await p.onUnarchive();
		setPending(false);
		setError(result);
	}

	return (
		<View style={styles.archived}>
			<Banner tone="warning" title={ARCHIVED_TEXT} />
			{error === null ? null : (
				<Text accessibilityRole="alert" style={styles.error}>
					{error}
				</Text>
			)}
			<Button
				variant="secondary"
				label="Unarchive"
				disabled={pending}
				onPress={() => void press()}
			/>
		</View>
	);
}

function AddSection(p: {
	addSection: (name: string) => Promise<string | null>;
}) {
	const [open, setOpen] = useState(false);

	if (open) {
		return (
			<SectionNameField
				initial=""
				submitLabel="Add section"
				onSubmit={async (name) => {
					const result = await p.addSection(name);
					if (result === null) setOpen(false);
					return result;
				}}
				onCancel={() => setOpen(false)}
			/>
		);
	}
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel="Add section"
			onPress={() => setOpen(true)}
			style={styles.addSection}
		>
			<Text style={styles.addSectionText}>Add section</Text>
		</Pressable>
	);
}

export function ProjectList(p: ProjectListProps): React.JSX.Element {
	const { load } = p;
	const [showCompleted, setShowCompleted] = useState(false);
	const retry = { label: RETRY, onPress: p.onRetry };
	const view = load.status === "ready" ? load.view : null;
	const archived = view !== null && view.project.archivedAt !== null;

	const header = (
		<View style={styles.header}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Back"
				onPress={p.onBack}
				style={styles.touch}
			>
				<Text style={styles.backIcon}>‹</Text>
			</Pressable>
			{view !== null && <ProjectMarker color={view.project.color} />}
			{view !== null && (
				<Text accessibilityRole="header" style={styles.heading}>
					{view.project.name}
				</Text>
			)}
			<View style={styles.spacer} />
			{view !== null && (
				<Text style={styles.muted}>
					{`${view.count} ${view.count === 1 ? "task" : "tasks"}`}
				</Text>
			)}
			{view !== null && !archived && p.onEdit !== undefined && (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Edit project"
					onPress={p.onEdit}
					style={styles.pencil}
				>
					<Text style={styles.pencilIcon}>✎</Text>
				</Pressable>
			)}
		</View>
	);

	function body(v: ProjectTasksView): React.JSX.Element {
		const open = p.onOpen;
		const empty = v.tasks.length === 0 && v.completed.count === 0;
		const groups = projectGroups(v);
		const toggleLabel = `${v.completed.count} completed · ${
			showCompleted ? "Hide" : "Show"
		}`;
		return (
			<>
				{archived && p.onUnarchive !== undefined && (
					<UnarchiveBar onUnarchive={p.onUnarchive} />
				)}
				{p.completeFailed && (
					<Banner tone="warning" title={FAILED} action={retry} />
				)}
				{groups.map((group) => {
					const section = group.section;
					const menu =
						!archived && section !== null && p.sectionMenu !== undefined
							? p.sectionMenu({ id: section.id, name: section.name })
							: undefined;
					return (
						<View key={section?.id ?? "none"}>
							{group.title !== "" && (
								<SectionHeader
									title={group.title}
									count={group.tasks.length}
									section={
										section === null
											? null
											: { id: section.id, name: section.name }
									}
									{...(menu !== undefined ? { menu } : {})}
								/>
							)}
							{group.tasks.map((task) =>
								archived ? (
									<ReadOnlyRow key={task.id} task={task} today={p.today} />
								) : (
									<TaskRow
										key={task.id}
										title={task.title}
										priority={task.priority}
										checked={false}
										disabled={p.pending.has(task.id)}
										scheduleText={scheduleTextOf(task, p.today)}
										labels={labelsOf(task)}
										{...(open !== undefined
											? { onOpen: () => open(task.id) }
											: {})}
										onCheckedChange={() => {
											if (!p.pending.has(task.id)) p.onComplete(task.id, true);
										}}
									/>
								),
							)}
						</View>
					);
				})}
				{!archived && p.addSection !== undefined && (
					<AddSection addSection={p.addSection} />
				)}
				{empty && <Text style={styles.muted}>{PROJECT_EMPTY}</Text>}
				{v.completed.count > 0 && (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={toggleLabel}
						onPress={() => setShowCompleted(!showCompleted)}
						style={styles.completedToggle}
					>
						<Text style={styles.muted}>{toggleLabel}</Text>
					</Pressable>
				)}
				{showCompleted &&
					v.completed.tasks.map((task) =>
						archived ? (
							<ReadOnlyRow key={task.id} task={task} today={p.today} />
						) : (
							<TaskRow
								key={task.id}
								title={task.title}
								priority={task.priority}
								checked
								disabled={p.pending.has(task.id)}
								scheduleText={scheduleTextOf(task, p.today)}
								labels={labelsOf(task)}
								{...(open !== undefined ? { onOpen: () => open(task.id) } : {})}
								onCheckedChange={() => {
									if (!p.pending.has(task.id)) p.onComplete(task.id, false);
								}}
							/>
						),
					)}
			</>
		);
	}

	return (
		<ScrollView
			testID="project"
			contentInsetAdjustmentBehavior="automatic"
			style={styles.screen}
			contentContainerStyle={styles.content}
		>
			{header}
			{load.status === "loading" ||
			(load.status === "error" && load.error === "unauthorized") ? (
				<Text style={styles.muted}>{LOADING}</Text>
			) : load.status === "error" ? (
				<Banner
					tone="warning"
					title={load.error === "unreachable" ? UNREACHABLE : FAILED}
					action={retry}
				/>
			) : load.status === "gone" ? (
				<Text style={styles.muted}>{GONE_TEXT}</Text>
			) : (
				body(load.view)
			)}
		</ScrollView>
	);
}

function sectionDeleteText(
	view: ProjectTasksView,
	section: { id: string; name: string },
): string {
	return deleteSectionConfirm(
		section.name,
		view.sections.find((s) => s.id === section.id)?.tasks ?? 0,
	);
}

export type ProjectScreenProps = {
	id: string;
	projects: ProjectsBridge;
	tasks: TasksBridge;
	changes: number;
	today(): string;
	onBack(): void;
	onChanged(): void;
	onLoadFailed(error: ConnectError): void;
	onUnauthorized(): Promise<void>;
	onOpenTask?: (id: string) => void;
	onEdit?: (id: string) => void;
};

export function ProjectScreen(p: ProjectScreenProps): React.JSX.Element {
	const state = useProjectView({
		id: p.id,
		projects: p.projects,
		tasks: p.tasks,
		changes: p.changes,
		today: p.today,
		onChanged: p.onChanged,
		onLoadFailed: p.onLoadFailed,
		onUnauthorized: p.onUnauthorized,
	});
	const { load } = state;
	const edit = p.onEdit;
	const openTask = p.onOpenTask;

	return (
		<ProjectList
			load={load}
			today={p.today()}
			pending={state.pending}
			completeFailed={state.completeFailed}
			onBack={p.onBack}
			onRetry={state.reload}
			onComplete={state.setCompleted}
			{...(openTask !== undefined ? { onOpen: openTask } : {})}
			{...(edit !== undefined ? { onEdit: () => edit(p.id) } : {})}
			addSection={state.addSection}
			sectionMenu={(section) => ({
				deleteText:
					load.status === "ready"
						? sectionDeleteText(load.view, section)
						: deleteSectionConfirm(section.name, 0),
				onRename: (name) => state.renameSection(section.id, name),
				onDelete: () => state.removeSection(section.id),
			})}
			onUnarchive={state.unarchive}
		/>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg },
	content: {
		gap: theme.space.overlayGap,
		paddingBottom: theme.space.navigationBottom,
	},
	header: { flexDirection: "row", alignItems: "center", gap: 4 },
	touch: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: { fontSize: 34, lineHeight: 38, color: theme.color.ink },
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	spacer: { flex: 1 },
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	pencil: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.card,
	},
	pencilIcon: { fontSize: 20, color: theme.color.ink },
	archived: { gap: theme.space.overlayGap },
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	readRow: {
		borderBottomWidth: 1,
		borderBottomColor: theme.color.divider,
		paddingVertical: theme.space.taskRowBlock,
		gap: theme.space.taskRowTitleGap,
	},
	readTitle: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	addSection: {
		minHeight: 44,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderStyle: "dashed",
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.card,
	},
	addSectionText: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	completedToggle: { minHeight: 44, justifyContent: "center" },
});
