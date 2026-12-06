import {
	defaultPressedDay,
	scheduleTextOf,
	type UpcomingDayRows,
	type UpcomingSnapshot,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	type LayoutChangeEvent,
	Pressable,
	SectionList,
	StyleSheet,
	Text,
	View,
} from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { TaskRow } from "../ui/TaskRow";
import { WeekStrip } from "./WeekStrip";

export type UpcomingViewProps = {
	snapshot: UpcomingSnapshot;
	onToggle(id: string, completed: boolean): void;
	onRetry(): void;
	onPreviousWeek(): void;
	onNextWeek(): void;
	/** Given with the capability task-detail: the title opens the task. */
	onOpen?(id: string): void;
	/** Given with the capability projects: a row shows its project. */
	projectMarkers?: boolean;
	/** Told the pressed day whenever it changes; for quick add's default day. */
	onPressedChange?(date: string | null): void;
	/** Filled while mounted with the call that presses the nth day of the strip; for the dev actions. */
	actions?: { current: UpcomingViewActions | null };
};

/** What the dev actions do on the view; false = no such open day. */
export type UpcomingViewActions = {
	press(n: number): boolean;
};

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";
// A week is at most seven headers and their rows: all of them draw at once.
const DRAWN_AT_ONCE = 60;

type DaySection = UpcomingDayRows & {
	date: string;
	data: UpcomingDayRows["rows"];
};

type DayList = SectionList<UpcomingDayRows["rows"][number], DaySection>;
/** What the list reports about the rows and headers on the screen. */
type Viewable = { viewableItems: readonly { section?: unknown }[] };

/** What the list reports when a jump lands on a row it has not measured. */
type ScrollFailure = { index: number; averageItemLength: number };
// The wait for the layout of the rows the first scroll brought in.
const RETRY_JUMP_MS = 50;
// A scroll started by a tap that no scroll-end event closes is closed by this wait.
const TAP_SCROLL_MS = 1000;

const dayTitle = ({ day, rows }: UpcomingDayRows): string => {
	const notes = [
		...(day.note !== null ? [day.note] : []),
		...(rows.length === 0 ? ["Nothing planned"] : []),
	];
	return [day.listLabel, ...notes].join(" · ");
};

function Content({
	snapshot,
	onToggle,
	onRetry,
	onOpen,
	projectMarkers,
	pressed,
	list,
	onViewable,
	onScrollFailed,
	onListLayout,
	onUserScroll,
	onScrollEnd,
	listHeight,
}: UpcomingViewProps & {
	pressed: string | null;
	list: React.RefObject<DayList | null>;
	onViewable(info: Viewable): void;
	onScrollFailed(info: ScrollFailure): void;
	onListLayout(event: LayoutChangeEvent): void;
	/** A drag begins: the user scrolls again. */
	onUserScroll(): void;
	/** A scroll came to rest. */
	onScrollEnd(): void;
	/** The measured height of the list; null before it is known. */
	listHeight: number | null;
}): React.JSX.Element {
	const retry = { label: RETRY, onPress: onRetry };
	if (
		snapshot.status === "loading" ||
		(snapshot.status === "error" && snapshot.error === "unauthorized")
	) {
		return <Text style={styles.muted}>{LOADING}</Text>;
	}
	if (snapshot.status === "error") {
		return (
			<Banner
				tone="warning"
				title={snapshot.error === "unreachable" ? UNREACHABLE : FAILED}
				action={retry}
			/>
		);
	}
	const sections: DaySection[] = snapshot.days
		.filter((entry) => entry.day.state === "open")
		.map((entry) => ({ ...entry, date: entry.day.date, data: entry.rows }));
	return (
		<>
			{snapshot.failure === "toggle" ? (
				<Banner tone="warning" title={FAILED} action={retry} />
			) : null}
			<SectionList
				ref={list}
				style={styles.list}
				sections={sections}
				// The list also asks for the key of a section, for a visible header or footer.
				keyExtractor={(item) =>
					"task" in item ? item.task.id : `day:${(item as DaySection).date}`
				}
				extraData={pressed}
				initialNumToRender={DRAWN_AT_ONCE}
				onViewableItemsChanged={onViewable}
				onScrollToIndexFailed={onScrollFailed}
				onLayout={onListLayout}
				onScrollBeginDrag={onUserScroll}
				onScrollEndDrag={onScrollEnd}
				onMomentumScrollEnd={onScrollEnd}
				// Room below the last day, so that its header can scroll to the top.
				{...(listHeight === null
					? {}
					: {
							ListFooterComponent: (
								<View testID="upcoming-footer" style={{ height: listHeight }} />
							),
						})}
				stickySectionHeadersEnabled={false}
				renderSectionHeader={({ section }) => (
					<Text accessibilityRole="header" style={styles.dayHeader}>
						{dayTitle(section)}
					</Text>
				)}
				renderSectionFooter={({ section }) =>
					section.more > 0 ? (
						<Text testID="upcoming-more" style={styles.muted}>
							and {section.more} more
						</Text>
					) : null
				}
				renderItem={({ item, section }) => {
					const scheduleText = scheduleTextOf(item.task, section.date);
					return (
						<TaskRow
							title={item.task.title}
							priority={item.task.priority}
							checked={item.checked}
							{...(scheduleText !== undefined ? { scheduleText } : {})}
							{...(projectMarkers === true && item.task.project
								? {
										project: {
											name: item.task.project.name,
											color: item.task.project.color,
										},
									}
								: {})}
							labels={(item.task.labels ?? []).map((label) => ({
								name: `@${label.name}`,
								color: label.color,
							}))}
							{...(item.task.subtasks !== undefined
								? { subtasks: item.task.subtasks }
								: {})}
							{...(onOpen !== undefined
								? { onOpen: () => onOpen(item.task.id) }
								: {})}
							onCheckedChange={(checked) => onToggle(item.task.id, checked)}
						/>
					);
				}}
			/>
		</>
	);
}

