import type { FiltersBridge } from "@waw/api-contract/connect";
import {
	CHIP_TITLES,
	type ChipKind,
	checkProjectName,
	createSearchStore,
	DUE_OPTIONS,
	defaultFilterName,
	draftConditions,
	dueDayLabel,
	FILTER_NAME_TAKEN_TEXT,
	type FilterConditionsView,
	type FilterPatch,
	type FilterView,
	isActiveDraft,
	type LabelCountView,
	localToday,
	matchesHeader,
	moreText,
	NEWER_APP_TEXT,
	PRIORITY_OPTIONS,
	type ProjectListView,
	refText,
	type SearchDraft,
	type SearchRow,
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
import { chipOptions } from "../search/ChipSheet";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { GroupHeader } from "../ui/GroupHeader";
import { type ListOption, OptionList } from "../ui/OptionList";
import { Sheet } from "../ui/Sheet";
import { TextInput } from "../ui/TextInput";

export const FILTER_LIMIT_TEXT = "A server holds at most 200 filters.";
export const FILTER_SAVE_ERROR_TEXT =
	"Couldn't save the filter. Check the connection and try again.";
export const BOT_NOTE_TEXT =
	"Bots see saved filters too, so you can ask WAW Bot for this list by name.";

export type FilterEditMode =
	| { kind: "new"; draft: SearchDraft }
	| { kind: "edit"; filter: FilterView };

export type FilterEditActions = {
	setName(name: string): boolean;
	save(): boolean;
};

export type FilterEditScreenProps = {
	mode: FilterEditMode;
	filters: Pick<FiltersBridge, "search" | "create" | "update">;
	list: ProjectListView | null;
	labels: readonly LabelCountView[];
	hasMcp: boolean;
	clock: TodayClock;
	onBack(): void;
	onSaved(filter: FilterView): void;
	onUnauthorized(): Promise<void>;
	actions?: { current: FilterEditActions | null };
};

type RowKind = "text" | ChipKind;

const ROW_ORDER: readonly RowKind[] = [
	"text",
	"project",
	"label",
	"priority",
	"due",
];
const ROW_TITLES: Record<RowKind, string> = {
	text: "Text",
	project: "Project",
	label: "Label",
	priority: "Priority",
	due: "Due",
};
const VERB: Record<RowKind, string> = {
	text: "has",
	project: "is",
	label: "is",
	priority: "is",
	due: "is",
};
const DEFAULT_KINDS: readonly ChipKind[] = ["project", "due", "priority"];
const SELECT_KINDS: readonly ChipKind[] = [
	"project",
	"label",
	"priority",
	"due",
];
const PREVIEW_ROWS = 3;

function startDraft(mode: FilterEditMode): SearchDraft {
	if (mode.kind === "new") return mode.draft;
	const { text, ...rest } = mode.filter.conditions;
	return { text: text ?? "", conditions: rest };
}

function startKinds(draft: SearchDraft): Set<RowKind> {
	const kinds = new Set<RowKind>();
	if (draft.text !== "") kinds.add("text");
	for (const kind of SELECT_KINDS) {
		if (draft.conditions[kind] !== undefined) kinds.add(kind);
	}
	if (!SELECT_KINDS.some((kind) => kinds.has(kind))) {
		for (const kind of DEFAULT_KINDS) kinds.add(kind);
	}
	return kinds;
}

function withCondition(
	draft: SearchDraft,
	kind: ChipKind,
	value: string | null,
): SearchDraft {
	const conditions = { ...draft.conditions };
	delete conditions[kind];
	if (value !== null) {
		switch (kind) {
			case "project":
				conditions.project = value;
				break;
			case "label":
				conditions.label = value;
				break;
			case "priority": {
				const option = PRIORITY_OPTIONS.find((o) => o.value === value);
				if (option !== undefined) conditions.priority = option.value;
				break;
			}
			case "due": {
				const option = DUE_OPTIONS.find((o) => o.value === value);
				if (option !== undefined) conditions.due = option.value;
				break;
			}
		}
	}
	return { text: draft.text, conditions };
}

function sameConditions(
	a: FilterConditionsView,
	b: FilterConditionsView,
): boolean {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		if (
			a[key as keyof FilterConditionsView] !==
			b[key as keyof FilterConditionsView]
		) {
			return false;
		}
	}
	return true;
}

