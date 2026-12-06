import type {
	FiltersBridge,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import {
	archivedRows,
	type ChipKind,
	createSearchStore,
	type FilterView as FilterData,
	type LabelCountView,
	type ProjectView as ProjectData,
	type ProjectListView,
	projectRows,
	type SearchDraft,
	type SearchSnapshot,
	type SearchStore,
	type TodayClock,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilterEditor } from "../filters/FilterEditor.tsx";
import { FilterScreen } from "../filters/FilterScreen.tsx";
import { EditLabelPanel } from "../labels/EditLabelPanel.tsx";
import { EditProjectPanel } from "../projects/EditProjectPanel.tsx";
import { InboxView } from "../projects/InboxView.tsx";
import { ProjectView } from "../projects/ProjectView.tsx";
import type {
	QuickAddProjects,
	QuickAddRequests,
} from "../quick-add/useQuickAdd.ts";
import { SearchScreen } from "../search/SearchScreen.tsx";
import {
	DETAIL_BESIDE_FROM,
	DetailOverlay,
} from "../task-detail/TaskDetailHost.tsx";
import { QuickAddHost, TodayScreen } from "../today/TodayScreen.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Sidebar, type SidebarProjectLink } from "../ui/Sidebar.tsx";
import { TabBar } from "../ui/TabBar.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { UpcomingScreen } from "../upcoming/UpcomingScreen.tsx";
import { BrowseView } from "./BrowseView.tsx";
import { type Route, routeHash } from "./route.ts";
import { ServerStatusMenu } from "./ServerStatusMenu.tsx";
import { statusText, statusTone, useNav } from "./useNav.ts";
import { useRoute } from "./useRoute.ts";

export type ShellPanel =
	| { kind: "new-project" }
	| { kind: "edit-project"; id: string; confirmDelete?: boolean }
	| { kind: "edit-label"; id: string }
	| { kind: "new-filter"; draft: SearchDraft }
	| { kind: "edit-filter"; id: string };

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
	/** Without it, or without the `upcoming` capability, the shell is the one of M8. */
	upcoming?: UpcomingBridge | null;
	/** Without it, or without the `filters` capability, there is no Search and no Filters group. */
	filters?: FiltersBridge | null;
	onUnauthorized(): Promise<void>;
	onSignOut(): void;
	signOutPending: boolean;
	signOutError?: string;
	limited: boolean;
	onCheckAgain(): void;
	/** Gallery only; never writes the hash. */
	route?: Route;
	/** Gallery only; opens this panel at the first render. */
	initialPanel?: ShellPanel;
	/** Gallery only; what `initialPanel` reads before the first load of the lists. */
	panelSeed?: { list: ProjectListView; labels: LabelCountView[] };
	/** Gallery only; the Inbox opens Move on this task. */
	initialMoveTaskId?: string;
	initialStatusMenuOpen?: boolean;
	/** Gallery only; seeds the search draft and may open a chip picker. */
	initialSearch?: {
		draft: SearchDraft;
		picker?: ChipKind;
		/** With it the gallery shows this state at the first render, without a request. */
		snapshot?: SearchSnapshot;
	};
};

/** A store that only shows one snapshot: the gallery's. */
function fixedSearchStore(snapshot: SearchSnapshot): SearchStore {
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		setText: () => {},
		setCondition: () => {},
		setDraft: () => {},
		refresh: async () => {},
		toggle: async () => {},
		onResume: () => {},
		dispose: () => {},
	};
}

