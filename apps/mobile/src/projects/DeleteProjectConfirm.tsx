import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import { deleteProjectConfirm } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

export const CASCADE_ERROR_TEXT = "Couldn't load what will be deleted.";

export type DeleteProjectActions = { confirmDelete(): boolean };
export type DeleteProjectConfirmProps = {
	open: boolean;
	project: { id: string; name: string };
	projects: Pick<ProjectsBridge, "cascade" | "remove">;
	onCancel(): void;
	onDeleted(): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	actions?: { current: DeleteProjectActions | null };
};

type CascadeCounts = Parameters<typeof deleteProjectConfirm>[1];
type Load =
	| { status: "loading" }
	| { status: "ready"; counts: NonNullable<CascadeCounts> }
	| { status: "error" };

export function DeleteProjectConfirm(
	p: DeleteProjectConfirmProps,
): React.JSX.Element {
	const [load, setLoad] = useState<Load>({ status: "loading" });
	const [attempt, setAttempt] = useState(0);
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);
	const pendingRef = useRef(false);
	const mounted = useRef(true);
	const opening = useRef(0);
	const latest = useRef(p);
	latest.current = p;
	const loadRef = useRef<Load>(load);
	loadRef.current = load;

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new opening, project or retry reloads the counts
	useEffect(() => {
		opening.current += 1;
		const mine = opening.current;
		pendingRef.current = false;
		setPending(false);
		setFailed(false);
		setLoad({ status: "loading" });
		if (!p.open) return;
		void (async () => {
			let reply: Awaited<ReturnType<ProjectsBridge["cascade"]>>;
			try {
				reply = await latest.current.projects.cascade(
					latest.current.project.id,
				);
			} catch {
				reply = { ok: false, error: "unreachable" };
			}
			if (!mounted.current || opening.current !== mine) return;
			if (reply.ok) {
				setLoad({ status: "ready", counts: reply.value });
				return;
			}
			if (reply.error === "unauthorized") {
				void latest.current.onUnauthorized();
				return;
			}
			setLoad({ status: "error" });
		})();
		return () => {
			opening.current += 1;
		};
	}, [p.open, p.project.id, attempt]);

	async function confirm(): Promise<void> {
		const { project, projects } = latest.current;
		pendingRef.current = true;
		setPending(true);
		setFailed(false);
		const mine = opening.current;
		let result: ConnectResult<null>;
		try {
			result = await projects.remove(project.id);
		} catch {
			result = { ok: false, error: "unreachable" };
		}
		if (!mounted.current || opening.current !== mine) return;
		pendingRef.current = false;
		setPending(false);
		if (result.ok) {
			latest.current.onChanged();
			latest.current.onDeleted();
			return;
		}
		if (result.error === "unauthorized") {
			void latest.current.onUnauthorized();
			return;
		}
		setFailed(true);
		latest.current.onChanged();
	}

	function confirmDelete(): boolean {
		if (loadRef.current.status !== "ready" || pendingRef.current) return false;
		void confirm();
		return true;
	}

	const { actions } = p;
	// biome-ignore lint/correctness/useExhaustiveDependencies: confirmDelete reads refs only
	useEffect(() => {
		if (!actions) return;
		actions.current = { confirmDelete };
		return () => {
			actions.current = null;
		};
	}, [actions]);

	const counts = load.status === "ready" ? load.counts : null;
	const title = deleteProjectConfirm(p.project.name, null);
	const body = deleteProjectConfirm(p.project.name, counts)
		.slice(title.length)
		.trim();

	return (
		<Sheet
			open={p.open}
			title={title}
			onDismiss={() => {
				if (!pending) p.onCancel();
			}}
		>
			<View style={styles.body}>
				{body !== "" && <Text style={styles.copy}>{body}</Text>}
				{load.status === "loading" && (
					<Text style={styles.muted}>Loading…</Text>
				)}
				{load.status === "error" && (
					<View style={styles.notice}>
						<Text accessibilityRole="alert" style={styles.warning}>
							{CASCADE_ERROR_TEXT}
						</Text>
						<Button
							variant="text"
							size="compact"
							label="Retry"
							onPress={() => setAttempt((n) => n + 1)}
						/>
					</View>
				)}
				{failed && (
					<Text accessibilityRole="alert" style={styles.warning}>
						{SAVE_ERROR_TEXT}
					</Text>
				)}
				<View style={styles.buttons}>
					<Button
						variant="primary"
						label="Delete"
						disabled={load.status !== "ready" || pending}
						onPress={confirmDelete}
					/>
					<Button
						variant="secondary"
						label="Cancel"
						disabled={pending}
						onPress={p.onCancel}
					/>
				</View>
			</View>
		</Sheet>
	);
}

const styles = StyleSheet.create({
	body: { gap: theme.space.optionGap },
	notice: { gap: theme.space.optionGap },
	buttons: { flexDirection: "row", gap: theme.space.optionGap },
	copy: {
		fontFamily: fontFamilies.bodyRegular,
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