export function FilterEditScreen(p: FilterEditScreenProps): React.JSX.Element {
	const editing = p.mode.kind === "edit" ? p.mode.filter : null;
	const readOnly = editing !== null && editing.unknownKeys.length > 0;
	const [initial] = useState(() => startDraft(p.mode));
	const [name, setNameState] = useState(() =>
		editing === null ? defaultFilterName(initial.text) : editing.name,
	);
	const [draft, setDraftState] = useState<SearchDraft>(initial);
	const [kinds, setKinds] = useState<Set<RowKind>>(() => startKinds(initial));
	const [sheet, setSheet] = useState<ChipKind | null>(null);
	const [adding, setAdding] = useState(false);
	const [pending, setPending] = useState(false);
	const [failure, setFailure] = useState<null | "taken" | "limit" | "failed">(
		null,
	);
	const nameRef = useRef(name);
	const draftRef = useRef(draft);
	const pendingRef = useRef(false);
	const lastSheet = useRef<ChipKind>("project");
	if (sheet !== null) lastSheet.current = sheet;
	const onUnauthorized = useRef(p.onUnauthorized);
	onUnauthorized.current = p.onUnauthorized;

	const [store] = useState(() =>
		createSearchStore({ search: p.filters.search }, p.clock, {
			preview: true,
			onUnauthorized: () => void onUnauthorized.current(),
		}),
	);
	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

	useEffect(() => {
		store.setDraft(draftRef.current);
		return () => store.dispose();
	}, [store]);

	function changeName(next: string): boolean {
		if (readOnly) return false;
		nameRef.current = next;
		setNameState(next);
		setFailure((current) => (current === "taken" ? null : current));
		return true;
	}

	function changeDraft(next: SearchDraft): void {
		draftRef.current = next;
		setDraftState(next);
		store.setDraft(next);
	}

	function canSave(): boolean {
		return (
			!readOnly &&
			!pendingRef.current &&
			checkProjectName(nameRef.current).ok &&
			isActiveDraft(draftRef.current)
		);
	}

	async function save(): Promise<void> {
		if (!canSave()) return;
		const checked = checkProjectName(nameRef.current);
		if (!checked.ok) return;
		const conditions = draftConditions(draftRef.current);
		pendingRef.current = true;
		setPending(true);
		setFailure(null);
		let result: Awaited<ReturnType<FiltersBridge["create"]>>;
		try {
			if (editing === null) {
				result = await p.filters.create({ name: checked.name, conditions });
			} else {
				const patch: FilterPatch = {};
				if (checked.name !== editing.name) patch.name = checked.name;
				if (!sameConditions(conditions, editing.conditions)) {
					patch.conditions = conditions;
				}
				if (Object.keys(patch).length === 0) {
					p.onSaved(editing);
					return;
				}
				result = await p.filters.update(editing.id, patch);
			}
		} catch {
			result = { ok: false, error: "unreachable" };
		} finally {
			pendingRef.current = false;
			setPending(false);
		}
		if (result.ok) {
			p.onSaved(result.value);
			return;
		}
		switch (result.error) {
			case "unauthorized":
				void p.onUnauthorized();
				return;
			case "name-taken":
				setFailure("taken");
				return;
			case "limit-reached":
				setFailure("limit");
				return;
			default:
				setFailure("failed");
		}
	}

	const latest = useRef({ changeName, save, canSave });
	// An effect with no dependency list: the actions always see this render's handlers.
	useEffect(() => {
		latest.current = { changeName, save, canSave };
		if (p.actions === undefined) return;
		const holder = p.actions;
		holder.current = {
			setName: (next) => latest.current.changeName(next),
			save: () => {
				if (!latest.current.canSave()) return false;
				void latest.current.save();
				return true;
			},
		};
		return () => {
			holder.current = null;
		};
	});

	function deletedRef(kind: "project" | "label") {
		const ref = editing === null ? null : editing[kind];
		if (ref === null || ref.state === "live") return null;
		return draft.conditions[kind] === ref.id ? ref : null;
	}

	function optionsFor(kind: ChipKind): ListOption<string>[] {
		const options = chipOptions(kind, p.list, p.labels);
		if (kind !== "project" && kind !== "label") return options;
		const ref = deletedRef(kind);
		if (ref === null) return options;
		return [
			{ value: ref.id, label: refText(ref, kind), disabled: true },
			...options,
		];
	}

	function valueText(kind: ChipKind): string {
		const value = draft.conditions[kind];
		if (value === undefined) return "Any";
		if (kind === "project" || kind === "label") {
			const ref = deletedRef(kind);
			if (ref !== null) return refText(ref, kind);
		}
		const found = optionsFor(kind).find((o) => o.value === value);
		if (found !== undefined) return found.label;
		return kind === "label" ? "Deleted label" : "Deleted project";
	}

	function show(kind: RowKind): void {
		setKinds((current) => new Set(current).add(kind));
	}

	const today = localToday(p.clock.now(), p.clock.timeZone());
	const missing = ROW_ORDER.filter((kind) => !kinds.has(kind));
	const nameError = failure === "taken" ? FILTER_NAME_TAKEN_TEXT : undefined;
	const saveDisabled =
		readOnly || pending || !checkProjectName(name).ok || !isActiveDraft(draft);

	function meta(row: SearchRow): string {
		const { task } = row;
		const priority = `P${task.priority}`;
		if (task.dueDate === null) return priority;
		const day = dueDayLabel(task.dueDate, today);
		return `${priority} · ${task.dueTime ? `${day}, ${task.dueTime}` : day}`;
	}

	function preview() {
		const result =
			snapshot.status === "ready"
				? snapshot
				: snapshot.status === "loading"
					? snapshot.previous
					: null;
		if (result === null) return null;
		const rows = result.open.slice(0, PREVIEW_ROWS);
		const more = moreText(result.openCount, rows.length);
		return (
			<View style={styles.preview}>
				<GroupHeader label={matchesHeader(result.openCount)} />
				{rows.map((row) => (
					<View key={row.task.id} style={styles.previewRow}>
						<Text style={styles.previewTitle}>{row.task.title}</Text>
						<Text style={styles.muted}>{meta(row)}</Text>
					</View>
				))}
				{more !== null && <Text style={styles.muted}>{more}</Text>}
			</View>
		);
	}

	return (
		<View style={styles.screen}>
			<View style={styles.header}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Back"
					onPress={p.onBack}
					style={styles.touch}
				>
					<Text style={styles.backIcon}>‹</Text>
				</Pressable>
				<Text accessibilityRole="header" style={styles.title}>
					{editing === null ? "New filter" : "Edit filter"}
				</Text>
				{!readOnly && (
					<Button
						variant="primary"
						size="compact"
						label="Save"
						disabled={saveDisabled}
						onPress={() => void save()}
					/>
				)}
			</View>
			<ScrollView
				contentContainerStyle={styles.body}
				keyboardShouldPersistTaps="handled"
			>
				{readOnly && <Banner tone="warning" title={NEWER_APP_TEXT} />}
				<TextInput
					label="Name"
					value={name}
					onValueChange={changeName}
					disabled={readOnly}
					{...(nameError !== undefined && { errorText: nameError })}
				/>
				<GroupHeader label="Show tasks where" />
				{ROW_ORDER.filter((kind) => kinds.has(kind)).map((kind) => (
					<View key={kind} style={styles.condition}>
						<Text style={styles.fieldLabel}>
							{`${ROW_TITLES[kind]} ${VERB[kind]}`}
						</Text>
						{kind === "text" ? (
							<NativeTextInput
								value={draft.text}
								onChangeText={(text) =>
									changeDraft({ text, conditions: draft.conditions })
								}
								accessibilityLabel={`${ROW_TITLES.text} ${VERB.text}`}
								accessibilityState={{ disabled: readOnly }}
								editable={!readOnly}
								style={[styles.fieldRow, styles.textField]}
							/>
						) : (
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={`${ROW_TITLES[kind]} ${VERB[kind]} ${valueText(kind)}`}
								accessibilityState={{ disabled: readOnly }}
								disabled={readOnly}
								onPress={() => setSheet(kind)}
								style={[styles.fieldRow, styles.fieldPressable]}
							>
								<Text style={styles.valueText}>{valueText(kind)}</Text>
								<Text style={styles.chevron}>⌄</Text>
							</Pressable>
						)}
					</View>
				))}
				{!readOnly && missing.length > 0 && (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Add a condition"
						onPress={() => setAdding(true)}
						style={styles.add}
					>
						<Text style={styles.addText}>+</Text>
						<Text style={styles.addText}>Add a condition</Text>
					</Pressable>
				)}
				{preview()}
				{p.hasMcp && <Banner tone="update" title={BOT_NOTE_TEXT} />}
				{failure === "limit" && (
					<Text style={styles.error}>{FILTER_LIMIT_TEXT}</Text>
				)}
				{failure === "failed" && (
					<Text style={styles.error}>{FILTER_SAVE_ERROR_TEXT}</Text>
				)}
			</ScrollView>
			<Sheet
				open={sheet !== null}
				title={CHIP_TITLES[lastSheet.current]}
				dismissOnBackdrop
				onDismiss={() => setSheet(null)}
			>
				<OptionList
					mode="single"
					label={CHIP_TITLES[lastSheet.current]}
					options={optionsFor(lastSheet.current)}
					value={draft.conditions[lastSheet.current] ?? "any"}
					onValueChange={(value) => {
						changeDraft(
							withCondition(
								draft,
								lastSheet.current,
								value === "any" ? null : value,
							),
						);
						setSheet(null);
					}}
				/>
			</Sheet>
			<Sheet
				open={adding}
				title="Add a condition"
				dismissOnBackdrop
				onDismiss={() => setAdding(false)}
			>
				<OptionList
					mode="single"
					label="Add a condition"
					options={missing.map(
						(kind): ListOption<string> => ({
							value: kind,
							label: ROW_TITLES[kind],
						}),
					)}
					value={null}
					onValueChange={(value) => {
						const kind = ROW_ORDER.find((k) => k === value);
						if (kind !== undefined) show(kind);
						setAdding(false);
					}}
				/>
			</Sheet>
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.fieldGap,
		paddingHorizontal: theme.space.textButtonInline,
	},
	touch: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: {
		fontSize: theme.size.fabIcon,
		color: theme.color.ink,
	},
	title: {
		flex: 1,
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	body: {
		gap: theme.space.overlayGap,
		padding: theme.space.overlayGap,
	},
	condition: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.optionGap,
	},
	fieldRow: {
		flex: 1,
		minHeight: theme.size.mobileInputMax,
		paddingHorizontal: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.input,
		borderColor: theme.color.muted,
		backgroundColor: theme.color.surface,
	},
	fieldPressable: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: theme.space.optionGap,
	},
	textField: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	fieldLabel: {
		width: theme.size.touchTarget + theme.space.mainBlock,
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	add: {
		flexDirection: "row",
		alignItems: "center",
		alignSelf: "flex-start",
		gap: theme.space.fieldGap,
		minHeight: theme.size.touchTarget,
	},
	addText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color["accent-text"],
	},
	valueText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	chevron: {
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
	preview: { gap: theme.space.fieldGap },
	previewRow: {
		gap: theme.space.taskRowTitleGap,
		paddingVertical: theme.space.taskRowBlock,
	},
	previewTitle: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color["accent-text"],
	},
});
