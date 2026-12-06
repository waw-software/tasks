import type { ProjectsBridge } from "@waw/api-contract/connect";
import {
	dueDayLabel,
	type HighlightSegment,
	highlightSegments,
	type LabelCountView,
	type ManualFields,
	type ParseView,
	type ProjectChoice,
	type QuickAddChip,
	quickAddChips,
	quickAddHint,
	type SectionsPort,
	shownKinds,
	type TodayData,
	type UpcomingSnapshot,
	weekPage,
} from "@waw/api-contract/today";
import {
	type LabelColor,
	type Priority,
	type ProjectColor,
	theme,
} from "@waw/design-tokens";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ConnectedShell } from "./connect/ConnectedShell";
import {
	type FilterEditActions,
	FilterEditScreen,
} from "./filters/FilterEditScreen";
import { FilterScreen } from "./filters/FilterScreen";
import {
	fakeFiltersBridge,
	manualClock,
	THIS_WEEK_ID,
} from "./filters/filters-fixtures";
import { fontFamilies } from "./fonts";
import { EditLabelSheet } from "./labels/EditLabelSheet";
import { BrowseScreen } from "./nav/BrowseScreen";
import { NavFrame } from "./nav/MobileNav";
import OverlaysGallery from "./OverlaysGallery";
import { EditProjectScreen } from "./projects/EditProjectScreen";
import { InboxList } from "./projects/InboxScreen";
import { MoveSheet } from "./projects/MoveSheet";
import { ProjectList } from "./projects/ProjectScreen";
import { QUICK_ADD_HINT, QuickAddSheet } from "./quick-add/QuickAddSheet";
import { ChipSheet } from "./search/ChipSheet";
import { SearchScreen } from "./search/SearchScreen";
import {
	browseFilters,
	fixedSearchStore,
	SEARCH_NOW,
	SEARCH_TZ,
	searchReadySnapshot,
	WORK_ID,
} from "./search/search-fixtures";
import { DateSheet } from "./task-detail/DateSheet";
import { DeleteTaskConfirm } from "./task-detail/DeleteTaskConfirm";
import { PriorityLabelsScreen } from "./task-detail/PriorityLabelsScreen";
import { RepeatScreen } from "./task-detail/RepeatScreen";
import { TaskDetailScreen } from "./task-detail/TaskDetailScreen";
import {
	archivedTasksFixture,
	DETAIL_TODAY,
	homeTasksFixture,
	moveList,
	payRentInHome,
	sectionPages,
} from "./task-detail/task-detail-fixtures";
import { TodayView } from "./today/TodayView";
import {
	allDoneData,
	emptyData,
	FIXTURE_DATE,
	inboxData,
	mixedData,
	navLabels,
	navList,
	navSnapshot,
	projectsData,
	readySnapshot,
} from "./today/today-fixtures";
import { Banner } from "./ui/Banner";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { ColorSwatchPicker } from "./ui/ColorSwatchPicker";
import { GroupHeader } from "./ui/GroupHeader";
import { LabelChip, type LabelChipProps } from "./ui/LabelChip";
import { type ListOption, OptionList } from "./ui/OptionList";
import { ProgressBar } from "./ui/ProgressBar";
import { ProjectMarker } from "./ui/ProjectMarker";
import { SegmentedChoice } from "./ui/SegmentedChoice";
import { TabBar, type TabId } from "./ui/TabBar";
import { TaskRow, type TaskRowProps } from "./ui/TaskRow";
import { TextInput } from "./ui/TextInput";
import { UpcomingView } from "./upcoming/UpcomingView";
import { upcomingWeek } from "./upcoming/upcoming-fixtures";

const projects: readonly { color: ProjectColor; name: string }[] = [
	{ color: "red", name: "Home" },
	{ color: "blue", name: "Work" },
	{ color: "green", name: "Personal" },
	{ color: "amber", name: "Errands" },
	{ color: "violet", name: "Reading" },
	{ color: "black", name: "Archive" },
];

const labels: readonly { color: LabelColor; name: string }[] = [
	{ color: "green", name: "@money" },
	{ color: "blue", name: "@calls" },
	{ color: "amber", name: "@waiting" },
	{ color: "violet", name: "@errands" },
];

const priorities = [
	{ value: 1, label: "P1", priority: 1 },
	{ value: 2, label: "P2", priority: 2 },
	{ value: 3, label: "P3", priority: 3 },
	{ value: 4, label: "P4", priority: 4 },
] as const;

const labelOptions: readonly ListOption<string>[] = [
	{ value: "money", label: "@money", labelColor: "green", detail: "6 tasks" },
	{ value: "calls", label: "@calls", labelColor: "blue", detail: "3 tasks" },
	{
		value: "waiting",
		label: "@waiting",
		labelColor: "amber",
		detail: "2 tasks",
	},
	{
		value: "errands",
		label: "@errands",
		labelColor: "violet",
		detail: "4 tasks",
	},
];

