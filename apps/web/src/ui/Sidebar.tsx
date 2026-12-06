import { type LabelColor, type ProjectColor, theme } from "@waw/design-tokens";
import { useId, useState } from "react";
import { Button } from "./Button.tsx";
import { LabelChip } from "./LabelChip.tsx";
import { ProjectMarker } from "./ProjectMarker.tsx";
import "./Sidebar.css";

// IDs are unique across all four link groups.
export type SidebarLink = {
	id: string;
	label: string;
	href: string;
	count?: number;
};

export type SidebarProjectLink = SidebarLink & {
	color: ProjectColor;
	depth?: 0 | 1;
};

export type SidebarProps = {
	views: readonly SidebarLink[];
	projects: readonly SidebarProjectLink[];
	archived?: readonly SidebarProjectLink[];
	labels: readonly (Omit<SidebarLink, "count" | "href"> & {
		href?: string;
		color: LabelColor;
	})[];
	filters?: readonly SidebarLink[] | undefined;
	filtersEmptyText?: string;
	activeId?: string;
	serverStatus: {
		label: string;
		tone: "synced" | "offline" | "neutral";
		href?: string;
		onPress?: () => void;
		expanded?: boolean;
	};
	wordmarkHeading?: boolean;
	onAdd: () => void;
	onNewProject?: () => void;
	onEditLabel?: (id: string) => void;
	onNavigate?: (id: string) => void;
};

type Navigation = {
	activeId: SidebarProps["activeId"] | undefined;
	onNavigate: SidebarProps["onNavigate"] | undefined;
};

const toneColors: Record<SidebarProps["serverStatus"]["tone"], string> = {
	synced: theme.color.success,
	offline: theme.color.warning,
	neutral: theme.color.muted,
};

// Room for the focus ring inside the scroll region, which would clip it.
const focusRoom = theme.size.focusRing + theme.space.focusOffset;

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
	minHeight: theme.size.touchTarget,
	padding: `0 ${theme.space.sidebarRowInline}px`,
	borderRadius: theme.radius.nav,
	textDecoration: "none",
	overflowWrap: "anywhere",
};

function countedName({ label, count }: SidebarLink): string | undefined {
	if (count === undefined) return undefined;
	return `${label}, ${count} ${count === 1 ? "task" : "tasks"}`;
}

function NavLink({
	link,
	activeId,
	onNavigate,
	style,
	depth,
	children,
}: Navigation & {
	link: SidebarLink;
	style?: React.CSSProperties;
	depth?: 0 | 1;
	children: React.ReactNode;
}): React.JSX.Element {
	const current = link.id === activeId;
	return (
		<a
			className="waw-sidebar-link"
			href={link.href}
			data-depth={depth}
			aria-current={current ? "page" : undefined}
			aria-label={countedName(link)}
			onClick={(event) => {
				// A secondary or modified click stays the browser's, e.g. a new tab.
				const modified =
					event.button !== 0 ||
					event.metaKey ||
					event.ctrlKey ||
					event.shiftKey ||
					event.altKey;
				if (!onNavigate || modified) return;
				event.preventDefault();
				onNavigate(link.id);
			}}
			style={
				{
					...rowStyle,
					"--waw-bg": current ? theme.color.bg : "transparent",
					color: theme.color.ink,
					fontSize: theme.type.bodyMin,
					fontWeight: current ? theme.font.semibold : theme.font.medium,
					...style,
				} as React.CSSProperties
			}
		>
			{children}
		</a>
	);
}

function RowContent({ link }: { link: SidebarLink }): React.JSX.Element {
	return (
		<>
			<span style={{ flex: 1, minWidth: 0 }}>{link.label}</span>
			{link.count === undefined ? null : (
				<span
					style={{
						fontSize: theme.type.meta,
						fontWeight: theme.font.regular,
						color: theme.color.muted,
					}}
				>
					{link.count}
				</span>
			)}
		</>
	);
}

function Group({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}): React.JSX.Element {
	const headingId = useId();
	return (
		<section aria-labelledby={headingId}>
			<h2
				id={headingId}
				style={{
					margin: 0,
					padding: `0 ${theme.space.sidebarRowInline}px ${theme.space.fieldGap}px`,
					fontFamily: `${theme.font.body}, system-ui, sans-serif`,
					fontSize: theme.type.group,
					fontWeight: theme.font.semibold,
					letterSpacing: theme.type.groupLetterSpacing,
					textTransform: "uppercase",
					color: theme.color.muted,
				}}
			>
				{title}
			</h2>
			{children}
		</section>
	);
}

