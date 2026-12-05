import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Button } from "../ui/Button.tsx";
import { TextInput } from "../ui/TextInput.tsx";

export type AddSectionProps = {
	variant: "header" | "end";
	onAdd(name: string): Promise<string | null>;
};

export function AddSection(p: AddSectionProps): React.JSX.Element {
	const [open, setOpen] = useState(false);
	const [value, setValue] = useState("");
	const [error, setError] = useState<string | undefined>(undefined);
	const [pending, setPending] = useState(false);

	function close() {
		setOpen(false);
		setValue("");
		setError(undefined);
	}
	async function submit() {
		const name = value.trim();
		if (name === "" || pending) return;
		setPending(true);
		const result = await p.onAdd(name);
		setPending(false);
		if (result === null) close();
		else setError(result);
	}

	if (!open) {
		const end = p.variant === "end";
		return end ? (
			<button
				type="button"
				onClick={() => setOpen(true)}
				style={{
					boxSizing: "border-box",
					width: "100%",
					minHeight: theme.size.touchTarget,
					padding: `0 ${theme.space.buttonInline}px`,
					border: `${theme.size.controlBorder}px dashed ${theme.color.border}`,
					borderRadius: theme.radius.card,
					background: "transparent",
					color: theme.color.muted,
					fontFamily: `${theme.font.body}, system-ui, sans-serif`,
					fontSize: theme.type.bodyMin,
					fontWeight: theme.font.medium,
					cursor: "pointer",
				}}
			>
				Add section
			</button>
		) : (
			<Button
				variant="secondary"
				size="compact"
				label="Add section"
				onPress={() => setOpen(true)}
			/>
		);
	}
	return (
		<fieldset
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "Enter") {
					event.preventDefault();
					void submit();
				} else if (event.key === "Escape") {
					event.preventDefault();
					close();
				}
			}}
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.fieldGap,
				margin: 0,
				padding: 0,
				border: "none",
				minWidth: 0,
			}}
		>
			<TextInput
				label="Section name"
				value={value}
				onValueChange={setValue}
				{...(error === undefined ? {} : { errorText: error })}
			/>
			<div style={{ display: "flex", gap: theme.space.overlayGap }}>
				<Button
					variant="primary"
					size="compact"
					label="Add section"
					disabled={pending}
					onPress={() => void submit()}
				/>
				<Button
					variant="secondary"
					size="compact"
					label="Cancel"
					onPress={close}
				/>
			</div>
		</fieldset>
	);
}
