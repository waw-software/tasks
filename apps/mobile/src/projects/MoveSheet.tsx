import type { ConnectResult } from "@waw/api-contract/connect";
import {
	createSectionLoader,
	type MoveRow,
	moveRows,
	type ProjectListView,
	type ProjectRefView,
	type SectionsPort,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import {
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";
import { ProjectMarker } from "../ui/ProjectMarker";
import { Sheet } from "../ui/Sheet";

export const SECTIONS_ERROR_TEXT = "Couldn't load all sections.";
export const MOVE_ERROR_TEXT =
	"Couldn't move the task. Check the connection and try again.";

export type MovePlace = { projectId: string | null; sectionId: string | null };
export type MoveChoice = MovePlace & {
	project: ProjectRefView | null;
	section: { id: string; name: string } | null;
};
export type MoveSheetProps = {
	open: boolean;
	list: ProjectListView | null;
	sections: SectionsPort;
	current: MovePlace;
	onMove(choice: MoveChoice): Promise<ConnectResult<unknown>>;
	onClose(): void;
};

const EMPTY_LIST: ProjectListView = {
	projects: [],
	counts: { inbox: 0, today: 0 },
};

function rowKey(row: MoveRow): string {
	return row.kind === "inbox" ? "inbox" : `${row.kind}:${row.id}`;
}

function rowName(row: MoveRow): string {
	return row.kind === "inbox" ? "Inbox" : row.name;
}

function isCurrent(row: MoveRow, current: MovePlace): boolean {
	if (row.kind === "inbox") {
		return current.projectId === null && current.sectionId === null;
	}
	if (row.kind === "project") {
		return current.projectId === row.id && current.sectionId === null;
	}
	return current.sectionId === row.id;
}

export function MoveSheet(p: MoveSheetProps): React.JSX.Element {
	const loader = useMemo(() => createSectionLoader(p.sections), [p.sections]);
	const load = useSyncExternalStore(loader.subscribe, loader.snapshot);
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);
	const pendingRef = useRef(false);
	const mounted = useRef(true);
	const opening = useRef(0);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	useEffect(() => {
		// A new opening, or a close, ends whatever move the last opening started.
		opening.current += 1;
		pendingRef.current = false;
		setPending(false);
		setFailed(false);
		if (!p.open) return;
		loader.start();
		return () => {
			opening.current += 1;
			loader.cancel();
		};
	}, [p.open, loader]);

	const list = p.list ?? EMPTY_LIST;
	const rows = moveRows(list, load.sections);
	const depthOf = new Map<string, number>();
	for (const row of rows) {
		if (row.kind === "project") depthOf.set(row.id, row.depth);
	}
	// A section sits one step deeper than its project, sub-projects included.
	const indentOf = (row: MoveRow): number =>
		row.kind === "section"
			? (depthOf.get(row.projectId) ?? 0) + 1
			: row.kind === "project"
				? row.depth
				: 0;

	function choiceFor(row: MoveRow): MoveChoice {
		if (row.kind === "inbox") {
			return { projectId: null, sectionId: null, project: null, section: null };
		}
		if (row.kind === "project") {
			return {
				projectId: row.id,
				sectionId: null,
				project: { id: row.id, name: row.name, color: row.color },
				section: null,
			};
		}
		const project = list.projects.find((q) => q.id === row.projectId);
		return {
			projectId: row.projectId,
			sectionId: row.id,
			project: project
				? { id: project.id, name: project.name, color: project.color }
				: null,
			section: { id: row.id, name: row.name },
		};
	}

	async function choose(row: MoveRow) {
		if (pendingRef.current) return;
		if (isCurrent(row, p.current)) {
			p.onClose();
			return;
		}
		const startedIn = opening.current;
		pendingRef.current = true;
		setPending(true);
		setFailed(false);
		let result: ConnectResult<unknown>;
		try {
			result = await p.onMove(choiceFor(row));
		} catch {
			result = { ok: false, error: "unreachable" };
		}
		if (!mounted.current || opening.current !== startedIn) return;
		pendingRef.current = false;
		setPending(false);
		if (result.ok) {
			p.onClose();
		} else {
			setFailed(true);
		}
	}

	return (
		<Sheet open={p.open} title="Move to" onDismiss={() => p.onClose()}>
			<View>
				{rows.map((row) => (
					<MoveRowView
						key={rowKey(row)}
						row={row}
						indent={indentOf(row)}
						current={isCurrent(row, p.current)}
						pending={pending}
						onPress={() => {
							void choose(row);
						}}
					/>
				))}
				{load.state === "loading" && (
					<View style={styles.row}>
						<Text style={styles.muted}>Loading sections…</Text>
					</View>
				)}
				{load.state === "error" && (
					<View style={styles.notice}>
						<Text style={styles.warning}>{SECTIONS_ERROR_TEXT}</Text>
						<Button
							variant="text"
							size="compact"
							label="Retry"
							onPress={() => loader.retry()}
						/>
					</View>
				)}
				{failed && (
					<Text accessibilityRole="alert" style={styles.warning}>
						{MOVE_ERROR_TEXT}
					</Text>
				)}
			</View>
		</Sheet>
	);
}

function MoveRowView({
	row,
	indent,
	current,
	pending,
	onPress,
}: {
	row: MoveRow;
	indent: number;
	current: boolean;
	pending: boolean;
	onPress(): void;
}) {
	const name = rowName(row);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={name}
			accessibilityState={{ disabled: pending }}
			disabled={pending}
			onPress={onPress}
			style={[styles.row, { paddingLeft: indent * theme.space.dialogInset }]}
		>
			{row.kind === "project" && <ProjectMarker color={row.color} />}
			<Text style={styles.name}>{name}</Text>
			{current && <Text style={styles.muted}>Current</Text>}
		</Pressable>
	);
}

const styles = StyleSheet.create({
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.space.optionGap,
		minHeight: theme.size.touchTarget,
	},
	notice: {
		gap: theme.space.optionGap,
	},
	name: {
		flex: 1,
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	warning: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.warning,
	},
});