function Wordmark({ heading }: { heading: boolean }): React.JSX.Element {
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: theme.space.sidebarRowInline,
				padding: `0 ${theme.space.sidebarChipGap}px`,
			}}
		>
			<span
				aria-hidden="true"
				style={{
					display: "flex",
					flexShrink: 0,
					alignItems: "center",
					justifyContent: "center",
					width: theme.size.sidebarWordmarkMark,
					height: theme.size.sidebarWordmarkMark,
					borderRadius: theme.radius.sidebarWordmarkMark,
					background: theme.color.accent,
					color: theme.color.bg,
				}}
			>
				<svg
					aria-hidden="true"
					width={theme.size.sidebarWordmarkIcon}
					height={theme.size.sidebarWordmarkIcon}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.6"
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<path d="M20 6L9 17l-5-5" />
				</svg>
			</span>
			{heading ? (
				<h1
					style={{
						margin: 0,
						fontSize: theme.type.sidebarWordmark,
						fontWeight: theme.font.semibold,
					}}
				>
					WAW Tasks
				</h1>
			) : (
				<span
					style={{
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.sidebarWordmark,
						fontWeight: theme.font.semibold,
					}}
				>
					WAW Tasks
				</span>
			)}
		</div>
	);
}

function ServerStatus({
	label,
	tone,
	href,
	onPress,
	expanded,
}: SidebarProps["serverStatus"]): React.JSX.Element {
	const style: React.CSSProperties = {
		...rowStyle,
		flexShrink: 0,
		gap: theme.space.chipInline,
		color: theme.color["ink-2"],
		fontSize: theme.type.meta,
		fontWeight: theme.font.medium,
	};
	const content = (
		<>
			<span
				aria-hidden="true"
				style={{
					flexShrink: 0,
					width: theme.size.serverStatusDot,
					height: theme.size.serverStatusDot,
					borderRadius: theme.radius.pill,
					backgroundColor: toneColors[tone],
				}}
			/>
			<span
				style={{
					minWidth: 0,
					whiteSpace: "nowrap",
					overflow: "hidden",
					textOverflow: "ellipsis",
				}}
			>
				{label}
			</span>
		</>
	);
	if (onPress) {
		return (
			<button
				type="button"
				className="waw-sidebar-link"
				aria-expanded={expanded ?? false}
				onClick={() => onPress()}
				style={{
					...style,
					width: "100%",
					border: 0,
					background: "transparent",
					fontFamily: "inherit",
					fontSize: theme.type.meta,
					fontWeight: theme.font.medium,
					textAlign: "start",
					cursor: "pointer",
				}}
			>
				{content}
			</button>
		);
	}
	if (href === undefined) {
		return <div style={style}>{content}</div>;
	}
	return (
		<a className="waw-sidebar-link" href={href} style={style}>
			{content}
		</a>
	);
}

