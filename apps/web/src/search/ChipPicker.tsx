import {
	CHIP_TITLES,
	type ChipKind,
	DUE_OPTIONS,
	type LabelCountView,
	PRIORITY_OPTIONS,
	type ProjectListView,
	projectRows,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useId, useRef } from "react";
import { type ListOption, OptionList } from "../ui/OptionList.tsx";
import { Sheet } from "../ui/Sheet.tsx";

export const ANY_VALUE = "__any";

export function chipOptions(
	kind: ChipKind,
	list: ProjectListView | null,
	labels: readonly LabelCountView[],
): ListOption<string>[] {
	switch (kind) {
		case "project": {
			const names = new Map(
				(list?.projects ?? []).map((project) => [project.id, project.name]),
			);
			const rows = list ? projectRows(list) : [];
			return [
				{ value: "inbox", label: "Inbox" },
				...rows.map((row): ListOption<string> => {
					const parent = list?.projects.find((p) => p.id === row.id)?.parentId;
					const parentName = parent ? names.get(parent) : undefined;
					return {
						value: row.id,
						label: row.name,
						...(row.depth === 1 && parentName !== undefined
							? { detail: parentName }
							: {}),
					};
				}),
			];
		}
		case "label":
			return labels.map((label) => ({
				value: label.id,
				label: `@${label.name}`,
				labelColor: label.color,
			}));
		case "priority":
			return PRIORITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
		case "due":
			return DUE_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
	}
}

export type ChipPickerProps = {
	kind: ChipKind;
	open: boolean;
	narrow: boolean;
	value: string | null;
	options: readonly ListOption<string>[];
	onChoose(value: string | null): void;
	onClose(): void;
};

function Choices(p: ChipPickerProps): React.JSX.Element {
	const title = CHIP_TITLES[p.kind];
	return (
		<OptionList<string>
			mode="single"
			label={title}
			options={[{ value: ANY_VALUE, label: "Any" }, ...p.options]}
			value={p.value ?? ANY_VALUE}
			onValueChange={(value) => {
				p.onChoose(value === ANY_VALUE ? null : value);
				p.onClose();
			}}
		/>
	);
}

function Popover(p: ChipPickerProps): React.JSX.Element | null {
	const { open, onClose } = p;
	const ref = useRef<HTMLDivElement>(null);
	const close = useRef(onClose);
	close.current = onClose;
	const titleId = useId();

	useEffect(() => {
		if (!open) return;
		const target =
			ref.current?.querySelector<HTMLElement>("input:checked") ??
			ref.current?.querySelector<HTMLElement>("input");
		target?.focus();
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			close.current();
		};
		const onClick = (event: MouseEvent) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				close.current();
			}
		};
		// The click that opened the picker is still on its way to the document.
		const timer = window.setTimeout(() => {
			document.addEventListener("click", onClick);
		}, 0);
		document.addEventListener("keydown", onKey);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("click", onClick);
		};
	}, [open]);

	if (!open) return null;
	return (
		<div
			ref={ref}
			role="dialog"
			aria-labelledby={titleId}
			style={{
				position: "absolute",
				top: "100%",
				left: 0,
				zIndex: 1,
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarRowGap,
				minWidth: theme.size.sidebar - theme.space.sidebarInline * 2,
				maxHeight: `${theme.size.sheetMaxHeightPercent}dvh`,
				overflowY: "auto",
				padding: theme.space.sidebarChipGap,
				background: theme.color.surface,
				color: theme.color.ink,
				borderRadius: theme.radius.card,
				boxShadow: theme.overlay.dialogShadow,
			}}
		>
			<h1
				id={titleId}
				style={{
					margin: 0,
					padding: theme.space.sidebarRowInline,
					fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
					fontSize: theme.type.bodyMin,
					fontWeight: theme.font.semibold,
				}}
			>
				{CHIP_TITLES[p.kind]}
			</h1>
			<Choices {...p} />
		</div>
	);
}

export function ChipPicker(p: ChipPickerProps): React.JSX.Element | null {
	if (p.narrow) {
		return (
			<Sheet
				open={p.open}
				title={CHIP_TITLES[p.kind]}
				onDismiss={() => p.onClose()}
			>
				<Choices {...p} />
			</Sheet>
		);
	}
	return <Popover {...p} />;
}
