import {
	type HighlightSegment,
	LABEL_HUES,
	type LabelHue,
	type LabelView,
	labelKey,
	type QuickAddTokenKind,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { Fragment } from "react";
import { ProjectMarker } from "../ui/ProjectMarker.tsx";
import "./quick-add.css";

export type HighlightFieldProps = {
	text: string;
	segments: HighlightSegment[];
	onTextChange(text: string): void;
	onSubmit(): void;
	onCancel(): void;
	invalid?: boolean;
	describedBy?: string;
	labels?: readonly LabelView[];
};

function nameKey(name: string): string {
	return labelKey(name.startsWith("@") ? name.slice(1) : name);
}

/** The hue of each label name: a known label keeps its colour, new ones take the next hues. */
export function labelHues(
	known: readonly LabelView[],
	names: readonly string[],
): ReadonlyMap<string, LabelHue> {
	const own = new Map<string, LabelHue>();
	for (const label of known) own.set(labelKey(label.name), label.color);
	const hues = new Map<string, LabelHue>();
	let unknown = 0;
	for (const name of names) {
		const key = nameKey(name);
		if (hues.has(key)) continue;
		const color = own.get(key);
		if (color !== undefined) {
			hues.set(key, color);
			continue;
		}
		hues.set(
			key,
			LABEL_HUES[(known.length + unknown) % LABEL_HUES.length] ?? "green",
		);
		unknown += 1;
	}
	return hues;
}

/** Inline colours of a highlight or chip, from DESIGN §4. */
export function highlightStyle(
	kind: QuickAddTokenKind,
	priority?: 1 | 2 | 3 | 4,
	hue?: LabelHue,
): { backgroundColor: string; color: string } {
	if (kind === "label" && hue !== undefined) {
		return {
			backgroundColor: theme.label[hue].bg,
			color: theme.label[hue].ink,
		};
	}
	if (kind === "priority") {
		switch (priority) {
			case 1:
				return {
					backgroundColor: theme.color["accent-tint"],
					color: theme.color["accent-dark"],
				};
			case 2:
				return {
					backgroundColor: theme.color["warning-tint"],
					color: theme.priority[2],
				};
			case 3:
				return {
					backgroundColor: theme.label.blue.bg,
					color: theme.priority[3],
				};
			default:
				return {
					backgroundColor: theme.color.surface,
					color: theme.priority[4],
				};
		}
	}
	return { backgroundColor: theme.color.surface, color: theme.color.ink };
}

function priorityOf(text: string): 1 | 2 | 3 | 4 | undefined {
	const digit = /^p([1-4])$/i.exec(text)?.[1];
	return digit === undefined ? undefined : (Number(digit) as 1 | 2 | 3 | 4);
}

function mirrorContent(
	text: string,
	segments: HighlightSegment[],
	known?: readonly LabelView[],
): React.ReactNode {
	if (segments.map((segment) => segment.text).join("") !== text) return text;
	const hues =
		known === undefined
			? undefined
			: labelHues(
					known,
					segments.flatMap((segment) =>
						segment.kind === "label" ? [segment.text] : [],
					),
				);
	return segments.map((segment, index) => {
		const { kind } = segment;
		if (kind === "project" && segment.color !== undefined) {
			const colours = highlightStyle(kind);
			const { color } = segment;
			// Out of the flow: the mirror text keeps the width of the textarea's.
			const marker = (anchor: React.CSSProperties) => (
				<span
					aria-hidden="true"
					style={{
						position: "absolute",
						top: "50%",
						display: "flex",
						...anchor,
					}}
				>
					<ProjectMarker color={color} />
				</span>
			);
			const hashed = segment.text.startsWith("#");
			return (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
					key={index}
					data-kind={kind}
					data-color={segment.color}
					style={{
						...colours,
						position: "relative",
						borderRadius: theme.radius.chip,
						boxShadow: `0 0 0 ${theme.space.chipBlock}px ${colours.backgroundColor}`,
						boxDecorationBreak: "clone",
						WebkitBoxDecorationBreak: "clone",
					}}
				>
					{hashed ? (
						<>
							{/* The # keeps its width but is not drawn; the marker takes its place. */}
							<span style={{ color: "transparent", position: "relative" }}>
								{marker({
									left: "50%",
									transform: "translate(-50%, -50%)",
								})}
								#
							</span>
							{segment.text.slice(1)}
						</>
					) : (
						<>
							{marker({ left: 0, transform: "translateY(-50%)" })}
							{segment.text}
						</>
					)}
				</span>
			);
		}
		if (
			kind === null ||
			kind === "project" ||
			(kind === "label" && hues === undefined)
		) {
			// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
			return <Fragment key={index}>{segment.text}</Fragment>;
		}
		const priority = kind === "priority" ? priorityOf(segment.text) : undefined;
		const hue = kind === "label" ? hues?.get(nameKey(segment.text)) : undefined;
		const colours = highlightStyle(kind, priority, hue);
		return (
			<span
				// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
				key={index}
				data-kind={kind}
				data-priority={priority}
				data-color={hue}
				style={{
					...colours,
					borderRadius: theme.radius.chip,
					boxShadow: `0 0 0 ${theme.space.chipBlock}px ${colours.backgroundColor}`,
					boxDecorationBreak: "clone",
					WebkitBoxDecorationBreak: "clone",
				}}
			>
				{segment.text}
			</span>
		);
	});
}

const fieldStyle = {
	"--qa-border": theme.color["border-strong"],
	"--qa-border-width": `${theme.size.controlBorder}px`,
	"--qa-radius": `${theme.radius.input}px`,
	"--qa-bg": theme.color.bg,
	"--qa-ink": theme.color.ink,
	"--qa-selection": theme.color["accent-tint"],
	"--qa-font-size": `${theme.type.bodyMax}px`,
	"--qa-line-height": `${theme.type.taskTitleLineHeight}px`,
	"--qa-pad-inline": `${theme.space.inputInline}px`,
	// One line is as tall as TextInput on desktop: the border takes the rest.
	"--qa-pad-block": `${(theme.size.desktopInput - 2 * theme.size.controlBorder - theme.type.taskTitleLineHeight) / 2}px`,
	"--waw-focus": theme.color["accent-text"],
	"--waw-focus-width": `${theme.size.focusRing}px`,
	"--waw-focus-offset": `${theme.space.focusOffset}px`,
	fontFamily: `${theme.font.body}, system-ui, sans-serif`,
	fontWeight: theme.font.regular,
} as React.CSSProperties;

export function HighlightField({
	text,
	segments,
	onTextChange,
	onSubmit,
	onCancel,
	invalid,
	describedBy,
	labels,
}: HighlightFieldProps): React.JSX.Element {
	return (
		<div className="waw-quick-add-field" style={fieldStyle}>
			<div
				data-part="mirror"
				aria-hidden="true"
				className="waw-quick-add-mirror"
			>
				{mirrorContent(text, segments, labels)}
			</div>
			<textarea
				className="waw-quick-add-input"
				aria-label="New task"
				rows={1}
				value={text}
				aria-invalid={invalid ? true : undefined}
				aria-describedby={describedBy}
				spellCheck={false}
				onChange={(event) =>
					onTextChange(event.target.value.replace(/[\r\n]/g, " "))
				}
				onKeyDown={(event) => {
					const composing =
						event.nativeEvent.isComposing || event.keyCode === 229;
					if (composing) return;
					if (event.key === "Enter") {
						event.preventDefault();
						onSubmit();
					} else if (event.key === "Escape") {
						event.preventDefault();
						onCancel();
					}
				}}
			/>
		</div>
	);
}
