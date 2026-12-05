import type {
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import { archivedRows, projectRows } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { InboxView } from "../projects/InboxView.tsx";
import { ProjectView } from "../projects/ProjectView.tsx";
import type { QuickAddRequests } from "../quick-add/useQuickAdd.ts";
import { TodayScreen } from "../today/TodayScreen.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Sidebar, type SidebarProjectLink } from "../ui/Sidebar.tsx";
import { TabBar } from "../ui/TabBar.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { BrowseView } from "./BrowseView.tsx";
import { type Route, routeHash } from "./route.ts";
import { ServerStatusMenu } from "./ServerStatusMenu.tsx";
import { statusText, statusTone, useNav } from "./useNav.ts";
import { useRoute } from "./useRoute.ts";

export type AppShellProps = {
	tasks: TasksBridge;
	detail: { bridge: TaskDetailBridge; today(): string } | null;
	projects: ProjectsBridge;
	host: string;
	today(): string;
	hasCapability(name: string): boolean;
	quickAdd: {
		requests: QuickAddRequests;
		open(): void;
		shortcutHint?: boolean;
	} | null;
	pairing: PairingBridge | null;
	onUnauthorized(): Promise<void>;
	onSignOut(): void;
	signOutPending: boolean;
	signOutError?: string;
	limited: boolean;
	onCheckAgain(): void;
	onNewProject?: () => void;
	onEditLabel?: (id: string) => void;
	/** Gallery only; never writes the hash. */
	route?: Route;
	/** Gallery only; the Inbox opens Move on this task. */
	initialMoveTaskId?: string;
	initialStatusMenuOpen?: boolean;
};

const hiddenHeading: React.CSSProperties = {
	position: "absolute",
	width: 1,
	height: 1,
	margin: 0,
	padding: 0,
	overflow: "hidden",
	clip: "rect(0 0 0 0)",
	clipPath: "inset(50%)",
	whiteSpace: "nowrap",
};

function linkRows(rows: ReturnType<typeof projectRows>): SidebarProjectLink[] {
	return rows.map((row) => ({
		id: row.id,
		label: row.name,
		href: routeHash({ name: "project", id: row.id }),
		count: row.count,
		color: row.color,
		depth: row.depth,
	}));
}

export function AppShell(p: AppShellProps): React.JSX.Element {
	const narrow = useViewportBelow(theme.size.sidebarFrom);
	const { route, navigate } = useRoute(p.route);
	const nav = useNav({
		projects: p.projects,
		tasks: p.tasks,
		detail: p.detail,
		host: p.host,
		today: p.today,
		onUnauthorized: () => void p.onUnauthorized(),
	});
	const [statusOpen, setStatusOpen] = useState(
		p.initialStatusMenuOpen ?? false,
	);
	const { snapshot } = nav;
	const list = snapshot.projects;
	const shown =
		route.name === "browse" ? (narrow ? "browse" : "today") : route.name;

	// Browse, Inbox and Project have no quick-add host: a request there goes to Today, which opens it.
	const [openPending, setOpenPending] = useState(false);
	const quickAddRequests = p.quickAdd?.requests;
	const openQuickAdd = useRef(p.quickAdd?.open);
	openQuickAdd.current = p.quickAdd?.open;
	const forwarding =
		shown !== "today" &&
		quickAddRequests !== undefined &&
		p.route === undefined;
	useEffect(() => {
		if (!forwarding || quickAddRequests === undefined) return;
		return quickAddRequests.subscribe(() => {
			setOpenPending(true);
			navigate({ name: "today" });
		});
	}, [forwarding, quickAddRequests, navigate]);
	useEffect(() => {
		if (shown !== "today" || !openPending) return;
		setOpenPending(false);
		openQuickAdd.current?.();
	}, [shown, openPending]);

	const today = (
		<TodayScreen
			tasks={nav.tasks}
			onUnauthorized={p.onUnauthorized}
			{...(p.quickAdd
				? {
						quickAdd: {
							hasCapability: p.hasCapability,
							requests: p.quickAdd.requests,
							...(p.quickAdd.shortcutHint ? { shortcutHint: true } : {}),
						},
					}
				: {})}
			{...(nav.detail ? { detail: nav.detail } : {})}
			move={{
				list: () => snapshot.projects,
				sections: p.projects,
				onMove: async (id, choice) => {
					try {
						return await p.projects.move(
							id,
							{ projectId: choice.projectId, sectionId: choice.sectionId },
							p.today(),
						);
					} finally {
						void nav.refresh();
					}
				},
			}}
		/>
	);

	const viewProps = {
		projects: p.projects,
		tasks: nav.tasks,
		detail: nav.detail,
		list,
		today: p.today,
		onChanged: () => void nav.refresh(),
		onUnauthorized: p.onUnauthorized,
		...(narrow ? { onBack: () => navigate({ name: "browse" }) } : {}),
	};
	const content =
		shown === "inbox" ? (
			<InboxView
				{...viewProps}
				{...(p.initialMoveTaskId
					? { initialMoveTaskId: p.initialMoveTaskId }
					: {})}
			/>
		) : shown === "project" && route.name === "project" ? (
			<ProjectView key={route.id} id={route.id} {...viewProps} />
		) : (
			today
		);

	const menu = (
		<ServerStatusMenu
			open={statusOpen}
			onClose={() => setStatusOpen(false)}
			pairing={p.pairing}
			onSignOut={p.onSignOut}
			signOutPending={p.signOutPending}
		/>
	);

	const banners = (
		<>
			{p.signOutError ? (
				<p
					role="alert"
					style={{
						margin: 0,
						fontSize: theme.type.bodyMin,
						color: theme.color["accent-text"],
					}}
				>
					{p.signOutError}
				</p>
			) : null}
			{p.limited ? (
				<Banner
					tone="update"
					title="Your server needs an update"
					message="Newer features stay off until the server is updated."
					action={{ label: "Check again", onPress: p.onCheckAgain }}
				/>
			) : null}
		</>
	);

	if (narrow) {
		return (
			<main
				style={{
					boxSizing: "border-box",
					display: "flex",
					flexDirection: "column",
					height: "100dvh",
					background: theme.color.bg,
					color: theme.color.ink,
					fontFamily: `${theme.font.body}, system-ui, sans-serif`,
				}}
			>
				<h1 style={hiddenHeading}>WAW Tasks</h1>
				<div
					style={{
						flex: 1,
						minHeight: 0,
						overflowY: "auto",
						padding: `${theme.space.mainBlock}px ${theme.space.sheetPadding}px`,
					}}
				>
					{banners}
					{shown === "browse" ? (
						<BrowseView
							snapshot={snapshot}
							statusExpanded={statusOpen}
							onStatus={() => setStatusOpen((open) => !open)}
							statusMenu={menu}
							{...(p.onNewProject ? { onNewProject: p.onNewProject } : {})}
							{...(p.onEditLabel ? { onEditLabel: p.onEditLabel } : {})}
						/>
					) : (
						content
					)}
				</div>
				<TabBar
					tabs={["today", "browse"]}
					activeTab={shown === "today" ? "today" : "browse"}
					onTabChange={(tab) =>
						navigate(tab === "browse" ? { name: "browse" } : { name: "today" })
					}
					{...(shown === "today" && p.quickAdd
						? { onAdd: p.quickAdd.open }
						: {})}
				/>
			</main>
		);
	}

	return (
		<main
			style={{
				boxSizing: "border-box",
				display: "flex",
				height: "100dvh",
				background: theme.color.bg,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			<div
				style={{
					position: "relative",
					display: "flex",
					flexShrink: 0,
					height: "100%",
				}}
			>
				<Sidebar
					wordmarkHeading
					views={[
						{
							id: "inbox",
							label: "Inbox",
							href: routeHash({ name: "inbox" }),
							...(list ? { count: list.counts.inbox } : {}),
						},
						{
							id: "today",
							label: "Today",
							href: routeHash({ name: "today" }),
							...(list ? { count: list.counts.today } : {}),
						},
					]}
					projects={list ? linkRows(projectRows(list)) : []}
					archived={list ? linkRows(archivedRows(list)) : []}
					labels={snapshot.labels.map((label) => ({
						id: label.id,
						label: `@${label.name}`,
						color: label.color,
					}))}
					activeId={
						route.name === "inbox"
							? "inbox"
							: route.name === "project"
								? route.id
								: "today"
					}
					serverStatus={{
						label: statusText(snapshot.status),
						tone: statusTone(snapshot.status),
						onPress: () => setStatusOpen((open) => !open),
						expanded: statusOpen,
					}}
					onAdd={p.quickAdd ? p.quickAdd.open : () => {}}
					{...(p.onNewProject ? { onNewProject: p.onNewProject } : {})}
					{...(p.onEditLabel ? { onEditLabel: p.onEditLabel } : {})}
				/>
				<div
					style={{
						position: "absolute",
						left: theme.space.sidebarInline,
						bottom: theme.size.touchTarget + theme.space.sidebarBlock,
						zIndex: 1,
					}}
				>
					{menu}
				</div>
			</div>
			<div
				style={{
					flex: 1,
					minWidth: 0,
					display: "flex",
					flexDirection: "column",
					gap: theme.space.dialogPadding,
					overflowY: "auto",
					padding: `${theme.space.mainBlock}px ${theme.space.sheetPadding}px`,
				}}
			>
				{banners}
				{content}
			</div>
		</main>
	);
}
