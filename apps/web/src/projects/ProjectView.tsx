import type {
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { ProjectListView, TaskView } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef, useState } from "react";
import { routeHash } from "../nav/route.ts";
import { TaskDetailHost } from "../task-detail/TaskDetailHost.tsx";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { LabelChip } from "../ui/LabelChip.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { AddSection } from "./AddSection.tsx";
import { SectionHeader } from "./SectionHeader.tsx";
import {
	listScheduleText,
	sectionDeleteCount,
	useProjectView,
} from "./useProjectView.ts";

export const GONE_TEXT = "This project no longer exists.";
export const ARCHIVED_TEXT = "This project is archived.";
const EMPTY_TEXT = "No tasks in this project yet.";
const LOADING_TEXT = "Loading…";

// DESIGN: Add section sits in the header from this width.
const HEADER_ADD_FROM = 700;

export type ProjectViewProps = {
	id: string;
	projects: ProjectsBridge;
	tasks: TasksBridge;
	detail: { bridge: TaskDetailBridge; today(): string } | null;
	list: ProjectListView | null;
	today(): string;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	onBack?: () => void;
	onEdit?: (id: string) => void;
};

const muted: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

function ReadOnlyRow({
	task,
	today,
}: {
	task: TaskView;
	today: string;
}): React.JSX.Element {
	const titleStyle: React.CSSProperties = {
		fontSize: theme.type.bodyMax,
		lineHeight: `${theme.type.taskTitleLineHeight}px`,
		fontWeight: theme.font.regular,
		color: theme.color.ink,
		overflowWrap: "anywhere",
	};
	return (
		<div
			data-part="row"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.taskRowTitleGap,
				padding: `${theme.space.taskRowBlock}px 0`,
				borderBottom: `1px solid ${theme.color.divider}`,
			}}
		>
			<span style={titleStyle}>{task.title}</span>
			<div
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
				<span>{listScheduleText(task, today)}</span>
				{(task.labels ?? []).map((label) => (
					<LabelChip
						key={label.name}
						name={`@${label.name}`}
						color={label.color}
					/>
				))}
			</div>
		</div>
	);
}

