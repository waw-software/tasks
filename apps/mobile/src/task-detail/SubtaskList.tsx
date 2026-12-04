import {
	checkTaskTitle,
	type SubtaskView,
	subtasksHeader,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Checkbox } from "../ui/Checkbox";

export type SubtaskListProps = {
	items: SubtaskView[];
	onAdd(title: string): void;
	onToggle(id: string, completed: boolean): void;
	onRename(id: string, title: string): void;
	onDelete(id: string): void;
};

type RenameFieldProps = {
	item: SubtaskView;
	onRename(id: string, title: string): void;
	onDone(): void;
};

function RenameField({ item, onRename, onDone }: RenameFieldProps) {
	const [draft, setDraft] = useState(item.title);
	const live = useRef(true);

	function commit() {
		if (!live.current) return;
		live.current = false;
		const check = checkTaskTitle(draft);
		if (check.ok && check.title !== item.title) {
			onRename(item.id, check.title);
		}
		onDone();
	}

	function cancel() {
		if (!live.current) return;
		live.current = false;
		onDone();
	}

	return (
		<TextInput
			accessibilityLabel="Subtask title"
			autoFocus
			value={draft}
			onChangeText={setDraft}
			submitBehavior="submit"
			returnKeyType="done"
			onSubmitEditing={commit}
			onBlur={commit}
			onAccessibilityEscape={cancel}
			style={[styles.field, styles.fieldFlex]}
		/>
	);
}

function AddField({ onAdd }: { onAdd(title: string): void }) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState("");

	if (!open) {
		return (
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Add subtask"
				onPress={() => setOpen(true)}
				style={styles.add}
			>
				<Text style={styles.addText}>+</Text>
				<Text style={styles.addText}>Add subtask</Text>
			</Pressable>
		);
	}

	function submit() {
		const title = draft.trim();
		if (title === "") return;
		onAdd(title);
		setDraft("");
	}

	return (
		<TextInput
			accessibilityLabel="New subtask"
			autoFocus
			value={draft}
			onChangeText={setDraft}
			submitBehavior="submit"
			returnKeyType="done"
			onSubmitEditing={submit}
			onAccessibilityEscape={() => {
				setOpen(false);
				setDraft("");
			}}
			style={styles.field}
		/>
	);
}

export function SubtaskList({
	items,
	onAdd,
	onToggle,
	onRename,
	onDelete,
}: SubtaskListProps): React.JSX.Element {
	const [renaming, setRenaming] = useState<string | null>(null);
	const done = items.filter((item) => item.completedAt !== null).length;

	return (
		<View>
			<Text accessibilityRole="header" style={styles.header}>
				{subtasksHeader(done, items.length)}
			</Text>
			{items.map((item) => {
				const checked = item.completedAt !== null;
				return (
					<View key={item.id} style={styles.row}>
						<Checkbox
							checked={checked}
							label={item.title}
							onCheckedChange={(next) => onToggle(item.id, next)}
						/>
						{renaming === item.id ? (
							<RenameField
								item={item}
								onRename={onRename}
								onDone={() => setRenaming(null)}
							/>
						) : (
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={item.title}
								onPress={() => setRenaming(item.id)}
								style={styles.titleButton}
							>
								<Text style={[styles.title, checked && styles.titleDone]}>
									{item.title}
								</Text>
							</Pressable>
						)}
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={`Delete subtask “${item.title}”`}
							onPress={() => onDelete(item.id)}
							style={styles.delete}
						>
							<View
								accessibilityElementsHidden
								importantForAccessibility="no-hide-descendants"
								style={[styles.stroke, styles.strokeDown]}
							/>
							<View
								accessibilityElementsHidden
								importantForAccessibility="no-hide-descendants"
								style={[styles.stroke, styles.strokeUp]}
							/>
						</Pressable>
					</View>
				);
			})}
			<AddField onAdd={onAdd} />
		</View>
	);
}

const styles = StyleSheet.create({
	header: {
		fontFamily: fontFamilies.bodySemibold,
		fontSize: theme.type.meta,
		color: theme.color.muted,
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
	},
	titleButton: {
		flex: 1,
		minHeight: theme.size.touchTarget,
		justifyContent: "center",
	},
	title: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	titleDone: {
		color: theme.color.muted,
		textDecorationLine: "line-through",
	},
	delete: {
		width: theme.size.touchTarget,
		height: theme.size.touchTarget,
		alignItems: "center",
		justifyContent: "center",
	},
	stroke: {
		position: "absolute",
		width: theme.size.navIcon,
		height: theme.size.focusRing,
		backgroundColor: theme.color.muted,
	},
	strokeDown: {
		transform: [{ rotate: "45deg" }],
	},
	strokeUp: {
		transform: [{ rotate: "-45deg" }],
	},
	add: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		minHeight: theme.size.touchTarget,
	},
	addText: {
		fontFamily: fontFamilies.bodyMedium,
		fontSize: theme.type.bodyMax,
		color: theme.color["accent-text"],
	},
	field: {
		minHeight: theme.size.touchTarget,
		paddingHorizontal: theme.space.inputInline,
		borderWidth: theme.size.controlBorder,
		borderRadius: theme.radius.input,
		borderColor: theme.color["border-strong"],
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	fieldFlex: {
		flex: 1,
	},
});
