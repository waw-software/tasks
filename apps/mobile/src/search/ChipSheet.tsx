import {
	CHIP_TITLES,
	type ChipKind,
	DUE_OPTIONS,
	type LabelCountView,
	PRIORITY_OPTIONS,
	type ProjectListView,
	projectRows,
	type SearchDraft,
} from "@waw/api-contract/today";
import { useRef } from "react";
import { type ListOption, OptionList } from "../ui/OptionList";
import { Sheet } from "../ui/Sheet";

export type ChipSheetProps = {
	kind: ChipKind | null;
	draft: SearchDraft;
	list: ProjectListView | null;
	labels: readonly LabelCountView[];
	onChoose(kind: ChipKind, value: string | null): void;
	onClose(): void;
};

const ANY: ListOption<string> = { value: "any", label: "Any" };

export function chipOptions(
	kind: ChipKind,
	list: ProjectListView | null,
	labels: readonly LabelCountView[],
): ListOption<string>[] {
	switch (kind) {
		case "project": {
			const rows = list === null ? [] : projectRows(list);
			const projects = list?.projects ?? [];
			return [
				ANY,
				{ value: "inbox", label: "Inbox" },
				...rows.map((row): ListOption<string> => {
					const parentId =
						row.depth === 1
							? projects.find((p) => p.id === row.id)?.parentId
							: null;
					const parent = projects.find((p) => p.id === parentId);
					return {
						value: row.id,
						label: row.name,
						...(parent ? { detail: parent.name } : {}),
					};
				}),
			];
		}
		case "label":
			return [
				ANY,
				...labels.map(
					(label): ListOption<string> => ({
						value: label.id,
						label: `@${label.name}`,
						labelColor: label.color,
					}),
				),
			];
		case "priority":
			return [
				ANY,
				...PRIORITY_OPTIONS.map(
					(o): ListOption<string> => ({ value: o.value, label: o.label }),
				),
			];
		case "due":
			return [
				ANY,
				...DUE_OPTIONS.map(
					(o): ListOption<string> => ({ value: o.value, label: o.label }),
				),
			];
	}
}

export function ChipSheet(p: ChipSheetProps) {
	// Keep the last kind so the title does not blank while the sheet closes.
	const lastKind = useRef<ChipKind>("project");
	if (p.kind !== null) lastKind.current = p.kind;
	const kind = lastKind.current;
	const title = CHIP_TITLES[kind];

	return (
		<Sheet
			open={p.kind !== null}
			title={title}
			dismissOnBackdrop
			onDismiss={p.onClose}
		>
			<OptionList
				mode="single"
				label={title}
				options={chipOptions(kind, p.list, p.labels)}
				value={p.draft.conditions[kind] ?? "any"}
				onValueChange={(value) => {
					p.onChoose(kind, value === "any" ? null : value);
					p.onClose();
				}}
			/>
		</Sheet>
	);
}