export function ProjectView(p: ProjectViewProps): React.JSX.Element {
	const pv = useProjectView({
		id: p.id,
		projects: p.projects,
		tasks: p.tasks,
		today: p.today,
		onChanged: p.onChanged,
		onUnauthorized: p.onUnauthorized,
	});
	const wide = !useViewportBelow(HEADER_ADD_FROM);
	const [showCompleted, setShowCompleted] = useState(false);
	const [openId, setOpenId] = useState<string | null>(null);
	const [toggleError, setToggleError] = useState<string | null>(null);
	const [unarchiveError, setUnarchiveError] = useState<string | null>(null);
	const unarchiving = useRef(false);
	const { state } = pv;

	async function toggle(id: string, completed: boolean): Promise<void> {
		setToggleError(await pv.toggle(id, completed));
	}

	function edit(id: string): void {
		setOpenId(null);
		p.onEdit?.(id);
	}

	async function unarchive(): Promise<void> {
		if (unarchiving.current) return;
		unarchiving.current = true;
		try {
			setUnarchiveError(await pv.unarchive());
		} finally {
			unarchiving.current = false;
		}
	}

	function body(): React.JSX.Element {
		if (state.status === "gone") {
			return (
				<>
					<p style={muted}>{GONE_TEXT}</p>
					<a
						href={routeHash({ name: "today" })}
						style={{ color: theme.color["accent-text"] }}
					>
						Today
					</a>
				</>
			);
		}
		if (state.status === "loading") return <p style={muted}>{LOADING_TEXT}</p>;
		if (state.status === "error") {
			return (
				<Banner
					tone="warning"
					title={SAVE_ERROR_TEXT}
					action={{ label: "Retry", onPress: pv.reload }}
				/>
			);
		}

		const { view, groups } = state;
		const archived = view.project.archivedAt !== null;
		const today = p.today();
		const open = p.detail ? (id: string) => () => setOpenId(id) : undefined;
		const empty =
			view.tasks.length === 0 && view.sections.length === 0 && !archived;

		return (
			<>
				<header
					style={{
						display: "flex",
						alignItems: "center",
						gap: theme.space.overlayGap,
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
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: theme.space.overlayGap,
							flex: 1,
							minWidth: 0,
						}}
					>
						<ProjectMarker color={view.project.color} />
						<h2
							style={{
								margin: 0,
								fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
								fontSize: theme.type.screen,
								overflowWrap: "anywhere",
							}}
						>
							{view.project.name}
						</h2>
					</div>
					<span style={muted}>
						{view.count} {view.count === 1 ? "task" : "tasks"}
					</span>
					{wide && !archived ? (
						<AddSection variant="header" onAdd={pv.addSection} />
					) : null}
					{wide && !archived && p.onEdit ? (
						<Button
							variant="secondary"
							size="compact"
							label="Edit project"
							onPress={() => edit(view.project.id)}
						/>
					) : null}
					{!wide && !archived && p.onEdit ? (
						<button
							type="button"
							aria-label="Edit project"
							onClick={() => edit(view.project.id)}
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
								<path d="M12 20h9" />
								<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
							</svg>
						</button>
					) : null}
				</header>
				{archived ? (
					<Banner
						tone="warning"
						title={ARCHIVED_TEXT}
						{...(unarchiveError === null ? {} : { message: unarchiveError })}
						action={{ label: "Unarchive", onPress: () => void unarchive() }}
					/>
				) : null}
				{toggleError === null ? null : (
					<Banner tone="warning" title={toggleError} />
				)}
				{empty ? <p style={muted}>{EMPTY_TEXT}</p> : null}
				{groups.map((group) => {
					const section = group.section;
					return (
						<section
							key={section?.id ?? "no-section"}
							data-group={section?.id ?? "none"}
						>
							<SectionHeader
								title={group.title}
								count={group.tasks.length}
								deleteCount={
									section === null ? 0 : sectionDeleteCount(view, section.id)
								}
								section={section}
								readOnly={archived}
								onRename={(name) =>
									section === null
										? Promise.resolve(null)
										: pv.renameSection(section.id, name)
								}
								onDelete={() =>
									section === null
										? Promise.resolve(null)
										: pv.deleteSection(section.id)
								}
							/>
							{group.tasks.map((task) =>
								archived ? (
									<ReadOnlyRow key={task.id} task={task} today={today} />
								) : (
									<TaskRow
										key={task.id}
										title={task.title}
										priority={task.priority}
										checked={false}
										scheduleText={listScheduleText(task, today)}
										labels={(task.labels ?? []).map((label) => ({
											name: `@${label.name}`,
											color: label.color,
										}))}
										{...(task.subtasks !== undefined && task.subtasks.total > 0
											? { subtasks: task.subtasks }
											: {})}
										selected={task.id === openId}
										{...(open ? { onOpen: open(task.id) } : {})}
										onCheckedChange={() => void toggle(task.id, true)}
									/>
								),
							)}
						</section>
					);
				})}
				{!wide && !archived ? (
					<AddSection variant="end" onAdd={pv.addSection} />
				) : null}
				{view.completed.count > 0 ? (
					<section data-group="completed">
						<button
							type="button"
							data-part="completed-toggle"
							onClick={() => setShowCompleted(!showCompleted)}
							style={{
								minHeight: theme.size.touchTarget,
								padding: 0,
								border: "none",
								background: "transparent",
								color: theme.color.muted,
								font: "inherit",
								cursor: "pointer",
							}}
						>
							{`${view.completed.count} completed · ${showCompleted ? "Hide" : "Show"}`}
						</button>
						{showCompleted
							? view.completed.tasks.map((task) =>
									archived ? (
										<ReadOnlyRow key={task.id} task={task} today={today} />
									) : (
										<TaskRow
											key={task.id}
											title={task.title}
											priority={task.priority}
											checked
											labels={(task.labels ?? []).map((label) => ({
												name: `@${label.name}`,
												color: label.color,
											}))}
											selected={task.id === openId}
											{...(open ? { onOpen: open(task.id) } : {})}
											onCheckedChange={() => void toggle(task.id, false)}
										/>
									),
								)
							: null}
					</section>
				) : null}
			</>
		);
	}

	const content = (
		<section
			data-project={p.id}
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			{body()}
		</section>
	);

	if (!p.detail) return content;
	const archivedNow =
		state.status === "ready" && state.view.project.archivedAt !== null;
	return (
		<TaskDetailHost
			bridge={p.detail.bridge}
			id={openId}
			today={p.detail.today}
			list={content}
			onClose={() => setOpenId(null)}
			onChanged={pv.reload}
			onUnauthorized={p.onUnauthorized}
			{...(archivedNow
				? {}
				: {
						move: {
							list: () => p.list,
							sections: p.projects,
							onMove: (choice) =>
								openId === null
									? Promise.resolve({ ok: true as const, value: null })
									: pv.move(openId, choice),
						},
					})}
		/>
	);
}
