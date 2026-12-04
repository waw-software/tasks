import {
	LABELS_PER_TASK_MAX,
	type LabelCountView,
	type LabelView,
	labelKey,
	type ManualFields,
	recurrenceText,
	repeatOptions,
	type TaskDetailView,
	type TaskPatch,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId, useState } from "react";
import { DuePicker } from "../quick-add/DuePicker.tsx";
import { PriorityPicker } from "../quick-add/PriorityPicker.tsx";
import { Button } from "../ui/Button.tsx";
import { LabelChip } from "../ui/LabelChip.tsx";
import { LabelPicker } from "./LabelPicker.tsx";
import { RepeatPicker } from "./RepeatPicker.tsx";
import "./task-detail.css";

export type TaskEditViewProps = {
	detail: TaskDetailView;
	today: string;
	labels: LabelCountView[];
	onDone(patch: TaskPatch): void;
	onCancel(): void;
	onCreateLabel(name: string): Promise<LabelView | null>;
};

type Draft = {
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: 1 | 2 | 3 | 4;
	labels: string[];
};

const SAVE_ERROR_TEXT = "Couldn't save. Check the connection and try again.";
const bodyFont = `${theme.font.body}, system-ui, sans-serif`;

// Colours of the state rules in task-detail.css, as in TaskDetailView.
const cssVars = {
	"--waw-bg": theme.color.bg,
	"--waw-ink": theme.color.ink,
	"--waw-bg-hover": theme.color.surface,
	"--waw-bg-active": theme.color.divider,
	"--waw-border": theme.color.border,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	"--waw-radius": `${theme.radius.button}px`,
	"--waw-radius-small": `${theme.radius.chip}px`,
	"--waw-menu-shadow": theme.overlay.dialogShadow,
} as React.CSSProperties;

const captionStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	fontWeight: theme.font.semibold,
	textTransform: "uppercase",
	color: theme.color.muted,
};

const iconButton: React.CSSProperties = {
	display: "flex",
	flex: "none",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.ink,
};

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

function patchOf(draft: Draft, detail: TaskDetailView): TaskPatch {
	const patch: TaskPatch = {};
	if (draft.dueDate !== detail.dueDate) patch.dueDate = draft.dueDate;
	if (draft.dueTime !== detail.dueTime) patch.dueTime = draft.dueTime;
	if (draft.recurrence !== detail.recurrence)
		patch.recurrence = draft.recurrence;
	if (draft.priority !== detail.priority) patch.priority = draft.priority;
	if (
		!sameNames(
			draft.labels,
			detail.labels.map((label) => label.name),
		)
	)
		patch.labels = draft.labels;
	return patch;
}