const repeatOptions: readonly ListOption<string>[] = [
	{ value: "never", label: "Never" },
	{ value: "daily", label: "Every day" },
	{ value: "weekly", label: "Every week on Sunday" },
	{ value: "monthly", label: "Every month on the 1st" },
	{ value: "custom", label: "Custom" },
];

const reminderOptions: readonly ListOption<string>[] = [
	{ value: "at-time", label: "At the time of the task" },
	{ value: "ten-minutes", label: "10 minutes before" },
	{ value: "day-before", label: "1 day before" },
];

const specificReminder: ListOption<string> = {
	value: "at-10",
	label: "At 10:00",
};

type RowFixture = Omit<TaskRowProps, "checked" | "onCheckedChange"> & {
	initiallyChecked?: boolean;
};

const rows: readonly RowFixture[] = [
	{
		title: "Pay rent",
		priority: 1,
		scheduleText: "09:00 · repeats monthly",
		labels: [
			{ name: "@money", color: "green" },
			{ name: "@waiting", color: "amber" },
		],
		project: { name: "Home", color: "red" },
	},
	{
		title: "Review the pull request",
		priority: 2,
		selected: true,
		project: { name: "Work", color: "blue" },
	},
	{
		title: "Buy milk",
		priority: 4,
		initiallyChecked: true,
		scheduleText: "17:00",
		labels: [{ name: "@errands", color: "violet" }],
		project: { name: "Home", color: "red" },
	},
	{
		title: "Pick up the dry cleaning",
		priority: 3,
		pendingSync: true,
		subtasks: { done: 1, total: 3 },
		labels: [{ name: "@waiting", color: "amber" }],
		project: { name: "Personal", color: "green" },
	},
	{
		title:
			"Call the landlord about the broken heating in the bathroom before the weekend",
		priority: 2,
		scheduleText: "Tomorrow · 18:30",
		labels: [
			{ name: "@calls", color: "blue" },
			{ name: "@waiting", color: "amber" },
			{ name: "@waiting-for-the-building-management-company", color: "violet" },
		],
		project: {
			name: "Apartment renovation and kitchen repairs before the winter holidays",
			color: "amber",
		},
	},
];

const destinations: Record<TabId, { title: string; lines: readonly string[] }> =
	{
		today: {
			title: "Today",
			lines: [
				"Sun 22 Nov · 5 tasks left",
				"2 of 7 done",
				"Send the invoice to the client",
				"Pay rent",
				"Review the pull request",
			],
		},
		upcoming: { title: "Upcoming", lines: [] },
		search: { title: "Search", lines: [] },
		browse: { title: "Browse", lines: ["Inbox", "home-server · synced"] },
	};

export type GallerySection =
	| "components"
	| "rows"
	| "controls"
	| "pickers"
	| "navigation"
	| "overlays"
	| "overlays-quick-add"
	| "today"
	| "today-done"
	| "today-empty"
	| "today-tabs"
	| "upcoming"
	| "browse"
	| "search"
	| "search-picker"
	| "filter-edit"
	| "filter-view"
	| "inbox"
	| "project"
	| "archived"
	| "move-picker"
	| "quick-add"
	| "quick-add-plain"
	| "quick-add-project"
	| "quick-add-day"
	| "edit-project"
	| "delete-project"
	| "edit-label"
	| "task-detail"
	| "delete-task"
	| "due-picker"
	| "repeat-picker"
	| "priority-labels";

const titles: Record<GallerySection, string> = {
	components: "Component gallery",
	rows: "Task row gallery",
	controls: "Controls",
	pickers: "Pickers",
	navigation: "Navigation",
	overlays: "Overlays",
	"overlays-quick-add": "Overlays",
	today: "Today",
	"today-done": "Today",
	"today-empty": "Today",
	"today-tabs": "Today",
	upcoming: "Upcoming",
	browse: "Browse",
	search: "Search",
	"search-picker": "Search",
	"filter-edit": "New filter",
	"filter-view": "Browse",
	inbox: "Inbox",
	project: "Project",
	archived: "Project",
	"move-picker": "Inbox",
	"quick-add": "New task",
	"quick-add-plain": "New task",
	"quick-add-project": "New task",
	"quick-add-day": "New task",
	"edit-project": "Edit project",
	"delete-project": "Edit project",
	"edit-label": "Browse",
	"task-detail": "Task",
	"delete-task": "Task",
	"due-picker": "Due date",
	"repeat-picker": "Repeat",
	"priority-labels": "Priority and labels",
};

const todayData: Record<"today" | "today-done" | "today-empty", TodayData> = {
	today: mixedData,
	"today-done": allDoneData,
	"today-empty": emptyData,
};

