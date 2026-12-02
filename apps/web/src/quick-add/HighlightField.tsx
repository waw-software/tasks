import type {
	HighlightSegment,
	QuickAddTokenKind,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { Fragment } from "react";
import "./quick-add.css";

export type HighlightFieldProps = {
	text: string;
	segments: HighlightSegment[];
	onTextChange(text: string): void;
	onSubmit(): void;
	onCancel(): void;
	invalid?: boolean;
	describedBy?: string;
};

/** Inline colours of a highlight or chip, from DESIGN §4. */
export function highlightStyle(
	kind: QuickAddTokenKind,
	priority?: 1 | 2 | 3 | 4,
): { backgroundColor: string; color: string } {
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
): React.ReactNode {
	if (segments.map((segment) => segment.text).join("") !== text) return text;
	return segments.map((segment, index) => {
		const { kind } = segment;
		if (kind === null || kind === "project" || kind === "label") {
			// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
			return <Fragment key={index}>{segment.text}</Fragment>;
		}
		const priority = kind === "priority" ? priorityOf(segment.text) : undefined;
		const colours = highlightStyle(kind, priority);
		return (
			<span
				// biome-ignore lint/suspicious/noArrayIndexKey: segments have no id
				key={index}
				data-kind={kind}
				data-priority={priority}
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
}: HighlightFieldProps): React.JSX.Element {
	return (
		<div className="waw-quick-add-field" style={fieldStyle}>
			<div
				data-part="mirror"
				aria-hidden="true"
				className="waw-quick-add-mirror"
			>
				{mirrorContent(text, segments)}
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
