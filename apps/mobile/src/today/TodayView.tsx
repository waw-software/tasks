import type { TaskView, TodaySnapshot } from "@waw/api-contract/today";
import { scheduleTextOf } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { GroupHeader } from "../ui/GroupHeader";
import { ProgressBar } from "../ui/ProgressBar";
import { TaskRow, type TaskRowProps } from "../ui/TaskRow";
import { withLeaving } from "./LeavingRow";
import { TodayCard } from "./TodayCard";
import { type Leaving, useLeavingRow } from "./today-leaving";
import { useReducedMotion } from "./useReducedMotion";

export type TodayViewProps = {
	snapshot: TodaySnapshot;
	showCompleted: boolean;
	onShowCompleted(show: boolean): void;
	onToggle(id: string, completed: boolean): void;
	onRetry(): void;
	/** Given with the capability task-detail: the title opens the task. */
	onOpen?(id: string): void;
	/** Given with the capability projects: a row shows its project. */
	projectMarkers?: boolean;
	/** Given with the capability upcoming: the all-done card offers Plan the week. */
	onPlanWeek?: () => void;
};

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";

function More({ count }: { count: number }): React.JSX.Element | null {
	return count > 0 ? (
		<Text testID="today-more" style={styles.muted}>
			and {count} more
		</Text>
	) : null;
}

function TomorrowRow({ task }: { task: TaskView }): React.JSX.Element {
	return (
		<View testID="tomorrow-row" style={styles.tomorrowRow}>
			<Text style={styles.tomorrowTitle}>{task.title}</Text>
			{task.priority !== 4 ? (
				<Text style={styles.tomorrowPriority}>{`P${task.priority}`}</Text>
			) : null}
		</View>
	);
}

/** The row props that come from the detail fields, and the open affordance. */
function detailProps(
	task: TaskView,
	onOpen: TodayViewProps["onOpen"],
	projectMarkers: boolean | undefined,
): Pick<TaskRowProps, "labels" | "subtasks" | "onOpen" | "project"> {
	return {
		...(projectMarkers === true && task.project
			? { project: { name: task.project.name, color: task.project.color } }
			: {}),
		labels: (task.labels ?? []).map((label) => ({
			name: `@${label.name}`,
			color: label.color,
		})),
		...(task.subtasks !== undefined ? { subtasks: task.subtasks } : {}),
		...(onOpen !== undefined ? { onOpen: () => onOpen(task.id) } : {}),
	};
}

type ReadyProps = Omit<TodayViewProps, "snapshot" | "onRetry"> & {
	snapshot: Extract<TodaySnapshot, { status: "ready" }>;
	leaving: Leaving | null;
	onLeft(): void;
};

