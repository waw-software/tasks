import { deleteConfirm } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

export type DeleteTaskConfirmProps = {
	open: boolean;
	title: string;
	subtasks: number;
	onCancel(): void;
	onConfirm(): void;
};

export function DeleteTaskConfirm({
	open,
	title,
	subtasks,
	onCancel,
	onConfirm,
}: DeleteTaskConfirmProps): React.JSX.Element {
	const c = deleteConfirm(title, subtasks);
	return (
		<Sheet
			open={open}
			title={c.title}
			onDismiss={() => onCancel()}
			dismissOnBackdrop
			footer={
				<View style={styles.footer}>
					<Button variant="secondary" label="Cancel" onPress={onCancel} />
					<Button variant="primary" label="Delete" onPress={onConfirm} />
				</View>
			}
		>
			{c.body === null ? null : <Text style={styles.body}>{c.body}</Text>}
		</Sheet>
	);
}

const styles = StyleSheet.create({
	footer: {
		flexDirection: "row",
		justifyContent: "flex-end",
		gap: 8,
	},
	body: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.ink,
	},
});
