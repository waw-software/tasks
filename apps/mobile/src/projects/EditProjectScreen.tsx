import type { ConnectResult, ProjectsBridge } from "@waw/api-contract/connect";
import type {
	NewProjectInput,
	ProjectListView,
	ProjectPatch,
	ProjectView,
} from "@waw/api-contract/today";
import {
	checkProjectName,
	type NameError,
	nextProjectColor,
	parentOptions,
} from "@waw/api-contract/today";
import { type ProjectColor, theme } from "@waw/design-tokens";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail";
import { Button } from "../ui/Button";
import { Checkbox } from "../ui/Checkbox";
import { ColorSwatchPicker } from "../ui/ColorSwatchPicker";
import { OptionList } from "../ui/OptionList";
import { ProjectMarker } from "../ui/ProjectMarker";
import { TextInput } from "../ui/TextInput";
import {
	type DeleteProjectActions,
	DeleteProjectConfirm,
} from "./DeleteProjectConfirm";

export const NAME_TAKEN_TEXT = "A project with this name exists";
export const PROJECT_LIMIT_TEXT = "You can have at most 500 projects.";

const NAME_ERRORS: Record<NameError, string> = {
	blank: "Type a name for the project.",
	"too-long": "The name is too long. Use at most 120 characters.",
	"control-character": "The name has characters that cannot be saved.",
	malformed: "The name has characters that cannot be saved.",
};

const TOP_LEVEL = "";

export type EditProjectMode =
	| { kind: "edit"; project: ProjectView }
	| { kind: "new"; existing: number };

export type EditProjectScreenProps = {
	mode: EditProjectMode;
	list: ProjectListView;
	projects: Pick<ProjectsBridge, "create" | "update" | "remove" | "cascade">;
	deleting: boolean;
	onDeletingChange(deleting: boolean): void;
	onBack(): void;
	onSaved(): void;
	onDeleted(): void;
	onChanged(): void;
	onUnauthorized(): Promise<void>;
	actions?: { current: DeleteProjectActions | null };
};

