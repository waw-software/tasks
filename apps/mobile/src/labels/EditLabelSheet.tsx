import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import {
	checkLabelName,
	deleteLabelConfirm,
	type LabelCountView,
	type LabelHue,
	type LabelPatch,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail";
import { Button } from "../ui/Button";
import { ColorSwatchPicker } from "../ui/ColorSwatchPicker";
import { Sheet } from "../ui/Sheet";
import { TextInput } from "../ui/TextInput";

export const LABEL_NAME_TAKEN_TEXT = "A label with this name exists";
export const LABEL_NAME_ERROR_TEXT =
	"Use 1 to 64 letters, digits, _ or - for the label name.";
export const LABEL_LOAD_ERROR_TEXT =
	"Couldn't load the label. Check the connection and try again.";

export type EditLabelActions = {
	confirmDelete(): boolean;
	showTasks(): boolean;
};

export type EditLabelSheetProps = {
	open: boolean;
	label: { id: string; name: string; color: LabelHue };
	bridge: Pick<ProjectsBridge, "updateLabel" | "removeLabel">;
	labels(): Promise<ConnectResult<LabelCountView[]>>;
	deleting: boolean;
	onDeletingChange(deleting: boolean): void;
	onClose(): void;
	onSaved(): void;
	onDeleted(): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	onShowTasks?: () => void;
	actions?: { current: EditLabelActions | null };
};

type Load =
	| { state: "loading" }
	| { state: "error" }
	| { state: "ready"; tasks: number };

export function EditLabelSheet(p: EditLabelSheetProps): React.JSX.Element {
	const [name, setName] = useState(p.label.name);
	const [color, setColor] = useState<LabelHue>(p.label.color);
	const [pending, setPending] = useState(false);
	const [nameError, setNameError] = useState<string | undefined>();
	const [failed, setFailed] = useState<string | null>(null);
	const [load, setLoad] = useState<Load>({ state: "loading" });
	const [attempt, setAttempt] = useState(0);
	const [removing, setRemoving] = useState(false);
	const [removeFailed, setRemoveFailed] = useState(false);
	const loadRef = useRef(load);
	loadRef.current = load;
	const props = useRef(p);
	props.current = p;

	const showConfirm = p.open && p.deleting;

	useEffect(() => {
		if (!showConfirm) return;
		// The attempt number makes a Retry load again.
		void attempt;
		let current = true;
		setLoad({ state: "loading" });
		setRemoveFailed(false);
		void (async () => {
			let result: ConnectResult<LabelCountView[]>;
			try {
				result = await props.current.labels();
			} catch {
				result = { ok: false, error: "invalid-response" };
			}
			if (!current) return;
			if (!result.ok) {
				setLoad({ state: "error" });
				if (result.error === "unauthorized") {
					await props.current.onUnauthorized();
				}
				return;
			}
			const found = result.value.find(
				(item) => item.id === props.current.label.id,
			);
			setLoad(
				found
					? { state: "ready", tasks: found.tasks ?? found.openTasks }
					: { state: "error" },
			);
		})();
		return () => {
			current = false;
		};
	}, [showConfirm, attempt]);

	async function confirmDelete(): Promise<boolean> {
		if (removing || loadRef.current.state !== "ready") return false;
		setRemoving(true);
		setRemoveFailed(false);
		let result: ConnectResult<null>;
		try {
			result = await p.bridge.removeLabel(p.label.id);
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		setRemoving(false);
		if (result.ok) {
			p.onChanged();
			p.onDeleted();
			return true;
		}
		setRemoveFailed(true);
		if (result.error === "unauthorized") await p.onUnauthorized();
		return false;
	}

	if (p.actions) {
		p.actions.current = {
			confirmDelete: () => {
				if (!p.deleting || loadRef.current.state !== "ready") return false;
				void confirmDelete();
				return true;
			},
			showTasks: () => {
				if (!p.open || p.deleting || p.onShowTasks === undefined) return false;
				onShowTasks();
				return true;
			},
		};
	}
	useEffect(() => {
		const holder = props.current.actions;
		return () => {
			if (holder) holder.current = null;
		};
	}, []);

	function onShowTasks(): void {
		p.onShowTasks?.();
	}

	async function save() {
		const checked = checkLabelName(name);
		if (!checked.ok) {
			setFailed(null);
			setNameError(LABEL_NAME_ERROR_TEXT);
			return;
		}
		const patch: LabelPatch = {};
		if (checked.name !== p.label.name) patch.name = checked.name;
		if (color !== p.label.color) patch.color = color;
		if (Object.keys(patch).length === 0) {
			p.onSaved();
			return;
		}
		setPending(true);
		setNameError(undefined);
		setFailed(null);
		let result: ConnectResult<unknown>;
		try {
			result = await p.bridge.updateLabel(p.label.id, patch);
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		setPending(false);
		p.onChanged();
		if (result.ok) {
			p.onSaved();
			return;
		}
		if (result.error === "name-taken") setNameError(LABEL_NAME_TAKEN_TEXT);
		else setFailed(SAVE_ERROR_TEXT);
		if (result.error === "unauthorized") await p.onUnauthorized();
	}

	return (
		<Sheet open={p.open} title="Edit label" onDismiss={() => p.onClose()}>
			{showConfirm ? (
				<View style={styles.body}>
					{load.state === "ready" && (
						<Text style={styles.copy}>
							{deleteLabelConfirm(p.label.name, load.tasks)}
						</Text>
					)}
					{load.state === "loading" && (
						<Text style={styles.muted}>Loading the label…</Text>
					)}
					{load.state === "error" && (
						<View style={styles.body}>
							<Text style={styles.error}>{LABEL_LOAD_ERROR_TEXT}</Text>
							<Button
								variant="text"
								size="compact"
								label="Retry"
								onPress={() => setAttempt((n) => n + 1)}
							/>
						</View>
					)}
					{removeFailed && <Text style={styles.error}>{SAVE_ERROR_TEXT}</Text>}
					<Button
						variant="primary"
						label="Delete"
						fullWidth
						disabled={load.state !== "ready" || removing}
						onPress={() => void confirmDelete()}
					/>
					<Button
						variant="secondary"
						label="Cancel"
						fullWidth
						onPress={() => p.onDeletingChange(false)}
					/>
				</View>
			) : (
				<View style={styles.body}>
					<TextInput
						label="Name"
						value={name}
						onValueChange={setName}
						{...(nameError !== undefined && { errorText: nameError })}
					/>
					<ColorSwatchPicker
						label="Color"
						palette="label"
						value={color}
						onValueChange={setColor}
					/>
					{failed !== null && <Text style={styles.error}>{failed}</Text>}
					<Button
						variant="primary"
						label="Save"
						fullWidth
						disabled={pending}
						onPress={() => void save()}
					/>
					{p.onShowTasks !== undefined && (
						<Button
							variant="secondary"
							label="Show tasks"
							fullWidth
							onPress={onShowTasks}
						/>
					)}
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Delete label"
						onPress={() => p.onDeletingChange(true)}
						style={styles.delete}
					>
						<Text style={styles.deleteText}>Delete label</Text>
					</Pressable>
				</View>
			)}
		</Sheet>
	);
}

const styles = StyleSheet.create({
	body: { gap: 16 },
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
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color["accent-text"],
	},
	delete: {
		minHeight: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
	},
	deleteText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMin,
		color: theme.project.red,
	},
});