const sampleText = "Pay rent every 1st at 9:00 p1 #Home @money";
const sampleToday = "2026-11-22";
const sampleParse: ParseView = {
	text: sampleText,
	title: "Pay rent #Home @money",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: {
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		text: "Every month on the 1st",
	},
	priority: 1,
	project: "Home",
	labels: ["money"],
	tokens: [
		{ kind: "recurrence", start: 9, end: 18 },
		{ kind: "time", start: 19, end: 26 },
		{ kind: "priority", start: 27, end: 29 },
		{ kind: "project", start: 30, end: 35 },
		{ kind: "label", start: 36, end: 42 },
	],
};

const m6Shown = shownKinds((name) =>
	["connect", "today", "quick-add"].includes(name),
);
const plainShown = shownKinds((name) => ["connect", "today"].includes(name));

type QuickAddFixture = {
	/** The text in the sheet; the sample parse text when not given. */
	text?: string;
	segments: HighlightSegment[];
	chips: QuickAddChip[];
	showTime: boolean;
};

const quickAddFixtures: Record<
	"quick-add" | "quick-add-plain",
	QuickAddFixture
> = {
	"quick-add": {
		segments: highlightSegments(sampleText, sampleParse.tokens, m6Shown),
		chips: quickAddChips(sampleParse, sampleToday, m6Shown),
		showTime: true,
	},
	"quick-add-plain": {
		segments: highlightSegments(sampleText, sampleParse.tokens, plainShown),
		chips: [],
		showTime: false,
	},
};

const homeProject = navList.projects.find(({ name }) => name === "Home");
const homeChoice: ProjectChoice | null =
	homeProject === undefined
		? null
		: { id: homeProject.id, name: homeProject.name, color: homeProject.color };

const projectsShown = shownKinds((name) =>
	[
		"connect",
		"today",
		"quick-add",
		"task-detail",
		"projects",
		"upcoming",
		"filters",
	].includes(name),
);

const projectQuickAddFixture: QuickAddFixture = {
	segments: highlightSegments(
		sampleText,
		sampleParse.tokens,
		projectsShown,
		homeChoice,
	),
	chips: quickAddChips(sampleParse, sampleToday, projectsShown, homeChoice),
	showTime: true,
};

/** Quick add opened from Upcoming with Thursday 26 Nov pressed: its date chip shows before any date is typed. */
const dayQuickAddFixture: QuickAddFixture = {
	text: "Call Anna",
	segments: highlightSegments("Call Anna", [], projectsShown),
	chips: [{ kind: "date", text: dueDayLabel("2026-11-26", sampleToday) }],
	showTime: true,
};

const galleryProjects: Pick<
	ProjectsBridge,
	"create" | "update" | "remove" | "cascade"
> = {
	create: async () => {
		throw new Error("gallery fixture");
	},
	update: async () => {
		throw new Error("gallery fixture");
	},
	remove: async () => ({ ok: true, value: null }),
	cascade: async () => ({
		ok: true,
		value: { tasks: 5, sections: 2, subProjects: 1 },
	}),
};

const galleryLabelBridge: Pick<ProjectsBridge, "updateLabel" | "removeLabel"> =
	{
		updateLabel: async () => {
			throw new Error("gallery fixture");
		},
		removeLabel: async () => ({ ok: true, value: null }),
	};

function EditProjectGallery({ deleting }: { deleting: boolean }) {
	const [confirm, setConfirm] = useState(deleting);
	if (homeProject === undefined) return null;
	return (
		<EditProjectScreen
			mode={{ kind: "edit", project: homeProject }}
			list={navList}
			projects={galleryProjects}
			deleting={confirm}
			onDeletingChange={setConfirm}
			onBack={() => {}}
			onSaved={() => {}}
			onDeleted={() => {}}
			onChanged={() => {}}
			onUnauthorized={async () => {}}
		/>
	);
}

function EditLabelGallery() {
	const [deleting, setDeleting] = useState(false);
	const label = navSnapshot.labels?.find(({ name }) => name === "money");
	if (label === undefined) return null;
	return (
		<>
			<NavGallery section="browse" />
			<EditLabelSheet
				open
				label={label}
				bridge={galleryLabelBridge}
				labels={async () => ({
					ok: true,
					value: [{ ...label, openTasks: 6 }],
				})}
				deleting={deleting}
				onDeletingChange={setDeleting}
				onClose={() => {}}
				onSaved={() => {}}
				onDeleted={() => {}}
				onChanged={() => {}}
				onShowTasks={() => {}}
				onUnauthorized={async () => {}}
			/>
		</>
	);
}

function TaskDetailGallery({
	confirm,
	onBack,
}: {
	confirm: boolean;
	onBack: () => void;
}) {
	return (
		<>
			<TaskDetailScreen
				detail={payRentInHome}
				today={DETAIL_TODAY}
				next={null}
				breadcrumb={{ text: "Home / Bills", color: "red", onPress() {} }}
				onClose={onBack}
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
			{confirm ? (
				<DeleteTaskConfirm
					open
					title={payRentInHome.title}
					subtasks={payRentInHome.subtaskItems.length}
					onCancel={() => {}}
					onConfirm={() => {}}
				/>
			) : null}
		</>
	);
}

