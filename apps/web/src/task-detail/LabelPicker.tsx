import {
	checkLabelName,
	type LabelCountView,
	labelPickerRows,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { OptionList } from "../ui/OptionList.tsx";
import "./task-detail.css";

export type LabelPickerProps = {
	labels: LabelCountView[];
	selected: string[];
	pending: boolean;
	onToggle(name: string): void;
	onCreate(name: string): void;
	onDone(): void;
	error?: string;
};

const NAME_RULE_TEXT = "Use letters, digits, _ and - (up to 64).";

// Colours of the state rules in task-detail.css; inherited by the whole picker.
const cssVars = {
	"--waw-bg": theme.color.bg,
	"--waw-ink": theme.color.ink,
	"--waw-bg-hover": theme.color.surface,
	"--waw-bg-active": theme.color.divider,
	"--waw-border": theme.color.border,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	"--waw-radius": `${theme.radius.button}px`,
	"--waw-radius-small": `${theme.radius.chip}px`,
	"--waw-menu-shadow": theme.overlay.dialogShadow,
} as React.CSSProperties;

const bodyFont = `${theme.font.body}, system-ui, sans-serif`;

const alertStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.ink,
};

export function LabelPicker({
	labels,
	selected,
	pending,
	onToggle,
	onCreate,
	onDone,
	error,
}: LabelPickerProps): React.JSX.Element {
	const [query, setQuery] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);
	const { rows, create, full } = labelPickerRows(labels, selected, query);
	const trimmed = query.trim();
	const cleaned = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
	const invalid = cleaned !== "" && !checkLabelName(cleaned).ok;
	const canCreate = !full && !pending;

	const createLabel = (): void => {
		if (!canCreate) return;
		if (create !== null) {
			onCreate(create);
			setQuery("");
			return;
		}
		if (cleaned === "") searchRef.current?.focus();
	};

	return (
		<div
			style={{
				...cssVars,
				display: "flex",
				flexDirection: "column",
				alignItems: "stretch",
				gap: theme.space.segmentGap,
				fontFamily: bodyFont,
			}}
		>
			<input
				ref={searchRef}
				type="search"
				aria-label="Find or create a label"
				placeholder="Find or create a label"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.nativeEvent.isComposing) {
						event.preventDefault();
						createLabel();
					}
				}}
				style={{
					boxSizing: "border-box",
					width: "100%",
					minHeight: theme.size.touchTarget,
					padding: `0 ${theme.space.buttonInline}px`,
					border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
					borderRadius: theme.radius.input,
					background: theme.color.bg,
					color: theme.color.ink,
					fontFamily: bodyFont,
					fontSize: theme.type.bodyMax,
				}}
			/>
			<OptionList
				mode="multiple"
				label="Labels"
				options={rows.map(({ label, checked }) => ({
					value: label.name,
					label: `@${label.name}`,
					labelColor: label.color,
					detail: label.openTasks === 1 ? "1 task" : `${label.openTasks} tasks`,
					disabled: full && !checked,
				}))}
				value={selected}
				onValueChange={(next) => {
					const added = next.find((name) => !selected.includes(name));
					const removed = selected.find((name) => !next.includes(name));
					const name = added ?? removed;
					if (name !== undefined) onToggle(name);
				}}
				{...(full ? { helperText: "Up to 20 labels." } : {})}
			/>
			<button
				type="button"
				className="waw-task-detail-add"
				disabled={!canCreate}
				onClick={createLabel}
				style={{
					display: "flex",
					alignItems: "center",
					gap: theme.space.overlayGap,
					minHeight: theme.size.touchTarget,
					padding: 0,
					border: "none",
					background: "transparent",
					color: theme.color["accent-text"],
					fontFamily: bodyFont,
					fontSize: theme.type.bodyMax,
					fontWeight: theme.font.medium,
				}}
			>
				<svg
					aria-hidden="true"
					width={theme.size.navIcon}
					height={theme.size.navIcon}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
				>
					<path d="M12 5v14M5 12h14" />
				</svg>
				New label
			</button>
			{invalid ? (
				<p role="alert" style={alertStyle}>
					{NAME_RULE_TEXT}
				</p>
			) : null}
			{error ? (
				<p role="alert" style={alertStyle}>
					{error}
				</p>
			) : null}
			<Button
				variant="primary"
				label="Done"
				disabled={pending}
				onPress={onDone}
			/>
		</div>
	);
}
