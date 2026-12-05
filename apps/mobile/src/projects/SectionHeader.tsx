import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

export type SectionMenu = {
	deleteText: string;
	onRename(name: string): Promise<string | null>;
	onDelete(): Promise<string | null>;
};

export type SectionHeaderProps = {
	title: string;
	count: number;
	section: { id: string; name: string } | null;
	menu?: SectionMenu;
};

export type SectionNameFieldProps = {
	initial: string;
	submitLabel: string;
	onSubmit(name: string): Promise<string | null>;
	onCancel(): void;
};

export function SectionNameField(p: SectionNameFieldProps): React.JSX.Element {
	const [text, setText] = useState(p.initial);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit() {
		if (pending) return;
		setPending(true);
		setError(null);
		const result = await p.onSubmit(text);
		setPending(false);
		setError(result);
	}

	return (
		<View style={styles.field}>
			<TextInput
				accessibilityLabel="Section name"
				autoFocus
				returnKeyType="done"
				editable={!pending}
				value={text}
				onChangeText={setText}
				onSubmitEditing={() => void submit()}
				style={styles.input}
			/>
			{error === null ? null : (
				<Text accessibilityRole="alert" style={styles.error}>
					{error}
				</Text>
			)}
			<View style={styles.actions}>
				<Button
					variant="secondary"
					label="Cancel"
					disabled={pending}
					onPress={p.onCancel}
				/>
				<Button
					variant="primary"
					label={p.submitLabel}
					disabled={pending}
					onPress={() => void submit()}
				/>
			</View>
		</View>
	);
}

export function SectionHeader(p: SectionHeaderProps): React.JSX.Element {
	const [actionsOpen, setActionsOpen] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const { menu, section } = p;

	if (menu !== undefined && section !== null && renaming) {
		return (
			<SectionNameField
				initial={section.name}
				submitLabel="Save"
				onSubmit={async (name) => {
					const result = await menu.onRename(name);
					if (result === null) setRenaming(false);
					return result;
				}}
				onCancel={() => setRenaming(false)}
			/>
		);
	}

	async function confirmDelete() {
		if (menu === undefined || deleting) return;
		setDeleting(true);
		setDeleteError(null);
		const result = await menu.onDelete();
		setDeleting(false);
		if (result === null) {
			setConfirmOpen(false);
		} else {
			setDeleteError(result);
		}
	}

	return (
		<View style={styles.row}>
			<View
				accessible
				accessibilityRole="header"
				accessibilityLabel={`${p.title} ${p.count}`}
				style={styles.titleRow}
			>
				<Text style={styles.title}>{p.title}</Text>
				<Text style={styles.count}>{p.count}</Text>
			</View>
			{menu !== undefined && section !== null && (
				<>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={`Section actions for ${section.name}`}
						onPress={() => setActionsOpen(true)}
						style={styles.touch}
					>
						<Text style={styles.dots}>…</Text>
					</Pressable>
					<Sheet
						open={actionsOpen}
						title={section.name}
						onDismiss={() => setActionsOpen(false)}
						dismissOnBackdrop
					>
						<View style={styles.menu}>
							<Button
								variant="secondary"
								fullWidth
								label="Rename"
								onPress={() => {
									setActionsOpen(false);
									setRenaming(true);
								}}
							/>
							<Button
								variant="secondary"
								fullWidth
								label="Delete"
								onPress={() => {
									setActionsOpen(false);
									setDeleteError(null);
									setConfirmOpen(true);
								}}
							/>
						</View>
					</Sheet>
					<Sheet
						open={confirmOpen}
						title="Delete section"
						onDismiss={() => setConfirmOpen(false)}
						dismissOnBackdrop
						footer={
							<View style={styles.actions}>
								<Button
									variant="secondary"
									label="Cancel"
									onPress={() => setConfirmOpen(false)}
								/>
								<Button
									variant="primary"
									label="Delete"
									disabled={deleting}
									onPress={() => void confirmDelete()}
								/>
							</View>
						}
					>
						<Text style={styles.body}>{menu.deleteText}</Text>
						{deleteError === null ? null : (
							<Text accessibilityRole="alert" style={styles.error}>
								{deleteError}
							</Text>
						)}
					</Sheet>
				</>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	row: {
		flexDirection: "row",
		alignItems: "center",
		minHeight: 44,
		gap: 4,
	},
	titleRow: {
		flex: 1,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		minHeight: 44,
	},
	title: {
		fontFamily: fontFamilies.headingSemibold,
		fontSize: theme.type.sectionMin,
		color: theme.color.ink,
	},
	count: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.muted,
	},
	touch: {
		width: 44,
		height: 44,
		alignItems: "center",
		justifyContent: "center",
	},
	dots: {
		fontSize: 24,
		color: theme.color.ink,
	},
	menu: { gap: theme.space.overlayGap },
	field: { gap: theme.space.overlayGap },
	input: {
		minHeight: 44,
		paddingHorizontal: theme.space.bannerInline,
		borderWidth: theme.size.controlBorder,
		borderColor: theme.color["border-strong"],
		borderRadius: theme.radius.card,
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
	actions: {
		flexDirection: "row",
		justifyContent: "flex-end",
		gap: 8,
	},
	error: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMin,
		color: theme.color.ink,
	},
	body: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
});