export function UpcomingView(props: UpcomingViewProps): React.JSX.Element {
	const { snapshot, onPreviousWeek, onNextWeek, onPressedChange, actions } =
		props;
	const { page } = snapshot;
	// The pressed day is the one tapped or scrolled to; another week starts at its first open day.
	const [chosen, setChosen] = useState<string | null>(null);
	const pressed = page.days.some(
		(day) => day.state === "open" && day.date === chosen,
	)
		? chosen
		: defaultPressedDay(page);
	const list = useRef<DayList>(null);
	const open = page.days.filter((day) => day.state === "open");

	const target = useRef(0);
	const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(
		() => () => {
			if (retry.current !== null) clearTimeout(retry.current);
		},
		[],
	);
	const jump = useCallback(
		() =>
			list.current?.scrollToLocation({
				sectionIndex: target.current,
				itemIndex: 0,
				viewPosition: 0,
			}),
		[],
	);
	// A scroll started by a tap runs: the days it passes do not become the pressed one.
	const tapScroll = useRef(false);
	const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const endTapScroll = useCallback(() => {
		tapScroll.current = false;
		if (tapTimer.current !== null) clearTimeout(tapTimer.current);
		tapTimer.current = null;
	}, []);
	const holdTapScroll = useCallback(() => {
		tapScroll.current = true;
		if (tapTimer.current !== null) clearTimeout(tapTimer.current);
		tapTimer.current = setTimeout(endTapScroll, TAP_SCROLL_MS);
	}, [endTapScroll]);
	useEffect(
		() => () => {
			if (tapTimer.current !== null) clearTimeout(tapTimer.current);
		},
		[],
	);
	const [listHeight, setListHeight] = useState<number | null>(null);
	const pressDay = (date: string) => {
		setChosen(date);
		target.current = open.findIndex((day) => day.date === date);
		holdTapScroll();
		jump();
	};
	const latestPressed = useRef(onPressedChange);
	latestPressed.current = onPressedChange;
	useEffect(() => {
		latestPressed.current?.(pressed);
	}, [pressed]);
	useEffect(() => {
		if (actions === undefined) return;
		actions.current = {
			press(n) {
				const day = page.days[n - 1];
				if (day === undefined || day.state !== "open") return false;
				pressDay(day.date);
				return true;
			},
		};
		return () => {
			actions.current = null;
		};
	});
	// A row that is not measured yet: scroll toward it, then jump once the rows around it have a layout.
	const onScrollFailed = useCallback(
		({ index, averageItemLength }: ScrollFailure) => {
			list.current
				?.getScrollResponder()
				?.scrollTo({ y: averageItemLength * index, animated: false });
			holdTapScroll();
			if (retry.current !== null) clearTimeout(retry.current);
			retry.current = setTimeout(jump, RETRY_JUMP_MS);
		},
		[jump, holdTapScroll],
	);
	// The list wants one callback for its whole life.
	const onViewable = useCallback(({ viewableItems }: Viewable) => {
		if (tapScroll.current) return;
		const section = viewableItems[0]?.section as DaySection | undefined;
		if (section !== undefined) setChosen(section.date);
	}, []);
	const onListLayout = useCallback((event: LayoutChangeEvent) => {
		setListHeight(event.nativeEvent.layout.height);
	}, []);

	return (
		<View testID="upcoming" style={styles.root}>
			<View style={styles.titleRow}>
				<Text accessibilityRole="header" style={styles.heading}>
					Upcoming
				</Text>
				<Text style={styles.muted}>{page.monthLabel}</Text>
			</View>
			<View style={styles.paging}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Previous week"
					accessibilityState={{ disabled: page.previous === null }}
					disabled={page.previous === null}
					onPress={onPreviousWeek}
					style={styles.pageButton}
				>
					<Text style={styles.pageArrow}>‹</Text>
				</Pressable>
				<View style={styles.stripBox}>
					<WeekStrip
						page={page}
						pressed={pressed}
						onPressDay={pressDay}
						onPreviousWeek={onPreviousWeek}
						onNextWeek={onNextWeek}
					/>
				</View>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Next week"
					accessibilityState={{ disabled: page.next === null }}
					disabled={page.next === null}
					onPress={onNextWeek}
					style={styles.pageButton}
				>
					<Text style={styles.pageArrow}>›</Text>
				</Pressable>
			</View>
			<Content
				{...props}
				pressed={pressed}
				list={list}
				onViewable={onViewable}
				onScrollFailed={onScrollFailed}
				onListLayout={onListLayout}
				onUserScroll={endTapScroll}
				onScrollEnd={endTapScroll}
				listHeight={listHeight}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	root: {
		flex: 1,
		gap: theme.space.sidebarGroupGap,
	},
	// Takes the height the header and the strip leave: the list scrolls itself.
	list: {
		flex: 1,
	},
	titleRow: {
		flexDirection: "row",
		alignItems: "baseline",
		justifyContent: "space-between",
	},
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	paging: {
		flexDirection: "row",
		alignItems: "center",
	},
	stripBox: {
		flex: 1,
	},
	pageButton: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
	},
	pageArrow: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	dayHeader: {
		paddingTop: theme.space.taskRowBlock,
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.group,
		letterSpacing: theme.type.groupLetterSpacing,
		color: theme.color.muted,
	},
});