const labelColors: readonly LabelColor[] = ["green", "blue", "amber", "violet"];

const initialLabels: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
		openTasks: 6,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a2",
		name: "calls",
		color: "blue",
		openTasks: 3,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a3",
		name: "waiting",
		color: "amber",
		openTasks: 2,
	},
	{
		id: "00000000-0000-4000-8000-0000000000a4",
		name: "errands",
		color: "violet",
		openTasks: 4,
	},
];

function PriorityLabelsGallery({ onBack }: { onBack: () => void }) {
	const [priority, setPriority] = useState<1 | 2 | 3 | 4>(1);
	const [labelList, setLabelList] = useState(initialLabels);
	const [selected, setSelected] = useState<string[]>(["money"]);
	return (
		<PriorityLabelsScreen
			priority={priority}
			onPriorityChange={setPriority}
			labels={labelList}
			selected={selected}
			pending={false}
			onToggle={(name) =>
				setSelected((current) =>
					current.includes(name)
						? current.filter((item) => item !== name)
						: [...current, name],
				)
			}
			onCreate={(name) => {
				setLabelList((current) => [
					...current,
					{
						id: `00000000-0000-4000-8000-0000000000c${current.length}`,
						name,
						color: labelColors[current.length % labelColors.length] ?? "green",
						openTasks: 0,
					},
				]);
				setSelected((current) => [...current, name]);
			}}
			onDone={onBack}
			onBack={onBack}
		/>
	);
}

export default function Gallery({
	section = "components",
	onBack,
	onOpenRows,
	onOpenControls,
	onOpenPickers,
	onOpenNavigation,
	onOpenOverlays,
}: {
	section?: GallerySection;
	onBack: () => void;
	onOpenRows?: () => void;
	onOpenControls?: () => void;
	onOpenPickers?: () => void;
	onOpenNavigation?: () => void;
	onOpenOverlays?: () => void;
}) {
	const header = (
		<>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Back"
				onPress={onBack}
				style={styles.back}
			>
				<Text style={styles.backText}>Back</Text>
			</Pressable>
			<Text accessibilityRole="header" style={styles.title}>
				{titles[section]}
			</Text>
		</>
	);

	if (section === "task-detail" || section === "delete-task") {
		return (
			<TaskDetailGallery confirm={section === "delete-task"} onBack={onBack} />
		);
	}

	if (section === "due-picker") {
		return (
			<>
				<TodayGallery data={mixedData} />
				<DateSheet
					open
					today="2026-11-22"
					dueDate="2026-11-23"
					dueTime="10:00"
					ruleText="Never"
					onRepeat={() => {}}
					onSet={() => {}}
					onClose={onBack}
				/>
			</>
		);
	}

	if (section === "repeat-picker") {
		return (
			<RepeatScreen
				dueDate="2026-11-01"
				dueTime="09:00"
				rule="FREQ=MONTHLY;BYMONTHDAY=1"
				today="2026-11-22"
				nextDueDate="2026-12-01"
				onDone={() => {}}
				onCancel={onBack}
			/>
		);
	}

	if (section === "priority-labels") {
		return <PriorityLabelsGallery onBack={onBack} />;
	}

	if (section === "quick-add" || section === "quick-add-plain") {
		return <QuickAddGallery fixture={quickAddFixtures[section]} />;
	}

	if (section === "quick-add-project") {
		return (
			<QuickAddGallery
				fixture={projectQuickAddFixture}
				hintText={quickAddHint({
					labels: true,
					projects: true,
					desktop: false,
				})}
			/>
		);
	}

	if (section === "quick-add-day") {
		return <QuickAddGallery fixture={dayQuickAddFixture} />;
	}

	if (section === "edit-project" || section === "delete-project") {
		return <EditProjectGallery deleting={section === "delete-project"} />;
	}

	if (section === "edit-label") {
		return <EditLabelGallery />;
	}

	if (
		section === "today" ||
		section === "today-done" ||
		section === "today-empty"
	) {
		return <TodayGallery data={todayData[section]} />;
	}

	if (
		section === "today-tabs" ||
		section === "upcoming" ||
		section === "browse" ||
		section === "inbox" ||
		section === "project" ||
		section === "archived" ||
		section === "move-picker"
	) {
		return <NavGallery section={section} />;
	}

	if (section === "search" || section === "search-picker") {
		return <SearchGallery picker={section === "search-picker"} />;
	}

	if (section === "filter-edit") {
		return <FilterEditGallery />;
	}

	if (section === "filter-view") {
		return <FilterViewGallery />;
	}

	if (section === "navigation") {
		return <NavigationExample header={header} />;
	}

	return (
		<ScrollView
			contentInsetAdjustmentBehavior="automatic"
			style={styles.screen}
			contentContainerStyle={styles.content}
			keyboardShouldPersistTaps="handled"
		>
			{header}

			{section === "components" && (
				<>
					<GalleryLink label="Task rows" onPress={onOpenRows} />
					<GalleryLink label="Controls" onPress={onOpenControls} />
					<GalleryLink label="Pickers" onPress={onOpenPickers} />
					<GalleryLink label="Navigation" onPress={onOpenNavigation} />
					<GalleryLink label="Overlays" onPress={onOpenOverlays} />
					<ComponentExamples />
				</>
			)}
			{section === "rows" && <RowExamples />}
			{section === "controls" && <ControlExamples />}
			{section === "pickers" && <PickerExamples />}
			{(section === "overlays" || section === "overlays-quick-add") && (
				<OverlaysGallery quickAddOpen={section === "overlays-quick-add"} />
			)}
		</ScrollView>
	);
}

