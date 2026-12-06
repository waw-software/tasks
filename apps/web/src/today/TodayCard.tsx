import { theme } from "@waw/design-tokens";
import { Button } from "../ui/Button.tsx";

export type TodayCardProps =
	| { variant: "empty" }
	| {
			variant: "all-done";
			tomorrowSentence: string | null;
			showCompleted: boolean;
			onShowCompleted(): void;
			onPlanWeek?: () => void;
	  };

const MARK_SIZE = 48;

export function TodayCard(props: TodayCardProps): React.JSX.Element {
	const allDone = props.variant === "all-done";
	return (
		<div
			data-part="card"
			style={{
				display: "flex",
				flexDirection: "column",
				alignItems: "flex-start",
				gap: theme.space.overlayGap,
				padding: theme.space.dialogPadding,
				borderRadius: theme.radius.card,
				backgroundColor: allDone
					? theme.color["success-tint"]
					: theme.color.surface,
			}}
		>
			{allDone ? (
				<span
					aria-hidden="true"
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						width: MARK_SIZE,
						height: MARK_SIZE,
						borderRadius: theme.radius.card,
						background: theme.color.success,
					}}
				>
					<svg aria-hidden="true" width="24" height="24" viewBox="0 0 14 14">
						<polyline
							points="2.5,7.5 5.5,10.5 11.5,3.5"
							fill="none"
							stroke={theme.color.bg}
							strokeWidth="2"
						/>
					</svg>
				</span>
			) : null}
			<h3
				style={{
					margin: 0,
					fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
					fontSize: theme.type.sectionMin,
				}}
			>
				{allDone ? "Nothing left for today" : "Nothing planned for today"}
			</h3>
			{props.variant === "all-done" ? (
				<>
					<p style={{ margin: 0 }}>You closed everything on the list.</p>
					{props.tomorrowSentence !== null ? (
						<p style={{ margin: 0 }}>{props.tomorrowSentence}</p>
					) : null}
					{props.showCompleted ? null : (
						<Button
							variant="secondary"
							label="Show completed"
							onPress={props.onShowCompleted}
						/>
					)}
					{props.onPlanWeek !== undefined ? (
						<Button
							variant="secondary"
							label="Plan the week"
							onPress={props.onPlanWeek}
						/>
					) : null}
				</>
			) : null}
		</div>
	);
}
