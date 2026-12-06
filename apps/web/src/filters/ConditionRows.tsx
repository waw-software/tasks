import {
	type ChipKind,
	type FilterView,
	type LabelCountView,
	type ProjectListView,
	refText,
	type SearchDraft,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId, useState } from "react";
import { chipOptions } from "../search/ChipPicker.tsx";
import { chipNames } from "../search/ChipRow.tsx";
import { Button } from "../ui/Button.tsx";
import "../ui/TextInput.css";

export type ConditionKind = "text" | ChipKind;

export const ROW_LABELS: Record<ConditionKind, string> = {
	text: "Text has",
	project: "Project is",
	label: "Label is",
	priority: "Priority is",
	due: "Due is",
};

const ORDER: readonly ConditionKind[] = [
	"text",
	"project",
	"label",
	"priority",
	"due",
];

export type ConditionRowsProps = {
	draft: SearchDraft;
	shown: readonly ConditionKind[];
	list: ProjectListView | null;
	labels: LabelCountView[];
	filter?: FilterView;
	disabled: boolean;
	onText(text: string): void;
	onCondition(kind: ChipKind, value: string | null): void;
	onAdd(kind: ConditionKind): void;
};

export function initialShown(draft: SearchDraft): ConditionKind[] {
	const set = ORDER.filter((kind) =>
		kind === "text"
			? draft.text.trim() !== ""
			: draft.conditions[kind] !== undefined,
	);
	return set.length > 0 ? set : ["project", "due", "priority"];
}

const labelStyle: React.CSSProperties = {
	fontFamily: theme.font.body,
	fontSize: theme.type.meta,
	fontWeight: theme.font.medium,
	color: theme.color.muted,
};

const fieldStyle = {
	boxSizing: "border-box",
	width: "100%",
	minHeight: theme.size.desktopInput,
	paddingInline: theme.space.inputInline,
	borderWidth: theme.size.controlBorder,
	borderStyle: "solid",
	borderRadius: theme.radius.input,
	borderColor: theme.color.muted,
	background: theme.color.surface,
	color: theme.color.ink,
	fontFamily: theme.font.body,
	fontSize: theme.type.bodyMax,
	margin: 0,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
} as React.CSSProperties;

function staleText(
	kind: "project" | "label",
	id: string,
	p: ConditionRowsProps,
): string {
	const ref = p.filter?.[kind] ?? null;
	if (ref !== null && ref.id === id) return refText(ref, kind);
	const name = chipNames(p.list, p.labels)[kind](id);
	if (name !== null) return name;
	return kind === "project" ? "Deleted project" : "Deleted label";
}

function ConditionRow(
	p: ConditionRowsProps & { kind: ConditionKind },
): React.JSX.Element {
	const { kind } = p;
	const id = useId();
	let control: React.JSX.Element;
	if (kind === "text") {
		control = (
			<input
				id={id}
				className="waw-input"
				type="text"
				value={p.draft.text}
				disabled={p.disabled}
				onChange={(event) => p.onText(event.target.value)}
				style={fieldStyle}
			/>
		);
	} else {
		const value = p.draft.conditions[kind] ?? "";
		const options = chipOptions(kind, p.list, p.labels);
		const stale =
			(kind === "project" || kind === "label") &&
			value !== "" &&
			!options.some((option) => option.value === value);
		control = (
			<select
				id={id}
				className="waw-input"
				value={value}
				disabled={p.disabled}
				onChange={(event) =>
					p.onCondition(
						kind,
						event.target.value === "" ? null : event.target.value,
					)
				}
				style={fieldStyle}
			>
				{stale && (kind === "project" || kind === "label") ? (
					<option value={value} disabled>
						{staleText(kind, value, p)}
					</option>
				) : null}
				<option value="">Any</option>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		);
	}
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.fieldGap,
			}}
		>
			<label htmlFor={id} style={labelStyle}>
				{ROW_LABELS[kind]}
			</label>
			{control}
		</div>
	);
}

export function ConditionRows(p: ConditionRowsProps): React.JSX.Element {
	const [adding, setAdding] = useState(false);
	const missing = ORDER.filter((kind) => !p.shown.includes(kind));
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.fieldGap,
			}}
		>
			{p.shown.map((kind) => (
				<ConditionRow key={kind} {...p} kind={kind} />
			))}
			{missing.length > 0 && !p.disabled ? (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						alignItems: "flex-start",
					}}
				>
					<Button
						variant="text"
						label="Add a condition"
						onPress={() => setAdding(!adding)}
					/>
					{adding
						? missing.map((kind) => (
								<Button
									key={kind}
									variant="text"
									label={ROW_LABELS[kind]}
									onPress={() => {
										setAdding(false);
										p.onAdd(kind);
									}}
								/>
							))
						: null}
				</div>
			) : null}
		</div>
	);
}
