import {
	defaultPressedDay,
	headerLine,
	type UpcomingSnapshot,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";
import { DayColumn, More, muted, upcomingScheduleText } from "./DayColumn.tsx";
import { type DragHandlers, useDragToDay } from "./useDragToDay.ts";
import { Arrow, WeekStrip } from "./WeekStrip.tsx";

export type UpcomingViewProps = {
	snapshot: UpcomingSnapshot;
	narrow: boolean;
	onToggle(id: string, completed: boolean): void;
	onOpen(id: string): void;
	onPage(to: "previous" | "this" | "next"): void;
	onRetry(): void;
	onAddToDay?: (date: string) => void;
	/** With it, and not narrow, a card drags to another open day. */
	onMove?: (id: string, date: string) => void;
	/** The narrow strip's pressed day, reported whenever it changes. */
	onPressedDay?: (date: string) => void;
	/** The task whose detail is open, marked on its card. */
	openId?: string | null;
};

const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const MOVE_FAILED =
	"Couldn't move the task. Check the connection and try again.";
const DRAG_HINT = "Drag a task to another day to reschedule it.";

const headingFont = `"${theme.font.heading}", system-ui, sans-serif`;

type Ready = Extract<UpcomingSnapshot, { status: "ready" }>;

function Columns({
	snapshot,
	onToggle,
	onOpen,
	onAddToDay,
	openId,
	drag,
}: UpcomingViewProps & {
	snapshot: Ready;
	drag?: DragHandlers;
}): React.JSX.Element {
	return (
		<div
			style={{
				display: "flex",
				flexWrap: "wrap",
				gap: theme.space.optionGap,
				alignItems: "flex-start",
			}}
		>
			{snapshot.days.map((entry, index) => (
				<div
					// Days past 9999-12-31 have no date: they are told apart by their place.
					key={entry.day.date === "" ? `out-of-range-${index}` : entry.day.date}
					style={{ flex: "1 1 140px", minWidth: 0 }}
				>
					<DayColumn
						day={entry}
						onToggle={onToggle}
						onOpen={onOpen}
						{...(onAddToDay ? { onAddToDay } : {})}
						{...(openId !== undefined ? { openId } : {})}
						{...(drag ? { drag } : {})}
					/>
				</div>
			))}
		</div>
	);
}

function DayList({
	snapshot,
	onToggle,
	onOpen,
	openId,
	listRef,
}: UpcomingViewProps & {
	snapshot: Ready;
	listRef: React.RefObject<HTMLDivElement | null>;
}): React.JSX.Element {
	return (
		<div ref={listRef} style={{ display: "flex", flexDirection: "column" }}>
			{snapshot.days
				.filter(({ day }) => day.state === "open")
				.map(({ day, rows, count, more }) => {
					const parts = [day.listLabel];
					if (day.note !== null) parts.push(day.note);
					if (count === 0) parts.push("Nothing planned");
					return (
						<section key={day.date} data-part="list-day">
							<h3
								data-date={day.date}
								style={{
									margin: 0,
									padding: `${theme.space.taskRowBlock}px 0`,
									fontSize: theme.type.bodyMin,
									fontWeight: theme.font.semibold,
									scrollMarginTop: theme.size.touchTarget * 2,
								}}
							>
								{parts.join(" · ")}
							</h3>
							{rows.map(({ task, checked }) => {
								const scheduleText = upcomingScheduleText(task);
								const subtasks = task.subtasks;
								return (
									<TaskRow
										key={task.id}
										title={task.title}
										priority={task.priority}
										checked={checked}
										{...(scheduleText !== undefined ? { scheduleText } : {})}
										labels={(task.labels ?? []).map((label) => ({
											name: `@${label.name}`,
											color: label.color,
										}))}
										{...(subtasks !== undefined && subtasks.total > 0
											? { subtasks }
											: {})}
										{...(task.project
											? {
													project: {
														name: task.project.name,
														color: task.project.color,
													},
												}
											: {})}
										selected={task.id === openId}
										onOpen={() => onOpen(task.id)}
										onCheckedChange={(next) => onToggle(task.id, next)}
									/>
								);
							})}
							<More count={more} />
						</section>
					);
				})}
		</div>
	);
}

export function UpcomingView(props: UpcomingViewProps): React.JSX.Element {
	const { snapshot, narrow, onPage, onRetry } = props;
	const { page } = snapshot;
	const [pick, setPick] = useState<{ monday: string; date: string } | null>(
		null,
	);
	const pressed =
		pick?.monday === page.monday ? pick.date : defaultPressedDay(page);
	const reportPressed = props.onPressedDay;
	useEffect(() => {
		if (pressed !== null) reportPressed?.(pressed);
	}, [reportPressed, pressed]);
	const listRef = useRef<HTMLDivElement>(null);
	const stripRef = useRef<HTMLDivElement>(null);
	const ready = snapshot.status === "ready";
	const dates = ready ? snapshot.days.map(({ day }) => day.date).join() : "";
	const dragOn = props.onMove !== undefined && !narrow;
	const drag = useDragToDay({
		enabled: dragOn,
		canDrop: (date) =>
			snapshot.status === "ready" &&
			snapshot.days.some(
				({ day }) => day.date === date && day.state === "open",
			),
		onDrop: (id, date) => props.onMove?.(id, date),
	});

	// The header at the top of the list presses its day in the strip.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `dates` stands for the headers.
	useEffect(() => {
		const list = listRef.current;
		if (
			!narrow ||
			list === null ||
			typeof IntersectionObserver === "undefined"
		) {
			return;
		}
		const monday = page.monday;
		const observer = new IntersectionObserver(
			() => {
				// The day shown is the last header at or above the band's top edge (the
				// strip's bottom), else the first: decided from every header, not from the
				// entries that changed.
				const edge = stripRef.current?.getBoundingClientRect().bottom ?? 0;
				const headers = [...list.querySelectorAll("h3[data-date]")];
				const shown =
					headers.findLast(
						(header) => header.getBoundingClientRect().top <= edge,
					) ?? headers[0];
				const date = shown?.getAttribute("data-date");
				if (date) setPick({ monday, date });
			},
			{ rootMargin: "-80px 0px -75% 0px" },
		);
		for (const header of list.querySelectorAll("h3[data-date]")) {
			observer.observe(header);
		}
		return () => observer.disconnect();
	}, [narrow, page.monday, dates]);

	const scrollTo = (date: string) => {
		setPick({ monday: page.monday, date });
		listRef.current
			?.querySelector(`h3[data-date="${date}"]`)
			?.scrollIntoView?.({ block: "start" });
	};

	let body: React.JSX.Element;
	if (
		snapshot.status === "loading" ||
		(snapshot.status === "error" && snapshot.error === "unauthorized")
	) {
		body = <p style={muted}>Loading…</p>;
	} else if (snapshot.status === "error") {
		body = (
			<Banner
				tone="warning"
				title={snapshot.error === "unreachable" ? UNREACHABLE : FAILED}
				action={{ label: "Retry", onPress: onRetry }}
			/>
		);
	} else {
		body = (
			<>
				{snapshot.failure !== null ? (
					<Banner
						tone="warning"
						title={snapshot.failure === "move" ? MOVE_FAILED : FAILED}
						action={{ label: "Retry", onPress: onRetry }}
					/>
				) : null}
				<div aria-live="polite">
					{snapshot.notice !== null ? (
						<p style={muted}>{snapshot.notice}</p>
					) : null}
				</div>
				{dragOn ? <p style={muted}>{DRAG_HINT}</p> : null}
				{narrow ? (
					<DayList {...props} snapshot={snapshot} listRef={listRef} />
				) : (
					<Columns
						{...props}
						snapshot={snapshot}
						{...(dragOn ? { drag } : {})}
					/>
				)}
			</>
		);
	}

	const title = (
		<h2
			style={{
				margin: 0,
				fontFamily: headingFont,
				fontSize: theme.type.screen,
			}}
		>
			Upcoming
		</h2>
	);

	return (
		<section
			data-upcoming
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			{narrow ? (
				<>
					<div
						style={{
							display: "flex",
							alignItems: "baseline",
							justifyContent: "space-between",
						}}
					>
						{title}
						<span style={muted}>{page.monthLabel}</span>
					</div>
					<div
						ref={stripRef}
						style={{
							position: "sticky",
							top: 0,
							zIndex: 1,
							background: theme.color.bg,
						}}
					>
						<WeekStrip
							page={page}
							pressed={pressed}
							onScrollTo={scrollTo}
							onPage={onPage}
						/>
					</div>
				</>
			) : (
				<div
					style={{
						display: "flex",
						alignItems: "flex-start",
						justifyContent: "space-between",
						gap: theme.space.sidebarGroupGap,
					}}
				>
					<div style={{ display: "flex", flexDirection: "column" }}>
						{title}
						{snapshot.status === "ready" ? (
							<p style={muted}>{headerLine(page, snapshot.openCount)}</p>
						) : null}
					</div>
					<div style={{ display: "flex", alignItems: "center" }}>
						<Arrow
							label="Previous week"
							path="M15 18l-6-6 6-6"
							disabled={page.previous === null}
							onPress={() => onPage("previous")}
						/>
						<Button
							variant="secondary"
							label="This week"
							onPress={() => onPage("this")}
						/>
						<Arrow
							label="Next week"
							path="M9 18l6-6-6-6"
							disabled={page.next === null}
							onPress={() => onPage("next")}
						/>
					</div>
				</div>
			)}
			{body}
		</section>
	);
}