function Lists({
	snapshot: { data, model },
	showCompleted,
	onShowCompleted,
	onToggle,
	onOpen,
	projectMarkers,
	onPlanWeek,
	leaving,
	onLeft,
}: ReadyProps): React.JSX.Element {
	const openGroup = (name: "overdue" | "today") =>
		data[name].count > 0 || leaving?.group === name ? (
			<View testID={`group-${name}`}>
				<GroupHeader
					label={name === "overdue" ? "OVERDUE" : "TODAY"}
					tone={name === "overdue" ? "overdue" : "default"}
				/>
				{withLeaving(
					data[name].tasks.map((task) => {
						const scheduleText = scheduleTextOf(task, model.date);
						return (
							<TaskRow
								key={task.id}
								title={task.title}
								priority={task.priority}
								checked={false}
								{...(scheduleText !== undefined ? { scheduleText } : {})}
								{...detailProps(task, onOpen, projectMarkers)}
								onCheckedChange={() => onToggle(task.id, true)}
							/>
						);
					}),
					name,
					leaving,
					onLeft,
				)}
				<More count={model.more[name]} />
			</View>
		) : null;

	// In the all-done state, a group is there only for the copy that leaves it.
	const leftGroup = (name: "overdue" | "today") =>
		leaving?.group === name ? (
			<View testID={`group-${name}`}>
				{withLeaving([], name, leaving, onLeft)}
			</View>
		) : null;

	const tomorrow =
		data.tomorrow.tasks.length > 0 ? (
			<View testID="group-tomorrow">
				<GroupHeader label="TOMORROW" />
				{data.tomorrow.tasks.map((task) => (
					<TomorrowRow key={task.id} task={task} />
				))}
				<More count={model.more.tomorrow} />
			</View>
		) : null;

	const toggleLabel =
		model.completedLabel === null
			? null
			: `${model.completedLabel} · ${showCompleted ? "Hide" : "Show"}`;
	const completed =
		toggleLabel !== null || leaving?.group === "completed" ? (
			<View testID="group-completed">
				{toggleLabel !== null ? (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={toggleLabel}
						onPress={() => onShowCompleted(!showCompleted)}
						style={styles.completedToggle}
					>
						<Text style={styles.muted}>{toggleLabel}</Text>
					</Pressable>
				) : null}
				{showCompleted ? (
					<>
						{withLeaving(
							data.completed.tasks.map((task) => (
								<TaskRow
									key={task.id}
									title={task.title}
									priority={task.priority}
									checked
									{...detailProps(task, onOpen, projectMarkers)}
									onCheckedChange={() => onToggle(task.id, false)}
								/>
							)),
							"completed",
							leaving,
							onLeft,
						)}
						<More count={model.more.completed} />
					</>
				) : null}
			</View>
		) : null;

	switch (model.state) {
		case "list":
			return (
				<>
					{openGroup("overdue")}
					{openGroup("today")}
					{completed}
				</>
			);
		case "all-done":
			return (
				<>
					{leftGroup("overdue")}
					{leftGroup("today")}
					<TodayCard
						variant="all-done"
						tomorrowSentence={model.tomorrowSentence}
						showCompleted={showCompleted}
						onShowCompleted={() => onShowCompleted(true)}
						{...(onPlanWeek ? { onPlanWeek } : {})}
					/>
					{tomorrow}
					{showCompleted ? completed : null}
				</>
			);
		case "empty":
			return (
				<>
					<TodayCard variant="empty" />
					{tomorrow}
				</>
			);
	}
}

type ContentProps = TodayViewProps & {
	leaving: Leaving | null;
	onLeft(): void;
};

function Content(props: ContentProps): React.JSX.Element {
	const { snapshot, onRetry } = props;
	const retry = { label: RETRY, onPress: onRetry };
	if (
		snapshot.status === "loading" ||
		(snapshot.status === "error" && snapshot.error === "unauthorized")
	) {
		return <Text style={styles.muted}>{LOADING}</Text>;
	}
	if (snapshot.status === "error") {
		return (
			<Banner
				tone="warning"
				title={snapshot.error === "unreachable" ? UNREACHABLE : FAILED}
				action={retry}
			/>
		);
	}
	const { model, toggleFailed } = snapshot;
	return (
		<>
			<Text testID="today-subtitle" style={styles.muted}>
				{model.subtitle}
			</Text>
			{toggleFailed ? (
				<Banner tone="warning" title={FAILED} action={retry} />
			) : null}
			{model.state !== "empty" ? (
				<ProgressBar done={model.progress.done} total={model.progress.total} />
			) : null}
			<Lists {...props} snapshot={snapshot} />
		</>
	);
}

export function TodayView(props: TodayViewProps): React.JSX.Element {
	const reducedMotion = useReducedMotion();
	const [leaving, onLeft] = useLeavingRow(
		props.snapshot,
		props.showCompleted,
		reducedMotion,
	);
	return (
		<View testID="today" style={styles.root}>
			<Text accessibilityRole="header" style={styles.heading}>
				Today
			</Text>
			<Content {...props} leaving={leaving} onLeft={onLeft} />
		</View>
	);
}

const styles = StyleSheet.create({
	root: {
		gap: theme.space.sidebarGroupGap,
	},
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	completedToggle: {
		minHeight: theme.size.touchTarget,
		justifyContent: "center",
		alignSelf: "flex-start",
	},
	tomorrowRow: {
		flexDirection: "column",
		gap: theme.space.taskRowTitleGap,
		paddingVertical: theme.space.taskRowBlock,
		borderBottomWidth: theme.size.controlBorder,
		borderBottomColor: theme.color.divider,
	},
	tomorrowTitle: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		lineHeight: theme.type.taskTitleLineHeight,
		color: theme.color.ink,
	},
	tomorrowPriority: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
});
