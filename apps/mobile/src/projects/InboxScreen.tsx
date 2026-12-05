import type {
	ConnectError,
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type {
	InboxView,
	ProjectListView,
	TaskView,
} from "@waw/api-contract/today";
import { dueDayLabel, inboxHeader } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { TaskRow } from "../ui/TaskRow";
import { type MoveChoice, MoveSheet } from "./MoveSheet";

export const INBOX_NOTE =
	"Everything you capture without a project lands here. Sort it when you have a minute.";
export const INBOX_EMPTY = "Inbox is empty.";

const LOADING = "Loading…";
const UNREACHABLE = "The server did not answer. Try again.";
const FAILED = "Something went wrong. Try again.";
const RETRY = "Retry";

export type InboxLoad =
	| { status: "loading" }
	| { status: "error"; error: ConnectError }
	| { status: "ready"; inbox: InboxView };

export type InboxListProps = {
	load: InboxLoad;
	today: string;
	completeFailed: boolean;
	pending: ReadonlySet<string>;
	onBack(): void;
	onRetry(): void;
	onComplete(id: string): void;
	onOpen?: (id: string) => void;
	onMove?: (id: string) => void;
};

function scheduleTextOf(task: TaskView, today: string): string {
	if (task.dueDate === null) return "No date";
	const day = dueDayLabel(task.dueDate, today);
	return task.dueTime ? `${day} ${task.dueTime}` : day;
}

export function InboxList(p: InboxListProps): React.JSX.Element {
	const { load } = p;
	const retry = { label: RETRY, onPress: p.onRetry };

	return (
		<ScrollView
			testID="inbox"
			contentInsetAdjustmentBehavior="automatic"
			style={styles.screen}
			contentContainerStyle={styles.content}
		>
			<View style={styles.header}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Back"
					onPress={p.onBack}
					style={styles.touch}
				>
					<Text style={styles.backIcon}>‹</Text>
				</Pressable>
				<Text accessibilityRole="header" style={styles.heading}>
					Inbox
				</Text>
				<View style={styles.spacer} />
				{load.status === "ready" && (
					<Text style={styles.muted}>{inboxHeader(load.inbox.count)}</Text>
				)}
			</View>
			<Text style={styles.note}>{INBOX_NOTE}</Text>
			{p.completeFailed && (
				<Banner tone="warning" title={FAILED} action={retry} />
			)}
			{load.status === "loading" ||
			(load.status === "error" && load.error === "unauthorized") ? (
				<Text style={styles.muted}>{LOADING}</Text>
			) : load.status === "error" ? (
				<Banner
					tone="warning"
					title={load.error === "unreachable" ? UNREACHABLE : FAILED}
					action={retry}
				/>
			) : load.inbox.tasks.length === 0 ? (
				<Text style={styles.muted}>{INBOX_EMPTY}</Text>
			) : (
				load.inbox.tasks.map((task) => {
					const open = p.onOpen;
					const move = p.onMove;
					return (
						<View key={task.id} style={styles.taskLine}>
							<View style={styles.taskRow}>
								<TaskRow
									title={task.title}
									priority={task.priority}
									checked={false}
									disabled={p.pending.has(task.id)}
									scheduleText={scheduleTextOf(task, p.today)}
									labels={(task.labels ?? []).map((label) => ({
										name: `@${label.name}`,
										color: label.color,
									}))}
									{...(open !== undefined
										? { onOpen: () => open(task.id) }
										: {})}
									onCheckedChange={() => {
										if (!p.pending.has(task.id)) p.onComplete(task.id);
									}}
								/>
							</View>
							{move !== undefined && (
								<Button
									variant="secondary"
									size="compact"
									label="Move"
									onPress={() => move(task.id)}
								/>
							)}
						</View>
					);
				})
			)}
		</ScrollView>
	);
}

export type InboxScreenProps = {
	list: ProjectListView | null;
	projects: ProjectsBridge;
	tasks: TasksBridge;
	changes: number;
	today(): string;
	onBack(): void;
	onChanged(): void;
	onLoadFailed(error: ConnectError): void;
	onUnauthorized(): Promise<void>;
	onOpenTask?: (id: string) => void;
};

export function InboxScreen(p: InboxScreenProps): React.JSX.Element {
	const [load, setLoad] = useState<InboxLoad>({ status: "loading" });
	const [completeFailed, setCompleteFailed] = useState(false);
	const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
	const [moving, setMoving] = useState<string | null>(null);
	const request = useRef(0);
	const latest = useRef(p);
	latest.current = p;

	const reload = useCallback(async () => {
		const mine = ++request.current;
		let result: ConnectResult<InboxView>;
		try {
			result = await latest.current.projects.inbox();
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		if (mine !== request.current) return;
		if (result.ok) {
			setLoad({ status: "ready", inbox: result.value });
			return;
		}
		setLoad({ status: "error", error: result.error });
		if (result.error === "unauthorized") {
			await latest.current.onUnauthorized();
		} else {
			latest.current.onLoadFailed(result.error);
		}
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes` re-reads the Inbox.
	useEffect(() => {
		void reload();
		return () => {
			request.current += 1;
		};
	}, [reload, p.changes]);

	async function complete(id: string) {
		setPending((set) => new Set(set).add(id));
		let result: ConnectResult<TaskView>;
		try {
			result = await p.tasks.setCompleted(id, true, p.today());
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		setPending((set) => {
			const next = new Set(set);
			next.delete(id);
			return next;
		});
		setCompleteFailed(!result.ok);
		if (!result.ok && result.error === "unauthorized") {
			await latest.current.onUnauthorized();
		}
		latest.current.onChanged();
	}

	async function move(choice: MoveChoice): Promise<ConnectResult<unknown>> {
		const id = moving;
		if (id === null) return { ok: false, error: "invalid-response" };
		let result: ConnectResult<unknown>;
		try {
			result = await latest.current.projects.move(
				id,
				{ projectId: choice.projectId, sectionId: choice.sectionId },
				latest.current.today(),
			);
		} catch {
			result = { ok: false, error: "unreachable" };
		}
		if (!result.ok && result.error === "unauthorized") {
			await latest.current.onUnauthorized();
		}
		latest.current.onChanged();
		return result;
	}

	return (
		<>
			<InboxList
				load={load}
				today={p.today()}
				completeFailed={completeFailed}
				pending={pending}
				onBack={p.onBack}
				onRetry={() => {
					setCompleteFailed(false);
					void reload();
				}}
				onComplete={(id) => void complete(id)}
				onMove={setMoving}
				{...(p.onOpenTask !== undefined ? { onOpen: p.onOpenTask } : {})}
			/>
			<MoveSheet
				open={moving !== null}
				list={p.list}
				sections={p.projects}
				current={{ projectId: null, sectionId: null }}
				onMove={move}
				onClose={() => setMoving(null)}
			/>
		</>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg },
	content: {
		gap: theme.space.overlayGap,
		paddingBottom: theme.space.navigationBottom,
	},
	header: { flexDirection: "row", alignItems: "center", gap: 4 },
	touch: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: { fontSize: 34, lineHeight: 38, color: theme.color.ink },
	heading: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.screen,
		color: theme.color.ink,
	},
	spacer: { flex: 1 },
	taskLine: { flexDirection: "row", alignItems: "center" },
	taskRow: { flex: 1 },
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	note: {
		padding: theme.space.bannerInline,
		borderRadius: theme.radius.card,
		backgroundColor: theme.color.surface,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color["ink-2"],
	},
});
