import type {
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	inboxHeader,
	type ProjectListView,
	type TaskView,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { Button } from "../ui/Button.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";
import { MovePicker } from "./MovePicker.tsx";
import { useInbox } from "./useInbox.ts";
import { listScheduleText } from "./useProjectView.ts";

export const INBOX_NOTE =
	"Everything you capture without a project lands here. Sort it when you have a minute.";

const LOADING = "Loading…";
const EMPTY = "Inbox is empty.";
const RETRY = "Retry";

export type InboxViewProps = {
	projects: ProjectsBridge;
	tasks: TasksBridge;
	detail: { bridge: TaskDetailBridge; today(): string } | null;
	list: ProjectListView | null;
	today(): string;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	onBack?: () => void;
	/** Gallery only */
	initialMoveTaskId?: string;
};

const muted: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

const INBOX_PLACE = { projectId: null, sectionId: null } as const;

export function InboxView(p: InboxViewProps): React.JSX.Element {
	const inbox = useInbox({
		projects: p.projects,
		tasks: p.tasks,
		today: p.today,
		onChanged: p.onChanged,
		onUnauthorized: p.onUnauthorized,
	});
	const [openId, setOpenId] = useState<string | null>(null);
	const [moveId, setMoveId] = useState<string | null>(
		p.initialMoveTaskId ?? null,
	);
	const [error, setError] = useState<string | null>(null);
	const { state } = inbox;

	function row(task: TaskView): React.JSX.Element {
		const subtasks = task.subtasks;
		return (
			<div key={task.id} style={{ display: "flex", alignItems: "flex-start" }}>
				<div style={{ flex: 1, minWidth: 0 }}>
					<TaskRow
						title={task.title}
						priority={task.priority}
						checked={task.completedAt !== null}
						scheduleText={listScheduleText(task, p.today())}
						labels={(task.labels ?? []).map((label) => ({
							name: `@${label.name}`,
							color: label.color,
						}))}
						{...(subtasks !== undefined && subtasks.total > 0
							? { subtasks }
							: {})}
						{...(p.detail
							? {
									onOpen: () => setOpenId(task.id),
									selected: task.id === openId,
								}
							: {})}
						onCheckedChange={(checked) => {
							setError(null);
							void inbox.toggle(task.id, checked).then(setError);
						}}
					/>
				</div>
				<div
					style={{
						position: "relative",
						display: "flex",
						alignItems: "center",
						minHeight: theme.size.touchTarget,
					}}
				>
					<Button
						variant="secondary"
						size="compact"
						label="Move"
						onPress={() => setMoveId(task.id)}
					/>
					<MovePicker
						open={moveId === task.id}
						list={p.list}
						sections={p.projects}
						current={INBOX_PLACE}
						align="end"
						onClose={() => setMoveId(null)}
						onMove={(choice) => inbox.move(task.id, choice)}
					/>
				</div>
			</div>
		);
	}

	function body(): React.ReactNode {
		if (state.status === "loading") return <p style={muted}>{LOADING}</p>;
		if (state.status === "error") {
			return (
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: theme.space.sidebarChipGap,
					}}
				>
					<p role="alert" style={{ ...muted, flex: 1 }}>
						{SAVE_ERROR_TEXT}
					</p>
					<Button
						variant="secondary"
						size="compact"
						label={RETRY}
						onPress={inbox.reload}
					/>
				</div>
			);
		}
		const { view } = state;
		return (
			<>
				{error !== null ? (
					<p role="alert" style={muted}>
						{error}
					</p>
				) : null}
				{view.tasks.length === 0 ? (
					<p style={muted}>{EMPTY}</p>
				) : (
					<div data-part="inbox-rows">{view.tasks.map(row)}</div>
				)}
			</>
		);
	}

	const count = state.status === "ready" ? state.view.count : null;
	const listNode = (
		<section
			data-inbox
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			<header
				style={{
					display: "flex",
					alignItems: "center",
					gap: theme.space.sidebarChipGap,
				}}
			>
				{p.onBack ? (
					<button
						type="button"
						aria-label="Back"
						onClick={p.onBack}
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
				) : null}
				<h2
					style={{
						margin: 0,
						flex: 1,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.screen,
					}}
				>
					Inbox
				</h2>
				{count !== null ? (
					<span style={{ fontSize: theme.type.meta, color: theme.color.muted }}>
						{inboxHeader(count)}
					</span>
				) : null}
			</header>
			<p
				style={{
					margin: 0,
					padding: theme.space.sidebarRowInline,
					borderRadius: theme.radius.card,
					background: theme.color.surface,
					fontSize: theme.type.bodyMin,
					color: theme.color.muted,
				}}
			>
				{INBOX_NOTE}
			</p>
			{body()}
		</section>
	);

	if (!p.detail) return listNode;
	return (
		<TaskDetailHost
			bridge={p.detail.bridge}
			id={openId}
			today={p.detail.today}
			list={listNode}
			onClose={() => setOpenId(null)}
			onChanged={inbox.reload}
			onUnauthorized={p.onUnauthorized}
			{...(openId !== null
				? {
						move: {
							list: () => p.list,
							sections: p.projects,
							onMove: (choice) => inbox.move(openId, choice),
						},
					}
				: {})}
		/>
	);
}