function TodayGallery({ data }: { data: TodayData }) {
	const [snapshot] = useState(() => readySnapshot(data));
	const [showCompleted, setShowCompleted] = useState(false);
	return (
		<ConnectedShell
			limited={false}
			persisted
			onSignOut={() => {}}
			signOutPending={false}
			onCheckAgain={() => {}}
		>
			<TodayView
				snapshot={snapshot}
				showCompleted={showCompleted}
				onShowCompleted={setShowCompleted}
				onToggle={() => {}}
				onRetry={() => {}}
				{...(data === allDoneData ? { onPlanWeek: () => {} } : {})}
			/>
		</ConnectedShell>
	);
}

/** The first Upcoming week of the fixtures, read on Sunday 2026-11-22. */
const upcomingSnapshot: UpcomingSnapshot = {
	status: "ready",
	page: weekPage("2026-11-23", "2026-11-22"),
	days: weekPage("2026-11-23", "2026-11-22").days.map((day) => {
		const tasks = upcomingWeek.days.find((d) => d.date === day.date)?.tasks;
		return {
			day,
			rows: (tasks ?? []).map((task) => ({
				task,
				checked: false,
				pending: false,
			})),
			count: tasks?.length ?? 0,
			more: 0,
		};
	}),
	openCount: 4,
	failure: null,
	notice: null,
};

// Answers the section pages at once, so the move picker is full when photographed.
const sectionsPort: SectionsPort = {
	sections: async (after) => {
		const page = after === null ? sectionPages[0] : sectionPages[1];
		if (!page) throw new Error("fixture changed");
		return { ok: true, value: page };
	},
};

const searchClock = {
	now: () => new Date(SEARCH_NOW),
	timeZone: () => SEARCH_TZ,
};

function SearchGallery({ picker }: { picker: boolean }) {
	const [store] = useState(() => fixedSearchStore(searchReadySnapshot));
	return (
		<NavFrame
			tab="search"
			hasUpcoming
			hasFilters
			onTabChange={() => {}}
			onAdd={() => {}}
		>
			<ConnectedShell
				limited={false}
				persisted
				onSignOut={() => {}}
				signOutPending={false}
				onCheckAgain={() => {}}
				nav
			>
				<SearchScreen
					store={store}
					list={navList}
					labels={navLabels}
					clock={searchClock}
					onSaveAsFilter={() => {}}
				/>
			</ConnectedShell>
			{picker ? (
				<ChipSheet
					kind="project"
					draft={searchReadySnapshot.draft}
					list={navList}
					labels={navLabels}
					onChoose={() => {}}
					onClose={() => {}}
				/>
			) : null}
		</NavFrame>
	);
}

const FILTER_GALLERY_NAME = "This week at work";

// Fixed clock: its timers never fire, so the photographed day stays 2026-11-22.
const filtersClock = manualClock().clock;

function FilterEditGallery() {
	const [{ bridge }] = useState(() => fakeFiltersBridge());
	const [actions] = useState<{ current: FilterEditActions | null }>(() => ({
		current: null,
	}));
	useEffect(() => {
		actions.current?.setName(FILTER_GALLERY_NAME);
	}, [actions]);
	return (
		<FilterEditScreen
			mode={{
				kind: "new",
				draft: { text: "", conditions: { project: WORK_ID, due: "this-week" } },
			}}
			filters={bridge}
			list={navList}
			labels={navLabels}
			hasMcp
			clock={filtersClock}
			onBack={() => {}}
			onSaved={() => {}}
			onUnauthorized={async () => {}}
			actions={actions}
		/>
	);
}

