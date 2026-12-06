import {
	archivedRows,
	type FilterSummaryView,
	type NavSnapshot,
	projectRows,
	type SidebarProjectRow,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Button } from "../ui/Button.tsx";
import { LabelChip } from "../ui/LabelChip.tsx";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import { routeHash } from "./route.ts";
import { statusText, statusTone } from "./useNav.ts";

export type BrowseViewProps = {
	snapshot: NavSnapshot;
	statusExpanded: boolean;
	onStatus(): void;
	statusMenu?: React.ReactNode;
	onNewProject?: () => void;
	onEditLabel?: (id: string) => void;
	filters?: FilterSummaryView[] | null | undefined;
};

const toneColors = {
	synced: theme.color.success,
	offline: theme.color.warning,
	neutral: theme.color.muted,
} as const;

const listStyle: React.CSSProperties = {
	display: "flex",
	flexDirection: "column",
	gap: theme.space.sidebarRowGap,
	margin: 0,
	padding: 0,
	listStyle: "none",
};

const rowStyle: React.CSSProperties = {
	boxSizing: "border-box",
	display: "flex",
	alignItems: "center",
	gap: theme.space.sidebarRowInline,
	minHeight: theme.size.touchTarget,
	padding: `0 ${theme.space.sidebarRowInline}px`,
	borderRadius: theme.radius.nav,
	textDecoration: "none",
	color: theme.color.ink,
	fontSize: theme.type.bodyMin,
	fontWeight: theme.font.medium,
	overflowWrap: "anywhere",
};

const groupHeadingStyle: React.CSSProperties = {
	margin: 0,
	padding: `0 ${theme.space.sidebarRowInline}px ${theme.space.fieldGap}px`,
	fontSize: theme.type.group,
	fontWeight: theme.font.semibold,
	letterSpacing: theme.type.groupLetterSpacing,
	textTransform: "uppercase",
	color: theme.color.muted,
};

const countStyle: React.CSSProperties = {
	fontSize: theme.type.meta,
	fontWeight: theme.font.regular,
	color: theme.color.muted,
};

function taskCount(label: string, count: number): string {
	return `${label}, ${count} ${count === 1 ? "task" : "tasks"}`;
}

function FunnelIcon(): React.JSX.Element {
	return (
		<svg
			aria-hidden="true"
			width={theme.size.projectMarker}
			height={theme.size.projectMarker}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ flexShrink: 0 }}
		>
			<path d="M3 4h18l-7 8.5V20l-4-2v-5.5z" />
		</svg>
	);
}

function ProjectList({
	rows,
}: {
	rows: readonly SidebarProjectRow[];
}): React.JSX.Element {
	return (
		<ul style={listStyle}>
			{rows.map((row, index) => (
				<li
					key={row.id}
					style={
						index > 0
							? {
									borderTop: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
								}
							: {}
					}
				>
					<a
						href={routeHash({ name: "project", id: row.id })}
						data-depth={row.depth}
						aria-label={taskCount(row.name, row.count)}
						style={{
							...rowStyle,
							...(row.depth === 1
								? { paddingLeft: theme.space.sidebarRowInline * 2 }
								: {}),
						}}
					>
						<ProjectMarker color={row.color} />
						<span style={{ flex: 1, minWidth: 0 }}>{row.name}</span>
						<span style={countStyle}>{row.count}</span>
					</a>
				</li>
			))}
		</ul>
	);
}

