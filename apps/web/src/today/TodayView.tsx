import type {
	TaskView,
	TodayData,
	TodaySnapshot,
} from "@waw/api-contract/today";
import { scheduleTextOf } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState, useSyncExternalStore } from "react";
import { Banner } from "../ui/Banner.tsx";
import { GroupHeader } from "../ui/GroupHeader.tsx";
import { ProgressBar } from "../ui/ProgressBar.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";
import { TodayCard } from "./TodayCard.tsx";
import "./today.css";

export type TodayViewProps = {
	snapshot: TodaySnapshot;
	showCompleted: boolean;
	onShowCompleted(show: boolean): void;
	onToggle(id: string, completed: boolean): void;
	onRetry(): void;
	onOpen?: (id: string) => void;
	openId?: string | null;
	/** Rows show their project; off for a server that does not list projects. */
	projectMarkers?: boolean;
	/** With it, the all-done card offers Plan the week. */
	onPlanWeek?: () => void;
	/** With it, the header has a Search field; Enter with a text calls it. */
	onSearch?: (text: string) => void;
};

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";

const muted: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

function More({ count }: { count: number }): React.JSX.Element | null {
	return count > 0 ? (
		<p data-part="more" style={muted}>
			and {count} more
		</p>
	) : null;
}

function TomorrowRow({ task }: { task: TaskView }): React.JSX.Element {
	return (
		<div
			data-part="tomorrow-row"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.taskRowTitleGap,
				padding: `${theme.space.taskRowBlock}px 0`,
				borderBottom: `1px solid ${theme.color.divider}`,
				overflowWrap: "anywhere",
			}}
		>
			<span
				style={{
					fontSize: theme.type.bodyMax,
					lineHeight: `${theme.type.taskTitleLineHeight}px`,
				}}
			>
				{task.title}
			</span>
			{task.priority !== 4 ? (
				<span style={{ fontSize: theme.type.meta, color: theme.color.muted }}>
					P{task.priority}
				</span>
			) : null}
		</div>
	);
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(onChange: () => void): () => void {
	const list = window.matchMedia?.(REDUCED_MOTION);
	list?.addEventListener("change", onChange);
	return () => list?.removeEventListener("change", onChange);
}

// False where the environment has no matchMedia.
function usePrefersReducedMotion(): boolean {
	return useSyncExternalStore(
		subscribeToMotion,
		() => window.matchMedia?.(REDUCED_MOTION).matches ?? false,
	);
}

type LeavingGroup = "overdue" | "today" | "completed";

/** A row that left a shown list, with the place it had there. */
type Leaving = {
	id: string;
	group: LeavingGroup;
	index: number;
	task: TaskView;
};

function leavingRow(
	before: TodayData,
	after: TodayData,
	id: string,
	showCompleted: boolean,
): Leaving | null {
	const shown: LeavingGroup[] = showCompleted
		? ["overdue", "today", "completed"]
		: ["overdue", "today"];
	for (const group of shown) {
		const index = before[group].tasks.findIndex((task) => task.id === id);
		const task = before[group].tasks[index];
		if (
			task !== undefined &&
			!after[group].tasks.some((other) => other.id === id)
		) {
			return { id, group, index, task };
		}
	}
	return null;
}

/** The row to animate out; it starts only when `justMoved` changes. */
function useLeavingRow(
	snapshot: TodaySnapshot,
	showCompleted: boolean,
): [Leaving | null, () => void] {
	const reducedMotion = usePrefersReducedMotion();
	const [seen, setSeen] = useState<{
		data: TodayData | null;
		justMoved: string | null;
	}>({ data: null, justMoved: null });
	const [leaving, setLeaving] = useState<Leaving | null>(null);
	const done = () => setLeaving(null);
	if (snapshot.status !== "ready") {
		if (leaving !== null) setLeaving(null);
		return [null, done];
	}

	const { data, justMoved } = snapshot;
	// A row that is back in its list has no copy next to it.
	const dropped =
		leaving !== null &&
		(reducedMotion ||
			data[leaving.group].tasks.some((task) => task.id === leaving.id));
	// A read clears justMoved at once, so only another id ends a running copy.
	const started = justMoved !== null && justMoved !== seen.justMoved;
	// Adjusted during the render, so the copy is there in the same frame.
	if (data !== seen.data || justMoved !== seen.justMoved) {
		setSeen({ data, justMoved });
	}
	if (started) {
		setLeaving(
			seen.data !== null && !reducedMotion
				? leavingRow(seen.data, data, justMoved, showCompleted)
				: null,
		);
	} else if (dropped) {
		setLeaving(null);
	}
	return [dropped ? null : leaving, done];
}

