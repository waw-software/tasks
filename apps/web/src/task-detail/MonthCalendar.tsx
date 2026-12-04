import { monthGrid } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import "./task-detail.css";

export type MonthCalendarProps = {
	month: string;
	selected: string | null;
	today: string;
	onSelect(date: string): void;
	onMonthChange(month: string): void;
};

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

const WEEKDAYS = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
] as const;

// Colours of the state rules in task-detail.css; inherited by the calendar.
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

const selectedVars = {
	"--waw-bg": theme.color.ink,
	"--waw-ink": theme.color.bg,
	"--waw-bg-hover": theme.color.ink,
	"--waw-bg-active": theme.color.ink,
} as React.CSSProperties;

const headerStyle: React.CSSProperties = {
	display: "flex",
	alignItems: "center",
	justifyContent: "space-between",
};

const titleStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMax,
	fontWeight: 600,
	color: theme.color.ink,
};

const iconButtonStyle: React.CSSProperties = {
	display: "flex",
	flex: "none",
	alignItems: "center",
	justifyContent: "center",
	width: theme.size.touchTarget,
	height: theme.size.touchTarget,
	padding: 0,
	border: "none",
	background: "transparent",
	color: theme.color.ink,
};

const tableStyle: React.CSSProperties = {
	width: "100%",
	borderCollapse: "collapse",
	tableLayout: "fixed",
};

const weekdayStyle: React.CSSProperties = {
	padding: 0,
	fontSize: theme.type.meta,
	fontWeight: 400,
	color: theme.color.muted,
};

const cellStyle: React.CSSProperties = { padding: 0, textAlign: "center" };

const dayStyle: React.CSSProperties = {
	boxSizing: "border-box",
	width: "100%",
	height: theme.size.touchTarget,
	padding: 0,
	borderRadius: theme.radius.button,
};

function parts(date: string): [number, number, number] {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	return [year, month, day];
}

function pad(value: number, width: number): string {
	return String(value).padStart(width, "0");
}

/** "2026-11-23" → "Mon 23 Nov 2026". */
export function calendarDayName(date: string): string {
	const [year, month, day] = parts(date);
	const utc = new Date(0);
	utc.setUTCFullYear(year, month - 1, day);
	const weekday = WEEKDAYS[(utc.getUTCDay() + 6) % 7] as string;
	const monthName = MONTHS[month - 1] as string;
	return `${weekday.slice(0, 3)} ${day} ${monthName.slice(0, 3)} ${year}`;
}

function monthTitle(month: string): string {
	const [year, monthNumber] = parts(`${month}-01`);
	return `${MONTHS[monthNumber - 1]} ${year}`;
}

function shiftMonth(month: string, step: 1 | -1): string | null {
	const [year, monthNumber] = parts(`${month}-01`);
	const shifted = new Date(0);
	shifted.setUTCFullYear(year, monthNumber - 1 + step, 1);
	const shiftedYear = shifted.getUTCFullYear();
	if (shiftedYear < 1 || shiftedYear > 9999) return null;
	return `${pad(shiftedYear, 4)}-${pad(shifted.getUTCMonth() + 1, 2)}`;
}

function Chevron({ direction }: { direction: "left" | "right" }) {
	return (
		<svg
			aria-hidden="true"
			width={theme.size.navIcon}
			height={theme.size.navIcon}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={2}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={direction === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
		</svg>
	);
}

export function MonthCalendar({
	month,
	selected,
	today,
	onSelect,
	onMonthChange,
}: MonthCalendarProps): React.JSX.Element {
	const previous = shiftMonth(month, -1);
	const next = shiftMonth(month, 1);
	return (
		<div style={cssVars}>
			<div style={headerStyle}>
				<h3 style={titleStyle}>{monthTitle(month)}</h3>
				<div style={{ display: "flex" }}>
					<button
						type="button"
						className="waw-task-detail-icon-button"
						aria-label="Previous month"
						disabled={previous === null}
						onClick={() => {
							if (previous !== null) onMonthChange(previous);
						}}
						style={iconButtonStyle}
					>
						<Chevron direction="left" />
					</button>
					<button
						type="button"
						className="waw-task-detail-icon-button"
						aria-label="Next month"
						disabled={next === null}
						onClick={() => {
							if (next !== null) onMonthChange(next);
						}}
						style={iconButtonStyle}
					>
						<Chevron direction="right" />
					</button>
				</div>
			</div>
			<table style={tableStyle}>
				<thead>
					<tr>
						{WEEKDAYS.map((weekday) => (
							<th key={weekday} scope="col" abbr={weekday} style={weekdayStyle}>
								{weekday.slice(0, 2)}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{monthGrid(month).map((week) => (
						<tr key={week.find((cell) => cell !== null) ?? month}>
							{week.map((cell, index) => {
								if (cell === null) {
									return <td key={WEEKDAYS[index]} style={cellStyle} />;
								}
								const isSelected = cell === selected;
								const isToday = cell === today;
								return (
									<td key={cell} style={cellStyle}>
										<button
											type="button"
											className="waw-task-detail-row"
											aria-label={calendarDayName(cell)}
											aria-pressed={isSelected}
											aria-current={isToday ? "date" : undefined}
											onClick={() => onSelect(cell)}
											style={{
												...dayStyle,
												...(isSelected ? selectedVars : {}),
												...(isToday
													? {
															border: `${theme.size.controlBorder}px solid ${theme.color["border-strong"]}`,
														}
													: {}),
											}}
										>
											{Number(cell.slice(8))}
										</button>
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
