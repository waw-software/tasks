import {
	recurrenceText,
	type TaskView,
	type UpcomingDayRows,
	type UpcomingRow,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { Checkbox } from "../ui/Checkbox.tsx";
import { LabelChip } from "../ui/LabelChip.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import type { DragHandlers } from "./useDragToDay.ts";

export type DayColumnProps = {
	day: UpcomingDayRows;
	onToggle(id: string, completed: boolean): void;
	onOpen(id: string): void;
	onAddToDay?: (date: string) => void;
	openId?: string | null;
	/** With it, a card drags to another open day. */
	drag?: DragHandlers;
};

/** The time and the repeat rule of a task on a future day: "10:00 · Every week on Monday". */
export function upcomingScheduleText(task: TaskView): string | undefined {
	const parts: string[] = [];
	if (task.dueTime !== null) parts.push(task.dueTime);
	if (task.recurrence !== null) {
		const text = recurrenceText(task.recurrence);
		if (text !== null) parts.push(text);
	}
	return parts.length === 0 ? undefined : parts.join(" · ");
}

export const muted: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

export function More({ count }: { count: number }): React.JSX.Element | null {
	return count > 0 ? (
		<p data-part="more" style={muted}>
			and {count} more
		</p>
	) : null;
}

function Card({
	row,
	onToggle,
	onOpen,
	selected,
	onPointerDown,
	lifted,
	offset,
}: {
	row: UpcomingRow;
	onToggle(id: string, completed: boolean): void;
	onOpen(id: string): void;
	selected: boolean;
	onPointerDown?: (e: React.PointerEvent) => void;
	lifted: boolean;
	/** The lifted card follows the pointer by this much. */
	offset: { x: number; y: number } | null;
}): React.JSX.Element {
	const { task, checked } = row;
	const schedule = upcomingScheduleText(task);
	const showPriority = task.priority !== 4;
	const subtasks = task.subtasks;
	const progress =
		subtasks !== undefined && subtasks.total > 0
			? `${subtasks.done} of ${subtasks.total} subtasks`
			: undefined;
	const detail = [schedule, progress].filter(Boolean).join(" · ");
	const labels = task.labels ?? [];
	return (
		<div
			data-part="card"
			aria-current={selected ? "true" : undefined}
			aria-busy={row.pending ? "true" : undefined}
			{...(onPointerDown && !row.pending ? { onPointerDown } : {})}
			style={{
				userSelect: lifted ? "none" : undefined,
				// Off the pointer's way, so elementFromPoint finds the column below.
				pointerEvents: lifted ? "none" : undefined,
				transform:
					lifted && offset !== null
						? `translate(${offset.x}px, ${offset.y}px)`
						: undefined,
				position: lifted ? "relative" : undefined,
				zIndex: lifted ? 2 : undefined,
				boxShadow: lifted
					? `0 0 0 2px ${theme.color["accent-text"]}`
					: undefined,
				display: "flex",
				alignItems: "flex-start",
				borderRadius: theme.radius.card,
				border: `1px solid ${theme.color.divider}`,
				background: selected ? theme.color["accent-tint"] : theme.color.bg,
				opacity: row.pending ? 0.6 : 1,
			}}
		>
			<Checkbox
				checked={checked}
				label={task.title}
				disabled={row.pending}
				onCheckedChange={(next) => onToggle(task.id, next)}
			/>
			<div
				style={{
					display: "flex",
					flex: 1,
					flexDirection: "column",
					minWidth: 0,
					padding: `${theme.space.taskRowBlock}px ${theme.space.taskRowBlock}px ${theme.space.taskRowBlock}px 0`,
					gap: theme.space.taskRowTitleGap,
				}}
			>
				<button
					type="button"
					onClick={() => onOpen(task.id)}
					style={{
						fontSize: theme.type.bodyMax,
						lineHeight: `${theme.type.taskTitleLineHeight}px`,
						fontWeight: theme.font.regular,
						color: checked ? theme.color.muted : theme.color.ink,
						textDecoration: checked ? "line-through" : "none",
						overflowWrap: "anywhere",
						border: "none",
						backgroundColor: "transparent",
						padding: 0,
						textAlign: "start",
						fontFamily: "inherit",
						cursor: "pointer",
					}}
				>
					{task.title}
				</button>
				{showPriority || detail !== "" || labels.length > 0 ? (
					<div
						data-part="meta"
						style={{
							display: "flex",
							flexWrap: "wrap",
							alignItems: "center",
							gap: `${theme.space.taskRowMetaRowGap}px ${theme.space.taskRowMetaColumnGap}px`,
							fontSize: theme.type.meta,
							color: theme.color.muted,
							overflowWrap: "anywhere",
						}}
					>
						{showPriority || detail !== "" ? (
							<span>
								{showPriority ? (
									<span
										style={{
											fontWeight: theme.font.semibold,
											color: theme.priority[task.priority],
										}}
									>
										P{task.priority}
									</span>
								) : null}
								{showPriority && detail !== "" ? " · " : null}
								{detail}
							</span>
						) : null}
						{labels.map((label) => (
							<LabelChip
								key={label.name}
								name={`@${label.name}`}
								color={label.color}
							/>
						))}
					</div>
				) : null}
				{task.project ? (
					<span
						data-part="project"
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: theme.space.taskRowProjectGap,
							fontSize: theme.type.meta,
							color: theme.color.muted,
							overflowWrap: "anywhere",
						}}
					>
						<ProjectMarker color={task.project.color} />
						<span>{task.project.name}</span>
					</span>
				) : null}
			</div>
		</div>
	);
}