function FilterViewGallery() {
	const [{ bridge }] = useState(() => fakeFiltersBridge());
	return (
		<NavFrame
			tab="browse"
			hasUpcoming
			hasFilters
			onTabChange={() => {}}
			onAdd={() => {}}
		>
			<ConnectedShell
				limited={false}
				persisted
				onSignOut={() => {}}
				signOutPending={false}
				onCheckAgain={() => {}}
				nav
			>
				<FilterScreen
					id={THIS_WEEK_ID}
					filters={bridge}
					tasks={{
						setCompleted: async () => {
							throw new Error("gallery fixture");
						},
					}}
					clock={filtersClock}
					onBack={() => {}}
					onEdit={() => {}}
					onChanged={() => {}}
					onUnauthorized={async () => {}}
				/>
			</ConnectedShell>
		</NavFrame>
	);
}

function NavGallery({
	section,
}: {
	section:
		| "today-tabs"
		| "upcoming"
		| "browse"
		| "inbox"
		| "project"
		| "archived"
		| "move-picker";
}) {
	const [snapshot] = useState(() => readySnapshot(projectsData));
	const [showCompleted, setShowCompleted] = useState(false);
	if (section === "upcoming") {
		// Not in the shell's ScrollView: the day list scrolls on its own.
		return (
			<NavFrame
				tab="upcoming"
				hasUpcoming
				onTabChange={() => {}}
				onAdd={() => {}}
			>
				<View style={styles.upcoming}>
					<Text accessibilityRole="header" style={styles.upcomingHeading}>
						WAW Tasks
					</Text>
					<UpcomingView
						snapshot={upcomingSnapshot}
						onToggle={() => {}}
						onRetry={() => {}}
						onPreviousWeek={() => {}}
						onNextWeek={() => {}}
						projectMarkers
					/>
				</View>
			</NavFrame>
		);
	}
	return (
		<NavFrame
			tab={section === "today-tabs" ? "today" : "browse"}
			hasUpcoming={section === "today-tabs" || section === "browse"}
			hasFilters={section === "today-tabs" || section === "browse"}
			onTabChange={() => {}}
			{...(section === "browse" ||
			section === "project" ||
			section === "archived"
				? {}
				: { onAdd: () => {} })}
		>
			<ConnectedShell
				limited={false}
				persisted
				onSignOut={() => {}}
				signOutPending={false}
				onCheckAgain={() => {}}
				nav
			>
				{section === "today-tabs" ? (
					<TodayView
						snapshot={snapshot}
						showCompleted={showCompleted}
						onShowCompleted={setShowCompleted}
						onToggle={() => {}}
						onRetry={() => {}}
						projectMarkers
					/>
				) : null}
				{section === "browse" ? (
					<BrowseScreen
						snapshot={navSnapshot}
						filters={browseFilters}
						onOpenInbox={() => {}}
						onRetry={() => {}}
						onSignOut={() => {}}
						signOutPending={false}
					/>
				) : null}
				{section === "inbox" || section === "move-picker" ? (
					<InboxList
						load={{ status: "ready", inbox: inboxData }}
						today={FIXTURE_DATE}
						completeFailed={false}
						pending={new Set()}
						onBack={() => {}}
						onRetry={() => {}}
						onComplete={() => {}}
						{...(section === "move-picker" ? { onMove: () => {} } : {})}
					/>
				) : null}
				{section === "move-picker" ? (
					<MoveSheet
						open
						list={moveList}
						sections={sectionsPort}
						current={{ projectId: null, sectionId: null }}
						onMove={async () => ({ ok: true, value: null })}
						onClose={() => {}}
					/>
				) : null}
				{section === "project" || section === "archived" ? (
					<ProjectList
						load={{
							status: "ready",
							view:
								section === "project" ? homeTasksFixture : archivedTasksFixture,
						}}
						today={FIXTURE_DATE}
						pending={new Set()}
						completeFailed={false}
						onBack={() => {}}
						onRetry={() => {}}
						onComplete={() => {}}
						{...(section === "project"
							? {
									addSection: async () => null,
									sectionMenu: () => ({
										deleteText: "",
										onRename: async () => null,
										onDelete: async () => null,
									}),
								}
							: { onUnarchive: async () => null })}
					/>
				) : null}
			</ConnectedShell>
		</NavFrame>
	);
}

function QuickAddGallery({
	fixture,
	hintText = QUICK_ADD_HINT,
}: {
	fixture: QuickAddFixture;
	hintText?: string;
}) {
	const initial = fixture.text ?? sampleText;
	const [text, setText] = useState(initial);
	const [manual, setManual] = useState<ManualFields>({});
	const unchanged = text === initial;
	return (
		<>
			<TodayGallery data={mixedData} />
			<QuickAddSheet
				open
				text={text}
				onTextChange={setText}
				segments={unchanged ? fixture.segments : [{ text, kind: null }]}
				chips={unchanged ? fixture.chips : []}
				manual={manual}
				onManualChange={setManual}
				showTime={fixture.showTime}
				today={sampleToday}
				hintText={hintText}
				pending={false}
				onSubmit={() => {}}
				onCancel={() => {}}
			/>
		</>
	);
}

function GalleryLink({
	label,
	onPress,
}: {
	label: string;
	onPress: (() => void) | undefined;
}) {
	return (
		<Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
			<Text style={styles.linkText}>{label}</Text>
		</Pressable>
	);
}

