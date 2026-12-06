import {
	type ChipKind,
	chipText,
	type LabelCountView,
	type ProjectListView,
	type SearchDraft,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef, useState } from "react";
import { ChipPicker, chipOptions } from "./ChipPicker.tsx";

const KINDS: readonly ChipKind[] = ["project", "priority", "label", "due"];

export function chipNames(
	list: ProjectListView | null,
	labels: readonly LabelCountView[],
): { project(id: string): string | null; label(id: string): string | null } {
	return {
		project(id) {
			if (list === null) return "…";
			const project = list.projects.find((p) => p.id === id);
			if (project === undefined) return null;
			return project.archivedAt === null ? project.name : "Archived project";
		},
		label(id) {
			return labels.find((label) => label.id === id)?.name ?? null;
		},
	};
}

export type ChipRowProps = {
	draft: SearchDraft;
	list: ProjectListView | null;
	labels: readonly LabelCountView[];
	narrow: boolean;
	onCondition(kind: ChipKind, value: string | null): void;
	initialPicker?: ChipKind;
};

export function ChipRow(p: ChipRowProps): React.JSX.Element {
	const [picker, setPicker] = useState<ChipKind | null>(
		p.initialPicker ?? null,
	);
	const chips = useRef(new Map<ChipKind, HTMLButtonElement>());
	const names = chipNames(p.list, p.labels);

	function close(kind: ChipKind): void {
		setPicker(null);
		// The Sheet restores focus to its launcher itself.
		if (!p.narrow) chips.current.get(kind)?.focus();
	}

	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: theme.space.sidebarChipGap,
				...(p.narrow
					? { flexWrap: "nowrap", overflowX: "auto" }
					: { flexWrap: "wrap" }),
			}}
		>
			{KINDS.map((kind) => {
				const value = p.draft.conditions[kind] ?? null;
				const set = value !== null;
				return (
					<div key={kind} style={{ position: "relative", flexShrink: 0 }}>
						<button
							type="button"
							ref={(node) => {
								if (node) chips.current.set(kind, node);
								else chips.current.delete(kind);
							}}
							aria-haspopup="dialog"
							aria-expanded={picker === kind}
							onClick={() => setPicker(picker === kind ? null : kind)}
							style={{
								boxSizing: "border-box",
								minHeight: theme.size.touchTarget,
								paddingBlock: 0,
								paddingInline: theme.space.sidebarInline,
								border: `${theme.size.controlBorder}px solid ${
									set ? theme.color.ink : theme.color["border-strong"]
								}`,
								borderRadius: theme.radius.pill,
								background: set ? theme.color.ink : "transparent",
								color: set ? theme.color.bg : theme.color.ink,
								fontFamily: `${theme.font.body}, system-ui, sans-serif`,
								fontSize: theme.type.controlSupport,
								whiteSpace: "nowrap",
								cursor: "pointer",
							}}
						>
							{chipText(kind, p.draft, names)}
						</button>
						<ChipPicker
							kind={kind}
							open={picker === kind}
							narrow={p.narrow}
							value={value}
							options={chipOptions(kind, p.list, p.labels)}
							onChoose={(next) => p.onCondition(kind, next)}
							onClose={() => close(kind)}
						/>
					</div>
				);
			})}
		</div>
	);
}
