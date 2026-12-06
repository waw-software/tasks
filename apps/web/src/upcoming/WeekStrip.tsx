import { swipeStep, type WeekPage } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useRef } from "react";

export type WeekStripProps = {
	page: WeekPage;
	/** The date of the pressed day, or null. */
	pressed: string | null;
	onScrollTo(date: string): void;
	onPage(to: "previous" | "next"): void;
};

const arrowStyle: React.CSSProperties = {
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	flexShrink: 0,
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.ink,
};

export function Arrow({
	label,
	path,
	disabled,
	onPress,
}: {
	label: string;
	path: string;
	disabled: boolean;
	onPress(): void;
}): React.JSX.Element {
	return (
		<button
			type="button"
			aria-label={label}
			disabled={disabled}
			onClick={onPress}
			style={{
				...arrowStyle,
				...(disabled ? { color: theme.color.muted, opacity: 0.5 } : {}),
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
				strokeLinejoin="round"
			>
				<path d={path} />
			</svg>
		</button>
	);
}

/** The seven days of a week page as buttons; a horizontal swipe pages. */
export function WeekStrip({
	page,
	pressed,
	onScrollTo,
	onPage,
}: WeekStripProps): React.JSX.Element {
	const start = useRef<{ x: number; y: number } | null>(null);
	return (
		<div
			style={{ display: "flex", alignItems: "center" }}
			onTouchStart={(event) => {
				const touch = event.touches[0];
				start.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
			}}
			onTouchEnd={(event) => {
				const from = start.current;
				const touch = event.changedTouches[0];
				start.current = null;
				if (from === null || !touch) return;
				const step = swipeStep(touch.clientX - from.x, touch.clientY - from.y);
				if (step === 1) onPage("next");
				if (step === -1) onPage("previous");
			}}
		>
			<Arrow
				label="Previous week"
				path="M15 18l-6-6 6-6"
				disabled={page.previous === null}
				onPress={() => onPage("previous")}
			/>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
					gap: theme.space.sidebarRowGap,
					flex: 1,
					minWidth: 0,
				}}
			>
				{page.days.map((day, index) => {
					const on = day.date !== "" && day.date === pressed;
					const disabled = day.state !== "open";
					return (
						<button
							key={day.date === "" ? `out-${index}` : day.date}
							type="button"
							aria-label={day.fullLabel}
							aria-pressed={on}
							disabled={disabled}
							onClick={() => onScrollTo(day.date)}
							style={{
								display: "flex",
								flexDirection: "column",
								alignItems: "center",
								justifyContent: "center",
								minHeight: theme.size.touchTarget,
								padding: `${theme.space.taskRowTitleGap}px 0`,
								border: `${theme.size.controlBorder}px solid ${theme.color.divider}`,
								borderRadius: theme.radius.card,
								fontFamily: "inherit",
								fontSize: theme.type.meta,
								background: on ? theme.color.ink : theme.color.bg,
								color: on
									? theme.color.bg
									: disabled
										? theme.color.muted
										: theme.color.ink,
								opacity: disabled ? 0.5 : 1,
							}}
						>
							<span aria-hidden="true">{day.stripDay}</span>
							<span
								aria-hidden="true"
								style={{
									fontSize: theme.type.bodyMax,
									fontWeight: theme.font.semibold,
								}}
							>
								{day.stripNumber}
							</span>
						</button>
					);
				})}
			</div>
			<Arrow
				label="Next week"
				path="M9 18l6-6-6-6"
				disabled={page.next === null}
				onPress={() => onPage("next")}
			/>
		</div>
	);
}