function ComponentExamples() {
	return (
		<>
			<Section caption="Project markers">
				{projects.map(({ color, name }) => (
					<View key={color} style={styles.project}>
						<ProjectMarker color={color} />
						<Text style={styles.projectName}>{name}</Text>
					</View>
				))}
			</Section>

			<Section caption="Label chips">
				<ChipRow on="bg" />
				<View style={styles.surface}>
					<ChipRow on="surface" />
				</View>
			</Section>

			<Section caption="Group headers">
				<GroupHeader label="Overdue" count={1} tone="overdue" />
				<GroupHeader label="Today" count={3} />
				<GroupHeader label="Today" count={0} />
				<GroupHeader label="Someday" />
			</Section>

			<Section caption="Progress">
				<ProgressBar done={0} total={7} />
				<ProgressBar done={2} total={7} />
				<ProgressBar done={7} total={7} />
				<ProgressBar done={0} total={0} />
				<Text style={styles.caption}>0 of 0: hidden</Text>
			</Section>
		</>
	);
}

function RowExamples() {
	return (
		<>
			<Section caption="Checkbox">
				<CheckboxExample label="Unchecked example" />
				<CheckboxExample label="Checked example" initiallyChecked />
			</Section>

			<Section caption="Task rows">
				<View>
					{rows.map((row) => (
						<RowExample key={row.title} {...row} />
					))}
				</View>
			</Section>
		</>
	);
}

function ControlExamples() {
	const [address, setAddress] = useState("https://tasks.example.com");
	const [token, setToken] = useState("example-only");
	const [tokenEdited, setTokenEdited] = useState(false);
	const [selected, setSelected] = useState("none");
	const action = (label: string) => ({
		label,
		onPress: () => setSelected(label),
	});

	return (
		<>
			<Section caption="Text inputs">
				<TextInput
					label="Server address"
					kind="url"
					value={address}
					onValueChange={setAddress}
					helperText="Enter its address to continue."
				/>
				<TextInput
					label="Access token"
					kind="token"
					value={token}
					onValueChange={(value) => {
						setToken(value);
						setTokenEdited(true);
					}}
					{...(!tokenEdited && { errorText: "Enter a valid access token." })}
				/>
			</Section>

			<Section caption="Banners">
				<Banner
					tone="warning"
					title="Working offline"
					message="3 changes are saved on this phone and will sync when the server is reachable."
					action={action("Retry")}
				/>
				<Banner
					tone="update"
					title="Your server needs an update"
					message="It runs API v1, this app supports v2. Newer features stay off until you update."
					action={action("How to update")}
				/>
				<Banner tone="success" title="Server reachable · API v1" />
			</Section>

			<Section caption="Buttons">
				<Button variant="primary" fullWidth {...action("Connect")} />
				<Button
					variant="secondary"
					fullWidth
					{...action("Continue with limited features")}
				/>
				<View style={styles.inlineButtons}>
					<Button variant="text" {...action("How to deploy with Docker")} />
					<Button
						variant="primary"
						size="compact"
						disabled
						{...action("Check again")}
					/>
				</View>
			</Section>

			<Text style={styles.selection}>Selected: {selected}</Text>
		</>
	);
}

function PickerExamples() {
	const [priority, setPriority] = useState<Priority | null>(1);
	const [chosenLabels, setChosenLabels] = useState<string[]>(["money"]);
	const [projectColor, setProjectColor] = useState<ProjectColor>("red");
	const [labelColor, setLabelColor] = useState<LabelColor>("green");
	const [repeat, setRepeat] = useState<string | null>("monthly");
	const [reminders, setReminders] = useState<string[]>([
		"at-time",
		"day-before",
	]);
	const [hasSpecificReminder, setHasSpecificReminder] = useState(false);
	const [selected, setSelected] = useState("none");

	const addSpecificReminder = () => {
		setHasSpecificReminder(true);
		setReminders((current) =>
			current.includes(specificReminder.value)
				? current
				: [...current, specificReminder.value],
		);
	};

	return (
		<>
			<Section caption="Priority">
				<SegmentedChoice
					label="Priority"
					options={priorities}
					value={priority}
					onValueChange={setPriority}
					helperText="P1 tasks rise to the top of Today. P4 is the default."
				/>
			</Section>

			<Section caption="Labels">
				<OptionList
					mode="multiple"
					label="Labels"
					options={labelOptions}
					value={chosenLabels}
					onValueChange={setChosenLabels}
					action={{
						label: "New label",
						onPress: () => setSelected("New label"),
					}}
				/>
				<Text style={styles.selection}>Selected: {selected}</Text>
			</Section>

			<Section caption="Project colour">
				<ColorSwatchPicker
					palette="project"
					label="Color"
					value={projectColor}
					onValueChange={setProjectColor}
				/>
				<View style={styles.project}>
					<ProjectMarker color={projectColor} />
					<Text style={styles.projectName}>Home</Text>
					<Text style={styles.caption}>5 tasks</Text>
				</View>
			</Section>

			<Section caption="Label colour">
				<ColorSwatchPicker
					palette="label"
					label="Label color"
					value={labelColor}
					onValueChange={setLabelColor}
				/>
				<View style={styles.chips}>
					<LabelChip name="@money" color={labelColor} />
				</View>
			</Section>

			<Section caption="Repeat">
				<OptionList
					mode="single"
					label="Repeat"
					options={repeatOptions}
					value={repeat}
					onValueChange={setRepeat}
					helperText="Next one appears after you complete this one: Tue 1 Dec, 09:00."
				/>
			</Section>

			<Section caption="Reminders">
				<OptionList
					mode="multiple"
					label="Reminders"
					options={
						hasSpecificReminder
							? [...reminderOptions, specificReminder]
							: reminderOptions
					}
					value={reminders}
					onValueChange={setReminders}
					action={{
						label: "At a specific time",
						onPress: addSpecificReminder,
					}}
				/>
			</Section>
		</>
	);
}