export function BrowseView({
	snapshot,
	statusExpanded,
	onStatus,
	statusMenu,
	onNewProject,
	onEditLabel,
	filters,
}: BrowseViewProps): React.JSX.Element {
	const [archivedOpen, setArchivedOpen] = useState(false);
	const list = snapshot.projects;
	const projects = list ? projectRows(list) : [];
	const archived = list ? archivedRows(list) : [];
	const inbox = list?.counts.inbox;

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
			<div
				style={{
					display: "flex",
					flexDirection: "column",
					alignItems: "flex-start",
					gap: theme.space.sidebarRowInline,
				}}
			>
				<h2
					style={{
						margin: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontWeight: theme.font.semibold,
					}}
				>
					Browse
				</h2>
				<button
					type="button"
					aria-expanded={statusExpanded}
					onClick={() => onStatus()}
					style={{
						...rowStyle,
						border: 0,
						background: theme.color.surface,
						borderRadius: theme.radius.pill,
						padding: `0 ${theme.space.sidebarInline}px`,
						font: "inherit",
						fontSize: theme.type.meta,
						color: theme.color["ink-2"],
						cursor: "pointer",
					}}
				>
					<span
						aria-hidden="true"
						style={{
							flexShrink: 0,
							width: theme.size.serverStatusDot,
							height: theme.size.serverStatusDot,
							borderRadius: theme.radius.pill,
							backgroundColor: toneColors[statusTone(snapshot.status)],
						}}
					/>
					{statusText(snapshot.status)}
				</button>
				{statusMenu}
			</div>

			<a
				href="#/inbox"
				aria-label={inbox === undefined ? undefined : taskCount("Inbox", inbox)}
				style={{
					...rowStyle,
					border: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
					borderRadius: theme.radius.card,
				}}
			>
				<span style={{ flex: 1, minWidth: 0 }}>Inbox</span>
				{inbox === undefined ? null : <span style={countStyle}>{inbox}</span>}
			</a>

			<section aria-labelledby="browse-projects">
				<h3 id="browse-projects" style={groupHeadingStyle}>
					Projects
				</h3>
				<ProjectList rows={projects} />
				{archived.length > 0 ? (
					<>
						<button
							type="button"
							aria-expanded={archivedOpen}
							onClick={() => setArchivedOpen((open) => !open)}
							style={{
								...rowStyle,
								width: "100%",
								border: 0,
								background: "transparent",
								font: "inherit",
								fontSize: theme.type.meta,
								color: theme.color["ink-2"],
								textAlign: "start",
								cursor: "pointer",
							}}
						>
							{`Archived (${archived.length})`}
						</button>
						{archivedOpen ? <ProjectList rows={archived} /> : null}
					</>
				) : null}
				{onNewProject ? (
					<Button
						label="New project"
						variant="text"
						size="compact"
						onPress={onNewProject}
					/>
				) : null}
			</section>

			<section aria-labelledby="browse-labels">
				<h3 id="browse-labels" style={groupHeadingStyle}>
					Labels
				</h3>
				<ul
					style={{
						...listStyle,
						flexDirection: "row",
						flexWrap: "wrap",
						gap: theme.space.sidebarChipGap,
					}}
				>
					{snapshot.labels.map((label) => {
						const chip = (
							<LabelChip name={`@${label.name}`} color={label.color} on="bg" />
						);
						return (
							<li key={label.id} style={{ maxWidth: "100%" }}>
								{onEditLabel ? (
									<button
										type="button"
										onClick={() => onEditLabel(label.id)}
										style={{
											border: 0,
											background: "transparent",
											padding: 0,
											font: "inherit",
											cursor: "pointer",
										}}
									>
										{chip}
									</button>
								) : (
									chip
								)}
							</li>
						);
					})}
				</ul>
			</section>

			{filters === undefined ? null : (
				<section aria-labelledby="browse-filters">
					<h3 id="browse-filters" style={groupHeadingStyle}>
						Filters
					</h3>
					{filters === null ? null : filters.length === 0 ? (
						<p
							style={{
								...countStyle,
								margin: 0,
								padding: `0 ${theme.space.sidebarRowInline}px`,
							}}
						>
							No filters yet
						</p>
					) : (
						<ul style={listStyle}>
							{filters.map((filter) => (
								<li key={filter.id}>
									<a
										href={routeHash({ name: "filter", id: filter.id })}
										aria-label={taskCount(filter.name, filter.count)}
										style={rowStyle}
									>
										<FunnelIcon />
										<span style={{ flex: 1, minWidth: 0 }}>{filter.name}</span>
										<span style={countStyle}>{filter.count}</span>
									</a>
								</li>
							))}
						</ul>
					)}
				</section>
			)}
		</div>
	);
}
