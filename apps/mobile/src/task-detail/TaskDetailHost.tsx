import type {
	ConnectResult,
	TaskDetailBridge,
} from "@waw/api-contract/connect";
import {
	breadcrumbText,
	type LabelCountView,
	labelKey,
	type ProjectListView,
	type ProjectRefView,
	recurrenceText,
	repeatOptions,
	type SectionsPort,
	type TaskDetailView as TaskDetailData,
	type TaskPatch,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { type MovePlace, MoveSheet } from "../projects/MoveSheet";
import { DateSheet } from "./DateSheet";
import { PriorityLabelsScreen } from "./PriorityLabelsScreen";
import { RepeatScreen } from "./RepeatScreen";
import { TaskDetailScreen } from "./TaskDetailScreen";
import { SAVE_ERROR_TEXT, useTaskDetail } from "./useTaskDetail";

export type TaskDetailActions = {
	back(): void;
	addSubtask(title: string): void;
	checkFirstSubtask(): boolean;
	setPriority(p: 1 | 2 | 3 | 4): void;
	addNewLabel(name: string): void;
	repeatMonthly(): boolean;
	complete(): void;
	deleteConfirmed(): void;
};

export type TaskDetailMove = {
	list(): ProjectListView | null;
	sections: SectionsPort;
	onMove(taskId: string, to: MovePlace): Promise<ConnectResult<TaskDetailData>>;
};

type ShownPlace = {
	project: ProjectRefView | null;
	section: { id: string; name: string } | null;
};

export type TaskDetailHostProps = {
	move?: TaskDetailMove;
	bridge: TaskDetailBridge;
	id: string;
	today(): string;
	onClose(): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	/** Filled while mounted, null after unmount; for the dev actions. */
	actions?: { current: TaskDetailActions | null };
};

type Screen = null | "due" | "repeat" | "priority-labels";
type DueDraft = { dueDate: string | null; dueTime: string | null };
type PriorityDraft = { priority: 1 | 2 | 3 | 4; labels: string[] };

function repeatText(rule: string | null, dueDate: string | null): string {
	if (rule === null) return "Never";
	const named =
		dueDate === null
			? undefined
			: repeatOptions(dueDate).find((option) => option.rule === rule);
	return named?.label ?? recurrenceText(rule) ?? "Custom";
}

const sameNames = (a: string[], b: string[]): boolean => {
	const sorted = (names: string[]) => names.map(labelKey).sort().join("\n");
	return sorted(a) === sorted(b);
};

function save(savePatch: (patch: TaskPatch) => void, patch: TaskPatch): void {
	if (Object.keys(patch).length > 0) savePatch(patch);
}

export function TaskDetailHost(p: TaskDetailHostProps): React.JSX.Element {
	const [screen, setScreen] = useState<Screen>(null);
	const [dueDraft, setDueDraft] = useState<DueDraft | null>(null);
	const [priorityDraft, setPriorityDraft] = useState<PriorityDraft | null>(
		null,
	);
	const [labelPending, setLabelPending] = useState(false);
	const [moveOpen, setMoveOpen] = useState(false);
	const [place, setPlace] = useState<ShownPlace | null>(null);
	const moveSeq = useRef(0);
	const [placeId, setPlaceId] = useState(p.id);
	if (placeId !== p.id) {
		setPlaceId(p.id);
		setPlace(null);
	}

	const state = useTaskDetail({
		bridge: p.bridge,
		id: p.id,
		today: p.today,
		onChanged: p.onChanged,
		onUnauthorized: p.onUnauthorized,
	});
	const { detail, status } = state;

	const onClose = useRef(p.onClose);
	onClose.current = p.onClose;
	useEffect(() => {
		if (status === "gone") onClose.current();
	}, [status]);

	const stateRef = useRef(state);
	stateRef.current = state;
	const { actions } = p;
	useEffect(() => {
		if (actions === undefined) return;
		actions.current = {
			back() {
				onClose.current();
			},
			addSubtask(title) {
				stateRef.current.addSubtask(title);
			},
			checkFirstSubtask() {
				const first = stateRef.current.detail?.subtaskItems.find(
					(item) => item.completedAt === null,
				);
				if (first === undefined) return false;
				stateRef.current.toggleSubtask(first.id, true);
				return true;
			},
			setPriority(priority) {
				stateRef.current.savePatch({ priority });
			},
			addNewLabel(name) {
				void stateRef.current.createLabel(name).then((label) => {
					const current = stateRef.current.detail;
					if (label === null || current === null) return;
					stateRef.current.savePatch({
						labels: [...current.labels.map((l) => l.name), name],
					});
				});
			},
			repeatMonthly() {
				const dueDate = stateRef.current.detail?.dueDate ?? null;
				if (dueDate === null) return false;
				const monthly = repeatOptions(dueDate).find((option) =>
					option.label.startsWith("Every month on the"),
				);
				if (monthly === undefined) return false;
				stateRef.current.savePatch({ recurrence: monthly.rule });
				return true;
			},
			complete() {
				stateRef.current.toggleCompleted(true);
			},
			deleteConfirmed() {
				void stateRef.current.deleteTask().then((ok) => {
					if (ok) onClose.current();
				});
			},
		};
		return () => {
			actions.current = null;
		};
	}, [actions]);

	const today = p.today();

	function openDue(d: TaskDetailData): void {
		setDueDraft({ dueDate: d.dueDate, dueTime: d.dueTime });
		setScreen("due");
	}

	function openPriorityLabels(d: TaskDetailData): void {
		state.loadLabels();
		setPriorityDraft({
			priority: d.priority,
			labels: d.labels.map((label) => label.name),
		});
		setScreen("priority-labels");
	}

	function dueChanges(d: TaskDetailData, draft: DueDraft): TaskPatch {
		const patch: TaskPatch = {};
		if (draft.dueDate !== d.dueDate) patch.dueDate = draft.dueDate;
		if (draft.dueTime !== d.dueTime) patch.dueTime = draft.dueTime;
		return patch;
	}

	function backBar(): React.JSX.Element {
		return (
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Back"
				onPress={p.onClose}
				style={styles.back}
			>
				<Text style={styles.backIcon}>‹</Text>
			</Pressable>
		);
	}

	if (detail === null) {
		if (status === "gone") return <View style={styles.screen} />;
		return (
			<View style={styles.screen}>
				{backBar()}
				{status === "error" ? (
					<Text accessibilityRole="alert" style={styles.text}>
						{SAVE_ERROR_TEXT}
					</Text>
				) : (
					<Text style={styles.muted}>Loading…</Text>
				)}
			</View>
		);
	}

	if (screen === "repeat" && dueDraft !== null) {
		return (
			<RepeatScreen
				dueDate={dueDraft.dueDate}
				dueTime={dueDraft.dueTime}
				rule={detail.recurrence}
				today={today}
				{...(dueDraft.dueDate === detail.dueDate
					? { nextDueDate: detail.nextDueDate }
					: {})}
				onDone={(rule) => {
					const patch = dueChanges(detail, dueDraft);
					if (rule !== detail.recurrence) patch.recurrence = rule;
					save(state.savePatch, patch);
					setScreen(null);
				}}
				onCancel={() => setScreen("due")}
			/>
		);
	}

	if (screen === "priority-labels" && priorityDraft !== null) {
		const draft = priorityDraft;
		const known = new Set(state.labels.map((label) => labelKey(label.name)));
		const all: LabelCountView[] = [...state.labels];
		for (const label of detail.labels) {
			if (known.has(labelKey(label.name))) continue;
			known.add(labelKey(label.name));
			all.push({ ...label, openTasks: 0 });
		}
		return (
			<PriorityLabelsScreen
				priority={draft.priority}
				onPriorityChange={(priority) =>
					setPriorityDraft({ ...draft, priority })
				}
				labels={all}
				selected={draft.labels}
				pending={labelPending}
				{...(state.error === undefined ? {} : { error: state.error })}
				onToggle={(name) => {
					const has = draft.labels.some((n) => labelKey(n) === labelKey(name));
					setPriorityDraft({
						...draft,
						labels: has
							? draft.labels.filter((n) => labelKey(n) !== labelKey(name))
							: [...draft.labels, name],
					});
				}}
				onCreate={(name) => {
					setLabelPending(true);
					void state.createLabel(name).then((label) => {
						setLabelPending(false);
						if (label === null) return;
						setPriorityDraft((c) =>
							c === null ? c : { ...c, labels: [...c.labels, label.name] },
						);
					});
				}}
				onDone={() => {
					const patch: TaskPatch = {};
					if (draft.priority !== detail.priority)
						patch.priority = draft.priority;
					if (
						!sameNames(
							draft.labels,
							detail.labels.map((label) => label.name),
						)
					)
						patch.labels = draft.labels;
					save(state.savePatch, patch);
					setScreen(null);
				}}
				onBack={() => setScreen(null)}
			/>
		);
	}

	const draft = dueDraft ?? {
		dueDate: detail.dueDate,
		dueTime: detail.dueTime,
	};
	const { move } = p;
	const shown: ShownPlace = place ?? {
		project: detail.project ?? null,
		section: detail.section ?? null,
	};
	return (
		<>
			<TaskDetailScreen
				{...(move === undefined
					? {}
					: {
							breadcrumb: {
								text: breadcrumbText(shown.project, shown.section),
								color: shown.project?.color ?? null,
								onPress: () => setMoveOpen(true),
							},
						})}
				detail={detail}
				today={today}
				onClose={p.onClose}
				onTitleSave={state.saveTitle}
				onDescriptionSave={state.saveDescription}
				onToggleCompleted={state.toggleCompleted}
				onOpenDue={() => openDue(detail)}
				onOpenPriority={() => openPriorityLabels(detail)}
				onOpenLabels={() => openPriorityLabels(detail)}
				onAddSubtask={state.addSubtask}
				onSubtaskToggle={state.toggleSubtask}
				onSubtaskRename={state.renameSubtask}
				onSubtaskDelete={state.deleteSubtask}
				onDelete={() => {
					void state.deleteTask().then((ok) => {
						if (ok) p.onClose();
					});
				}}
				next={state.next}
				{...(state.error === undefined ? {} : { error: state.error })}
				pending={state.pending}
				unsaved={state.unsaved}
			/>
			<DateSheet
				open={screen === "due"}
				today={today}
				dueDate={draft.dueDate}
				dueTime={draft.dueTime}
				ruleText={repeatText(detail.recurrence, draft.dueDate)}
				onRepeat={(dueDate, dueTime) => {
					setDueDraft({ dueDate, dueTime });
					setScreen("repeat");
				}}
				onSet={(dueDate, dueTime) => {
					const patch = dueChanges(detail, { dueDate, dueTime });
					if (dueDate === null && detail.recurrence !== null)
						patch.recurrence = null;
					save(state.savePatch, patch);
					setScreen(null);
				}}
				onClose={() => setScreen(null)}
			/>
			{move !== undefined && (
				<MoveSheet
					open={moveOpen}
					list={move.list()}
					sections={move.sections}
					current={{
						projectId: shown.project?.id ?? null,
						sectionId: shown.section?.id ?? null,
					}}
					onMove={async (choice) => {
						moveSeq.current += 1;
						const seq = moveSeq.current;
						const r = await move.onMove(detail.id, {
							projectId: choice.projectId,
							sectionId: choice.sectionId,
						});
						if (r.ok && seq === moveSeq.current) {
							setPlace({
								project: r.value.project ?? null,
								section: r.value.section ?? null,
							});
						}
						return r;
					}}
					onClose={() => setMoveOpen(false)}
				/>
			)}
		</>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg, paddingHorizontal: 20 },
	back: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: 28,
		color: theme.color.ink,
	},
	text: { fontSize: theme.type.meta, color: theme.color.ink },
	muted: { fontSize: theme.type.meta, color: theme.color.muted },
});
