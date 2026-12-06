import type { FiltersBridge } from "@waw/api-contract/connect";
import {
	type ChipKind,
	checkProjectName,
	createSearchStore,
	defaultFilterName,
	draftConditions,
	FILTER_NAME_TAKEN_TEXT,
	type FilterPatch,
	type FilterView,
	isActiveDraft,
	type LabelCountView,
	matchesHeader,
	matchesLine,
	moreText,
	NEWER_APP_TEXT,
	type ProjectListView,
	type SearchDraft,
	type SearchStore,
	type TaskView,
	type TodayClock,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { EditPanelFrame } from "../projects/EditProjectPanel.tsx";
import { Button } from "../ui/Button.tsx";
import { GroupHeader } from "../ui/GroupHeader.tsx";
import { TextInput } from "../ui/TextInput.tsx";
import {
	type ConditionKind,
	ConditionRows,
	initialShown,
} from "./ConditionRows.tsx";

export type FilterEditorProps = {
	mode:
		| { kind: "new"; draft: SearchDraft }
		| { kind: "edit"; filter: FilterView };
	layout: "panel" | "full";
	filters: FiltersBridge;
	list: ProjectListView | null;
	labels: LabelCountView[];
	hasMcp: boolean;
	clock: TodayClock;
	onSaved(filter: FilterView): void;
	onClose(): void;
	onUnauthorized(): void;
	onDelete?: () => void;
};

export const FILTER_LIMIT_TEXT = "A server holds at most 200 filters.";
export const FILTER_SAVE_ERROR_TEXT =
	"Couldn't save the filter. Check the connection and try again.";

const PREVIEW_ROWS = 3;
const PANEL_BOT_NOTE =
	"Bots see saved filters too, so WAW Bot can fetch this list by name.";
const FULL_BOT_NOTE =
	"Bots see saved filters too, so you can ask WAW Bot for this list by name.";

const KINDS: readonly ChipKind[] = ["project", "label", "priority", "due"];

function startDraft(mode: FilterEditorProps["mode"]): SearchDraft {
	if (mode.kind === "new") return mode.draft;
	const { text, ...rest } = mode.filter.conditions;
	return { text: text ?? "", conditions: rest };
}

function sameConditions(
	a: ReturnType<typeof draftConditions>,
	b: ReturnType<typeof draftConditions>,
): boolean {
	return a.text === b.text && KINDS.every((kind) => a[kind] === b[kind]);
}

const cardStyle: React.CSSProperties = {
	padding: theme.space.overlayGap,
	borderRadius: theme.radius.input,
	background: theme.color.surface,
	color: theme.color.ink,
	fontSize: theme.type.bodyMin,
};

const noteStyle: React.CSSProperties = {
	margin: 0,
	color: theme.color.muted,
	fontSize: theme.type.meta,
};

const errorStyle: React.CSSProperties = {
	margin: 0,
	color: theme.color["accent-text"],
	fontSize: theme.type.meta,
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

function priorityPrefix(priority: number): string {
	return priority >= 1 && priority <= 3 ? `P${priority} · ` : "";
}

/** The preview names the date itself, "Mon 23 Nov, 10:00", never "Tomorrow". */
function previewMeta(task: TaskView): string {
	const prefix = priorityPrefix(task.priority);
	if (task.dueDate === null) return `${prefix}No date`;
	const due = new Date(`${task.dueDate}T00:00:00Z`);
	const day = `${WEEKDAYS[due.getUTCDay()]} ${due.getUTCDate()} ${MONTHS[due.getUTCMonth()]}`;
	return `${prefix}${task.dueTime ? `${day}, ${task.dueTime}` : day}`;
}

export function FilterEditor(p: FilterEditorProps): React.JSX.Element {
	const full = p.layout === "full";
	const [base] = useState(() =>
		p.mode.kind === "edit" ? p.mode.filter : null,
	);
	const [initial] = useState(() => startDraft(p.mode));
	const [name, setName] = useState(
		base !== null ? base.name : defaultFilterName(initial.text),
	);
	const [draft, setDraft] = useState<SearchDraft>(initial);
	const [added, setAdded] = useState<ConditionKind[]>([]);
	const [pending, setPending] = useState(false);
	const [nameError, setNameError] = useState<string | undefined>();
	const [error, setError] = useState<string | undefined>();
	const alive = useRef(true);
	const latest = useRef(p);
	latest.current = p;
	const draftRef = useRef(draft);
	draftRef.current = draft;

	const shown: ConditionKind[] = [...initialShown(initial), ...added].filter(
		(kind, index, all) => all.indexOf(kind) === index,
	);
	const locked = base !== null && base.unknownKeys.length > 0;

	// The preview store is made at the first render and disposed by the effect's cleanup;
	// StrictMode runs the effect twice and dispose() is permanent, so a disposed store is replaced.
	const makeStore = (): SearchStore =>
		createSearchStore(
			{ search: (query) => latest.current.filters.search(query) },
			p.clock,
			{
				preview: true,
				onUnauthorized: () => latest.current.onUnauthorized(),
			},
		);
	const [store, setStore] = useState<SearchStore>(makeStore);
	const disposed = useRef(new WeakSet<SearchStore>());
	const seeded = useRef(new WeakSet<SearchStore>());
	// biome-ignore lint/correctness/useExhaustiveDependencies: makeStore reads only refs and the clock given at mount
	useEffect(() => {
		if (disposed.current.has(store)) {
			setStore(makeStore());
			return;
		}
		if (!seeded.current.has(store)) {
			seeded.current.add(store);
			store.setDraft(draftRef.current);
		}
		return () => {
			disposed.current.add(store);
			store.dispose();
		};
	}, [store]);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
	const result =
		snapshot.status === "ready"
			? snapshot
			: snapshot.status === "loading"
				? snapshot.previous
				: null;

	const checked = checkProjectName(name);
	const canSave = !locked && checked.ok && isActiveDraft(draft) && !pending;

	function onText(text: string): void {
		setDraft((current) => ({ text, conditions: current.conditions }));
		store.setText(text);
	}

	function onCondition(kind: ChipKind, value: string | null): void {
		setDraft((current) => {
			const conditions = { ...current.conditions };
			if (value === null) delete conditions[kind];
			else Object.assign(conditions, { [kind]: value });
			return { text: current.text, conditions };
		});
		store.setCondition(kind, value);
	}

	async function save(): Promise<void> {
		if (!canSave || !checked.ok) return;
		const conditions = draftConditions(draft);
		let patch: FilterPatch = {};
		if (base !== null) {
			if (checked.name !== base.name) patch = { name: checked.name };
			if (!sameConditions(conditions, base.conditions)) {
				patch = { ...patch, conditions };
			}
			if (Object.keys(patch).length === 0) {
				p.onClose();
				return;
			}
		}
		setPending(true);
		setError(undefined);
		setNameError(undefined);
		const outcome =
			base === null
				? await p.filters.create({ name: checked.name, conditions })
				: await p.filters.update(base.id, patch);
		if (!alive.current) return;
		setPending(false);
		if (outcome.ok) {
			latest.current.onSaved(outcome.value);
			return;
		}
		if (outcome.error === "name-taken") setNameError(FILTER_NAME_TAKEN_TEXT);
		else if (outcome.error === "limit-reached") setError(FILTER_LIMIT_TEXT);
		else if (outcome.error === "unauthorized") latest.current.onUnauthorized();
		else setError(FILTER_SAVE_ERROR_TEXT);
	}

	const saveButton = locked ? undefined : (
		<Button
			variant="primary"
			label={full ? "Save" : "Save filter"}
			onPress={() => void save()}
			disabled={!canSave}
			fullWidth={!full}
		/>
	);

	const title =
		base !== null ? "Edit filter" : full ? "New filter" : "Save as filter";
	const openCount = result?.openCount ?? 0;

	return (
		<EditPanelFrame
			title={title}
			layout={p.layout}
			onClose={p.onClose}
			action={full ? saveButton : undefined}
		>
			<TextInput
				label="Name"
				value={name}
				onValueChange={setName}
				disabled={locked}
				{...(nameError ? { errorText: nameError } : {})}
			/>
			<GroupHeader label="Show tasks where" />
			<ConditionRows
				draft={draft}
				shown={shown}
				list={p.list}
				labels={p.labels}
				{...(base !== null ? { filter: base } : {})}
				disabled={locked}
				onText={onText}
				onCondition={onCondition}
				onAdd={(kind) => setAdded((current) => [...current, kind])}
			/>
			{locked ? <p style={noteStyle}>{NEWER_APP_TEXT}</p> : null}
			{full ? (
				<>
					{result !== null ? (
						<>
							<GroupHeader label={matchesHeader(openCount)} />
							<div>
								{result.open.slice(0, PREVIEW_ROWS).map((row) => (
									<div
										key={row.task.id}
										style={{ display: "flex", flexDirection: "column" }}
									>
										<span>{row.task.title}</span>
										<span style={noteStyle}>{previewMeta(row.task)}</span>
									</div>
								))}
							</div>
							{moreText(
								openCount,
								Math.min(PREVIEW_ROWS, result.open.length),
							) !== null ? (
								<p style={noteStyle}>
									{moreText(
										openCount,
										Math.min(PREVIEW_ROWS, result.open.length),
									)}
								</p>
							) : null}
						</>
					) : null}
					{p.hasMcp ? <div style={cardStyle}>{FULL_BOT_NOTE}</div> : null}
				</>
			) : (
				<div style={cardStyle}>
					{result !== null ? (
						<p style={{ margin: 0 }}>{matchesLine(openCount)}</p>
					) : null}
					{p.hasMcp ? <p style={{ margin: 0 }}>{PANEL_BOT_NOTE}</p> : null}
				</div>
			)}
			{error ? (
				<p role="alert" style={errorStyle}>
					{error}
				</p>
			) : null}
			{full ? null : saveButton}
		</EditPanelFrame>
	);
}
