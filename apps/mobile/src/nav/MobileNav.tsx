// The tab bar, Today and the Browse stack of the connected app (the server lists projects).
import type { ProjectsBridge, TasksBridge } from "@waw/api-contract/connect";
import { type ReactNode, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
	ConnectedShell,
	type ConnectedShellProps,
} from "../connect/ConnectedShell";
import { InboxScreen } from "../projects/InboxScreen";
import { ProjectScreen } from "../projects/ProjectScreen";
import { TabBar, type TabId } from "../ui/TabBar";
import { BrowseScreen } from "./BrowseScreen";
import type { NavHandle } from "./useNav";

export type NavState =
	| { tab: "today" }
	| { tab: "browse"; stack: ("inbox" | { project: string })[] };

export const NAV_TABS: readonly TabId[] = ["today", "browse"];

export function NavFrame(p: {
	tab: "today" | "browse";
	onTabChange(tab: "today" | "browse"): void;
	onAdd?: () => void;
	children: ReactNode;
}): React.JSX.Element {
	return (
		<View style={styles.fill}>
			{p.children}
			<TabBar
				tabs={NAV_TABS}
				activeTab={p.tab}
				onTabChange={(tab) => {
					if (tab === "today" || tab === "browse") p.onTabChange(tab);
				}}
				{...(p.onAdd ? { onAdd: p.onAdd } : {})}
			/>
		</View>
	);
}

export type MobileNavProps = {
	nav: NavHandle;
	projects: ProjectsBridge;
	/** Not wrapped: Inbox reports its own changes through onChanged. */
	tasks: TasksBridge;
	today: ReactNode;
	shell: Omit<ConnectedShellProps, "children" | "nav" | "onAddTask">;
	onAdd(): void;
	changes: number;
	onChanged(): void;
	completionDate(): string;
	onUnauthorized(): Promise<void>;
	onOpenTask?: (id: string) => void;
	onPairPhone?: () => void;
};

export function MobileNav(p: MobileNavProps): React.JSX.Element {
	const [state, setState] = useState<NavState>({ tab: "today" });
	const { refresh } = p.nav;

	// On mount and after every change, on any tab: the status is known before Browse opens.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes` is the trigger
	useEffect(() => {
		refresh();
	}, [p.changes, refresh]);

	const top = state.tab === "browse" ? state.stack.at(-1) : undefined;
	const showsAdd = state.tab === "today" || top === "inbox";

	function changeTab(tab: "today" | "browse") {
		if (tab === "today") {
			setState({ tab: "today" });
			return;
		}
		setState({ tab: "browse", stack: [] });
		refresh();
	}

	function pop() {
		setState((s) =>
			s.tab === "browse" ? { tab: "browse", stack: s.stack.slice(0, -1) } : s,
		);
	}

	function push(entry: "inbox" | { project: string }) {
		setState((s) =>
			s.tab === "browse" ? { tab: "browse", stack: [...s.stack, entry] } : s,
		);
	}

	return (
		<NavFrame
			tab={state.tab}
			onTabChange={changeTab}
			{...(showsAdd ? { onAdd: p.onAdd } : {})}
		>
			<ConnectedShell {...p.shell} nav>
				<View style={state.tab === "today" ? styles.fill : styles.hidden}>
					{p.today}
				</View>
				{state.tab === "browse" && top === undefined ? (
					<BrowseScreen
						snapshot={p.nav.snapshot}
						onOpenInbox={() => push("inbox")}
						onOpenProject={(id) => push({ project: id })}
						onRetry={refresh}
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
				{typeof top === "object" ? (
					<ProjectScreen
						key={top.project}
						id={top.project}
						projects={p.projects}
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
			</ConnectedShell>
		</NavFrame>
	);
}

const styles = StyleSheet.create({
	fill: { flex: 1 },
	hidden: { display: "none" },
});
