import {
	type ChipKind,
	doneLabel,
	isActiveDraft,
	type LabelCountView,
	moreText,
	openHeader,
	type ProjectListView,
	SAVE_HINT_TEXT,
	SEARCH_EMPTY_TEXT,
	SEARCH_IDLE_TEXT,
	type SearchResultState,
	type SearchRow,
	type SearchSnapshot,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef } from "react";
import { listScheduleText } from "../projects/useProjectView.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { GroupHeader } from "../ui/GroupHeader.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";
import { ChipRow } from "./ChipRow.tsx";

export type SearchViewProps = {
	snapshot: SearchSnapshot;
	narrow: boolean;
	list: ProjectListView | null;
	labels: LabelCountView[];
	today: string;
	timeZone: string;
	onText(text: string): void;
	onCondition(kind: ChipKind, value: string | null): void;
	onToggle(id: string, completed: boolean): void;
	onOpen(id: string): void;
	onRetry(): void;
	onSaveAsFilter?: () => void;
	focusSignal?: number;
	initialPicker?: ChipKind;
	openId?: string | null;
};

const SEARCH_PATH = "M11 4a7 7 0 100 14 7 7 0 000-14z M20 20l-4-4";
const FAILED_TEXT = "Something went wrong. Try again.";
const UNREACHABLE_TEXT = "The server did not answer. Try again.";

const noteStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

function Results(
	p: SearchViewProps & { state: SearchResultState; busy: boolean },
): React.JSX.Element {
	const { state } = p;
	const completed = state.completed ?? [];
	const empty = state.open.length === 0 && completed.length === 0;
	const openMore = moreText(state.openCount, state.open.length);
	const doneMore = moreText(state.completedCount, completed.length);

	function row(item: SearchRow, done: boolean): React.JSX.Element {
		const { task } = item;
		const project = task.project ?? undefined;
		const schedule =
			done && task.completedAt !== null
				? doneLabel(task.completedAt, p.timeZone, p.today)
				: listScheduleText(task, p.today);
		const withProjectInText = done && p.narrow && project !== undefined;
		return (
			<TaskRow
				key={task.id}
				title={task.title}
				priority={task.priority}
				checked={item.checked}
				scheduleText={
					withProjectInText ? `${schedule} · ${project.name}` : schedule
				}
				labels={(task.labels ?? []).map((label) => ({
					name: `@${label.name}`,
					color: label.color,
				}))}
				{...(project !== undefined && !withProjectInText
					? { project: { name: project.name, color: project.color } }
					: {})}
				selected={task.id === p.openId}
				onOpen={() => p.onOpen(task.id)}
				onCheckedChange={(checked) => p.onToggle(task.id, checked)}
			/>
		);
	}

	return (
		<div
			aria-busy={p.busy || undefined}
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarChipGap,
			}}
		>
			{state.failure === "toggle" ? (
				<Banner
					tone="warning"
					title={FAILED_TEXT}
					action={{ label: "Retry", onPress: p.onRetry }}
				/>
			) : null}
			{empty ? (
				<p style={noteStyle}>{SEARCH_EMPTY_TEXT}</p>
			) : (
				<>
					{state.open.length > 0 ? (
						<>
							<GroupHeader label={openHeader(state.openCount)} />
							<div>{state.open.map((item) => row(item, false))}</div>
							{openMore ? <p style={noteStyle}>{openMore}</p> : null}
						</>
					) : null}
					{completed.length > 0 ? (
						<>
							<GroupHeader label="Completed" />
							<div>{completed.map((item) => row(item, true))}</div>
							{doneMore ? <p style={noteStyle}>{doneMore}</p> : null}
						</>
					) : null}
				</>
			)}
		</div>
	);
}

export function SearchView(p: SearchViewProps): React.JSX.Element {
	const { snapshot } = p;
	const input = useRef<HTMLInputElement>(null);
	const lastSignal = useRef(p.focusSignal);

	useEffect(() => {
		if (p.focusSignal === lastSignal.current) return;
		lastSignal.current = p.focusSignal;
		input.current?.focus();
	}, [p.focusSignal]);

	const active = isActiveDraft(snapshot.draft);
	let body: React.JSX.Element | null = null;
	if (!active) {
		body = <p style={noteStyle}>{SEARCH_IDLE_TEXT}</p>;
	} else if (snapshot.status === "error") {
		body = (
			<Banner
				tone="warning"
				title={
					snapshot.error === "unreachable" ? UNREACHABLE_TEXT : FAILED_TEXT
				}
				action={{ label: "Retry", onPress: p.onRetry }}
			/>
		);
	} else if (snapshot.status === "loading") {
		body =
			snapshot.previous === null ? (
				<p style={noteStyle}>Loading…</p>
			) : (
				<Results {...p} state={snapshot.previous} busy />
			);
	} else if (snapshot.status === "ready") {
		body = <Results {...p} state={snapshot} busy={false} />;
	}

	return (
		<div
			style={{
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				padding: `${theme.space.sidebarBlock}px ${theme.space.sidebarInline}px`,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			{p.narrow ? (
				<h2
					style={{
						margin: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontWeight: theme.font.semibold,
					}}
				>
					Search
				</h2>
			) : null}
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
					ref={input}
					type="search"
					aria-label="Search tasks"
					placeholder="Search"
					value={snapshot.draft.text}
					onChange={(event) => p.onText(event.target.value)}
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
			<ChipRow
				draft={snapshot.draft}
				list={p.list}
				labels={p.labels}
				narrow={p.narrow}
				onCondition={p.onCondition}
				{...(p.initialPicker !== undefined
					? { initialPicker: p.initialPicker }
					: {})}
			/>
			{body}
			{active && snapshot.status !== "error" ? (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						alignItems: "flex-start",
						gap: theme.space.sidebarChipGap,
						padding: theme.space.sidebarInline,
						background: theme.color.surface,
						borderRadius: theme.radius.card,
					}}
				>
					<p style={{ ...noteStyle, color: theme.color["ink-2"] }}>
						{SAVE_HINT_TEXT}
					</p>
					<Button
						variant="secondary"
						label="Save as filter"
						onPress={() => p.onSaveAsFilter?.()}
					/>
				</div>
			) : null}
		</div>
	);
}