/** The rows of a group, with the leaving copy at its old place. */
function withLeaving(
	rows: React.JSX.Element[],
	group: LeavingGroup,
	leaving: Leaving | null,
	onLeft: () => void,
): React.JSX.Element[] {
	if (leaving?.group !== group) return rows;
	const copy = (
		<div
			key={`leaving-${leaving.id}`}
			className="today-leaving"
			data-leaving={leaving.id}
			aria-hidden="true"
			inert
			onAnimationEnd={onLeft}
		>
			<TaskRow
				title={leaving.task.title}
				priority={leaving.task.priority}
				checked={group !== "completed"}
				onCheckedChange={() => {}}
			/>
		</div>
	);
	// An index past the end appends.
	return rows.toSpliced(leaving.index, 0, copy);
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
	openId,
	projectMarkers,
	onPlanWeek,
	leaving,
	onLeft,
}: ReadyProps): React.JSX.Element {
	const rowProps = (task: TaskView) => {
		const subtasks = task.subtasks;
		return {
			labels: (task.labels ?? []).map((label) => ({
				name: `@${label.name}`,
				color: label.color,
			})),
			...(subtasks !== undefined && subtasks.total > 0 ? { subtasks } : {}),
			...(projectMarkers && task.project
				? { project: { name: task.project.name, color: task.project.color } }
				: {}),
			selected: task.id === openId,
			...(onOpen ? { onOpen: () => onOpen(task.id) } : {}),
		};
	};

	const openGroup = (name: "overdue" | "today") =>
		data[name].count > 0 || leaving?.group === name ? (
			<section data-group={name}>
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
								{...rowProps(task)}
								onCheckedChange={() => onToggle(task.id, true)}
							/>
						);
					}),
					name,
					leaving,
					onLeft,
				)}
				<More count={model.more[name]} />
			</section>
		) : null;

	// In the all-done state, a group is there only for the copy that leaves it.
	const leftGroup = (name: "overdue" | "today") =>
		leaving?.group === name ? (
			<section data-group={name}>
				{withLeaving([], name, leaving, onLeft)}
			</section>
		) : null;

	const tomorrow =
		data.tomorrow.tasks.length > 0 ? (
			<section data-group="tomorrow">
				<GroupHeader label="TOMORROW" />
				{data.tomorrow.tasks.map((task) => (
					<TomorrowRow key={task.id} task={task} />
				))}
				<More count={model.more.tomorrow} />
			</section>
		) : null;

	const completed =
		model.completedLabel !== null || leaving?.group === "completed" ? (
			<section data-group="completed">
				{model.completedLabel !== null ? (
					<button
						type="button"
						data-part="completed-toggle"
						onClick={() => onShowCompleted(!showCompleted)}
						style={
							{
								"--today-toggle-ink": theme.color.muted,
								minHeight: theme.size.touchTarget,
								padding: 0,
							} as React.CSSProperties
						}
					>
						{`${model.completedLabel} · ${showCompleted ? "Hide" : "Show"}`}
					</button>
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
									{...rowProps(task)}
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
			</section>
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
		return <p style={muted}>{LOADING}</p>;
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
			<p data-part="subtitle" style={muted}>
				{model.subtitle}
			</p>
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

const SEARCH_PATH = "M11 4a7 7 0 100 14 7 7 0 000-14z M20 20l-4-4";

function SearchField({
	onSearch,
}: {
	onSearch: (text: string) => void;
}): React.JSX.Element {
	const [text, setText] = useState("");
	return (
		<label
			style={{
				boxSizing: "border-box",
				display: "flex",
				alignItems: "center",
				gap: theme.space.sidebarChipGap,
				minHeight: theme.size.touchTarget,
				paddingInline: theme.space.sidebarInline,
				border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
				borderRadius: theme.radius.input,
				background: theme.color.bg,
				color: theme.color.muted,
			}}
		>
			<svg
				aria-hidden="true"
				focusable="false"
				width={theme.size.navIcon}
				height={theme.size.navIcon}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={1.8}
				strokeLinecap="round"
				strokeLinejoin="round"
			>
				<path d={SEARCH_PATH} />
			</svg>
			<input
				type="search"
				aria-label="Search tasks"
				placeholder="Search"
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && text.trim() !== "") onSearch(text);
				}}
				style={{
					flex: 1,
					minWidth: 0,
					border: "none",
					outline: "none",
					background: "transparent",
					color: theme.color.ink,
					font: "inherit",
					fontSize: theme.type.bodyMin,
				}}
			/>
		</label>
	);
}

export function TodayView(props: TodayViewProps): React.JSX.Element {
	const [leaving, onLeft] = useLeavingRow(props.snapshot, props.showCompleted);
	return (
		<section
			data-today
			className="today"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: theme.space.sidebarGroupGap,
				}}
			>
				<h2
					style={{
						margin: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.screen,
					}}
				>
					Today
				</h2>
				{props.onSearch ? <SearchField onSearch={props.onSearch} /> : null}
			</div>
			<Content {...props} leaving={leaving} onLeft={onLeft} />
		</section>
	);
}
