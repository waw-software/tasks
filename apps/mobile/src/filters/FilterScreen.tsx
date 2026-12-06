import type { FiltersBridge, TasksBridge } from "@waw/api-contract/connect";
import {
	createFilterViewStore,
	doneLabel,
	dueDayLabel,
	FILTER_GONE_TEXT,
	type FilterView,
	filterCountLine,
	localToday,
	moreText,
	recurrenceText,
	SEARCH_EMPTY_TEXT,
	type SearchRow,
	type TaskView,
	type TodayClock,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
	AppState,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { TaskRow } from "../ui/TaskRow";

export type FilterScreenActions = { edit(): boolean };

export type FilterScreenProps = {
	id: string;
	filters: Pick<FiltersBridge, "tasks">;
	tasks: Pick<TasksBridge, "setCompleted">;
	clock: TodayClock;
	onBack(): void;
	onEdit(filter: FilterView): void;
	onChanged(): void;
	/** The count of writes the app made; the filter reads again after one it did not make itself. */
	changes?: number;
	onOpenTask?: (id: string) => void;
	onUnauthorized(): Promise<void>;
	actions?: { current: FilterScreenActions | null };
};

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";

function scheduleText(task: TaskView, today: string): string | undefined {
	if (task.dueDate === null) return undefined;
	const day = dueDayLabel(task.dueDate, today);
	const when = task.dueTime ? `${day} ${task.dueTime}` : day;
	const repeat =
		task.recurrence === null ? null : recurrenceText(task.recurrence);
	return repeat === null ? when : `${when} · ${repeat}`;
}

export function FilterScreen(p: FilterScreenProps): React.JSX.Element {
	const [store] = useState(() =>
		createFilterViewStore(
			{
				tasks: (id, date) => p.filters.tasks(id, date),
				setCompleted: (id, completed, date) =>
					p.tasks.setCompleted(id, completed, date),
			},
			p.clock,
			p.id,
			{ onUnauthorized: () => void p.onUnauthorized() },
		),
	);
	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
	const [showCompleted, setShowCompleted] = useState(false);
	const today = localToday(p.clock.now(), p.clock.timeZone());
	const onEditRef = useRef<(() => void) | null>(null);

	useEffect(() => () => store.dispose(), [store]);

	// A write of this screen's own toggles keeps its struck-through row; any other write reads again.
	const seenChanges = useRef(p.changes ?? 0);
	const ownWrites = useRef(0);
	useEffect(() => {
		const changes = p.changes ?? 0;
		const added = changes - seenChanges.current;
		seenChanges.current = changes;
		if (added <= 0) return;
		const own = Math.min(ownWrites.current, added);
		ownWrites.current -= own;
		if (added > own) void store.refresh();
	}, [p.changes, store]);

	useEffect(() => {
		const subscription = AppState.addEventListener("change", (state) => {
			if (state === "active") store.onResume();
		});
		return () => subscription.remove();
	}, [store]);

	const filter = snapshot.status === "ready" ? snapshot.filter : null;
	onEditRef.current = filter === null ? null : () => p.onEdit(filter);

	useEffect(() => {
		if (p.actions === undefined) return;
		const actions = p.actions;
		actions.current = {
			edit() {
				const press = onEditRef.current;
				if (press === null) return false;
				press();
				return true;
			},
		};
		return () => {
			actions.current = null;
		};
	});

	const retry = { label: RETRY, onPress: () => void store.refresh() };

	function toggle(row: SearchRow, checked: boolean): void {
		void store.toggle(row.task.id, checked).then(() => {
			ownWrites.current += 1;
			p.onChanged();
		});
	}

	function renderRow(row: SearchRow, completed: boolean) {
		const { task } = row;
		const done =
			completed && task.completedAt !== null
				? `${doneLabel(task.completedAt, p.clock.timeZone(), today)}${
						task.project ? ` · ${task.project.name}` : ""
					}`
				: undefined;
		const text = completed ? done : scheduleText(task, today);
		return (
			<TaskRow
				key={task.id}
				title={task.title}
				priority={task.priority}
				checked={row.checked}
				disabled={row.pending}
				onCheckedChange={(checked) => toggle(row, checked)}
				labels={(task.labels ?? []).map((label) => ({
					name: `@${label.name}`,
					color: label.color,
				}))}
				{...(text !== undefined ? { scheduleText: text } : {})}
				{...(!completed && task.project
					? { project: { name: task.project.name, color: task.project.color } }
					: {})}
				{...(p.onOpenTask !== undefined
					? { onOpen: () => p.onOpenTask?.(task.id) }
					: {})}
			/>
		);
	}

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
			{snapshot.status === "ready" && (
				<Text accessibilityRole="header" style={styles.heading}>
					{snapshot.filter.name}
				</Text>
			)}
			{snapshot.status === "ready" && (
				<Text style={styles.count}>{filterCountLine(snapshot.openCount)}</Text>
			)}
			{snapshot.status === "ready" && (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Edit filter"
					onPress={() => onEditRef.current?.()}
					style={styles.pencil}
				>
					<Text style={styles.pencilIcon}>✎</Text>
				</Pressable>
			)}
		</View>
	);

	function body() {
		switch (snapshot.status) {
			case "loading":
				return <Text style={styles.muted}>{LOADING}</Text>;
			case "gone":
				return <Text style={styles.muted}>{FILTER_GONE_TEXT}</Text>;
			case "error":
				return snapshot.error === "unauthorized" ? (
					<Text style={styles.muted}>{LOADING}</Text>
				) : (
					<Banner
						tone="warning"
						title={snapshot.error === "unreachable" ? UNREACHABLE : FAILED}
						action={retry}
					/>
				);
			case "ready": {
				const more = moreText(snapshot.openCount, snapshot.open.length);
				const empty =
					snapshot.open.length === 0 && snapshot.completed.length === 0;
				const toggleLabel = `${snapshot.completedCount} completed · ${
					showCompleted ? "Hide" : "Show"
				}`;
				return (
					<>
						{snapshot.failure === "toggle" && (
							<Banner tone="warning" title={FAILED} action={retry} />
						)}
						<View>{snapshot.open.map((row) => renderRow(row, false))}</View>
						{more !== null && <Text style={styles.muted}>{more}</Text>}
						{empty && <Text style={styles.muted}>{SEARCH_EMPTY_TEXT}</Text>}
						{snapshot.completedCount > 0 && (
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={toggleLabel}
								onPress={() => setShowCompleted(!showCompleted)}
								style={styles.completedToggle}
							>
								<Text style={styles.muted}>{toggleLabel}</Text>
							</Pressable>
						)}
						{showCompleted && (
							<View>
								{snapshot.completed.map((row) => renderRow(row, true))}
							</View>
						)}
					</>
				);
			}
		}
	}

	return (
		<ScrollView
			testID="filter"
			contentInsetAdjustmentBehavior="automatic"
			style={styles.screen}
			contentContainerStyle={styles.content}
		>
			{header}
			{body()}
		</ScrollView>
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
		flex: 1,
		flexShrink: 1,
	},
	count: {
		flexShrink: 0,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	pencil: {
		flexShrink: 0,
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.card,
	},
	pencilIcon: { fontSize: 20, color: theme.color.ink },
	completedToggle: { minHeight: 44, justifyContent: "center" },
});
