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
import { useEffect, useRef } from "react";
import { type ListOption, OptionList } from "../ui/OptionList";
import { Sheet } from "../ui/Sheet";

export type ChipSheetProps = {
	kind: ChipKind | null;
	draft: SearchDraft;
	list: ProjectListView | null;
	labels: readonly LabelCountView[];
	onChoose(kind: ChipKind, value: string | null): void;
	onClose(): void;
	controls?: { current: ChipSheetControls | null };
};

export type ChipSheetControls = {
	state(): { sheet: ChipKind; ticked: string | null; first: string } | null;
	pick(label: string): boolean;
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
	const options = chipOptions(kind, p.list, p.labels);

	function onPick(value: string): void {
		p.onChoose(kind, value === "any" ? null : value);
		p.onClose();
	}

	const latest = useRef({ p, kind, options, onPick });
	latest.current = { p, kind, options, onPick };
	if (p.controls) {
		p.controls.current = {
			state: () => {
				const s = latest.current;
				if (s.p.kind === null) return null;
				const value = s.p.draft.conditions[s.kind];
				const ticked =
					value === undefined || value === "any"
						? undefined
						: s.options.find((o) => o.value === value);
				return {
					sheet: s.kind,
					ticked: ticked?.label ?? null,
					first: s.options[0]?.label ?? "",
				};
			},
			pick: (label) => {
				const s = latest.current;
				if (s.p.kind === null) return false;
				const option = s.options.find((o) => o.label === label && !o.disabled);
				if (option === undefined) return false;
				s.onPick(option.value);
				return true;
			},
		};
	}
	useEffect(() => {
		const holder = latest.current.p.controls;
		return () => {
			if (holder) holder.current = null;
		};
	}, []);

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
				options={options}
				value={p.draft.conditions[kind] ?? "any"}
				onValueChange={onPick}
			/>
		</Sheet>
	);
}
