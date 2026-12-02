import type {
	HighlightSegment,
	ManualFields,
	QuickAddChip,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useId } from "react";
import { Button } from "../ui/Button.tsx";
import { HighlightField, highlightStyle } from "./HighlightField.tsx";

export const QUICK_ADD_HINT = "Type it the way you say it: dates, p1 to p4.";
export const DESKTOP_SHORTCUT_HINT =
	"Type it the way you say it: dates, p1 to p4. The shortcut works from any app while WAW Tasks is running.";
export const DESKTOP_SHORTCUT_BADGE = "Ctrl or Cmd + Shift + A";

export type QuickAddViewProps = {
	text: string;
	onTextChange(text: string): void;
	segments: HighlightSegment[];
	chips: QuickAddChip[];
	manual: ManualFields;
	onManualChange(manual: ManualFields): void;
	showTime: boolean;
	today: string;
	hintText: string;
	shortcutBadge?: string;
	pending: boolean;
	error?: string;
	onSubmit(): void;
	onCancel(): void;
};

const metaStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

const groupStyle: React.CSSProperties = {
	...metaStyle,
	fontSize: theme.type.group,
	fontWeight: theme.font.semibold,
	letterSpacing: theme.type.groupLetterSpacing,
};

const badgeStyle: React.CSSProperties = {
	alignSelf: "flex-end",
	fontFamily: theme.font.mono,
	fontSize: theme.type.meta,
	color: theme.color.muted,
	border: `${theme.size.controlBorder}px solid ${theme.color.border}`,
	borderRadius: theme.radius.chip,
	padding: `${theme.space.chipBlock}px ${theme.space.chipInline}px`,
};

const chipStyle: React.CSSProperties = {
	display: "inline-flex",
	alignItems: "center",
	padding: `${theme.space.chipBlock}px ${theme.space.chipInline}px`,
	borderRadius: theme.radius.chip,
	fontSize: theme.type.chip,
	fontWeight: theme.font.medium,
};

export function QuickAddView({
	text,
	onTextChange,
	segments,
	chips,
	hintText,
	shortcutBadge,
	pending,
	error,
	onSubmit,
	onCancel,
}: QuickAddViewProps): React.JSX.Element {
	const errorId = useId();
	const canSubmit = !pending && text.trim() !== "";
	const submit = () => {
		if (canSubmit) onSubmit();
	};
	return (
		<div
			className="waw-quick-add"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.overlayGap,
			}}
		>
			{shortcutBadge === undefined ? null : (
				<kbd style={badgeStyle}>{shortcutBadge}</kbd>
			)}
			<HighlightField
				text={text}
				segments={segments}
				onTextChange={onTextChange}
				onSubmit={submit}
				onCancel={onCancel}
				{...(error === undefined
					? {}
					: { invalid: true, describedBy: errorId })}
			/>
			{error === undefined ? null : (
				<p
					id={errorId}
					role="alert"
					style={{ ...metaStyle, color: theme.color["accent-text"] }}
				>
					{error}
				</p>
			)}
			{chips.length === 0 ? null : (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: theme.space.bannerGap,
					}}
				>
					<p style={groupStyle}>UNDERSTOOD AS</p>
					<ul
						aria-label="Understood as"
						style={{
							margin: 0,
							padding: 0,
							listStyle: "none",
							display: "flex",
							flexWrap: "wrap",
							gap: theme.space.bannerGap,
						}}
					>
						{chips.map(({ kind, priority, text: chipText }, index) => (
							<li
								// biome-ignore lint/suspicious/noArrayIndexKey: chips have no id
								key={`${kind}-${index}`}
								data-kind={kind}
								data-priority={priority}
								style={{ ...chipStyle, ...highlightStyle(kind, priority) }}
							>
								{chipText}
							</li>
						))}
					</ul>
				</div>
			)}
			<p style={metaStyle}>{hintText}</p>
			<div
				style={{
					display: "flex",
					flexWrap: "wrap",
					justifyContent: "flex-end",
					gap: theme.space.swatchGap,
				}}
			>
				<Button variant="secondary" label="Cancel" onPress={onCancel} />
				<Button
					variant="primary"
					label="Add task"
					disabled={!canSubmit}
					onPress={submit}
				/>
			</div>
		</div>
	);
}