/** One day of the wide view: the heading, the cards, and what a day without cards shows. */
export function DayColumn({
	day: { day, rows, count, more },
	onToggle,
	onOpen,
	onAddToDay,
	openId,
	drag,
}: DayColumnProps): React.JSX.Element {
	const open = day.state === "open";
	const target = drag !== undefined && drag.over === day.date;
	return (
		<section
			data-part="column"
			data-date={day.date}
			{...(open ? { "data-day": day.date } : {})}
			{...(target ? { "data-drop-target": "true" } : {})}
			style={{
				outline: target ? `2px solid ${theme.color["accent-text"]}` : undefined,
				display: "flex",
				flexDirection: "column",
				gap: theme.space.taskRowBlock,
				minWidth: 0,
				padding: theme.space.taskRowBlock,
				borderRadius: theme.radius.card,
				background: theme.color.surface,
				opacity: open ? 1 : 0.5,
			}}
		>
			<h3
				style={{
					display: "flex",
					justifyContent: "space-between",
					gap: theme.space.taskRowBlock,
					margin: 0,
					fontSize: theme.type.bodyMax,
					fontWeight: theme.font.semibold,
				}}
			>
				<span>{day.columnLabel}</span>
				{day.note !== null ? (
					<span
						style={{
							fontSize: theme.type.bodyMin,
							fontWeight: theme.font.regular,
							color: theme.color.muted,
						}}
					>
						{day.note}
					</span>
				) : null}
			</h3>
			{open ? (
				<>
					{rows.map((row) => (
						<Card
							key={row.task.id}
							row={row}
							onToggle={onToggle}
							onOpen={onOpen}
							selected={row.task.id === openId}
							lifted={drag?.dragging === row.task.id}
							offset={drag?.offset ?? null}
							{...(drag
								? {
										onPointerDown: (e: React.PointerEvent) =>
											drag.onPointerDown(e, row.task.id, day.date),
									}
								: {})}
						/>
					))}
					<More count={more} />
					{count === 0 ? <p style={muted}>Nothing planned</p> : null}
					{onAddToDay ? (
						<button
							type="button"
							onClick={() => onAddToDay(day.date)}
							style={{
								alignSelf: "flex-start",
								minHeight: theme.size.touchTarget,
								padding: 0,
								border: "none",
								background: "transparent",
								fontFamily: "inherit",
								fontSize: theme.type.bodyMin,
								fontWeight: theme.font.medium,
								color: theme.color["accent-text"],
								cursor: "pointer",
							}}
						>
							Add task
						</button>
					) : null}
				</>
			) : null}
		</section>
	);
}
