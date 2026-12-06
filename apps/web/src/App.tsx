import type { SetupClaimResponse } from "@waw/api-contract";
import type {
	DesktopBridge,
	FiltersBridge,
	PairingBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import {
	breadcrumbText,
	type ChipKind,
	type LabelCountView,
	type ManualFields,
	quickAddHint,
	type SearchDraft,
	type SearchSnapshot,
	type TodayData,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useState } from "react";
import { defaultBrowserConnectAdapter } from "./connect/browser.ts";
import { ConnectFlow } from "./connect/ConnectFlow.tsx";
import { ConnectView } from "./connect/ConnectView.tsx";
import {
	createDesktopConnectAdapter,
	createDesktopPairingAdapter,
	createDesktopTasksAdapter,
	findDesktopBridge,
	findDesktopPairing,
	findDesktopQuickAddRequests,
	findDesktopTasks,
} from "./connect/desktop.ts";
import { Shell } from "./connect/Shell.tsx";
import { UpdateServer } from "./connect/UpdateServer.tsx";
import {
	previewReply,
	weekDraft,
	weekTasksReply,
} from "./filters/filters-fixtures.ts";
import Gallery from "./Gallery.tsx";
import type { ShellPanel } from "./nav/AppShell.tsx";
import { AppShell } from "./nav/AppShell.tsx";
import type { Route } from "./nav/route.ts";
import { PairPhoneDialog } from "./pair/PairPhoneDialog.tsx";
import {
	galleryPairing,
	samplePairingLink,
	sampleQrDataUrl,
} from "./pair/pair-fixtures.ts";
import { DuePicker } from "./quick-add/DuePicker.tsx";
import { PriorityPicker } from "./quick-add/PriorityPicker.tsx";
import {
	DESKTOP_SHORTCUT_BADGE,
	QuickAddView,
} from "./quick-add/QuickAddView.tsx";
import {
	dayFixture,
	labelsFixture,
	m6Fixture,
	plainFixture,
	projectFixture,
	type QuickAddFixture,
	sampleToday,
} from "./quick-add/quick-add-fixtures.ts";
import type { QuickAddRequests } from "./quick-add/useQuickAdd.ts";
import { Setup } from "./Setup.tsx";
import {
	FILTER_IDS,
	galleryFilters,
	readySearch,
	rentDraft,
	searchReply,
} from "./search/search-fixtures.ts";
import { DeleteTaskDialog } from "./task-detail/DeleteTaskDialog.tsx";
import { LabelPicker } from "./task-detail/LabelPicker.tsx";
import { RepeatPicker } from "./task-detail/RepeatPicker.tsx";
import {
	DETAIL_BESIDE_FROM,
	DetailOverlay,
} from "./task-detail/TaskDetailHost.tsx";
import { TaskDetailView } from "./task-detail/TaskDetailView.tsx";
import { TaskEditView } from "./task-detail/TaskEditView.tsx";
import {
	archivedTasksFixture,
	DETAIL_TODAY,
	galleryLabels,
	homeTasksFixture,
	inboxFixture,
	payRentDetail,
	payRentInHome,
	sectionPages,
	weeklyReportDetail,
} from "./task-detail/task-detail-fixtures.ts";
import { TodayView } from "./today/TodayView.tsx";
import {
	allDoneData,
	emptyData,
	galleryProjectList,
	mixedData,
	PROJECT_IDS,
	projectsData,
	readySnapshot,
} from "./today/today-fixtures.ts";
import { Button } from "./ui/Button.tsx";
import { Dialog } from "./ui/Dialog.tsx";
import { Sheet } from "./ui/Sheet.tsx";
import { useViewportBelow } from "./ui/useViewportBelow.ts";
import { UpcomingView } from "./upcoming/UpcomingView.tsx";
import { readyUpcoming, weekReply } from "./upcoming/upcoming-fixtures.ts";

const setupSample: SetupClaimResponse = {
	serverUrl: "https://tasks.example.com",
	accessToken: `waw_dev_${"A".repeat(43)}`,
	pairingLink: samplePairingLink,
	qrDataUrl: sampleQrDataUrl,
};

function useHash() {
	const [hash, setHash] = useState(() => window.location.hash);
	useEffect(() => {
		const update = () => setHash(window.location.hash);
		window.addEventListener("hashchange", update);
		return () => window.removeEventListener("hashchange", update);
	}, []);
	return hash;
}

function WebApp() {
	const [adapter] = useState(defaultBrowserConnectAdapter);
	return <ConnectFlow origin={window.location.origin} adapter={adapter} />;
}

function DesktopApp({ bridge }: { bridge: DesktopBridge["connect"] }) {
	const [adapter] = useState(() => createDesktopConnectAdapter(bridge));
	// Created once: the Today store is rebuilt whenever the port changes.
	const [tasks] = useState<TasksBridge | null>(() => {
		const found = findDesktopTasks(window as { wawDesktop?: unknown });
		return found === null ? null : createDesktopTasksAdapter(found);
	});
	const [quickAddRequests] = useState(() =>
		findDesktopQuickAddRequests(window as { wawDesktop?: unknown }),
	);
	const [pairing] = useState<PairingBridge | null>(() => {
		const found = findDesktopPairing(window as { wawDesktop?: unknown });
		return found === null ? null : createDesktopPairingAdapter(found);
	});
	return (
		<ConnectFlow
			adapter={adapter}
			probe={(origin) => adapter.probe(origin)}
			tasks={tasks}
			pairing={pairing}
			{...(quickAddRequests === null ? {} : { quickAddRequests })}
		/>
	);
}

function TodayGallery({ data, openId }: { data: TodayData; openId?: string }) {
	const [snapshot] = useState(() => readySnapshot(data));
	const [showCompleted, setShowCompleted] = useState(false);
	return (
		<Shell limited={false}>
			<TodayView
				snapshot={snapshot}
				showCompleted={showCompleted}
				onShowCompleted={setShowCompleted}
				onToggle={() => {}}
				onRetry={() => {}}
				projectMarkers
				onPlanWeek={() => {}}
				{...(openId === undefined ? {} : { openId, onOpen: () => {} })}
			/>
		</Shell>
	);
}

function UpcomingGallery({ later }: { later: boolean }) {
	const narrow = useViewportBelow(theme.size.sidebarFrom);
	const [snapshot] = useState(() =>
		later
			? readyUpcoming({ monday: "2026-11-30", tasks: {} })
			: readyUpcoming(),
	);
	return (
		<Shell limited={false}>
			<UpcomingView
				snapshot={snapshot}
				narrow={narrow}
				onToggle={() => {}}
				onOpen={() => {}}
				onPage={() => {}}
				onRetry={() => {}}
			/>
		</Shell>
	);
}

const never = <T,>(): Promise<T> => new Promise<T>(() => {});

function NavGallery({
	route,
	menuOpen,
	initialMoveTaskId,
	initialPanel,
	search,
}: {
	route?: Route;
	menuOpen?: boolean;
	initialMoveTaskId?: string;
	initialPanel?: ShellPanel;
	search?: {
		draft: SearchDraft;
		picker?: ChipKind;
		snapshot?: SearchSnapshot;
	};
}) {
	const [tasks] = useState<TasksBridge>(() => ({
		today: async () => ({ ok: true, value: { ...projectsData } }),
		setCompleted: () => never(),
		parse: () => never(),
		cancelParse: async () => {},
		create: () => never(),
	}));
	const [detail] = useState(() => ({
		bridge: {
			get: () => never(),
			update: () => never(),
			remove: () => never(),
			complete: () => never(),
			addSubtask: () => never(),
			labels: async () => ({ ok: true as const, value: galleryLabels }),
			createLabel: () => never(),
		} satisfies TaskDetailBridge,
		today: () => DETAIL_TODAY,
	}));
	const [projects] = useState<ProjectsBridge>(() => ({
		list: async () => ({ ok: true, value: galleryProjectList }),
		sections: async (after) => ({
			ok: true,
			value: (after === null ? sectionPages[0] : sectionPages[1]) as never,
		}),
		tasks: async (id) => ({
			ok: true,
			value: id === PROJECT_IDS.old ? archivedTasksFixture : homeTasksFixture,
		}),
		cascade: async () => ({
			ok: true,
			value: { tasks: 5, sections: 2, subProjects: 1 },
		}),
		inbox: async () => ({ ok: true, value: inboxFixture }),
		create: () => never(),
		update: () => never(),
		remove: () => never(),
		createSection: () => never(),
		renameSection: () => never(),
		removeSection: () => never(),
		move: async () => ({ ok: true, value: payRentInHome }),
		updateLabel: () => never(),
		removeLabel: () => never(),
	}));
	const [requests] = useState<QuickAddRequests>(() => ({
		subscribe: () => () => {},
	}));
	const [pairing] = useState<PairingBridge>(() => ({ issue: () => never() }));
	const [upcoming] = useState<UpcomingBridge>(() => ({
		week: async (query) => ({ ok: true, value: weekReply(query) }),
	}));
	const [filters] = useState<FiltersBridge>(() => ({
		search: async (query) => ({
			ok: true,
			value: query.preview ? previewReply(query) : searchReply(query),
		}),
		list: async () => ({ ok: true, value: galleryFilters }),
		tasks: async () => ({ ok: true, value: weekTasksReply }),
		create: () => never(),
		update: () => never(),
	}));
	return (
		<AppShell
			host="home-server"
			today={() => DETAIL_TODAY}
			hasCapability={() => true}
			tasks={tasks}
			detail={detail}
			projects={projects}
			quickAdd={{ requests, open: () => {} }}
			pairing={pairing}
			upcoming={upcoming}
			filters={filters}
			onUnauthorized={async () => {}}
			onSignOut={() => {}}
			signOutPending={false}
			limited={false}
			onCheckAgain={() => {}}
			{...(initialPanel ? { initialPanel } : {})}
			{...(initialPanel || search
				? {
						panelSeed: {
							list: galleryProjectList,
							labels: galleryLabels,
						},
					}
				: {})}
			{...(route ? { route } : {})}
			{...(menuOpen ? { initialStatusMenuOpen: true } : {})}
			{...(initialMoveTaskId ? { initialMoveTaskId } : {})}
			{...(search ? { initialSearch: search } : {})}
		/>
	);
}

function QuickAddGallery({
	fixture,
	labels,
	projects,
}: {
	fixture: QuickAddFixture;
	labels?: LabelCountView[];
	projects?: boolean;
}) {
	const [text, setText] = useState(fixture.text);
	const [manual, setManual] = useState<ManualFields>({});
	const [month, setMonth] = useState("2026-11");
	const toggleLabel = (name: string) => {
		const key = name.toLowerCase();
		const current = manual.labels ?? [];
		const next = current.includes(key)
			? current.filter((x) => x !== key)
			: [...current, key];
		const { labels: _dropped, ...rest } = manual;
		setManual(next.length === 0 ? rest : { ...rest, labels: next });
	};
	const phone = useViewportBelow(theme.size.sidebarFrom);
	const desktop =
		findDesktopBridge(window as { wawDesktop?: unknown }) !== null;
	const unchanged = text === fixture.text;
	const Surface = phone ? Sheet : Dialog;
	return (
		<>
			<TodayGallery data={mixedData} />
			<Surface open={true} title="New task" onDismiss={() => {}}>
				<QuickAddView
					text={text}
					onTextChange={setText}
					segments={unchanged ? fixture.segments : [{ text, kind: null }]}
					chips={unchanged ? fixture.chips : []}
					manual={manual}
					onManualChange={setManual}
					showTime={fixture.showTime}
					today={sampleToday}
					hintText={quickAddHint({
						labels: labels !== undefined,
						projects: projects === true,
						desktop,
					})}
					{...(desktop ? { shortcutBadge: DESKTOP_SHORTCUT_BADGE } : {})}
					{...(labels === undefined
						? {}
						: {
								labels: {
									known: labels,
									picker: {
										labels,
										selected: manual.labels ?? [],
										pending: false,
										onToggle: toggleLabel,
										onCreate: () => {},
										onDone: () => {},
									},
								},
								calendar: { month, onMonthChange: setMonth },
								repeat: {
									rule:
										manual.recurrence === undefined
											? "FREQ=MONTHLY;BYMONTHDAY=1"
											: manual.recurrence === "none"
												? null
												: manual.recurrence,
								},
							})}
					pending={false}
					onSubmit={() => {}}
					onCancel={() => {}}
				/>
			</Surface>
		</>
	);
}

const detailTodayData: TodayData = {
	...mixedData,
	today: {
		...mixedData.today,
		tasks: mixedData.today.tasks.map((task) =>
			task.id === payRentDetail.id
				? {
						...task,
						labels: payRentDetail.labels,
						subtasks: payRentDetail.subtasks,
					}
				: task,
		),
	},
};

function PairPhoneGallery() {
	return (
		<>
			<TodayGallery data={mixedData} />
			<PairPhoneDialog pairing={galleryPairing} />
		</>
	);
}

function TaskDetailGallery({ confirm }: { confirm: boolean }) {
	const full = useViewportBelow(theme.size.sidebarFrom);
	const overlay = useViewportBelow(DETAIL_BESIDE_FROM);
	const view = (layout: "panel" | "full") => (
		<TaskDetailView
			detail={payRentInHome}
			today={DETAIL_TODAY}
			layout={layout}
			next={null}
			breadcrumb={{
				text: breadcrumbText(payRentInHome.project, payRentInHome.section),
				color: payRentInHome.project?.color ?? null,
				onPress: () => {},
			}}
			onClose={() => {}}
			onTitleSave={() => {}}
			onDescriptionSave={() => {}}
			onToggleCompleted={() => {}}
			onOpenDue={() => {}}
			onOpenPriority={() => {}}
			onOpenLabels={() => {}}
			onAddSubtask={() => {}}
			onSubtaskToggle={() => {}}
			onSubtaskRename={() => {}}
			onSubtaskDelete={() => {}}
			onDelete={() => {}}
		/>
	);
	const dialog = confirm ? (
		<DeleteTaskDialog
			open={true}
			title="Pay rent"
			subtasks={payRentDetail.subtaskItems.length}
			onCancel={() => {}}
			onConfirm={() => {}}
		/>
	) : null;
	if (full) {
		return (
			<>
				{view("full")}
				{dialog}
			</>
		);
	}
	if (overlay) {
		return (
			<>
				<TodayGallery data={detailTodayData} openId={payRentDetail.id} />
				<DetailOverlay onClose={() => {}}>{view("panel")}</DetailOverlay>
				{dialog}
			</>
		);
	}
	return (
		<>
			<div style={{ display: "flex", height: "100vh" }}>
				<div style={{ flex: 1, minWidth: 0, overflowY: "auto" }}>
					<TodayGallery data={detailTodayData} openId={payRentDetail.id} />
				</div>
				{view("panel")}
			</div>
			{dialog}
		</>
	);
}

function TaskEditGallery() {
	return (
		<div style={{ display: "flex", height: "100vh" }}>
			<div style={{ flex: 1, minWidth: 0, overflowY: "auto" }}>
				<TodayGallery data={detailTodayData} />
			</div>
			<TaskEditView
				detail={weeklyReportDetail}
				today={DETAIL_TODAY}
				labels={galleryLabels}
				onDone={() => {}}
				onCancel={() => {}}
				onCreateLabel={async () => null}
			/>
		</div>
	);
}

function DuePickerGallery() {
	const [manual, setManual] = useState<ManualFields>({
		dueDate: "2026-11-23",
		dueTime: "10:00",
	});
	const [month, setMonth] = useState("2026-11");
	return (
		<>
			<TodayGallery data={mixedData} />
			<Sheet open={true} title="Due date" onDismiss={() => {}}>
				<DuePicker
					today={DETAIL_TODAY}
					manual={manual}
					parsed={{ dueDate: null, dueTime: null, priority: null }}
					showTime={true}
					calendar={{ month, onMonthChange: setMonth }}
					repeat={{ text: "Never", onOpen: () => {} }}
					onManualChange={setManual}
				/>
			</Sheet>
		</>
	);
}

const galleryPageStyle: React.CSSProperties = {
	display: "block",
	padding: `${theme.space.detailPadding}px`,
	fontFamily: `${theme.font.body}, system-ui, sans-serif`,
	color: theme.color.ink,
};

function RepeatPickerGallery() {
	return (
		<main style={galleryPageStyle}>
			<RepeatPicker
				dueDate="2026-11-01"
				dueTime="09:00"
				rule="FREQ=MONTHLY;BYMONTHDAY=1"
				today={DETAIL_TODAY}
				onDone={() => {}}
				onCancel={() => {}}
			/>
		</main>
	);
}

function PriorityLabelsGallery() {
	const [priority, setPriority] = useState<1 | 2 | 3 | 4>(1);
	const [selected, setSelected] = useState<string[]>(["money"]);
	const toggle = (name: string) => {
		const key = name.toLowerCase();
		setSelected((s) =>
			s.includes(key) ? s.filter((x) => x !== key) : [...s, key],
		);
	};
	return (
		<main
			style={{
				...galleryPageStyle,
				display: "flex",
				flexDirection: "column",
				gap: theme.space.segmentGap,
			}}
		>
			<header style={{ display: "flex", alignItems: "center" }}>
				<button
					type="button"
					className="waw-task-detail-icon-button"
					aria-label="Back"
					onClick={() => {}}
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
				<h1
					style={{
						margin: 0,
						fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
						fontSize: theme.type.sectionMax,
						fontWeight: theme.font.semibold,
					}}
				>
					Priority and labels
				</h1>
			</header>
			<PriorityPicker priority={priority} onPriorityChange={setPriority} />
			<LabelPicker
				labels={galleryLabels}
				selected={selected}
				pending={false}
				onToggle={toggle}
				onCreate={() => {}}
				onDone={() => {}}
			/>
		</main>
	);
}

export default function App() {
	const hash = useHash();
	const galleryEnabled =
		import.meta.env.DEV || import.meta.env.VITE_WAW_GALLERY === "1";

	if (window.location.pathname === "/setup") {
		return <Setup />;
	}
	if (galleryEnabled && hash === "#/gallery/setup") {
		return <Setup initialResult={setupSample} />;
	}
	if (galleryEnabled && hash === "#/gallery") {
		return <Gallery />;
	}
	if (galleryEnabled && hash === "#/gallery/rows") {
		return <Gallery section="rows" />;
	}
	if (galleryEnabled && hash === "#/gallery/controls") {
		return <Gallery section="controls" />;
	}
	if (galleryEnabled && hash === "#/gallery/pickers") {
		return <Gallery section="pickers" />;
	}
	if (galleryEnabled && hash === "#/gallery/navigation") {
		return <Gallery section="navigation" />;
	}
	if (galleryEnabled && hash === "#/gallery/overlays") {
		return <Gallery section="overlays" />;
	}
	if (galleryEnabled && hash === "#/gallery/overlays/quick-add") {
		return <Gallery section="overlays-quick-add" />;
	}
	if (galleryEnabled && hash === "#/gallery/connect") {
		return (
			<ConnectView
				serverUrl="https://tasks.example.com"
				pending={false}
				onSubmit={() => {}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/update-server") {
		return (
			<UpdateServer
				health={{ apiVersion: 1, capabilities: [] }}
				pending={false}
				onRetry={() => {}}
				onContinue={() => {}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/shell") {
		return (
			<Shell
				limited={false}
				onSignOut={() => {}}
				actions={
					<>
						<Button
							variant="secondary"
							label="Pair a phone"
							onPress={() => {}}
						/>
						<Button variant="primary" label="Add task" onPress={() => {}} />
					</>
				}
			/>
		);
	}
	// The keys keep each page's state apart when the hash changes between them.
	if (galleryEnabled && hash === "#/gallery/today") {
		return <TodayGallery key={hash} data={mixedData} />;
	}
	if (galleryEnabled && hash === "#/gallery/today-done") {
		return <TodayGallery key={hash} data={allDoneData} />;
	}
	if (galleryEnabled && hash === "#/gallery/today-empty") {
		return <TodayGallery key={hash} data={emptyData} />;
	}
	if (galleryEnabled && hash === "#/gallery/upcoming") {
		return <UpcomingGallery key={hash} later={false} />;
	}
	if (galleryEnabled && hash === "#/gallery/upcoming-later") {
		return <UpcomingGallery key={hash} later />;
	}
	if (galleryEnabled && hash === "#/gallery/quick-add") {
		return <QuickAddGallery key={hash} fixture={m6Fixture} />;
	}
	if (galleryEnabled && hash === "#/gallery/quick-add-labels") {
		return (
			<QuickAddGallery
				key={hash}
				fixture={labelsFixture}
				labels={galleryLabels}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/quick-add-project") {
		return (
			<QuickAddGallery
				key={hash}
				fixture={projectFixture}
				labels={galleryLabels}
				projects
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/quick-add-day") {
		return (
			<QuickAddGallery
				key={hash}
				fixture={dayFixture}
				labels={galleryLabels}
				projects
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/quick-add-plain") {
		return <QuickAddGallery key={hash} fixture={plainFixture} />;
	}
	if (galleryEnabled && hash === "#/gallery/pair-phone") {
		return <PairPhoneGallery key={hash} />;
	}
	if (galleryEnabled && hash === "#/gallery/task-detail") {
		return <TaskDetailGallery key={hash} confirm={false} />;
	}
	if (galleryEnabled && hash === "#/gallery/delete-task") {
		return <TaskDetailGallery key={hash} confirm={true} />;
	}
	if (galleryEnabled && hash === "#/gallery/task-edit") {
		return <TaskEditGallery key={hash} />;
	}
	if (galleryEnabled && hash === "#/gallery/due-picker") {
		return <DuePickerGallery key={hash} />;
	}
	if (galleryEnabled && hash === "#/gallery/repeat-picker") {
		return <RepeatPickerGallery key={hash} />;
	}
	if (galleryEnabled && hash === "#/gallery/priority-labels") {
		return <PriorityLabelsGallery key={hash} />;
	}
	if (
		galleryEnabled &&
		(hash === "#/gallery/main" || hash === "#/gallery/today-tabs")
	) {
		return <NavGallery key={hash} route={{ name: "today" }} />;
	}
	if (galleryEnabled && hash === "#/gallery/browse") {
		return <NavGallery key={hash} route={{ name: "browse" }} />;
	}
	if (galleryEnabled && hash === "#/gallery/inbox") {
		return <NavGallery key={hash} route={{ name: "inbox" }} />;
	}
	if (galleryEnabled && hash === "#/gallery/project") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "project", id: PROJECT_IDS.home }}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/archived") {
		return (
			<NavGallery key={hash} route={{ name: "project", id: PROJECT_IDS.old }} />
		);
	}
	if (galleryEnabled && hash === "#/gallery/search") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "search" }}
				search={{ draft: rentDraft, snapshot: readySearch() }}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/search-save") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "search" }}
				search={{ draft: rentDraft, snapshot: readySearch() }}
				initialPanel={{ kind: "new-filter", draft: rentDraft }}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/filter-edit") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "search" }}
				initialPanel={{ kind: "new-filter", draft: weekDraft }}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/filter-view") {
		return (
			<NavGallery key={hash} route={{ name: "filter", id: FILTER_IDS.week }} />
		);
	}
	if (galleryEnabled && hash === "#/gallery/search-idle") {
		return <NavGallery key={hash} route={{ name: "search" }} />;
	}
	if (galleryEnabled && hash === "#/gallery/search-picker") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "search" }}
				search={{
					draft: rentDraft,
					picker: "project",
					snapshot: readySearch(),
				}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/move-picker") {
		return (
			<NavGallery
				key={hash}
				route={{ name: "inbox" }}
				initialMoveTaskId={inboxFixture.tasks[0]?.id as string}
			/>
		);
	}
	const homeRoute: Route = { name: "project", id: PROJECT_IDS.home };
	if (
		galleryEnabled &&
		(hash === "#/gallery/project-edit" || hash === "#/gallery/edit-project")
	) {
		return (
			<NavGallery
				key={hash}
				route={homeRoute}
				initialPanel={{ kind: "edit-project", id: PROJECT_IDS.home }}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/delete-project") {
		return (
			<NavGallery
				key={hash}
				route={homeRoute}
				initialPanel={{
					kind: "edit-project",
					id: PROJECT_IDS.home,
					confirmDelete: true,
				}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/edit-label") {
		const first = galleryLabels[0];
		return (
			<NavGallery
				key={hash}
				route={{ name: "today" }}
				{...(first
					? { initialPanel: { kind: "edit-label", id: first.id } }
					: {})}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/status-menu") {
		return <NavGallery key={hash} route={{ name: "today" }} menuOpen />;
	}
	// The desktop app's preload exposes the bridge; its main process keeps the session.
	const bridge = findDesktopBridge(window as { wawDesktop?: unknown });
	if (bridge !== null) {
		return <DesktopApp bridge={bridge} />;
	}
	// A file build without the bridge has no server session.
	if (window.location.protocol === "file:") {
		return <Shell limited={false} />;
	}
	return <WebApp />;
}
