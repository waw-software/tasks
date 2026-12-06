import {
	doneLabel,
	FILTER_GONE_TEXT,
	type FilterViewSnapshot,
	filterCountLine,
	moreText,
	SEARCH_EMPTY_TEXT,
	type SearchRow,
} from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { routeHash } from "../nav/route.ts";
import { listScheduleText } from "../projects/useProjectView.ts";
import { Banner } from "../ui/Banner.tsx";
import { TaskRow } from "../ui/TaskRow.tsx";

export type FilterViewProps = {
	snapshot: FilterViewSnapshot;
	narrow: boolean;
	today: string;
	timeZone: string;
	showCompleted: boolean;
	onShowCompleted(show: boolean): void;
	onToggle(id: string, completed: boolean): void;
	onOpen(id: string): void;
	onEdit(): void;
	onRetry(): void;
	openId?: string | null;
	onBack?: () => void;
};

const FAILED_TEXT = "Something went wrong. Try again.";
const UNREACHABLE_TEXT = "The server did not answer. Try again.";
const LOADING_TEXT = "Loading…";

const noteStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.muted,
};

const iconButtonStyle: React.CSSProperties = {
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.ink,
};

function Icon({ children }: { children: React.ReactNode }): React.JSX.Element {
	return (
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
			{children}
		</svg>
	);
}

export function FilterView(p: FilterViewProps): React.JSX.Element {
	const { snapshot } = p;

	function row(item: SearchRow, done: boolean): React.JSX.Element {
		const { task } = item;
		const project = task.project ?? undefined;
		const schedule =
			done && task.completedAt !== null
				? doneLabel(task.completedAt, p.timeZone, p.today)
				: listScheduleText(task, p.today);
		const withProjectInText = done && p.narrow && project !== undefined;
		return (
			<TaskRow
				key={task.id}
				title={task.title}
				priority={task.priority}
				checked={item.checked}
				scheduleText={
					withProjectInText ? `${schedule} · ${project.name}` : schedule
				}
				labels={(task.labels ?? []).map((label) => ({
					name: `@${label.name}`,
					color: label.color,
				}))}
				{...(project !== undefined && !withProjectInText
					? { project: { name: project.name, color: project.color } }
					: {})}
				selected={task.id === p.openId}
				onOpen={() => p.onOpen(task.id)}
				onCheckedChange={(checked) => p.onToggle(task.id, checked)}
			/>
		);
	}

	function body(): React.JSX.Element {
		if (snapshot.status === "loading")
			return <p style={noteStyle}>{LOADING_TEXT}</p>;
		if (snapshot.status === "gone") {
			return (
				<>
					<p style={noteStyle}>{FILTER_GONE_TEXT}</p>
					<a
						href={routeHash({ name: "today" })}
						style={{ color: theme.color["accent-text"] }}
					>
						Today
					</a>
				</>
			);
		}
		if (snapshot.status === "error") {
			return (
				<Banner
					tone="warning"
					title={
						snapshot.error === "unreachable" ? UNREACHABLE_TEXT : FAILED_TEXT
					}
					action={{ label: "Retry", onPress: p.onRetry }}
				/>
			);
		}

		const empty = snapshot.open.length === 0 && snapshot.completed.length === 0;
		const more = moreText(snapshot.openCount, snapshot.open.length);
		return (
			<>
				<header
					style={{
						display: "flex",
						alignItems: "center",
						gap: theme.space.overlayGap,
					}}
				>
					{p.narrow && p.onBack ? (
						<button
							type="button"
							aria-label="Back"
							onClick={p.onBack}
							style={iconButtonStyle}
						>
							<Icon>
								<path d="M15 18l-6-6 6-6" />
							</Icon>
						</button>
					) : null}
					<h2
						style={{
							margin: 0,
							flex: 1,
							minWidth: 0,
							fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
							fontSize: theme.type.screen,
							overflowWrap: "anywhere",
						}}
					>
						{snapshot.filter.name}
					</h2>
					<span style={noteStyle}>{filterCountLine(snapshot.openCount)}</span>
					<button
						type="button"
						aria-label="Edit filter"
						onClick={p.onEdit}
						style={iconButtonStyle}
					>
						<Icon>
							<path d="M12 20h9" />
							<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
						</Icon>
					</button>
				</header>
				{snapshot.failure === "toggle" ? (
					<Banner
						tone="warning"
						title={FAILED_TEXT}
						action={{ label: "Retry", onPress: p.onRetry }}
					/>
				) : null}
				{empty ? <p style={noteStyle}>{SEARCH_EMPTY_TEXT}</p> : null}
				{snapshot.open.length > 0 ? (
					<div>{snapshot.open.map((item) => row(item, false))}</div>
				) : null}
				{more ? <p style={noteStyle}>{more}</p> : null}
				{snapshot.completedCount > 0 || snapshot.completed.length > 0 ? (
					<section data-group="completed">
						<button
							type="button"
							data-part="completed-toggle"
							onClick={() => p.onShowCompleted(!p.showCompleted)}
							style={{
								minHeight: theme.size.touchTarget,
								padding: 0,
								border: "none",
								background: "transparent",
								color: theme.color.muted,
								font: "inherit",
								cursor: "pointer",
							}}
						>
							{`${snapshot.completedCount} completed · ${p.showCompleted ? "Hide" : "Show"}`}
						</button>
						{p.showCompleted
							? snapshot.completed.map((item) => row(item, true))
							: null}
					</section>
				) : null}
			</>
		);
	}

	return (
		<section
			data-filter={snapshot.status === "ready" ? snapshot.filter.id : undefined}
			style={{
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarGroupGap,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			{body()}
		</section>
	);
}