export function EditProjectScreen(
	p: EditProjectScreenProps,
): React.JSX.Element {
	const project = p.mode.kind === "edit" ? p.mode.project : null;
	const [name, setName] = useState(project?.name ?? "");
	const [color, setColor] = useState<ProjectColor>(
		project?.color ??
			nextProjectColor(p.mode.kind === "new" ? p.mode.existing : 0),
	);
	const [parentId, setParentId] = useState(project?.parentId ?? TOP_LEVEL);
	const [pinned, setPinned] = useState(project?.pinned ?? false);
	const [pending, setPending] = useState(false);
	const [nameError, setNameError] = useState<string | undefined>();
	const [failed, setFailed] = useState<string | null>(null);
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const hasKids =
		project !== null &&
		p.list.projects.some((other) => other.parentId === project.id);
	const options = [
		{ value: TOP_LEVEL, label: "None, top level", disabled: hasKids },
		...parentOptions(p.list, null)
			.filter((option) => option.id !== project?.id)
			.map((option) => ({
				value: option.id,
				label: option.name,
				disabled: hasKids,
			})),
	];

	async function send<T>(
		call: () => Promise<ConnectResult<T>>,
	): Promise<boolean> {
		setPending(true);
		setNameError(undefined);
		setFailed(null);
		let result: ConnectResult<T>;
		try {
			result = await call();
		} catch {
			result = { ok: false, error: "invalid-response" };
		}
		p.onChanged();
		// Back left the screen while the request ran: refresh only.
		if (!mounted.current) return result.ok;
		setPending(false);
		if (result.ok) {
			p.onSaved();
			return true;
		}
		if (result.error === "name-taken") setNameError(NAME_TAKEN_TEXT);
		else if (result.error === "limit-reached") setFailed(PROJECT_LIMIT_TEXT);
		else setFailed(SAVE_ERROR_TEXT);
		if (result.error === "unauthorized") await p.onUnauthorized();
		return false;
	}

	async function save() {
		const checked = checkProjectName(name);
		if (!checked.ok) {
			setFailed(null);
			setNameError(NAME_ERRORS[checked.error]);
			return;
		}
		if (project === null) {
			const body: NewProjectInput = { name: checked.name, color };
			if (parentId !== TOP_LEVEL) body.parentId = parentId;
			if (pinned) body.pinned = true;
			await send(() => p.projects.create(body));
			return;
		}
		const patch: ProjectPatch = {};
		if (checked.name !== project.name) patch.name = checked.name;
		if (color !== project.color) patch.color = color;
		if ((parentId === TOP_LEVEL ? null : parentId) !== project.parentId) {
			patch.parentId = parentId === TOP_LEVEL ? null : parentId;
		}
		if (pinned !== project.pinned) patch.pinned = pinned;
		if (Object.keys(patch).length === 0) {
			p.onSaved();
			return;
		}
		await send(() => p.projects.update(project.id, patch));
	}

	return (
		<View style={styles.screen}>
			<View style={styles.header}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Back"
					onPress={p.onBack}
					style={styles.touch}
				>
					<Text style={styles.backIcon}>‹</Text>
				</Pressable>
				<Text accessibilityRole="header" style={styles.title}>
					{project === null ? "New project" : "Edit project"}
				</Text>
				<Button
					variant="primary"
					size="compact"
					label={project === null ? "Add project" : "Save"}
					disabled={pending}
					onPress={() => void save()}
				/>
			</View>
			<ScrollView contentContainerStyle={styles.body}>
				{project !== null && (
					<View style={styles.summary}>
						<ProjectMarker color={project.color} />
						<Text style={styles.summaryName}>{project.name}</Text>
						<View style={styles.spacer} />
						<Text style={styles.muted}>
							{`${project.openTasks} ${project.openTasks === 1 ? "task" : "tasks"}`}
						</Text>
					</View>
				)}
				<TextInput
					label="Name"
					value={name}
					onValueChange={setName}
					{...(nameError !== undefined && { errorText: nameError })}
				/>
				<ColorSwatchPicker
					label="Color"
					palette="project"
					value={color}
					onValueChange={setColor}
				/>
				<OptionList
					label="Inside another project"
					mode="single"
					options={options}
					value={parentId}
					onValueChange={setParentId}
				/>
				<View style={styles.pinRow}>
					<Checkbox
						label="Pin to the top of Browse"
						checked={pinned}
						onCheckedChange={setPinned}
					/>
					<Pressable
						accessible={false}
						importantForAccessibility="no-hide-descendants"
						onPress={() => setPinned(!pinned)}
						style={styles.pinText}
					>
						<Text style={styles.pinLabel}>Pin to the top of Browse</Text>
					</Pressable>
				</View>
				{failed !== null && <Text style={styles.error}>{failed}</Text>}
				{project !== null && (
					<View style={styles.bottom}>
						<View style={styles.half}>
							<Button
								variant="secondary"
								label="Archive"
								fullWidth
								disabled={pending}
								onPress={() =>
									void send(() =>
										p.projects.update(project.id, { archived: true }),
									)
								}
							/>
						</View>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Delete project"
							onPress={() => p.onDeletingChange(true)}
							style={[styles.half, styles.delete]}
						>
							<Text style={styles.deleteText}>Delete project</Text>
						</Pressable>
					</View>
				)}
			</ScrollView>
			{project !== null && (
				<DeleteProjectConfirm
					open={p.deleting}
					project={{ id: project.id, name: project.name }}
					projects={p.projects}
					onCancel={() => p.onDeletingChange(false)}
					onDeleted={p.onDeleted}
					onChanged={p.onChanged}
					onUnauthorized={p.onUnauthorized}
					{...(p.actions !== undefined && { actions: p.actions })}
				/>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: theme.color.bg },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: 4,
		paddingHorizontal: 8,
	},
	touch: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	backIcon: { fontSize: 34, lineHeight: 38, color: theme.color.ink },
	title: {
		flex: 1,
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	body: { gap: 20, padding: 16 },
	summary: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		padding: 12,
		borderRadius: theme.radius.card,
		backgroundColor: theme.color.surface,
	},
	summaryName: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	colorField: { gap: theme.space.fieldGap },
	fieldLabel: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	spacer: { flex: 1 },
	muted: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.meta,
		color: theme.color["accent-text"],
	},
	pinRow: { flexDirection: "row", alignItems: "center", gap: 8 },
	pinText: {
		flex: 1,
		minHeight: theme.size.touchTarget,
		justifyContent: "center",
	},
	pinLabel: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	bottom: { flexDirection: "row", gap: 12, marginTop: 8 },
	half: { flex: 1 },
	delete: {
		minHeight: theme.size.mobilePrimary,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.primary,
		backgroundColor: theme.color.bg,
	},
	deleteText: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.bodyMax,
		color: theme.color["accent-text"],
	},
});