export function Sidebar({
	views,
	projects,
	archived,
	labels,
	filters,
	filtersEmptyText,
	activeId,
	serverStatus,
	wordmarkHeading,
	onAdd,
	onNewProject,
	onEditLabel,
	onNavigate,
}: SidebarProps): React.JSX.Element {
	const [archivedOpen, setArchivedOpen] = useState(false);
	const navigation: Navigation = { activeId, onNavigate };
	const projectRows = (links: readonly SidebarProjectLink[]) => (
		<ul style={listStyle}>
			{links.map((project) => {
				const depth = project.depth ?? 0;
				return (
					<li key={project.id}>
						<NavLink
							{...navigation}
							link={project}
							depth={depth}
							style={{
								gap: theme.space.sidebarRowInline,
								...(depth === 1
									? {
											paddingLeft: theme.space.sidebarRowInline * 2,
										}
									: {}),
							}}
						>
							<ProjectMarker color={project.color} />
							<RowContent link={project} />
						</NavLink>
					</li>
				);
			})}
		</ul>
	);
	const rows = (links: readonly SidebarLink[]) => (
		<ul style={listStyle}>
			{links.map((link) => (
				<li key={link.id}>
					<NavLink {...navigation} link={link}>
						<RowContent link={link} />
					</NavLink>
				</li>
			))}
		</ul>
	);

	return (
		<div
			style={
				{
					"--waw-bg-hover": theme.color.divider,
					"--waw-press": theme.color.muted,
					"--waw-border": `${theme.size.controlBorder}px`,
					"--waw-focus": theme.color["accent-text"],
					"--waw-focus-width": `${theme.size.focusRing}px`,
					"--waw-focus-offset": `${theme.space.focusOffset}px`,
					boxSizing: "border-box",
					display: "flex",
					flexDirection: "column",
					flexShrink: 0,
					gap: theme.space.sidebarGroupGap,
					width: theme.size.sidebar,
					height: "100%",
					// For windows too short even for the parts around the lists.
					overflowY: "auto",
					padding: `${theme.space.sidebarBlock}px ${theme.space.sidebarInline}px`,
					background: theme.color.surface,
					color: theme.color.ink,
					fontFamily: `${theme.font.body}, system-ui, sans-serif`,
				} as React.CSSProperties
			}
		>
			<Wordmark heading={wordmarkHeading ?? false} />
			<div style={{ flexShrink: 0 }}>
				<Button
					label="Add task"
					variant="primary"
					size="compact"
					fullWidth
					onPress={onAdd}
				/>
			</div>
			{/* The lists scroll, so that the server status stays in view. */}
			<nav
				aria-label="Sidebar"
				style={{
					display: "flex",
					flexDirection: "column",
					flex: "1 1 0",
					gap: theme.space.sidebarGroupGap,
					minHeight: theme.size.touchTarget * 3,
					overflowY: "auto",
					margin: -focusRoom,
					padding: focusRoom,
				}}
			>
				<Group title="Views">{rows(views)}</Group>
				<Group title="Projects">
					{projectRows(projects)}
					{archived?.length ? (
						<>
							<button
								type="button"
								className="waw-sidebar-link"
								aria-expanded={archivedOpen}
								onClick={() => setArchivedOpen((open) => !open)}
								style={{
									...rowStyle,
									width: "100%",
									border: 0,
									background: "transparent",
									font: "inherit",
									fontSize: theme.type.meta,
									fontWeight: theme.font.medium,
									color: theme.color["ink-2"],
									textAlign: "start",
									cursor: "pointer",
								}}
							>
								{`Archived (${archived.length})`}
							</button>
							{archivedOpen ? projectRows(archived) : null}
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
				</Group>
				<Group title="Labels">
					<ul
						style={{
							...listStyle,
							flexDirection: "row",
							flexWrap: "wrap",
							gap: theme.space.sidebarChipGap,
						}}
					>
						{labels.map((label) => {
							const chip = (
								<LabelChip
									name={label.label}
									color={label.color}
									on="surface"
								/>
							);
							const chipStyle: React.CSSProperties = {
								justifyContent: "center",
								minWidth: theme.size.touchTarget,
								padding: `0 ${theme.space.sidebarChipGap}px`,
							};
							let body = chip;
							if (label.href !== undefined) {
								body = (
									<NavLink
										{...navigation}
										link={{ ...label, href: label.href }}
										style={chipStyle}
									>
										{chip}
									</NavLink>
								);
							} else if (onEditLabel) {
								body = (
									<button
										type="button"
										className="waw-sidebar-link"
										onClick={() => onEditLabel(label.id)}
										style={{
											...rowStyle,
											...chipStyle,
											border: 0,
											background: "transparent",
											font: "inherit",
											cursor: "pointer",
										}}
									>
										{chip}
									</button>
								);
							}
							return (
								<li key={label.id} style={{ maxWidth: "100%" }}>
									{body}
								</li>
							);
						})}
					</ul>
				</Group>
				{filters === undefined ? null : (
					<Group title="Filters">
						{rows(filters)}
						{filters.length === 0 && filtersEmptyText ? (
							<p
								style={{
									margin: 0,
									padding: `0 ${theme.space.sidebarRowInline}px`,
									fontSize: theme.type.meta,
									fontWeight: theme.font.regular,
									color: theme.color.muted,
								}}
							>
								{filtersEmptyText}
							</p>
						) : null}
					</Group>
				)}
			</nav>
			<ServerStatus {...serverStatus} />
		</div>
	);
}