export function TaskEditView(p: TaskEditViewProps): React.JSX.Element {
	const { detail, today } = p;
	const titleId = useId();
	const [draft, setDraft] = useState<Draft>({
		dueDate: detail.dueDate,
		dueTime: detail.dueTime,
		recurrence: detail.recurrence,
		priority: detail.priority,
		labels: detail.labels.map((label) => label.name),
	});
	const [month, setMonth] = useState((detail.dueDate ?? today).slice(0, 7));
	const [view, setView] = useState<"main" | "repeat" | "labels">("main");
	const [created, setCreated] = useState<LabelView[]>([]);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	const known = new Set(p.labels.map((label) => labelKey(label.name)));
	const extras: LabelView[] = [];
	for (const label of [...detail.labels, ...created]) {
		if (known.has(labelKey(label.name))) continue;
		known.add(labelKey(label.name));
		extras.push(label);
	}
	const all: LabelCountView[] = [
		...p.labels,
		...extras.map((label) => ({ ...label, openTasks: 0 })),
	];
	const isSelected = (name: string) =>
		draft.labels.some((n) => labelKey(n) === labelKey(name));
	const full = draft.labels.length >= LABELS_PER_TASK_MAX;

	function onManualChange(m: ManualFields): void {
		const dueDate =
			m.dueDate === undefined || m.dueDate === "none" ? null : m.dueDate;
		const dueTime =
			dueDate !== null && m.dueTime !== undefined && m.dueTime !== "none"
				? m.dueTime
				: null;
		setDraft((d) => ({
			...d,
			dueDate,
			dueTime,
			recurrence: dueDate === null ? null : d.recurrence,
		}));
	}

	function toggle(name: string): void {
		setDraft((d) => ({
			...d,
			labels: d.labels.some((n) => labelKey(n) === labelKey(name))
				? d.labels.filter((n) => labelKey(n) !== labelKey(name))
				: [...d.labels, name],
		}));
	}

	async function create(name: string): Promise<void> {
		setPending(true);
		setError(undefined);
		try {
			const label = await p.onCreateLabel(name);
			if (label === null) {
				setError(SAVE_ERROR_TEXT);
			} else {
				setCreated((c) => [...c, label]);
				setDraft((d) =>
					d.labels.length < LABELS_PER_TASK_MAX
						? { ...d, labels: [...d.labels, label.name] }
						: d,
				);
			}
		} catch {
			setError(SAVE_ERROR_TEXT);
		}
		setPending(false);
	}

	function done(): void {
		const patch = patchOf(draft, detail);
		if (Object.keys(patch).length === 0) p.onCancel();
		else p.onDone(patch);
	}

	const unchangedRepeat =
		draft.recurrence === detail.recurrence && draft.dueDate === detail.dueDate;

	return (
		<aside
			aria-labelledby={titleId}
			onKeyDown={(event) => {
				if (
					event.key !== "Escape" ||
					event.defaultPrevented ||
					event.nativeEvent.isComposing
				)
					return;
				if (view === "main") p.onCancel();
				else setView("main");
			}}
			style={{
				...cssVars,
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.overlayGap,
				padding: `${theme.space.detailPadding}px ${theme.space.detailPadding}px ${theme.space.detailBottom}px`,
				backgroundColor: theme.color.bg,
				color: theme.color.ink,
				fontFamily: bodyFont,
				width: theme.size.detailPreferred,
				minWidth: theme.size.detailMin,
				maxWidth: theme.size.detailMax,
				height: "100%",
				overflowY: "auto",
				borderLeft: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
			}}
		>
			<div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
				<h2
					id={titleId}
					style={{
						margin: 0,
						flex: 1,
						minWidth: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.detailTitle,
						fontWeight: theme.font.semibold,
						overflowWrap: "anywhere",
					}}
				>
					{detail.title}
				</h2>
				<button
					type="button"
					className="waw-task-detail-icon-button"
					aria-label="Close panel"
					onClick={() => p.onCancel()}
					style={iconButton}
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
						<path d="M6 6l12 12M18 6L6 18" />
					</svg>
				</button>
			</div>
			{view === "repeat" ? (
				<RepeatPicker
					dueDate={draft.dueDate}
					dueTime={draft.dueTime}
					rule={draft.recurrence}
					today={today}
					{...(unchangedRepeat ? { nextDueDate: detail.nextDueDate } : {})}
					onDone={(rule) => {
						setDraft((d) => ({ ...d, recurrence: rule }));
						setView("main");
					}}
					onCancel={() => setView("main")}
				/>
			) : (
				<>
					<DuePicker
						today={today}
						manual={{
							dueDate: draft.dueDate ?? "none",
							...(draft.dueTime ? { dueTime: draft.dueTime } : {}),
						}}
						parsed={{ dueDate: null, dueTime: null, priority: null }}
						showTime
						onManualChange={onManualChange}
						calendar={{ month, onMonthChange: setMonth }}
						repeat={{
							text: repeatText(draft.recurrence, draft.dueDate),
							onOpen: () => setView("repeat"),
						}}
					/>
					<PriorityPicker
						priority={draft.priority}
						onPriorityChange={(priority) =>
							setDraft((d) => ({ ...d, priority }))
						}
					/>
					<section
						style={{
							display: "flex",
							flexDirection: "column",
							gap: theme.space.overlayGap,
						}}
					>
						<p style={captionStyle}>Labels</p>
						{view === "labels" ? (
							<LabelPicker
								labels={all}
								selected={draft.labels}
								pending={pending}
								{...(error === undefined ? {} : { error })}
								onToggle={toggle}
								onCreate={(name) => void create(name)}
								onDone={() => setView("main")}
							/>
						) : (
							<>
								<div
									style={{
										display: "flex",
										flexWrap: "wrap",
										gap: theme.space.taskRowMetaRowGap,
									}}
								>
									{all.map((label) => {
										const on = isSelected(label.name);
										return (
											<button
												key={labelKey(label.name)}
												type="button"
												aria-pressed={on}
												disabled={!on && full}
												onClick={() => toggle(label.name)}
												style={{
													display: "flex",
													alignItems: "center",
													minHeight: theme.size.touchTarget,
													padding: 0,
													border: on
														? `${theme.size.focusRing}px solid ${theme.label[label.color].ink}`
														: `${theme.size.focusRing}px solid transparent`,
													borderRadius: theme.radius.chip,
													background: "transparent",
												}}
											>
												<LabelChip
													name={`@${label.name}`}
													color={label.color}
												/>
											</button>
										);
									})}
								</div>
								<button
									type="button"
									className="waw-task-detail-add"
									onClick={() => setView("labels")}
									style={{
										display: "flex",
										alignItems: "center",
										gap: theme.space.overlayGap,
										minHeight: theme.size.touchTarget,
										padding: 0,
										border: "none",
										background: "transparent",
										color: theme.color["accent-text"],
										fontFamily: bodyFont,
										fontSize: theme.type.bodyMax,
										fontWeight: theme.font.medium,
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
									>
										<path d="M12 5v14M5 12h14" />
									</svg>
									New label
								</button>
							</>
						)}
					</section>
					{view === "labels" ? null : (
						<Button
							variant="primary"
							label="Done"
							disabled={pending}
							onPress={done}
						/>
					)}
				</>
			)}
		</aside>
	);
}
