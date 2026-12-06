// The connect flow of the phone: it picks the screen, and runs every call on the
// connection of one start of the app.
import {
	APP_API_VERSION,
	type ConnectError,
	type ConnectInput,
	type ConnectionView,
	type ConnectResult,
	capabilitiesFromHealth,
	evaluateServerCompatibility,
	type FiltersBridge,
	type ProjectsBridge,
	type TaskDetailBridge,
	type TasksBridge,
	type UpcomingBridge,
} from "@waw/api-contract/connect";
import {
	createSearchStore,
	isActiveDraft,
	localToday,
	projectRows,
	type SearchDraft,
	type SearchStore,
	type TodayClock,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import {
	type MutableRefObject,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import {
	type FilterNavActions,
	MobileNav,
	type MobileNavFilters,
	type NavActions,
} from "../nav/MobileNav";
import { useNav, withDetailReports, withNavReports } from "../nav/useNav";
import { QuickAddSheet } from "../quick-add/QuickAddSheet";
import { type QuickAddActions, useQuickAdd } from "../quick-add/useQuickAdd";
import { type SearchControls, SearchScreen } from "../search/SearchScreen";
import {
	type TaskDetailActions,
	TaskDetailHost,
	type TaskDetailMove,
} from "../task-detail/TaskDetailHost";
import { type TodayActions, TodayScreen } from "../today/TodayScreen";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import {
	type UpcomingActions,
	UpcomingScreen,
} from "../upcoming/UpcomingScreen";
import { ConnectedShell, type ConnectedShellProps } from "./ConnectedShell";
import { Brand, ConnectScreen } from "./ConnectScreen";
import type { CameraPort } from "./camera-port";
import {
	connectErrorText,
	KEYCHAIN_UNREADABLE,
	loadErrorText,
	NOT_A_PAIRING_CODE,
	scannedInput,
} from "./connect-text";
import { ScanQrScreen } from "./ScanQrScreen";
import type { Startup } from "./startup";
import { UpdateServerScreen } from "./UpdateServerScreen";
import { useFlowRunner } from "./useFlowRunner";

export type ScreenName =
	| "loading"
	| "keychain"
	| "retry"
	| "connect"
	| "scan"
	| "update"
	| "shell";
/** What the dev actions do with the Upcoming tab; each returns false without a target. */
export type UpcomingControl = UpcomingActions & {
	/** Opens the tab. */
	open(): boolean;
	/** The Plan the week of Today: opens the tab, only from Today. */
	planWeek(): boolean;
	/** Opens quick add on the tab and types the text; false off the tab. */
	add(text: string): boolean;
};

export type FlowControl = {
	screen: ScreenName;
	submit(i: ConnectInput): void;
	scan(data: string): void;
	openScan(): void;
	/** Leaves Scan for Connect, abandoning a pending pairing. */
	back(): void;
	signOut(): void;
	continueLimited(): void;
	checkAgain(): void;
	tryAgain(): void;
	/** Present only while the shell shows Today; for the dev actions. */
	today?: TodayActions;
	/** Present only while the shell shows Today; for the dev actions. */
	quickAdd?: QuickAddActions;
	/** Present only while a task detail is open; for the dev actions. */
	detail?: TaskDetailActions;
	/** Present only while the shell has the capability projects; for the dev actions. */
	nav?: Omit<NavActions, keyof FilterNavActions>;
	/** Present only while the shell has the capabilities projects and filters; for the dev actions. */
	filters?: FilterNavActions;
	/** Present only while the shell has the capability upcoming; for the dev actions. */
	upcoming?: UpcomingControl;
};

/** The refs the Upcoming tab shares with the flow. */
type UpcomingRefs = {
	/** Filled while the tab is mounted. */
	actions: MutableRefObject<UpcomingActions | null>;
	/** The day pressed on the tab; null elsewhere. */
	pressedDay: { current: string | null };
	/** Filled while the nav is mounted with the call that opens the tab. */
	open: { current: (() => void) | null };
};

type Screen =
	| { name: "loading" }
	| { name: "keychain" }
	| { name: "retry"; error: ConnectError }
	| { name: "connect"; error?: ConnectError }
	| { name: "scan"; error?: string; connectingHost?: string }
	| { name: "update"; view: ConnectionView }
	| { name: "shell"; view: ConnectionView; signOutError?: string };

const SIGN_OUT_FAILED = "Sign-out failed. Try again.";

// The answer of a call that rejected: it shows the generic failure.
const REJECTED = {
	ok: false,
	error: "invalid-response",
	rejected: true,
} as const;

/** The error of a rejected call is dropped: it can name the URL or a header. */
async function answered<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T> | typeof REJECTED> {
	try {
		return await call();
	} catch {
		return REJECTED;
	}
}

const localTodayNow = (): string =>
	localToday(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);

function ShellWithToday({
	tasks,
	detail,
	hasCapability,
	onUnauthorized,
	todayActions,
	quickAddActions,
	detailActions,
	openTaskId,
	onOpenTask,
	shell,
}: {
	tasks: TasksBridge;
	/** Present only with the capability task-detail. */
	detail: TaskDetailBridge | null;
	hasCapability(name: string): boolean;
	onUnauthorized(): Promise<void>;
	todayActions: RefObject<TodayActions | null>;
	quickAddActions: MutableRefObject<QuickAddActions | null>;
	detailActions: MutableRefObject<TaskDetailActions | null>;
	openTaskId: string | null;
	onOpenTask(id: string | null): void;
	shell: Omit<ConnectedShellProps, "children" | "onAddTask" | "notice">;
}): React.JSX.Element {
	const qa = useQuickAdd({
		tasks,
		hasCapability,
		today: localTodayNow,
		onUnauthorized,
		onAdded: () => todayActions.current?.refresh(),
		...(detail ? { detail } : {}),
	});
	useEffect(() => {
		quickAddActions.current = qa.actions;
		return () => {
			quickAddActions.current = null;
		};
	}, [qa.actions, quickAddActions]);
	return (
		<View style={styles.fill}>
			{/* Today stays mounted under the detail: a write refreshes its live store. */}
			<View style={openTaskId === null ? styles.fill : styles.hidden}>
				<ConnectedShell
					{...shell}
					onAddTask={qa.actions.open}
					{...(qa.notice === null ? {} : { notice: qa.notice })}
				>
					<TodayScreen
						tasks={tasks}
						onUnauthorized={onUnauthorized}
						actions={todayActions}
						{...(detail
							? {
									detail: {
										completionDate: localTodayNow,
										onOpen: onOpenTask,
									},
								}
							: {})}
					/>
					<QuickAddSheet key={qa.sheetKey} {...qa.sheet} />
				</ConnectedShell>
			</View>
			{detail && openTaskId !== null ? (
				<TaskDetailHost
					bridge={detail}
					id={openTaskId}
					today={localTodayNow}
					onChanged={() => todayActions.current?.refresh()}
					onUnauthorized={onUnauthorized}
					onClose={() => onOpenTask(null)}
					actions={detailActions}
				/>
			) : null}
		</View>
	);
}

const searchClock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

/** With the capability projects: Today and Browse under a tab bar. */
function ShellWithNav({
	tasks,
	projects,
	serverUrl,
	upcoming,
	filters,
	detail,
	hasCapability,
	onUnauthorized,
	todayActions,
	quickAddActions,
	detailActions,
	navActions,
	searchControls,
	upcomingRefs,
	openTaskId,
	onOpenTask,
	shell,
}: {
	tasks: TasksBridge;
	projects: ProjectsBridge;
	upcomingRefs: UpcomingRefs;
	/** Present only with the capability upcoming. */
	upcoming: UpcomingBridge | null;
	/** Present only with the capability filters. */
	filters: FiltersBridge | null;
	serverUrl: string;
	/** Present only with the capability task-detail. */
	detail: TaskDetailBridge | null;
	hasCapability(name: string): boolean;
	onUnauthorized(): Promise<void>;
	todayActions: RefObject<TodayActions | null>;
	quickAddActions: MutableRefObject<QuickAddActions | null>;
	detailActions: MutableRefObject<TaskDetailActions | null>;
	navActions: MutableRefObject<NavActions | null>;
	searchControls: MutableRefObject<SearchControls | null>;
	openTaskId: string | null;
	onOpenTask(id: string | null): void;
	shell: Omit<ConnectedShellProps, "children" | "nav" | "onAddTask" | "notice">;
}): React.JSX.Element {
	// Filled by the nav while mounted: Save as filter opens New filter through it.
	const openNewFilter = useRef<(() => void) | null>(null);
	// One write bumps once: the wrapped bridges bump, the Inbox bumps through onChanged.
	// `external` counts writes made outside Search, `own` those of its toggles: Search reads
	// again only after an external one, so its struck-through row stays until a reload.
	const [external, setExternal] = useState(0);
	const [own, setOwn] = useState(0);
	const bump = useCallback(() => setExternal((c) => c + 1), []);
	const changes = external + own;
	const nav = useNav({
		projects,
		labels: detail ? detail.labels : async () => ({ ok: true, value: [] }),
		serverUrl,
		today: localTodayNow,
		onUnauthorized: () => void onUnauthorized(),
		...(filters ? { filters: filters.list } : {}),
	});
	const { reportFailure } = nav;
	const searchTasks = useMemo(
		() =>
			withNavReports(tasks, {
				onWrite: () => setOwn((c) => c + 1),
				onFailure: reportFailure,
			}),
		[tasks, reportFailure],
	);
	const [search, setSearch] = useState<SearchStore | null>(null);
	const searchRef = useRef<SearchStore | null>(null);
	const latestUnauthorized = useRef(onUnauthorized);
	latestUnauthorized.current = onUnauthorized;
	useEffect(() => {
		if (filters === null) return;
		let live = true;
		const make = (seed: SearchDraft | null): void => {
			const created: SearchStore = createSearchStore(
				{
					search: filters.search,
					setCompleted: async (id, completed, date) => {
						const result = await searchTasks.setCompleted(id, completed, date);
						todayActions.current?.refresh();
						return result;
					},
				},
				searchClock,
				{
					onUnauthorized: () => {
						void latestUnauthorized.current().then(() => {
							if (!live || searchRef.current !== created) return;
							created.dispose();
							make(created.getSnapshot().draft);
						});
					},
				},
			);
			if (seed !== null && isActiveDraft(seed)) created.setDraft(seed);
			searchRef.current = created;
			setSearch(created);
		};
		make(null);
		const subscription = AppState.addEventListener("change", (state) => {
			if (state === "active") searchRef.current?.onResume();
		});
		return () => {
			live = false;
			subscription.remove();
			searchRef.current?.dispose();
			searchRef.current = null;
			setSearch(null);
		};
	}, [filters, searchTasks, todayActions]);
	// Skips the first render: the store reads when its draft is set, not when it mounts.
	const seenExternal = useRef(external);
	useEffect(() => {
		if (seenExternal.current === external) return;
		seenExternal.current = external;
		void searchRef.current?.refresh();
	}, [external]);
	const navTasks = useMemo(
		() => withNavReports(tasks, { onWrite: bump, onFailure: reportFailure }),
		[tasks, bump, reportFailure],
	);
	// Inbox bumps through its own onChanged: its bridge only reports failures.
	const inboxTasks = useMemo(
		() =>
			withNavReports(tasks, { onWrite: () => {}, onFailure: reportFailure }),
		[tasks, reportFailure],
	);
	const navDetail = useMemo(
		() =>
			detail
				? withDetailReports(detail, { onWrite: bump, onFailure: reportFailure })
				: null,
		[detail, bump, reportFailure],
	);
	const hasMcp = hasCapability("mcp");
	const filtersKit = useMemo<MobileNavFilters | null>(
		() =>
			filters && search
				? { bridge: filters, store: search, hasMcp, clock: searchClock }
				: null,
		[filters, search, hasMcp],
	);
	const openUpcoming = upcomingRefs.open;
	const placeRef = useRef<string | null>(null);
	const listRef = useRef(nav.snapshot.projects);
	listRef.current = nav.snapshot.projects;
	const move = useMemo<TaskDetailMove>(
		() => ({
			list: () => listRef.current,
			sections: projects,
			onMove: async (taskId, to) => {
				const r = await answered(() =>
					projects.move(taskId, to, localTodayNow()),
				);
				if (!r.ok) {
					if (r.error === "unreachable" || r.error === "invalid-response")
						reportFailure(r.error);
					if (r.error === "unauthorized") void onUnauthorized();
				}
				todayActions.current?.refresh();
				bump();
				return r;
			},
		}),
		[projects, reportFailure, onUnauthorized, todayActions, bump],
	);
	const qa = useQuickAdd({
		tasks: navTasks,
		hasCapability,
		today: localTodayNow,
		onUnauthorized,
		onAdded: () => todayActions.current?.refresh(),
		...(navDetail ? { detail: navDetail } : {}),
		dueDates: { defaultDueDate: () => upcomingRefs.pressedDay.current },
		projects: {
			choices: () =>
				listRef.current
					? projectRows(listRef.current).map(({ id, name, color }) => ({
							id,
							name,
							color,
						}))
					: [],
			defaultProjectId: () => placeRef.current,
			isLive: async (id) => {
				const r = await answered(() => projects.list(localTodayNow()));
				return r.ok ? projectRows(r.value).some((row) => row.id === id) : null;
			},
		},
	});
	useEffect(() => {
		quickAddActions.current = qa.actions;
		return () => {
			quickAddActions.current = null;
		};
	}, [qa.actions, quickAddActions]);
	return (
		<View style={styles.fill}>
			{/* Today stays mounted under the detail: a write refreshes its live store. */}
			<View style={openTaskId === null ? styles.fill : styles.hidden}>
				<MobileNav
					nav={nav}
					projects={projects}
					tasks={inboxTasks}
					labels={
						detail ? detail.labels : async () => ({ ok: true, value: [] })
					}
					place={placeRef}
					actions={navActions}
					today={
						<TodayScreen
							tasks={navTasks}
							onUnauthorized={onUnauthorized}
							actions={todayActions}
							projectMarkers
							{...(upcoming
								? { onPlanWeek: () => openUpcoming.current?.() }
								: {})}
							{...(detail
								? {
										detail: {
											completionDate: localTodayNow,
											onOpen: onOpenTask,
										},
									}
								: {})}
						/>
					}
					{...(filters && search
						? {
								search: (
									<SearchScreen
										store={search}
										list={nav.snapshot.projects}
										labels={nav.snapshot.labels}
										clock={searchClock}
										controls={searchControls}
										onSaveAsFilter={() => openNewFilter.current?.()}
										{...(detail ? { onOpenTask } : {})}
									/>
								),
								filters: nav.snapshot.filters ?? null,
								...(filtersKit ? { filtersKit } : {}),
								openNewFilter,
								searchControls,
							}
						: {})}
					{...(upcoming
						? {
								upcoming: (
									<UpcomingScreen
										upcoming={upcoming}
										tasks={navTasks}
										onUnauthorized={onUnauthorized}
										changes={changes}
										projectMarkers
										pressedDay={upcomingRefs.pressedDay}
										actions={upcomingRefs.actions}
										{...(detail
											? {
													detail: {
														completionDate: localTodayNow,
														onOpen: onOpenTask,
													},
												}
											: {})}
									/>
								),
								openUpcoming,
							}
						: {})}
					shell={{
						...shell,
						...(qa.notice === null ? {} : { notice: qa.notice }),
					}}
					onAdd={qa.actions.open}
					changes={changes}
					onChanged={() => {
						todayActions.current?.refresh();
						bump();
					}}
					completionDate={localTodayNow}
					onUnauthorized={onUnauthorized}
					{...(detail ? { onOpenTask } : {})}
				/>
				<QuickAddSheet key={qa.sheetKey} {...qa.sheet} />
			</View>
			{navDetail && openTaskId !== null ? (
				<TaskDetailHost
					bridge={navDetail}
					move={move}
					id={openTaskId}
					today={localTodayNow}
					onChanged={() => todayActions.current?.refresh()}
					onUnauthorized={onUnauthorized}
					onClose={() => onOpenTask(null)}
					actions={detailActions}
				/>
			) : null}
		</View>
	);
}

export function ConnectFlow({
	start,
	camera,
	appApiVersion = APP_API_VERSION,
	onControl,
	onOpenGallery,
}: {
	/** Stable: a new function starts the app again. */
	start: () => Startup;
	camera: CameraPort;
	appApiVersion?: number;
	onControl?: (c: FlowControl) => void;
	onOpenGallery?: () => void;
}): React.JSX.Element {
	const [screen, setScreen] = useState<Screen>({ name: "loading" });
	const { pending, blocked, run, abandon, isBusy } = useFlowRunner();
	const startup = useRef<Startup | null>(null);
	const todayActions = useRef<TodayActions | null>(null);
	const quickAddActions = useRef<QuickAddActions | null>(null);
	const detailActions = useRef<TaskDetailActions | null>(null);
	const navActions = useRef<NavActions | null>(null);
	const searchControls = useRef<SearchControls | null>(null);
	const upcomingRefs = useRef<UpcomingRefs>({
		actions: { current: null },
		pressedDay: { current: null },
		open: { current: null },
	}).current;
	// Held here, not in the shell: the control the dev actions read follows it.
	const [openTaskId, setOpenTaskId] = useState<string | null>(null);
	// A ref: a second code or press can come before the next render.
	const submitting = useRef(false);
	const checking = useRef(false);
	const busy = pending !== null || blocked;

	const screenFor = useCallback(
		(view: ConnectionView): Screen =>
			evaluateServerCompatibility(view.health, appApiVersion) &&
			!view.limitedAccepted
				? { name: "update", view }
				: { name: "shell", view },
		[appApiVersion],
	);

	const load = useCallback(
		(from: Startup) => {
			setScreen({ name: "loading" });
			run(
				"load",
				() => answered(() => from.connection.load()),
				(result) => {
					if (result.ok && result.value === null && from.storeUnreadable()) {
						setScreen({ name: "keychain" });
						return;
					}
					from.endStartup();
					if (!result.ok) setScreen({ name: "retry", error: result.error });
					else if (result.value === null) setScreen({ name: "connect" });
					else setScreen(screenFor(result.value));
				},
			);
		},
		[run, screenFor],
	);

	const begin = useCallback(() => {
		const fresh = start();
		startup.current = fresh;
		load(fresh);
	}, [start, load]);

	useEffect(begin, [begin]);

	const connection = () => startup.current?.connection;

	function signOut() {
		const active = connection();
		if (screen.name !== "shell" || pending === "signOut" || !active) return;
		void active.tasks.cancelParse();
		const { view } = screen;
		setScreen({ name: "shell", view });
		run(
			"signOut",
			() => answered(() => active.signOut()),
			(result) =>
				setScreen(
					result.ok
						? { name: "connect" }
						: { name: "shell", view, signOutError: SIGN_OUT_FAILED },
				),
		);
	}

	/** A pairing the user walked away from: a success is signed out again. */
	function signOutLate(view: ConnectionView) {
		const active = connection();
		if (!active) return;
		run(
			"signOut",
			() => answered(() => active.signOut()),
			(result) => {
				if (!result.ok) {
					setScreen({ name: "shell", view, signOutError: SIGN_OUT_FAILED });
				}
			},
		);
	}

	function send(
		input: ConnectInput,
		failed: (error: ConnectError) => Screen,
		late?: (view: ConnectionView) => void,
	) {
		const active = connection();
		if (!active) return;
		submitting.current = true;
		run(
			"submit",
			() =>
				answered(() => active.submit(input)).finally(() => {
					submitting.current = false;
				}),
			(result) =>
				setScreen(result.ok ? screenFor(result.value) : failed(result.error)),
			(result) => {
				if (result.ok) late?.(result.value);
			},
		);
	}

	function submit(input: ConnectInput) {
		if (screen.name !== "connect" || busy || submitting.current) return;
		setScreen({ name: "connect" });
		send(input, (error) => ({ name: "connect", error }));
	}

	function scan(data: string) {
		if (screen.name !== "scan" || busy || submitting.current) return;
		const scanned = scannedInput(data);
		if (scanned === null) {
			setScreen({ name: "scan", error: NOT_A_PAIRING_CODE });
			return;
		}
		const { kind, link, host } = scanned;
		setScreen({ name: "scan", connectingHost: host });
		send(
			{ kind, link },
			(error) => ({ name: "scan", error: connectErrorText(error) }),
			signOutLate,
		);
	}

	function openScan() {
		if (screen.name === "connect" && !busy) setScreen({ name: "scan" });
	}

	function back() {
		if (screen.name !== "scan") return;
		abandon();
		setScreen({ name: "connect" });
	}

	function checkAgain() {
		const active = connection();
		const offered =
			screen.name === "update" ||
			(screen.name === "shell" &&
				evaluateServerCompatibility(screen.view.health, appApiVersion));
		if (!offered || pending !== null || !active) return;
		checking.current = true;
		run(
			"recheck",
			() =>
				answered(() => active.recheck()).finally(() => {
					checking.current = false;
				}),
			applyRecheck,
		);
	}

	function applyRecheck(
		result: ConnectResult<ConnectionView> | typeof REJECTED,
	) {
		if (result.ok) setScreen(screenFor(result.value));
		else if ("rejected" in result) {
			setScreen({ name: "retry", error: result.error });
		} else if (result.error === "unauthorized") {
			setScreen({ name: "connect" });
		}
	}

	/**
	 * The recheck after a 401 on Today. It supersedes no running action, and
	 * resolves when it is over, or at once when it is skipped.
	 */
	function recheckToday(): Promise<void> {
		const active = connection();
		// Not `pending`: it misses an action started since the last render.
		if (screen.name !== "shell" || isBusy() || !active) {
			return Promise.resolve();
		}
		checking.current = true;
		return new Promise<void>((resolve) => {
			run(
				"recheck",
				() =>
					answered(() => active.recheck()).finally(() => {
						checking.current = false;
						resolve();
					}),
				applyRecheck,
			);
		});
	}

	function showsToday(s: Screen): boolean {
		return (
			s.name === "shell" &&
			startup.current !== null &&
			capabilitiesFromHealth(s.view.health).hasCapability("today")
		);
	}

	function continueLimited() {
		const active = connection();
		// A pending check is never superseded: it may find the token refused.
		if (screen.name !== "update" || pending !== null || !active) return;
		if (checking.current) return;
		run(
			"continue",
			() => answered(() => active.acknowledgeLimited()),
			(result) =>
				setScreen(
					result.ok
						? { name: "shell", view: result.value }
						: { name: "retry", error: result.error },
				),
		);
	}

	function tryAgain() {
		if (pending !== null) return;
		// An unreadable store is read once per startup: only a fresh one reads again.
		if (screen.name === "keychain") begin();
		else if (screen.name === "retry" && startup.current) load(startup.current);
	}

	useEffect(() => {
		onControl?.({
			screen: screen.name,
			submit,
			scan,
			openScan,
			back,
			signOut,
			continueLimited,
			checkAgain,
			tryAgain,
			...(showsToday(screen)
				? {
						today: {
							completeFirst: () => todayActions.current?.completeFirst(),
							showCompleted: () => todayActions.current?.showCompleted(),
							reopenFirstCompleted: () =>
								todayActions.current?.reopenFirstCompleted(),
							refresh: () => todayActions.current?.refresh(),
							// On the Upcoming tab the first task is the first of its week, on Search the first result.
							openFirst: () =>
								upcomingRefs.actions.current?.openFirst() ??
								searchControls.current?.openFirst() ??
								todayActions.current?.openFirst() ??
								false,
						},
						quickAdd: {
							open: () => quickAddActions.current?.open(),
							setText: (t) => quickAddActions.current?.setText(t),
							chooseDate: (c) => quickAddActions.current?.chooseDate(c),
							choosePriority: (p) => quickAddActions.current?.choosePriority(p),
							submit: () => quickAddActions.current?.submit(),
							openDate: () => quickAddActions.current?.openDate(),
							addLabel: (name) => quickAddActions.current?.addLabel(name),
						},
						...(openTaskId === null
							? {}
							: {
									detail: {
										back: () => detailActions.current?.back(),
										addSubtask: (t) => detailActions.current?.addSubtask(t),
										checkFirstSubtask: () =>
											detailActions.current?.checkFirstSubtask() ?? false,
										setPriority: (p) => detailActions.current?.setPriority(p),
										addNewLabel: (n) => detailActions.current?.addNewLabel(n),
										repeatMonthly: () =>
											detailActions.current?.repeatMonthly() ?? false,
										complete: () => detailActions.current?.complete(),
										deleteConfirmed: () =>
											detailActions.current?.deleteConfirmed(),
									},
								}),
					}
				: {}),
			...(showsToday(screen) &&
			screen.name === "shell" &&
			capabilitiesFromHealth(screen.view.health).hasCapability("projects")
				? {
						nav: {
							openBrowse: () => navActions.current?.openBrowse(),
							openInbox: () => navActions.current?.openInbox(),
							openProject: (n) => navActions.current?.openProject(n) ?? false,
							moveFirstInbox: (p, s) =>
								navActions.current?.moveFirstInbox(p, s) ?? false,
							addSection: (n) => navActions.current?.addSection(n) ?? false,
							archiveOpenProject: () =>
								navActions.current?.archiveOpenProject() ?? false,
							unarchiveOpenProject: () =>
								navActions.current?.unarchiveOpenProject() ?? false,
							deleteOpenProject: () =>
								navActions.current?.deleteOpenProject() ?? false,
							renameLabel: (f, t) =>
								navActions.current?.renameLabel(f, t) ?? false,
							deleteLabel: (n) => navActions.current?.deleteLabel(n) ?? false,
							openToday: () => navActions.current?.openToday() ?? false,
						},
					}
				: {}),
			...(showsToday(screen) &&
			screen.name === "shell" &&
			capabilitiesFromHealth(screen.view.health).hasCapability("projects") &&
			capabilitiesFromHealth(screen.view.health).hasCapability("filters")
				? {
						filters: {
							openSearch: () => navActions.current?.openSearch() ?? false,
							searchText: (t) => navActions.current?.searchText(t) ?? false,
							tapChip: (k) => navActions.current?.tapChip(k) ?? false,
							pickOption: (l) => navActions.current?.pickOption(l) ?? false,
							sheetState: () => navActions.current?.sheetState() ?? null,
							searchState: () => navActions.current?.searchState() ?? null,
							saveAsFilter: (n) => navActions.current?.saveAsFilter(n) ?? false,
							openFilter: (n) => navActions.current?.openFilter(n) ?? false,
							editFilterOpen: () =>
								navActions.current?.editFilterOpen() ?? false,
							editFilterSave: (n) =>
								navActions.current?.editFilterSave(n) ?? false,
							showLabelTasks: (n) =>
								navActions.current?.showLabelTasks(n) ?? false,
						},
					}
				: {}),
			...(showsToday(screen) &&
			screen.name === "shell" &&
			capabilitiesFromHealth(screen.view.health).hasCapability("projects") &&
			capabilitiesFromHealth(screen.view.health).hasCapability("upcoming")
				? {
						upcoming: {
							open: () => {
								const open = upcomingRefs.open.current;
								open?.();
								return open !== null;
							},
							planWeek: () => {
								const open = upcomingRefs.open.current;
								if (open === null || upcomingRefs.actions.current !== null) {
									return false;
								}
								open();
								return true;
							},
							add: (text) => {
								if (upcomingRefs.actions.current === null) return false;
								quickAddActions.current?.open();
								quickAddActions.current?.setText(text);
								return true;
							},
							thisWeek: () => upcomingRefs.actions.current?.thisWeek() ?? false,
							nextWeek: () => upcomingRefs.actions.current?.nextWeek() ?? false,
							press: (n) => upcomingRefs.actions.current?.press(n) ?? false,
							completeFirst: () =>
								upcomingRefs.actions.current?.completeFirst() ?? false,
							openFirst: () =>
								upcomingRefs.actions.current?.openFirst() ?? false,
						},
					}
				: {}),
		});
	});

	// A detail never outlives the shell that shows Today (sign-out, a refused token).
	const shellShowsToday = showsToday(screen);
	useEffect(() => {
		if (!shellShowsToday) setOpenTaskId(null);
	}, [shellShowsToday]);

	switch (screen.name) {
		case "loading":
			return (
				<View style={styles.page}>
					<Brand />
					<Text style={styles.status}>Connecting…</Text>
				</View>
			);
		case "keychain":
			return (
				<View style={styles.page}>
					<Brand />
					<Banner
						tone="warning"
						title={KEYCHAIN_UNREADABLE}
						action={{ label: "Try again", onPress: tryAgain }}
					/>
				</View>
			);
		case "retry":
			return (
				<View style={styles.page}>
					<Brand />
					<Banner
						tone="warning"
						title={loadErrorText(screen.error)}
						action={{ label: "Try again", onPress: tryAgain }}
					/>
					<Button
						variant="secondary"
						fullWidth
						label="Connect to another server"
						onPress={() => setScreen({ name: "connect" })}
					/>
				</View>
			);
		case "connect":
			return (
				<ConnectScreen
					// A late sign-out is part of the abandoned attempt.
					pending={busy}
					{...(screen.error ? { error: screen.error } : {})}
					onSubmit={submit}
					onScan={openScan}
					probe={async (text) => (await connection()?.probe(text)) ?? REJECTED}
				/>
			);
		case "scan":
			return (
				<ScanQrScreen
					camera={camera}
					pending={busy}
					{...(screen.connectingHost === undefined
						? {}
						: { connectingHost: screen.connectingHost })}
					{...(screen.error === undefined ? {} : { error: screen.error })}
					onScanned={scan}
					onManual={back}
					onBack={back}
				/>
			);
		case "update":
			return (
				<UpdateServerScreen
					health={screen.view.health}
					appApiVersion={appApiVersion}
					pending={pending !== null}
					onRetry={checkAgain}
					onContinue={continueLimited}
				/>
			);
		case "shell": {
			const shellProps = {
				limited: evaluateServerCompatibility(screen.view.health, appApiVersion),
				persisted: screen.view.persisted,
				onSignOut: signOut,
				signOutPending: pending === "signOut",
				...(screen.signOutError === undefined
					? {}
					: { signOutError: screen.signOutError }),
				onCheckAgain: checkAgain,
				...(onOpenGallery === undefined ? {} : { onOpenGallery }),
			};
			if (showsToday(screen) && startup.current) {
				const { hasCapability } = capabilitiesFromHealth(screen.view.health);
				if (hasCapability("projects")) {
					return (
						<ShellWithNav
							tasks={startup.current.connection.tasks}
							projects={startup.current.connection.projects}
							upcoming={
								hasCapability("upcoming")
									? (startup.current.connection.upcoming ?? null)
									: null
							}
							filters={
								hasCapability("filters")
									? (startup.current.connection.filters ?? null)
									: null
							}
							serverUrl={screen.view.serverUrl}
							detail={
								hasCapability("task-detail")
									? startup.current.connection.taskDetail
									: null
							}
							hasCapability={hasCapability}
							onUnauthorized={recheckToday}
							todayActions={todayActions}
							quickAddActions={quickAddActions}
							detailActions={detailActions}
							navActions={navActions}
							searchControls={searchControls}
							upcomingRefs={upcomingRefs}
							openTaskId={openTaskId}
							onOpenTask={setOpenTaskId}
							shell={shellProps}
						/>
					);
				}
				return (
					<ShellWithToday
						tasks={startup.current.connection.tasks}
						detail={
							hasCapability("task-detail")
								? startup.current.connection.taskDetail
								: null
						}
						hasCapability={hasCapability}
						onUnauthorized={recheckToday}
						todayActions={todayActions}
						quickAddActions={quickAddActions}
						detailActions={detailActions}
						openTaskId={openTaskId}
						onOpenTask={setOpenTaskId}
						shell={shellProps}
					/>
				);
			}
			return <ConnectedShell {...shellProps} />;
		}
	}
}

const styles = StyleSheet.create({
	fill: { flex: 1 },
	hidden: { display: "none" },
	page: {
		flex: 1,
		gap: theme.space.dialogPadding,
		paddingTop: 72,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogPadding,
		backgroundColor: theme.color.bg,
	},
	status: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
});
