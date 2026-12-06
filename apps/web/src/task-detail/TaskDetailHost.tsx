import type {
	ConnectResult,
	TaskDetailBridge,
} from "@waw/api-contract/connect";
import {
	breadcrumbText,
	type LabelCountView,
	labelKey,
	type ManualFields,
	type ProjectListView,
	recurrenceText,
	repeatOptions,
	type SectionsPort,
	type TaskDetailView as TaskDetailData,
	type TaskPatch,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type MoveChoice, MovePicker } from "../projects/MovePicker.tsx";
import { DuePicker } from "../quick-add/DuePicker.tsx";
import { PriorityPicker } from "../quick-add/PriorityPicker.tsx";
import { Button } from "../ui/Button.tsx";
import { Sheet } from "../ui/Sheet.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { LabelPicker } from "./LabelPicker.tsx";
import { RepeatPicker } from "./RepeatPicker.tsx";
import { TaskDetailView } from "./TaskDetailView.tsx";
import { TaskEditView } from "./TaskEditView.tsx";
import { SAVE_ERROR_TEXT, useTaskDetail } from "./useTaskDetail.ts";
import "./task-detail.css";

// DESIGN §6: the detail sits beside the list from about 1100 px.
export const DETAIL_BESIDE_FROM = 1100;

export type DetailOverlayProps = { onClose(): void; children: React.ReactNode };

// True for the area around the dialog's content box, which is the scrim.
function onBackdrop(event: React.PointerEvent<HTMLDialogElement>): boolean {
	if (event.target !== event.currentTarget || event.button !== 0) return false;
	const box = event.currentTarget.getBoundingClientRect();
	return !(
		event.clientX >= box.left &&
		event.clientX < box.right &&
		event.clientY >= box.top &&
		event.clientY < box.bottom
	);
}

/** A native modal <dialog> at the right edge, full height, over a scrim (::backdrop). Escape (not defaultPrevented,
 *  not composing) and a click on the scrim call onClose; the native cancel event is prevented. */
export function DetailOverlay(p: DetailOverlayProps): React.JSX.Element {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const pressedBackdrop = useRef(false);

	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		const launcher = document.activeElement;
		if (!dialog.open) dialog.showModal();
		return () => {
			if (dialog.open) dialog.close();
			if (launcher instanceof HTMLElement && launcher.isConnected) {
				launcher.focus();
			}
		};
	}, []);

	return (
		<dialog
			ref={dialogRef}
			className="waw-detail-overlay"
			onCancel={(event) => {
				event.preventDefault();
			}}
			onKeyDown={(event) => {
				if (
					event.key !== "Escape" ||
					event.defaultPrevented ||
					event.nativeEvent.isComposing
				)
					return;
				event.preventDefault();
				p.onClose();
			}}
			onPointerDown={(event) => {
				pressedBackdrop.current = onBackdrop(event);
			}}
			onPointerUp={(event) => {
				const pressed = pressedBackdrop.current;
				pressedBackdrop.current = false;
				if (pressed && onBackdrop(event)) p.onClose();
			}}
			style={
				{
					"--waw-scrim": theme.overlay.scrim,
					boxSizing: "border-box",
					height: "100dvh",
					maxHeight: "100dvh",
					maxWidth: "none",
					margin: "0 0 0 auto",
					padding: 0,
					border: "none",
					overflow: "hidden",
					background: theme.color.bg,
					color: theme.color.ink,
				} as React.CSSProperties
			}
		>
			{p.children}
		</dialog>
	);
}

export type TaskDetailHostProps = {
	bridge: TaskDetailBridge;
	id: string | null;
	today(): string;
	list: React.ReactNode;
	onClose(): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	/** The width below which the detail is an overlay; Infinity always overlays. Default: beside from 1100 px. */
	overlayFrom?: number;
	move?: {
		list(): ProjectListView | null;
		sections: SectionsPort;
		onMove(to: MoveChoice): Promise<ConnectResult<unknown>>;
	};
};

type Place = {
	project: TaskDetailData["project"];
	section: TaskDetailData["section"];
};

type Screen = null | "due" | "repeat" | "priority-labels";

type DueDraft = {
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
};

type PriorityDraft = { priority: 1 | 2 | 3 | 4; labels: string[] };

const bodyFont = `${theme.font.body}, system-ui, sans-serif`;

const screenStyle: React.CSSProperties = {
	boxSizing: "border-box",
	display: "flex",
	flexDirection: "column",
	gap: theme.space.segmentGap,
	minHeight: "100dvh",
	padding: `${theme.space.detailPadding}px`,
	background: theme.color.bg,
	color: theme.color.ink,
	fontFamily: bodyFont,
};