const browserClock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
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
	const filtersBridge =
		p.filters != null && p.hasCapability("filters") ? p.filters : null;
	const nav = useNav({
		projects: p.projects,
		tasks: p.tasks,
		detail: p.detail,
		filters: filtersBridge,
		host: p.host,
		today: p.today,
		onUnauthorized: () => void p.onUnauthorized(),
	});
	const [statusOpen, setStatusOpen] = useState(
		p.initialStatusMenuOpen ?? false,
	);
	const [panel, setPanel] = useState<ShellPanel | null>(p.initialPanel ?? null);
	// The project or label the open panel started with: kept while the panel is open, even when a
	// refreshed list no longer has it, so a failed delete keeps its confirm.
	const panelTarget = useRef<{
		key: string;
		value: ProjectData | LabelCountView;
	} | null>(null);
	const changePanel = (next: ShellPanel | null) => {
		panelTarget.current = null;
		setPanel(next);
	};
	const [projectVersion, setProjectVersion] = useState(0);
	const [inboxVersion, setInboxVersion] = useState(0);
	const beside = !useViewportBelow(DETAIL_BESIDE_FROM);
	const { snapshot } = nav;
	const list = snapshot.projects;
	const [upcomingVersion, setUpcomingVersion] = useState(0);
	const upcomingBridge =
		p.upcoming != null && p.hasCapability("upcoming") ? p.upcoming : null;
	let shown: Route["name"] = route.name;
	if (route.name === "browse") shown = narrow ? "browse" : "today";
	else if (route.name === "upcoming" && upcomingBridge === null)
		shown = "today";
	else if (route.name === "search" && filtersBridge === null) shown = "today";
	else if (route.name === "filter" && filtersBridge === null) shown = "today";

	// The search store lives here, so the text and the chips survive a change of route. It is made
	// at the first render (no request until a draft is set) and disposed by the effect's cleanup;
	// StrictMode runs the effect twice and dispose() is permanent, so a disposed store is replaced.
	// A Retry after a 401 makes a new one with the draft it had.
	const latestTasks = useRef(nav.tasks);
	latestTasks.current = nav.tasks;
	const latestUnauthorized = useRef(p.onUnauthorized);
	latestUnauthorized.current = p.onUnauthorized;
	const latestToday = useRef(p.today);
	latestToday.current = p.today;
	const latestFilters = useRef(filtersBridge);
	latestFilters.current = filtersBridge;
	const makeSearchStore = useCallback(
		(): SearchStore =>
			createSearchStore(
				{
					search: async (query) =>
						latestFilters.current
							? latestFilters.current.search(query)
							: { ok: false, error: "unreachable" },
					setCompleted: (id, completed, date) =>
						latestTasks.current.setCompleted(id, completed, date),
				},
				browserClock,
				{ onUnauthorized: () => void latestUnauthorized.current() },
			),
		[],
	);
	const seedDraft = useRef(p.initialSearch?.draft);
	const [searchStore, setSearchStore] = useState<SearchStore | null>(() =>
		p.initialSearch?.snapshot
			? fixedSearchStore(p.initialSearch.snapshot)
			: filtersBridge
				? makeSearchStore()
				: null,
	);
	const disposedStores = useRef(new WeakSet<SearchStore>());
	const seeded = useRef(false);
	const hasFilters = filtersBridge !== null;
	const fixedSearch = p.initialSearch?.snapshot !== undefined;
	useEffect(() => {
		if (fixedSearch) return;
		if (!hasFilters) {
			if (searchStore !== null) setSearchStore(null);
			return;
		}
		if (searchStore === null || disposedStores.current.has(searchStore)) {
			setSearchStore(makeSearchStore());
			return;
		}
		if (!seeded.current) {
			seeded.current = true;
			if (seedDraft.current) searchStore.setDraft(seedDraft.current);
		}
		return () => {
			disposedStores.current.add(searchStore);
			searchStore.dispose();
		};
	}, [searchStore, hasFilters, fixedSearch, makeSearchStore]);
	// A sidebar link is followed at once: the hash event of the browser comes a task later.
	const [, setNavigated] = useState(0);
	const onSidebarNavigate = (id: string) => {
		const named: Record<string, Route> = {
			inbox: { name: "inbox" },
			today: { name: "today" },
			upcoming: { name: "upcoming" },
			search: { name: "search" },
		};
		const target: Route =
			named[id] ??
			((snapshot.filters ?? []).some((filter) => filter.id === id)
				? { name: "filter", id }
				: { name: "project", id });
		navigate(target);
		setNavigated((count) => count + 1);
	};
	const resetSearch = (draft: SearchDraft) => {
		const next = makeSearchStore();
		next.setDraft(draft);
		setSearchStore(next);
	};
	// Today's header field and "Show tasks" open Search on a draft they set.
	const openSearchWith = (draft: SearchDraft) => {
		searchStore?.setDraft(draft);
		navigate({ name: "search" });
		setNavigated((count) => count + 1);
	};
	// The signal is bumped once Search is shown: a view that mounts with the bumped value would
	// take it as its first value and not focus.
	const [focusSignal, setFocusSignal] = useState(0);
	const [focusPending, setFocusPending] = useState(false);
	useEffect(() => {
		if (!focusPending || shown !== "search") return;
		setFocusPending(false);
		setFocusSignal((count) => count + 1);
	}, [focusPending, shown]);
	// The filter views and the editor read the date from the shell, as the other screens do.
	const filterClock = useMemo<TodayClock>(
		() => ({
			...browserClock,
			now: () => {
				const real = new Date();
				const wanted = latestToday.current();
				const here = real.toLocaleDateString("en-CA", {
					timeZone: browserClock.timeZone(),
				});
				return here === wanted ? real : new Date(`${wanted}T12:00:00`);
			},
		}),
		[],
	);
	const [filterVersion, setFilterVersion] = useState(0);
	// The filter the pencil passed: what Edit filter starts from, until the nav list has it.
	const editedFilter = useRef<FilterData | null>(null);
	const filterUnauthorized = useCallback(
		() => latestUnauthorized.current(),
		[],
	);

	const slashPanelOpen = panel !== null;
	const slashOnToday = shown === "today" && !narrow;
	useEffect(() => {
		if (!hasFilters) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "/") return;
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			if (slashPanelOpen) return;
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest(
					'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
				)
			)
				return;
			if (document.querySelector('dialog[open], [role="dialog"]')) return;
			event.preventDefault();
			if (slashOnToday) {
				const field = document.querySelector<HTMLInputElement>(
					'main input[aria-label="Search tasks"]',
				);
				if (field) {
					field.focus();
					return;
				}
			}
			navigate({ name: "search" });
			setNavigated((count) => count + 1);
			setFocusPending(true);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [hasFilters, slashPanelOpen, slashOnToday, navigate]);

	// Quick add targets the live, non-archived projects of the list and the project of the open route;
	// both are read when saving, through refs.
	const listRef = useRef(list);
	listRef.current = list;
	const routeRef = useRef(route);
	routeRef.current = route;
	const quickAddProjects = useMemo<QuickAddProjects>(
		() => ({
			choices: () => {
				const current = listRef.current;
				return current === null
					? []
					: projectRows(current).map((row) => ({
							id: row.id,
							name: row.name,
							color: row.color,
						}));
			},
			defaultProjectId: () => {
				const at = routeRef.current;
				if (at.name !== "project") return null;
				const current = listRef.current;
				if (current === null) return at.id;
				return projectRows(current).some((row) => row.id === at.id)
					? at.id
					: null;
			},
		}),
		[],
	);
	const todayProjects: QuickAddProjects = useMemo(
		() => ({ choices: quickAddProjects.choices, defaultProjectId: () => null }),
		[quickAddProjects],
	);

	// The day quick add gives a task without a date: set just before open(), which reads it at once.
	const defaultDay = useRef<string | null>(null);
	const pressedDay = useRef<string | null>(null);
	const openOnDay = (date: string | null) => {
		defaultDay.current = date;
		p.quickAdd?.open();
		defaultDay.current = null;
	};
	const openOnPressedDay = () =>
		openOnDay(shown === "upcoming" ? pressedDay.current : null);

	// Narrow Browse has no quick-add host: a request there goes to Today, which opens it.
	const [openPending, setOpenPending] = useState(false);
	const quickAddRequests = p.quickAdd?.requests;
	const openQuickAdd = useRef(p.quickAdd?.open);
	openQuickAdd.current = p.quickAdd?.open;
	const forwarding =
		shown === "browse" &&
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
			projectMarkers
			{...(upcomingBridge
				? { onPlanWeek: () => navigate({ name: "upcoming" }) }
				: {})}
			{...(filtersBridge && !narrow
				? {
						onSearch: (text: string) =>
							openSearchWith({ text, conditions: {} }),
					}
				: {})}
			{...(p.quickAdd
				? {
						quickAdd: {
							hasCapability: p.hasCapability,
							requests: p.quickAdd.requests,
							...(p.quickAdd.shortcutHint ? { shortcutHint: true } : {}),
							projects: todayProjects,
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
	// The host sits beside the view, not in it: the view re-reads by remounting after an add.
	const host = (onAdded: () => void) =>
		p.quickAdd ? (
			<QuickAddHost
				tasks={nav.tasks}
				hasCapability={p.hasCapability}
				requests={p.quickAdd.requests}
				{...(p.quickAdd.shortcutHint ? { shortcutHint: true } : {})}
				{...(nav.detail ? { detail: nav.detail.bridge } : {})}
				projects={quickAddProjects}
				defaultDueDate={() => defaultDay.current}
				onAdded={() => {
					void nav.refresh();
					onAdded();
				}}
				onUnauthorized={p.onUnauthorized}
			/>
		) : null;
	const content =
		shown === "upcoming" && upcomingBridge !== null ? (
			<>
				{host(() => setUpcomingVersion((version) => version + 1))}
				<UpcomingScreen
					refreshSignal={upcomingVersion}
					upcoming={upcomingBridge}
					tasks={nav.tasks}
					narrow={narrow}
					onUnauthorized={p.onUnauthorized}
					{...(p.quickAdd ? { onAddToDay: openOnDay } : {})}
					onPressedDay={(date) => {
						pressedDay.current = date;
					}}
					{...(nav.detail ? { detail: nav.detail } : {})}
				/>
			</>
		) : shown === "search" && filtersBridge !== null ? (
			<>
				{host(() => void searchStore?.refresh())}
				{narrow ? null : <h2 style={hiddenHeading}>Search</h2>}
				{searchStore ? (
					<SearchScreen
						store={searchStore}
						narrow={narrow}
						list={list ?? p.panelSeed?.list ?? null}
						labels={
							snapshot.labels.length > 0
								? snapshot.labels
								: (p.panelSeed?.labels ?? [])
						}
						today={p.today}
						onUnauthorized={p.onUnauthorized}
						onReset={resetSearch}
						focusSignal={focusSignal}
						onSaveAsFilter={() =>
							changePanel({
								kind: "new-filter",
								draft: searchStore.getSnapshot().draft,
							})
						}
						{...(p.initialSearch?.picker
							? { initialPicker: p.initialSearch.picker }
							: {})}
						{...(nav.detail ? { detail: nav.detail } : {})}
					/>
				) : null}
			</>
		) : shown === "filter" &&
			filtersBridge !== null &&
			route.name === "filter" ? (
			<>
				{host(() => setFilterVersion((version) => version + 1))}
				<FilterScreen
					key={`${route.id}:${filterVersion}`}
					id={route.id}
					filters={filtersBridge}
					tasks={nav.tasks}
					narrow={narrow}
					today={p.today}
					clock={filterClock}
					onUnauthorized={filterUnauthorized}
					onChanged={() => void nav.refresh()}
					onEdit={(filter) => {
						editedFilter.current = filter;
						changePanel({ kind: "edit-filter", id: filter.id });
					}}
					{...(narrow ? { onBack: () => navigate({ name: "browse" }) } : {})}
					{...(nav.detail ? { detail: nav.detail } : {})}
				/>
			</>
		) : shown === "inbox" ? (
			<>
				{host(() => setInboxVersion((version) => version + 1))}
				<InboxView
					key={`inbox:${inboxVersion}`}
					{...viewProps}
					{...(p.initialMoveTaskId
						? { initialMoveTaskId: p.initialMoveTaskId }
						: {})}
				/>
			</>
		) : shown === "project" && route.name === "project" ? (
			<>
				{host(() => setProjectVersion((version) => version + 1))}
				<ProjectView
					key={`${route.id}:${projectVersion}`}
					id={route.id}
					{...viewProps}
					onEdit={(id) => changePanel({ kind: "edit-project", id })}
				/>
			</>
		) : (
			today
		);

	const closePanel = () => changePanel(null);
	const onNewProject = () => changePanel({ kind: "new-project" });
	const onEditLabel = nav.detail
		? (id: string) => changePanel({ kind: "edit-label", id })
		: undefined;

	function panelNode(layout: "panel" | "full"): React.JSX.Element | null {
		const panelList = list ?? p.panelSeed?.list ?? null;
		if (panel === null) return null;
		const common = {
			layout,
			onChanged: () => void nav.refresh(),
			onClose: closePanel,
			onUnauthorized: () => void p.onUnauthorized(),
		};
		if (panel.kind === "edit-label") {
			if (panelList === null) return null;
			const labelList =
				snapshot.labels.length > 0
					? snapshot.labels
					: (p.panelSeed?.labels ?? []);
			const key = `label:${panel.id}`;
			if (panelTarget.current?.key !== key) {
				const found = labelList.find((item) => item.id === panel.id);
				panelTarget.current = found ? { key, value: found } : null;
			}
			const label = panelTarget.current?.value as LabelCountView | undefined;
			if (!label || !nav.detail) return null;
			return (
				<EditLabelPanel
					key={`label:${panel.id}`}
					{...common}
					label={label}
					labels={nav.detail.bridge.labels}
					projects={p.projects}
					onSaved={closePanel}
					onDeleted={closePanel}
					{...(filtersBridge
						? {
								onShowTasks: () => {
									changePanel(null);
									openSearchWith({
										text: "",
										conditions: { label: label.id },
									});
								},
							}
						: {})}
				/>
			);
		}
		if (panel.kind === "new-filter" || panel.kind === "edit-filter") {
			if (filtersBridge === null) return null;
			const filterProps = {
				layout,
				filters: filtersBridge,
				list: panelList,
				labels:
					snapshot.labels.length > 0
						? snapshot.labels
						: (p.panelSeed?.labels ?? []),
				hasMcp: p.hasCapability("mcp"),
				clock: filterClock,
				onClose: closePanel,
				onUnauthorized: () => void p.onUnauthorized(),
			};
			if (panel.kind === "new-filter") {
				return (
					<FilterEditor
						key="new-filter"
						{...filterProps}
						mode={{ kind: "new", draft: panel.draft }}
						onSaved={(saved) => {
							changePanel(null);
							navigate({ name: "filter", id: saved.id });
							setNavigated((count) => count + 1);
							void nav.refresh();
						}}
					/>
				);
			}
			const editId = panel.id;
			const known =
				editedFilter.current?.id === editId ? editedFilter.current : null;
			const summary = (snapshot.filters ?? []).find(
				(item) => item.id === editId,
			);
			const filter: FilterData | null = known ?? summary ?? null;
			if (filter === null) return null;
			return (
				<FilterEditor
					key={`filter:${editId}`}
					{...filterProps}
					mode={{ kind: "edit", filter }}
					onSaved={() => {
						changePanel(null);
						setFilterVersion((version) => version + 1);
						void nav.refresh();
					}}
				/>
			);
		}
		if (panelList === null) return null;
		const onSaved = () => {
			changePanel(null);
			setProjectVersion((version) => version + 1);
		};
		if (panel.kind === "new-project") {
			return (
				<EditProjectPanel
					key="new-project"
					{...common}
					mode={{ kind: "new" }}
					list={panelList}
					projects={p.projects}
					onSaved={onSaved}
					onDeleted={closePanel}
				/>
			);
		}
		const key = `project:${panel.id}`;
		if (panelTarget.current?.key !== key) {
			const found = panelList.projects.find((item) => item.id === panel.id);
			panelTarget.current = found ? { key, value: found } : null;
		}
		const project = panelTarget.current?.value as ProjectData | undefined;
		if (!project) return null;
		return (
			<EditProjectPanel
				key={`project:${panel.id}`}
				{...common}
				mode={{ kind: "edit", project }}
				list={panelList}
				projects={p.projects}
				onSaved={onSaved}
				onDeleted={() => {
					changePanel(null);
					navigate({ name: "today" });
				}}
				{...(panel.confirmDelete ? { initialConfirmDelete: true } : {})}
			/>
		);
	}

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

	if (narrow && panel !== null) {
		const full = panelNode("full");
		if (full !== null) {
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
					{full}
				</main>
			);
		}
	}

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
							onNewProject={onNewProject}
							{...(onEditLabel ? { onEditLabel } : {})}
							{...(filtersBridge ? { filters: snapshot.filters ?? null } : {})}
						/>
					) : (
						content
					)}
				</div>
				<TabBar
					tabs={[
						"today",
						...(upcomingBridge ? (["upcoming"] as const) : []),
						...(filtersBridge ? (["search"] as const) : []),
						"browse",
					]}
					activeTab={
						shown === "today"
							? "today"
							: shown === "upcoming"
								? "upcoming"
								: shown === "search"
									? "search"
									: "browse"
					}
					onTabChange={(tab) =>
						navigate(
							tab === "browse"
								? { name: "browse" }
								: tab === "upcoming"
									? { name: "upcoming" }
									: tab === "search"
										? { name: "search" }
										: { name: "today" },
						)
					}
					{...(shown !== "browse" && p.quickAdd
						? { onAdd: openOnPressedDay }
						: {})}
				/>
			</main>
		);
	}

	const side = panelNode("panel");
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
					onNavigate={onSidebarNavigate}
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
						...(upcomingBridge
							? [
									{
										id: "upcoming",
										label: "Upcoming",
										href: routeHash({ name: "upcoming" }),
									},
								]
							: []),
						...(filtersBridge
							? [
									{
										id: "search",
										label: "Search",
										href: routeHash({ name: "search" }),
									},
								]
							: []),
					]}
					{...(filtersBridge
						? {
								filters: (snapshot.filters ?? []).map((filter) => ({
									id: filter.id,
									label: filter.name,
									href: routeHash({ name: "filter", id: filter.id }),
									count: filter.count,
								})),
								...(snapshot.filters
									? { filtersEmptyText: "No filters yet" }
									: {}),
							}
						: {})}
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
								: shown === "filter" && route.name === "filter"
									? route.id
									: shown === "upcoming"
										? "upcoming"
										: shown === "search"
											? "search"
											: "today"
					}
					serverStatus={{
						label: statusText(snapshot.status),
						tone: statusTone(snapshot.status),
						onPress: () => setStatusOpen((open) => !open),
						expanded: statusOpen,
					}}
					onAdd={p.quickAdd ? p.quickAdd.open : () => {}}
					onNewProject={onNewProject}
					{...(onEditLabel ? { onEditLabel } : {})}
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
			{side && beside ? side : null}
			{side && !beside ? (
				<DetailOverlay onClose={closePanel}>{side}</DetailOverlay>
			) : null}
		</main>
	);
}
