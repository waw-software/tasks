import { deleteConfirm } from "@waw/api-contract/today";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";

export type DeleteTaskDialogProps = {
	open: boolean;
	title: string;
	subtasks: number;
	onCancel(): void;
	onConfirm(): void;
};

export function DeleteTaskDialog({
	open,
	title,
	subtasks,
	onCancel,
	onConfirm,
}: DeleteTaskDialogProps): React.JSX.Element {
	const confirm = deleteConfirm(title, subtasks);
	return (
		<Dialog
			open={open}
			title={confirm.title}
			onDismiss={onCancel}
			footer={
				<div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
					<Button variant="secondary" label="Cancel" onPress={onCancel} />
					<Button variant="primary" label="Delete" onPress={onConfirm} />
				</div>
			}
		>
			{confirm.body === null ? null : (
				<p style={{ margin: 0 }}>{confirm.body}</p>
			)}
		</Dialog>
	);
}