function repeatText(rule: string | null, dueDate: string | null): string {
	if (rule === null) return "Never";
	const named =
		dueDate === null
			? undefined
			: repeatOptions(dueDate).find((option) => option.rule === rule);
	return named?.label ?? recurrenceText(rule) ?? "Custom";
}

// "Mon 23 Nov", whatever the punctuation of the locale data.
function shortDate(date: string): string {
	const parts = new Intl.DateTimeFormat("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	}).formatToParts(new Date(`${date}T00:00:00Z`));
	const part = (type: string) => parts.find((x) => x.type === type)?.value;
	return `${part("weekday")} ${part("day")} ${part("month")}`;
}

const sameNames = (a: string[], b: string[]): boolean => {
	const sorted = (names: string[]) => names.map(labelKey).sort().join("\n");
	return sorted(a) === sorted(b);
};

function dueDraftOf(detail: TaskDetailData): DueDraft {
	return {
		dueDate: detail.dueDate,
		dueTime: detail.dueTime,
		recurrence: detail.recurrence,
	};
}

// The keys of the due draft that differ from what the task holds.
function dueChanges(draft: DueDraft, base: DueDraft): TaskPatch {
	const patch: TaskPatch = {};
	if (draft.dueDate !== base.dueDate) patch.dueDate = draft.dueDate;
	if (draft.dueTime !== base.dueTime) patch.dueTime = draft.dueTime;
	if (draft.recurrence !== base.recurrence) patch.recurrence = draft.recurrence;
	return patch;
}

export function TaskDetailHost(p: TaskDetailHostProps): React.JSX.Element {
	const narrow = useViewportBelow(theme.size.sidebarFrom);
	const overlayFrom = p.overlayFrom ?? DETAIL_BESIDE_FROM;
	// An infinite width is no media query: it always overlays.
	const belowOverlayFrom = useViewportBelow(
		Number.isFinite(overlayFrom) ? overlayFrom : DETAIL_BESIDE_FROM,
	);
	const overlay = belowOverlayFrom || !Number.isFinite(overlayFrom);
	const [mode, setMode] = useState<"view" | "edit">("view");
	const [screen, setScreen] = useState<Screen>(null);
	const [month, setMonth] = useState<string | null>(null);
	const [dueDraft, setDueDraft] = useState<DueDraft | null>(null);
	// What the task holds once the writes sent from the Due sheet and Repeat are in.
	const [dueBase, setDueBase] = useState<DueDraft | null>(null);
	const [priorityDraft, setPriorityDraft] = useState<PriorityDraft | null>(
		null,
	);
	const [labelPending, setLabelPending] = useState(false);
	const [pickerOpen, setPickerOpen] = useState(false);
	// Where a Move put the task, until the reload brings the same.
	const [place, setPlace] = useState<Place | null>(null);
	const currentId = useRef(p.id);
	currentId.current = p.id;

	const state = useTaskDetail({
		bridge: p.bridge,
		id: p.id,
		today: p.today,
		onChanged: p.onChanged,
		onUnauthorized: p.onUnauthorized,
	});
	const { detail, status } = state;

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new id starts from the view.
	useEffect(() => {
		setMode("view");
		setScreen(null);
		setMonth(null);
		setDueDraft(null);
		setDueBase(null);
		setPriorityDraft(null);
		setPickerOpen(false);
		setPlace(null);
	}, [p.id]);

	const onClose = useRef(p.onClose);
	onClose.current = p.onClose;
	useEffect(() => {
		if (status === "gone") onClose.current();
	}, [status]);

	const today = p.today();

	function openDue(): void {
		if (!narrow) {
			state.loadLabels();
			setMode("edit");
			return;
		}
		if (detail === null) return;
		setDueDraft(dueDraftOf(detail));
		setDueBase(dueDraftOf(detail));
		setMonth((detail.dueDate ?? today).slice(0, 7));
		setScreen("due");
	}

	function openPriorityLabels(): void {
		if (!narrow) {
			state.loadLabels();
			setMode("edit");
			return;
		}
		if (detail === null) return;
		state.loadLabels();
		setPriorityDraft({
			priority: detail.priority,
			labels: detail.labels.map((label) => label.name),
		});
		setScreen("priority-labels");
	}

	function save(patch: TaskPatch): void {
		if (Object.keys(patch).length > 0) state.savePatch(patch);
	}

	function dueView(d: TaskDetailData, draft: DueDraft) {
		function onManualChange(m: ManualFields): void {
			const dueDate =
				m.dueDate === undefined || m.dueDate === "none" ? null : m.dueDate;
			const dueTime =
				dueDate !== null && m.dueTime !== undefined && m.dueTime !== "none"
					? m.dueTime
					: null;
			setDueDraft({
				dueDate,
				dueTime,
				recurrence: dueDate === null ? null : draft.recurrence,
			});
		}
		function set(): void {
			save(dueChanges(draft, dueBase ?? dueDraftOf(d)));
			setScreen(null);
		}
		return (
			<Sheet
				open={true}
				title="Due date"
				onDismiss={() => setScreen(null)}
				footer={
					<Button
						variant="primary"
						fullWidth
						label={
							draft.dueDate === null
								? "Done"
								: `Set for ${shortDate(draft.dueDate)}`
						}
						onPress={set}
					/>
				}
			>
				<DuePicker
					today={today}
					manual={{
						dueDate: draft.dueDate ?? "none",
						...(draft.dueTime ? { dueTime: draft.dueTime } : {}),
					}}
					parsed={{ dueDate: null, dueTime: null, priority: null }}
					showTime
					onManualChange={onManualChange}
					calendar={{
						month: month ?? (draft.dueDate ?? today).slice(0, 7),
						onMonthChange: setMonth,
					}}
					repeat={{
						text: repeatText(draft.recurrence, draft.dueDate),
						onOpen: () => setScreen("repeat"),
					}}
				/>
			</Sheet>
		);
	}

	function repeatScreen(d: TaskDetailData, draft: DueDraft) {
		const unchanged =
			draft.recurrence === d.recurrence && draft.dueDate === d.dueDate;
		return (
			<main style={screenStyle}>
				<RepeatPicker
					dueDate={draft.dueDate}
					dueTime={draft.dueTime}
					rule={draft.recurrence}
					today={today}
					{...(unchanged ? { nextDueDate: d.nextDueDate } : {})}
					onDone={(rule) => {
						const next = { ...draft, recurrence: rule };
						save(dueChanges(next, dueBase ?? dueDraftOf(d)));
						setDueBase(next);
						setDueDraft(next);
						setScreen("due");
					}}
					onCancel={() => setScreen("due")}
				/>
			</main>
		);
	}

	function priorityLabelsScreen(d: TaskDetailData, draft: PriorityDraft) {
		const known = new Set(state.labels.map((label) => labelKey(label.name)));
		const all: LabelCountView[] = [...state.labels];
		for (const label of d.labels) {
			if (known.has(labelKey(label.name))) continue;
			known.add(labelKey(label.name));
			all.push({ ...label, openTasks: 0 });
		}
		function toggle(name: string): void {
			const has = draft.labels.some((n) => labelKey(n) === labelKey(name));
			setPriorityDraft({
				...draft,
				labels: has
					? draft.labels.filter((n) => labelKey(n) !== labelKey(name))
					: [...draft.labels, name],
			});
		}
		async function create(name: string): Promise<void> {
			setLabelPending(true);
			const label = await state.createLabel(name);
			setLabelPending(false);
			if (label !== null) {
				setPriorityDraft((c) =>
					c === null ? c : { ...c, labels: [...c.labels, label.name] },
				);
			}
		}
		function done(): void {
			const patch: TaskPatch = {};
			if (draft.priority !== d.priority) patch.priority = draft.priority;
			if (
				!sameNames(
					draft.labels,
					d.labels.map((label) => label.name),
				)
			)
				patch.labels = draft.labels;
			save(patch);
			setScreen(null);
		}
		return (
			<main style={screenStyle}>
				<header style={{ display: "flex", alignItems: "center" }}>
					<button
						type="button"
						className="waw-task-detail-icon-button"
						aria-label="Back"
						onClick={() => setScreen(null)}
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							width: theme.size.touchTarget,
							height: theme.size.touchTarget,
							padding: 0,
							border: "none",
							background: "transparent",
							color: theme.color.ink,
						}}
					>
						<svg
							aria-hidden="true"
							width={theme.size.navIcon}
							height={theme.size.navIcon}
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
						>
							<path d="M15 18l-6-6 6-6" />
						</svg>
					</button>
					<h1
						style={{
							margin: 0,
							fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
							fontSize: theme.type.sectionMax,
							fontWeight: theme.font.semibold,
						}}
					>
						Priority and labels
					</h1>
				</header>
				<PriorityPicker
					priority={draft.priority}
					onPriorityChange={(priority) =>
						setPriorityDraft({ ...draft, priority })
					}
				/>
				<LabelPicker
					labels={all}
					selected={draft.labels}
					pending={labelPending}
					onToggle={toggle}
					onCreate={(name) => void create(name)}
					onDone={done}
				/>
			</main>
		);
	}

	function detailPanel(d: TaskDetailData, layout: "panel" | "full") {
		const move = p.move;
		const shown: Place = place ?? { project: d.project, section: d.section };
		return (
			<>
				{move ? (
					// A zero-height anchor: the wide popover opens below it, at the top right.
					<div style={{ position: "relative", height: 0 }}>
						<MovePicker
							open={pickerOpen}
							list={move.list()}
							sections={move.sections}
							current={{
								projectId: shown.project?.id ?? null,
								sectionId: shown.section?.id ?? null,
							}}
							align="end"
							onClose={() => setPickerOpen(false)}
							onMove={async (choice) => {
								const sentFor = currentId.current;
								const result = await move.onMove(choice);
								if (result.ok) {
									// The result belongs to the task it was sent for.
									if (currentId.current === sentFor) {
										setPlace({
											project: choice.project,
											section: choice.section,
										});
									}
									p.onChanged();
								}
								return result;
							}}
						/>
					</div>
				) : null}
				<TaskDetailView
					detail={d}
					{...(move
						? {
								breadcrumb: {
									text: breadcrumbText(shown.project, shown.section),
									color: shown.project?.color ?? null,
									onPress: () => setPickerOpen(true),
								},
							}
						: {})}
					today={today}
					layout={layout}
					next={state.next}
					{...(state.error === undefined ? {} : { error: state.error })}
					pending={state.pending}
					unsaved={state.unsaved}
					onClose={p.onClose}
					onTitleSave={state.saveTitle}
					onDescriptionSave={state.saveDescription}
					onToggleCompleted={state.toggleCompleted}
					onOpenDue={openDue}
					onOpenPriority={openPriorityLabels}
					onOpenLabels={openPriorityLabels}
					onAddSubtask={state.addSubtask}
					onSubtaskToggle={state.toggleSubtask}
					onSubtaskRename={state.renameSubtask}
					onSubtaskDelete={state.deleteSubtask}
					onDelete={() => {
						void state.deleteTask().then((ok) => {
							if (ok) p.onClose();
						});
					}}
				/>
			</>
		);
	}

	function placeholder(): React.JSX.Element {
		if (status === "error") {
			return (
				<div role="alert" style={{ ...screenStyle, color: theme.color.ink }}>
					{SAVE_ERROR_TEXT}
				</div>
			);
		}
		return (
			<div style={{ ...screenStyle, color: theme.color.muted }}>Loading…</div>
		);
	}

	// Content of the narrow screens and of the wide panel.
	let content: React.ReactNode;
	if (detail === null) {
		content = status === "gone" ? null : placeholder();
	} else if (narrow) {
		if (screen === "repeat" && dueDraft !== null) {
			content = repeatScreen(detail, dueDraft);
		} else if (screen === "priority-labels" && priorityDraft !== null) {
			content = priorityLabelsScreen(detail, priorityDraft);
		} else {
			content = (
				<>
					{detailPanel(detail, "full")}
					{screen === "due" && dueDraft !== null
						? dueView(detail, dueDraft)
						: null}
				</>
			);
		}
	} else if (mode === "edit") {
		content = (
			<TaskEditView
				detail={detail}
				today={today}
				labels={state.labels}
				onCancel={() => setMode("view")}
				onDone={(patch) => {
					save(patch);
					setMode("view");
				}}
				onCreateLabel={state.createLabel}
			/>
		);
	} else {
		content = detailPanel(detail, "panel");
	}

	if (narrow) return <>{p.id === null ? p.list : content}</>;

	// An Escape the panel or the edit view handled must not reach the overlay.
	const panel = (
		<div
			role="none"
			style={{ display: "contents" }}
			onKeyDownCapture={(event) => {
				// Escape in the open Move picker closes the picker only.
				if (event.key === "Escape" && pickerOpen) {
					event.preventDefault();
					setPickerOpen(false);
				}
			}}
			onKeyDown={(event) => {
				if (event.key === "Escape" && !event.defaultPrevented) {
					event.preventDefault();
				}
			}}
		>
			{content}
		</div>
	);

	// The list keeps one position whether or not a task is open, so it stays mounted.
	let beside: React.ReactNode = null;
	if (p.id !== null && overlay) {
		beside = (
			<DetailOverlay
				onClose={() => {
					if (mode === "edit") setMode("view");
					else p.onClose();
				}}
			>
				{panel}
			</DetailOverlay>
		);
	} else if (p.id !== null) {
		beside = (
			<div
				style={{
					position: "sticky",
					top: 0,
					height: "100dvh",
					overflowY: "auto",
				}}
			>
				{panel}
			</div>
		);
	}
	return (
		<div style={{ display: "flex", alignItems: "flex-start" }}>
			<div style={{ flex: 1, minWidth: 0 }}>{p.list}</div>
			{beside}
		</div>
	);
}