// The tab bar sits below the scroll view, not over it, so it hides no content.
function NavigationExample({ header }: { header: ReactNode }) {
	const [activeTab, setActiveTab] = useState<TabId>("today");
	const [added, setAdded] = useState(false);
	const { title, lines } = destinations[activeTab];

	return (
		<View style={styles.screen}>
			<ScrollView
				contentInsetAdjustmentBehavior="automatic"
				style={styles.screen}
				contentContainerStyle={styles.content}
			>
				{header}
				<Text accessibilityRole="header" style={styles.destination}>
					{title}
				</Text>
				{lines.map((line) => (
					<Text key={line} style={styles.sample}>
						{line}
					</Text>
				))}
				{added && <Text style={styles.selection}>Selected: Add task</Text>}
			</ScrollView>
			<TabBar
				activeTab={activeTab}
				onTabChange={setActiveTab}
				{...(activeTab === "today" && { onAdd: () => setAdded(true) })}
			/>
		</View>
	);
}

function CheckboxExample({
	label,
	initiallyChecked = false,
}: {
	label: string;
	initiallyChecked?: boolean;
}) {
	const [checked, setChecked] = useState(initiallyChecked);

	return (
		<View style={styles.example}>
			<Checkbox checked={checked} label={label} onCheckedChange={setChecked} />
			<Text style={styles.exampleLabel}>{label}</Text>
		</View>
	);
}

function RowExample({ initiallyChecked = false, ...row }: RowFixture) {
	const [checked, setChecked] = useState(initiallyChecked);

	return <TaskRow {...row} checked={checked} onCheckedChange={setChecked} />;
}

function Section({
	caption,
	children,
}: {
	caption: string;
	children: ReactNode;
}) {
	return (
		<View style={styles.section}>
			<Text style={styles.caption}>{caption}</Text>
			{children}
		</View>
	);
}

function ChipRow({ on }: { on: NonNullable<LabelChipProps["on"]> }) {
	return (
		<View style={styles.chips}>
			{labels.map(({ color, name }) => (
				<LabelChip key={color} name={name} color={color} on={on} />
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	screen: {
		flex: 1,
		backgroundColor: theme.color.bg,
	},
	upcoming: {
		flex: 1,
		gap: theme.space.dialogPadding,
		// As the shell: clears the status bar.
		paddingTop: 72,
		paddingHorizontal: theme.space.sheetPadding,
		backgroundColor: theme.color.bg,
	},
	upcomingHeading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	content: {
		padding: 20,
		gap: 20,
	},
	back: {
		alignSelf: "flex-start",
		justifyContent: "center",
		minWidth: theme.size.touchTarget,
		minHeight: theme.size.touchTarget,
	},
	link: {
		alignSelf: "flex-start",
		justifyContent: "center",
		minHeight: theme.size.touchTarget,
	},
	linkText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color["accent-text"],
	},
	example: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.chipInline,
	},
	inlineButtons: {
		flexDirection: "row",
		flexWrap: "wrap",
		alignItems: "center",
		gap: theme.space.chipInline,
	},
	selection: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	exampleLabel: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	backText: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color["accent-text"],
	},
	title: {
		fontSize: theme.type.screen,
		fontFamily: fontFamilies.headingSemibold,
		color: theme.color.ink,
	},
	destination: {
		fontSize: theme.type.bodyMax,
		fontFamily: fontFamilies.headingSemibold,
		color: theme.color.ink,
	},
	sample: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	section: {
		gap: theme.space.chipInline,
	},
	caption: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	project: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.chipInline,
	},
	projectName: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	chips: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: theme.space.chipInline,
	},
	surface: {
		padding: theme.space.chipInline,
		backgroundColor: theme.color.surface,
	},
});
