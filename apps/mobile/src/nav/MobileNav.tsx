// The tab bar, Today and the Browse stack of the connected app (the server lists projects).
import type {
	ConnectResult,
	FiltersBridge,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	type ChipKind,
	type FilterSummaryView,
	type FilterView,
	type LabelCountView,
	nameKey,
	type ProjectListView,
	projectRows,
	type SearchStore,
	type TodayClock,
} from "@waw/api-contract/today";
import {
	type MutableRefObject,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { StyleSheet, View } from "react-native";
import {
	ConnectedShell,
	type ConnectedShellProps,
} from "../connect/ConnectedShell";
import {
	type FilterEditActions,
	FilterEditScreen,
} from "../filters/FilterEditScreen";
import {
	FilterScreen,
	type FilterScreenActions,
} from "../filters/FilterScreen";
import {
	type EditLabelActions,
	EditLabelSheet,
} from "../labels/EditLabelSheet";
import type { DeleteProjectActions } from "../projects/DeleteProjectConfirm";
import { EditProjectScreen } from "../projects/EditProjectScreen";
import { InboxScreen } from "../projects/InboxScreen";
import { ProjectScreen } from "../projects/ProjectScreen";
import type { SearchControls } from "../search/SearchScreen";
import { TabBar, type TabId } from "../ui/TabBar";
import { BrowseScreen } from "./BrowseScreen";
import type { NavHandle } from "./useNav";

type StackEntry =
	| "inbox"
	| { project: string }
	| { edit: string; deleting?: boolean }
	| { newProject: true }
	| { filter: string }
	| { editFilter: string };

/** What the Search tab pushes over its screen: the editor of a new saved filter. */
export type SearchEntry = { newFilter: true };

export type NavState =
	| { tab: "today" }
	| { tab: "upcoming" }
	| { tab: "search"; stack: SearchEntry[] }
	| { tab: "browse"; stack: StackEntry[] };

type NavTab = "today" | "upcoming" | "search" | "browse";

/** The tab bar: Upcoming and Search only with their capabilities. */
export function navTabs(
	hasUpcoming: boolean,
	hasFilters: boolean,
): readonly TabId[] {
	return [
		"today",
		...(hasUpcoming ? (["upcoming"] as const) : []),
		...(hasFilters ? (["search"] as const) : []),
		"browse",
	];
}

/** What the dev routes drive; false = the target is not found or not possible. */
export type NavActions = {
	openBrowse(): void;
	openInbox(): void;
	openProject(name: string): boolean;
	moveFirstInbox(project: string, section: string): boolean;
	addSection(name: string): boolean;
	archiveOpenProject(): boolean;
	unarchiveOpenProject(): boolean;
	deleteOpenProject(): boolean;
	renameLabel(from: string, to: string): boolean;
	deleteLabel(name: string): boolean;
	openToday(): boolean;
} & FilterNavActions;

/** The filters dev actions; false/null = the target is not there or the app has no filters. */
export type FilterNavActions = {
	openSearch(): boolean;
	searchText(text: string): boolean;
	tapChip(kind: ChipKind): boolean;
	pickOption(label: string): boolean;
	sheetState(): string | null;
	searchState(): string | null;
	saveAsFilter(name: string): boolean;
	openFilter(name: string): boolean;
	editFilterOpen(): boolean;
	editFilterSave(name: string | null): boolean;
	showLabelTasks(name: string): boolean;
};

/** Given with the capability filters: what the filter screens and the Search tab share. */
export type MobileNavFilters = {
	bridge: FiltersBridge;
	store: SearchStore;
	hasMcp: boolean;
	clock: TodayClock;
};

export function NavFrame(p: {
	tab: NavTab;
	onTabChange(tab: NavTab): void;
	onAdd?: () => void;
	/** The tab bar; default shown. */
	bar?: boolean;
	/** Given with the capability upcoming: the tab bar has the Upcoming tab. */
	hasUpcoming?: boolean;
	/** Given with the capability filters: the tab bar has the Search tab. */
	hasFilters?: boolean;
	children: ReactNode;
}): React.JSX.Element {
	return (
		<View style={styles.fill}>
			{p.children}
			{p.bar === false ? null : (
				<TabBar
					tabs={navTabs(p.hasUpcoming === true, p.hasFilters === true)}
					activeTab={p.tab}
					onTabChange={(tab) => {
						if (
							tab === "today" ||
							tab === "upcoming" ||
							tab === "search" ||
							tab === "browse"
						) {
							p.onTabChange(tab);
						}
					}}
					{...(p.onAdd ? { onAdd: p.onAdd } : {})}
				/>
			)}
		</View>
	);
}

export type MobileNavProps = {
	nav: NavHandle;
	projects: ProjectsBridge;
	/** Not wrapped: Inbox reports its own changes through onChanged. */
	tasks: TasksBridge;
	/** The label counts the Delete label confirm reads; none without task detail. */
	labels?: () => Promise<ConnectResult<LabelCountView[]>>;
	today: ReactNode;
	/** The Upcoming screen, given only with the capability: mounted while its tab is open. */
	upcoming?: ReactNode;
	/** Filled while mounted with the call that opens the Upcoming tab (Plan the week). */
	openUpcoming?: { current: (() => void) | null };
	/** The Search screen, given only with the capability filters: mounted while its tab is open. */
	search?: ReactNode;
	/** The filters of Browse's FILTERS group (null: not read yet); none without the capability. */
	filters?: FilterSummaryView[] | null;
	onOpenFilter?: (id: string) => void;
	/** Given with the capability filters: the filter screens and the Show tasks of Edit label. */
	filtersKit?: MobileNavFilters;
	/** Filled while mounted with the call that opens New filter over the Search tab. */
	openNewFilter?: { current: (() => void) | null };
	/** Where the Search screen reports its controls; the search dev actions drive them. */
	searchControls?: { current: SearchControls | null };
	shell: Omit<ConnectedShellProps, "children" | "nav" | "onAddTask">;
	onAdd(): void;
	changes: number;
	onChanged(): void;
	completionDate(): string;
	onUnauthorized(): Promise<void>;
	onOpenTask?: (id: string) => void;
	onPairPhone?: () => void;
	/** Written with the open live project's id (null elsewhere): quick add's default. */
	place?: { current: string | null };
	/** Set while mounted, for the dev actions. */
	actions?: { current: NavActions | null };
};

type ActionContext = {
	p: MobileNavProps;
	state: () => NavState;
	setState: (next: (s: NavState) => NavState) => void;
	labelEdit: () => { id: string; deleting: boolean } | null;
	setLabelEdit: (next: { id: string; deleting: boolean } | null) => void;
	editActions: MutableRefObject<DeleteProjectActions | null>;
	labelActions: MutableRefObject<EditLabelActions | null>;
	filterScreenActions: MutableRefObject<FilterScreenActions | null>;
	filterEditActions: MutableRefObject<FilterEditActions | null>;
	/** The name a dev action gives the New filter editor once it is mounted. */
	pendingName: MutableRefObject<string | null>;
	changeTab: (tab: NavTab) => void;
	openFilter: (id: string) => void;
};

function openProjectId(state: NavState): string | null {
	if (state.tab !== "browse") return null;
	const top = state.stack.at(-1);
	return typeof top === "object" && "project" in top ? top.project : null;
}

const liveIn = (list: ProjectListView | null, id: string | null): boolean =>
	id !== null &&
	list !== null &&
	projectRows(list).some((row) => row.id === id);

function makeNavActions(c: ActionContext): NavActions {
	const list = () => c.p.nav.snapshot.projects;
	/** The Search screen's controls: only on the Search tab, with its list showing, and with filters. */
	function searchControls(): SearchControls | null {
		const state = c.state();
		if (!c.p.filtersKit || state.tab !== "search" || state.stack.length > 0) {
			return null;
		}
		return c.p.searchControls?.current ?? null;
	}
	/** A write of a dev action: the views re-read whatever it answers. */
	function write<T>(call: () => Promise<ConnectResult<T>>): boolean {
		void call().then(
			(r) => {
				if (!r.ok && r.error === "unauthorized") void c.p.onUnauthorized();
				c.p.onChanged();
			},
			() => c.p.onChanged(),
		);
		return true;
	}
	function onOpenLive(): string | null {
		const id = openProjectId(c.state());
		return liveIn(list(), id) ? id : null;
	}
	function archive(archived: boolean): boolean {
		const id = openProjectId(c.state());
		if (id === null) return false;
		return write(() => c.p.projects.update(id, { archived }));
	}
	async function moveFirst(projectId: string, section: string): Promise<void> {
		const inbox = await c.p.projects.inbox();
		const task = inbox.ok ? inbox.value.tasks[0] : undefined;
		if (task === undefined) return;
		let after: string | null = null;
		for (;;) {
			const page = await c.p.projects.sections(after);
			if (!page.ok) return;
			const found = page.value.sections.find(
				(s) => s.projectId === projectId && s.name === section,
			);
			if (found !== undefined) {
				await c.p.projects.move(
					task.id,
					{ projectId, sectionId: found.id },
					c.p.completionDate(),
				);
				return;
			}
			if (page.value.next === null) return;
			after = page.value.next;
		}
	}
	return {
		openBrowse: () => c.setState(() => ({ tab: "browse", stack: [] })),
		openInbox: () => c.setState(() => ({ tab: "browse", stack: ["inbox"] })),
		openProject: (name) => {
			const found = list()?.projects.find(
				(row) => nameKey(row.name) === nameKey(name),
			);
			if (found === undefined) return false;
			c.setState(() => ({ tab: "browse", stack: [{ project: found.id }] }));
			return true;
		},
		moveFirstInbox: (project, section) => {
			const current = list();
			const row = current
				? projectRows(current).find((r) => nameKey(r.name) === nameKey(project))
				: undefined;
			if (row === undefined) return false;
			void moveFirst(row.id, section).then(
				() => c.p.onChanged(),
				() => c.p.onChanged(),
			);
			return true;
		},
		addSection: (name) => {
			const id = onOpenLive();
			if (id === null) return false;
			return write(() => c.p.projects.createSection(id, name));
		},
		archiveOpenProject: () => archive(true),
		unarchiveOpenProject: () => archive(false),
		deleteOpenProject: () => {
			const state = c.state();
			const top = state.tab === "browse" ? state.stack.at(-1) : undefined;
			if (typeof top === "object" && "edit" in top && top.deleting) {
				return c.editActions.current?.confirmDelete() ?? false;
			}
			const id = openProjectId(state);
			if (id === null) return false;
			c.setState((s) =>
				s.tab === "browse"
					? { tab: "browse", stack: [...s.stack, { edit: id, deleting: true }] }
					: s,
			);
			return true;
		},
		renameLabel: (from, to) => {
			const label = c.p.nav.snapshot.labels.find(
				(l) => nameKey(l.name) === nameKey(from),
			);
			if (label === undefined) return false;
			return write(() => c.p.projects.updateLabel(label.id, { name: to }));
		},
		deleteLabel: (name) => {
			const label = c.p.nav.snapshot.labels.find(
				(l) => nameKey(l.name) === nameKey(name),
			);
			if (label === undefined) return false;
			const open = c.labelEdit();
			if (open?.deleting && open.id === label.id) {
				return c.labelActions.current?.confirmDelete() ?? false;
			}
			c.setLabelEdit({ id: label.id, deleting: true });
			return true;
		},
		openToday: () => {
			c.changeTab("today");
			return true;
		},
		openSearch: () => {
			if (!c.p.filtersKit || c.p.search === undefined) return false;
			c.changeTab("search");
			return true;
		},
		searchText: (text) => {
			const controls = searchControls();
			if (controls === null) return false;
			controls.type(text);
			return true;
		},
		tapChip: (kind) => searchControls()?.tapChip(kind) ?? false,
		pickOption: (label) => searchControls()?.pick(label) ?? false,
		sheetState: () => searchControls()?.sheetLine() ?? null,
		searchState: () => searchControls()?.stateLine() ?? null,
		saveAsFilter: (name) => {
			const controls = searchControls();
			if (controls === null || !controls.saveAsFilter()) return false;
			c.pendingName.current = name;
			return true;
		},
		openFilter: (name) => {
			const state = c.state();
			if (!c.p.filtersKit) return false;
			if (state.tab !== "browse" || state.stack.length > 0) return false;
			const found = c.p.filters?.find((f) => nameKey(f.name) === nameKey(name));
			if (found === undefined) return false;
			c.openFilter(found.id);
			return true;
		},
		editFilterOpen: () => c.filterScreenActions.current?.edit() ?? false,
		editFilterSave: (name) => {
			const editor = c.filterEditActions.current;
			if (editor === null) return false;
			if (name !== null && !editor.setName(name)) return false;
			return editor.save();
		},
		showLabelTasks: (name) => {
			if (!c.p.filtersKit) return false;
			const label = c.p.nav.snapshot.labels.find(
				(l) => nameKey(l.name) === nameKey(name),
			);
			if (label === undefined) return false;
			const open = c.labelEdit();
			if (open !== null) {
				if (open.deleting || open.id !== label.id) return false;
				return c.labelActions.current?.showTasks() ?? false;
			}
			const state = c.state();
			if (state.tab !== "browse" || state.stack.length > 0) return false;
			c.setLabelEdit({ id: label.id, deleting: false });
			return true;
		},
	};
}

export function MobileNav(p: MobileNavProps): React.JSX.Element {
	const [state, setState] = useState<NavState>({ tab: "today" });
	const [labelEdit, setLabelEdit] = useState<{
		id: string;
		deleting: boolean;
	} | null>(null);
	const editActions = useRef<DeleteProjectActions | null>(null);
	const labelActions = useRef<EditLabelActions | null>(null);
	const filterScreenActions = useRef<FilterScreenActions | null>(null);
	const filterEditActions = useRef<FilterEditActions | null>(null);
	const pendingName = useRef<string | null>(null);
	const [editingFilter, setEditingFilter] = useState<FilterView | null>(null);
	const stateRef = useRef(state);
	stateRef.current = state;
	const labelEditRef = useRef(labelEdit);
	labelEditRef.current = labelEdit;
	const { refresh } = p.nav;
	const list = p.nav.snapshot.projects;

	// On mount and after every change, on any tab: the status is known before Browse opens.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes` is the trigger
	useEffect(() => {
		refresh();
	}, [p.changes, refresh]);

	const top = state.tab === "browse" ? state.stack.at(-1) : undefined;
	const openProject =
		typeof top === "object" && "project" in top ? top.project : null;
	const projectLive = liveIn(list, openProject);
	const searchTop = state.tab === "search" ? state.stack.at(-1) : undefined;
	// The filter editors hold their own scrolling: no outer ScrollView around them.
	const editorOpen =
		searchTop !== undefined || (typeof top === "object" && "editFilter" in top);
	const full =
		editorOpen ||
		(typeof top === "object" && ("edit" in top || "newProject" in top));
	// On a live project's screen quick add defaults into it (Q4); not on an archived one.
	const showsAdd =
		state.tab === "today" ||
		state.tab === "upcoming" ||
		(state.tab === "search" && state.stack.length === 0) ||
		top === "inbox" ||
		(typeof top === "object" && "filter" in top) ||
		projectLive;

	const { place, actions } = p;
	const placeId = projectLive ? openProject : null;
	useEffect(() => {
		if (place) place.current = placeId;
	}, [place, placeId]);

	const kit = p.filtersKit;
	const openFilter = p.onOpenFilter ?? (kit ? openBrowseFilter : undefined);

	useEffect(() => {
		if (!actions) return;
		actions.current = makeNavActions({
			p,
			state: () => stateRef.current,
			setState,
			labelEdit: () => labelEditRef.current,
			setLabelEdit,
			editActions,
			labelActions,
			filterScreenActions,
			filterEditActions,
			pendingName,
			changeTab,
			openFilter: openFilter ?? openBrowseFilter,
		});
		return () => {
			actions.current = null;
		};
	});

	// A name given to Save as filter waits for the New filter editor to mount.
	useEffect(() => {
		const name = pendingName.current;
		if (name !== null && filterEditActions.current?.setName(name)) {
			pendingName.current = null;
		}
	});

	const { openUpcoming } = p;
	useEffect(() => {
		if (!openUpcoming) return;
		openUpcoming.current = () => setState({ tab: "upcoming" });
		return () => {
			openUpcoming.current = null;
		};
	}, [openUpcoming]);

	const { openNewFilter } = p;
	useEffect(() => {
		if (!openNewFilter) return;
		openNewFilter.current = () =>
			setState((s) =>
				s.tab === "search" && s.stack.length === 0
					? { tab: "search", stack: [{ newFilter: true }] }
					: s,
			);
		return () => {
			openNewFilter.current = null;
		};
	}, [openNewFilter]);

	function changeTab(tab: NavTab) {
		if (tab === "today" || tab === "upcoming") {
			setState({ tab });
			return;
		}
		if (tab === "search") {
			setState({ tab, stack: [] });
			return;
		}
		setState({ tab: "browse", stack: [] });
		refresh();
	}

	function pop() {
		setState((s) => {
			if (s.tab === "browse") {
				return { tab: "browse", stack: s.stack.slice(0, -1) };
			}
			if (s.tab === "search") {
				return { tab: "search", stack: s.stack.slice(0, -1) };
			}
			return s;
		});
	}

	function openBrowseFilter(id: string) {
		push({ filter: id });
	}

	function push(entry: StackEntry) {
		setState((s) =>
			s.tab === "browse" ? { tab: "browse", stack: [...s.stack, entry] } : s,
		);
	}

	function setDeleting(deleting: boolean) {
		setState((s) =>
			s.tab === "browse"
				? {
						tab: "browse",
						stack: s.stack.map((entry, i) =>
							i === s.stack.length - 1 &&
							typeof entry === "object" &&
							"edit" in entry
								? { edit: entry.edit, deleting }
								: entry,
						),
					}
				: s,
		);
	}

	// An edited project that left the list (deleted elsewhere): the entry has nothing to show.
	const editedId = typeof top === "object" && "edit" in top ? top.edit : null;
	const editedGone =
		list !== null &&
		editedId !== null &&
		!list.projects.some((row) => row.id === editedId);
	useEffect(() => {
		if (editedGone) setState({ tab: "browse", stack: [] });
	}, [editedGone]);

	const editing =
		typeof top === "object" && "edit" in top
			? list?.projects.find((row) => row.id === top.edit)
			: undefined;
	const label =
		labelEdit === null
			? undefined
			: p.nav.snapshot.labels.find((l) => l.id === labelEdit.id);

	return (
		<NavFrame
			tab={state.tab}
			onTabChange={changeTab}
			bar={!full}
			hasUpcoming={p.upcoming !== undefined}
			hasFilters={p.search !== undefined}
			{...(showsAdd ? { onAdd: p.onAdd } : {})}
		>
			<ConnectedShell
				{...p.shell}
				nav
				scrolls={state.tab !== "upcoming" && !editorOpen}
			>
				<View style={state.tab === "today" ? styles.fill : styles.hidden}>
					{p.today}
				</View>
				{state.tab === "upcoming" ? (
					<View style={styles.fill}>{p.upcoming}</View>
				) : null}
				{state.tab === "search" && searchTop === undefined ? (
					<View style={styles.fill}>{p.search}</View>
				) : null}
				{kit && list && searchTop !== undefined ? (
					<FilterEditScreen
						key="new"
						mode={{ kind: "new", draft: kit.store.getSnapshot().draft }}
						filters={kit.bridge}
						list={list}
						labels={p.nav.snapshot.labels}
						hasMcp={kit.hasMcp}
						clock={kit.clock}
						onBack={pop}
						onSaved={(filter) => {
							setState({ tab: "browse", stack: [{ filter: filter.id }] });
							refresh();
						}}
						onUnauthorized={p.onUnauthorized}
						actions={filterEditActions}
					/>
				) : null}
				{state.tab === "browse" && top === undefined ? (
					<BrowseScreen
						snapshot={p.nav.snapshot}
						onOpenInbox={() => push("inbox")}
						onOpenProject={(id) => push({ project: id })}
						onNewProject={() => push({ newProject: true })}
						onEditLabel={(id) => setLabelEdit({ id, deleting: false })}
						onRetry={refresh}
						{...(p.filters !== undefined ? { filters: p.filters } : {})}
						{...(openFilter ? { onOpenFilter: openFilter } : {})}
						onSignOut={p.shell.onSignOut}
						signOutPending={p.shell.signOutPending}
						{...(p.onPairPhone ? { onPairPhone: p.onPairPhone } : {})}
					/>
				) : null}
				{top === "inbox" ? (
					<InboxScreen
						projects={p.projects}
						list={p.nav.snapshot.projects}
						tasks={p.tasks}
						changes={p.changes}
						today={p.completionDate}
						onBack={pop}
						onChanged={p.onChanged}
						onLoadFailed={(error) => {
							p.nav.reportFailure(error);
							refresh();
						}}
						onUnauthorized={p.onUnauthorized}
						{...(p.onOpenTask ? { onOpenTask: p.onOpenTask } : {})}
					/>
				) : null}
				{openProject !== null ? (
					<ProjectScreen
						key={openProject}
						id={openProject}
						projects={p.projects}
						tasks={p.tasks}
						changes={p.changes}
						today={p.completionDate}
						onBack={pop}
						onChanged={p.onChanged}
						onEdit={(id) => push({ edit: id })}
						onLoadFailed={(error) => {
							p.nav.reportFailure(error);
							refresh();
						}}
						onUnauthorized={p.onUnauthorized}
						{...(p.onOpenTask ? { onOpenTask: p.onOpenTask } : {})}
					/>
				) : null}
				{list && editing && typeof top === "object" && "edit" in top ? (
					<EditProjectScreen
						key={editing.id}
						mode={{ kind: "edit", project: editing }}
						list={list}
						projects={p.projects}
						deleting={top.deleting === true}
						onDeletingChange={setDeleting}
						onBack={pop}
						onSaved={pop}
						onDeleted={() => setState({ tab: "browse", stack: [] })}
						onChanged={p.onChanged}
						onUnauthorized={p.onUnauthorized}
						actions={editActions}
					/>
				) : null}
				{list && typeof top === "object" && "newProject" in top ? (
					<EditProjectScreen
						mode={{ kind: "new", existing: list.projects.length }}
						list={list}
						projects={p.projects}
						deleting={false}
						onDeletingChange={() => {}}
						onBack={pop}
						onSaved={pop}
						onDeleted={pop}
						onChanged={p.onChanged}
						onUnauthorized={p.onUnauthorized}
					/>
				) : null}
				{kit && typeof top === "object" && "filter" in top ? (
					<FilterScreen
						key={top.filter}
						id={top.filter}
						filters={kit.bridge}
						tasks={p.tasks}
						clock={kit.clock}
						onBack={pop}
						onEdit={(filter) => {
							setEditingFilter(filter);
							push({ editFilter: filter.id });
						}}
						onChanged={p.onChanged}
						changes={p.changes}
						onUnauthorized={p.onUnauthorized}
						actions={filterScreenActions}
						{...(p.onOpenTask ? { onOpenTask: p.onOpenTask } : {})}
					/>
				) : null}
				{kit &&
				list &&
				typeof top === "object" &&
				"editFilter" in top &&
				editingFilter?.id === top.editFilter ? (
					<FilterEditScreen
						key={editingFilter.id}
						mode={{ kind: "edit", filter: editingFilter }}
						filters={kit.bridge}
						list={list}
						labels={p.nav.snapshot.labels}
						hasMcp={kit.hasMcp}
						clock={kit.clock}
						onBack={pop}
						onSaved={() => {
							pop();
							refresh();
						}}
						onUnauthorized={p.onUnauthorized}
						actions={filterEditActions}
					/>
				) : null}
				{labelEdit !== null && label ? (
					<EditLabelSheet
						key={label.id}
						open
						label={label}
						bridge={p.projects}
						labels={p.labels ?? (async () => ({ ok: true, value: [] }))}
						deleting={labelEdit.deleting}
						onDeletingChange={(deleting) =>
							setLabelEdit({ id: labelEdit.id, deleting })
						}
						{...(kit
							? {
									onShowTasks: () => {
										setLabelEdit(null);
										kit.store.setDraft({
											text: "",
											conditions: { label: label.id },
										});
										setState({ tab: "search", stack: [] });
									},
								}
							: {})}
						onClose={() => setLabelEdit(null)}
						onSaved={() => setLabelEdit(null)}
						onDeleted={() => setLabelEdit(null)}
						onChanged={p.onChanged}
						onUnauthorized={p.onUnauthorized}
						actions={labelActions}
					/>
				) : null}
			</ConnectedShell>
		</NavFrame>
	);
}

const styles = StyleSheet.create({
	fill: { flex: 1 },
	hidden: { display: "none" },
});
