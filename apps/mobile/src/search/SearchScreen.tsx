import {
	archivedRows,
	type ChipKind,
	chipText,
	DUE_OPTIONS,
	doneLabel,
	dueDayLabel,
	isActiveDraft,
	type LabelCountView,
	localToday,
	moreText,
	openHeader,
	PRIORITY_OPTIONS,
	type ProjectListView,
	projectRows,
	recurrenceText,
	SAVE_HINT_TEXT,
	SEARCH_EMPTY_TEXT,
	SEARCH_IDLE_TEXT,
	type SearchRow,
	type SearchStore,
	type TaskView,
	type TodayClock,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
	TextInput as NativeTextInput,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { GroupHeader } from "../ui/GroupHeader";
import { TabBarIcon } from "../ui/TabBarIcons";
import { TaskRow } from "../ui/TaskRow";
import { ChipSheet, type ChipSheetControls } from "./ChipSheet";

export type SearchScreenProps = {
	store: SearchStore;
	list: ProjectListView | null;
	labels: readonly LabelCountView[];
	clock: Pick<TodayClock, "now" | "timeZone">;
	onOpenTask?: (id: string) => void;
	/** The editor of a saved filter is P9: the button shows only when this is given. */
	onSaveAsFilter?: () => void;
	controls?: { current: SearchControls | null };
};

export type SearchControls = {
	type(text: string): void;
	tapChip(kind: ChipKind): boolean;
	pick(label: string): boolean;
	sheetLine(): string;
	stateLine(): string;
	saveAsFilter(): boolean;
	openFirst(): boolean;
};

const CHIP_KINDS: readonly ChipKind[] = ["project", "priority", "label", "due"];
const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";
const ARCHIVED_PROJECT = "Archived project";

function scheduleText(task: TaskView, today: string): string | undefined {
	if (task.dueDate === null) return undefined;
	const day = dueDayLabel(task.dueDate, today);
	const when = task.dueTime ? `${day} ${task.dueTime}` : day;
	const repeat =
		task.recurrence === null ? null : recurrenceText(task.recurrence);
	return repeat === null ? when : `${when} · ${repeat}`;
}

export function SearchScreen(p: SearchScreenProps): React.JSX.Element {
	const snapshot = useSyncExternalStore(p.store.subscribe, p.store.getSnapshot);
	const [openChip, setOpenChip] = useState<ChipKind | null>(null);
	const today = localToday(p.clock.now(), p.clock.timeZone());
	const retry = { label: RETRY, onPress: () => void p.store.refresh() };
	const sheetControls = useRef<ChipSheetControls | null>(null);
	const showsSave = isActiveDraft(snapshot.draft) && p.onSaveAsFilter;

	const names = {
		project(id: string): string | null {
			if (p.list === null) return null;
			const live = projectRows(p.list).find((row) => row.id === id);
			if (live !== undefined) return live.name;
			return archivedRows(p.list).some((row) => row.id === id)
				? ARCHIVED_PROJECT
				: null;
		},
		label(id: string): string | null {
			return p.labels.find((label) => label.id === id)?.name ?? null;
		},
	};

	function choose(kind: ChipKind, value: string | null): void {
		switch (kind) {
			case "project":
				p.store.setCondition("project", value);
				return;
			case "label":
				p.store.setCondition("label", value);
				return;
			case "priority":
				p.store.setCondition(
					"priority",
					PRIORITY_OPTIONS.find((o) => o.value === value)?.value ?? null,
				);
				return;
			case "due":
				p.store.setCondition(
					"due",
					DUE_OPTIONS.find((o) => o.value === value)?.value ?? null,
				);
				return;
		}
	}

	function onChangeText(text: string): void {
		p.store.setText(text);
	}

	function onChip(kind: ChipKind): void {
		setOpenChip(kind);
	}

	function openTask(id: string): void {
		p.onOpenTask?.(id);
	}

	const latest = useRef({ snapshot, openChip, names, showsSave });
	latest.current = { snapshot, openChip, names, showsSave };
	const handlers = useRef({ onChangeText, onChip, p });
	handlers.current = { onChangeText, onChip, p };
	if (p.controls) {
		p.controls.current = {
			type: (text) => handlers.current.onChangeText(text),
			tapChip: (kind) => {
				handlers.current.onChip(kind);
				return true;
			},
			pick: (label) => sheetControls.current?.pick(label) ?? false,
			sheetLine: () => {
				const s = sheetControls.current?.state() ?? null;
				return `sheet=${s?.sheet ?? "none"} ticked=${s?.ticked ?? "none"} first=${s?.first ?? "none"}`;
			},
			stateLine: () => {
				const { snapshot: snap, names: n } = latest.current;
				const chips = CHIP_KINDS.map((k) => chipText(k, snap.draft, n)).join(
					"|",
				);
				const counts =
					snap.status === "ready"
						? `open=${snap.openCount} completed=${snap.completedCount}`
						: "open=- completed=-";
				return `chips=${chips} ${counts}`;
			},
			saveAsFilter: () => {
				if (!latest.current.showsSave) return false;
				handlers.current.p.onSaveAsFilter?.();
				return true;
			},
			openFirst: () => {
				const { snapshot: snap } = latest.current;
				const open =
					snap.status === "ready"
						? snap.open
						: snap.status === "loading"
							? (snap.previous?.open ?? [])
							: [];
				const first = open[0];
				if (first === undefined || handlers.current.p.onOpenTask === undefined)
					return false;
				handlers.current.p.onOpenTask(first.task.id);
				return true;
			},
		};
	}
	useEffect(() => {
		const holder = handlers.current.p.controls;
		return () => {
			if (holder) holder.current = null;
		};
	}, []);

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
				onCheckedChange={(checked) => void p.store.toggle(task.id, checked)}
				labels={(task.labels ?? []).map((label) => ({
					name: `@${label.name}`,
					color: label.color,
				}))}
				{...(text !== undefined ? { scheduleText: text } : {})}
				{...(!completed && task.project
					? { project: { name: task.project.name, color: task.project.color } }
					: {})}
				{...(p.onOpenTask !== undefined
					? { onOpen: () => openTask(task.id) }
					: {})}
			/>
		);
	}

	function results(
		r: {
			open: SearchRow[];
			openCount: number;
			completed: SearchRow[] | null;
			failure: null | "toggle";
		},
		busy: boolean,
	) {
		const completed = r.completed ?? [];
		const more = moreText(r.openCount, r.open.length);
		return (
			<View accessibilityState={{ busy }} style={styles.results}>
				{r.failure === "toggle" && (
					<Banner tone="warning" title={FAILED} action={retry} />
				)}
				{r.open.length === 0 && completed.length === 0 ? (
					<Text style={styles.muted}>{SEARCH_EMPTY_TEXT}</Text>
				) : (
					<>
						<GroupHeader label={openHeader(r.openCount)} />
						<View>{r.open.map((row) => renderRow(row, false))}</View>
						{more !== null && <Text style={styles.muted}>{more}</Text>}
						{completed.length > 0 && (
							<>
								<GroupHeader label="Completed" />
								<View>{completed.map((row) => renderRow(row, true))}</View>
							</>
						)}
					</>
				)}
			</View>
		);
	}

	function body() {
		switch (snapshot.status) {
			case "idle":
				return <Text style={styles.muted}>{SEARCH_IDLE_TEXT}</Text>;
			case "loading":
				return snapshot.previous === null ? (
					<Text style={styles.muted}>{LOADING}</Text>
				) : (
					results(snapshot.previous, true)
				);
			case "error":
				return snapshot.error === "unauthorized" ? (
					<Text style={styles.muted}>{LOADING}</Text>
				) : (
					<Banner tone="warning" title={UNREACHABLE} action={retry} />
				);
			case "ready":
				return results(snapshot, false);
		}
	}

	return (
		<View style={styles.screen}>
			<Text accessibilityRole="header" style={styles.heading}>
				Search
			</Text>
			<View style={styles.field}>
				<TabBarIcon icon="search" color={theme.color.muted} />
				<NativeTextInput
					value={snapshot.draft.text}
					onChangeText={onChangeText}
					placeholder="Search"
					placeholderTextColor={theme.color.muted}
					accessibilityLabel="Search tasks"
					returnKeyType="search"
					autoCorrect={false}
					style={styles.input}
				/>
			</View>
			<ScrollView
				horizontal
				showsHorizontalScrollIndicator={false}
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={styles.chips}
			>
				{CHIP_KINDS.map((kind) => {
					const set = snapshot.draft.conditions[kind] !== undefined;
					return (
						<Pressable
							key={kind}
							accessibilityRole="button"
							accessibilityLabel={chipText(kind, snapshot.draft, names)}
							onPress={() => onChip(kind)}
							style={[styles.chip, set && styles.chipSet]}
						>
							<Text style={[styles.chipText, set && styles.chipTextSet]}>
								{chipText(kind, snapshot.draft, names)}
							</Text>
						</Pressable>
					);
				})}
			</ScrollView>
			{body()}
			{isActiveDraft(snapshot.draft) && (
				<View style={styles.card}>
					<Text style={styles.muted}>{SAVE_HINT_TEXT}</Text>
					{p.onSaveAsFilter !== undefined && (
						<Button
							variant="secondary"
							label="Save as filter"
							onPress={p.onSaveAsFilter}
						/>
					)}
				</View>
			)}
			<ChipSheet
				kind={openChip}
				draft={snapshot.draft}
				list={p.list}
				labels={p.labels}
				onChoose={choose}
				onClose={() => setOpenChip(null)}
				controls={sheetControls}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { gap: theme.space.overlayGap },
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	field: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.fieldGap,
		minHeight: theme.size.mobileInputMax,
		paddingHorizontal: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.input,
		borderColor: theme.color.ink,
		backgroundColor: theme.color.bg,
	},
	input: {
		flex: 1,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	chips: { gap: theme.space.fieldGap },
	chip: {
		minHeight: theme.size.touchTarget,
		justifyContent: "center",
		paddingHorizontal: theme.space.tabInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.pill,
		borderColor: theme.color["border-strong"],
		backgroundColor: theme.color.bg,
	},
	chipSet: {
		borderColor: theme.color.ink,
		backgroundColor: theme.color.ink,
	},
	chipText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	chipTextSet: { color: theme.color.bg },
	results: { gap: theme.space.fieldGap },
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	card: {
		gap: theme.space.fieldGap,
		padding: theme.space.bannerInline,
		borderRadius: theme.radius.card,
		backgroundColor: theme.color.surface,
	},
});
