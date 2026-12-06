// The Upcoming week math of every app: pure, no TypeBox, no clock, no host locale or zone.

/** The last date the contract knows. */
export const LAST_DATE = "9999-12-31";

export type WeekDayState = "past" | "open" | "out-of-range";

export type WeekDay = {
	date: string;
	state: WeekDayState;
	note: "Tomorrow" | null;
	listLabel: string;
	columnLabel: string;
	stripDay: string;
	stripNumber: string;
	fullLabel: string;
};

export type WeekPage = {
	monday: string;
	days: WeekDay[];
	query: { from: string; days: number } | null;
	isFirst: boolean;
	previous: string | null;
	next: string | null;
	rangeLabel: string;
	monthLabel: string;
};

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const SWIPE_DISTANCE = 48;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_NAMES = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const MONTH_NAMES = [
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
];

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function utcMs(date: string): number {
	const [year, month, day] = date.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const result = new Date(0);
	result.setUTCFullYear(year, month - 1, day);
	return result.getTime();
}

const LAST_MS = utcMs(LAST_DATE);

/** The date of a day in range (year 1 to 9999) as YYYY-MM-DD. */
function dateOf(ms: number): string {
	const day = new Date(ms);
	const year = String(day.getUTCFullYear()).padStart(4, "0");
	const month = String(day.getUTCMonth() + 1).padStart(2, "0");
	const date = String(day.getUTCDate()).padStart(2, "0");
	return `${year}-${month}-${date}`;
}

/** The Monday on or before the day at `ms`. */
function mondayMs(ms: number): number {
	const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
	return ms - sinceMonday * DAY_MS;
}

export function mondayOf(date: string): string {
	return dateOf(mondayMs(utcMs(date)));
}

export function firstMonday(today: string): string {
	return dateOf(mondayMs(Math.min(utcMs(today) + DAY_MS, LAST_MS)));
}

function slotOf(ms: number, todayMs: number): WeekDay {
	const day = new Date(ms);
	const weekday = day.getUTCDay();
	const short = WEEKDAYS[weekday] as string;
	const strip = short.slice(0, 2);
	const full = WEEKDAY_NAMES[weekday] as string;
	if (ms > LAST_MS) {
		return {
			date: "",
			state: "out-of-range",
			note: null,
			listLabel: short,
			columnLabel: short,
			stripDay: strip,
			stripNumber: "",
			fullLabel: full,
		};
	}
	const number = String(day.getUTCDate());
	return {
		date: dateOf(ms),
		state: ms <= todayMs ? "past" : "open",
		note: ms === todayMs + DAY_MS ? "Tomorrow" : null,
		listLabel: `${short} ${number} ${MONTHS[day.getUTCMonth()]}`,
		columnLabel: `${short} ${number}`,
		stripDay: strip,
		stripNumber: number,
		fullLabel: `${full} ${number} ${MONTH_NAMES[day.getUTCMonth()]}`,
	};
}

/** The labels of the week's in-range days; the year shows where it differs from today's. */
function labelsOf(
	firstMs: number,
	lastMs: number,
	todayYear: number,
): { range: string; month: string } {
	const first = new Date(firstMs);
	const last = new Date(lastMs);
	const firstYear = first.getUTCFullYear();
	const lastYear = last.getUTCFullYear();
	const spansYears = firstYear !== lastYear;
	const showYear = spansYears || firstYear !== todayYear;
	const firstDay = first.getUTCDate();
	const lastDay = last.getUTCDate();
	const firstMonth = first.getUTCMonth();
	const lastMonth = last.getUTCMonth();

	const startYear = spansYears ? ` ${firstYear}` : "";
	const endYear = showYear ? ` ${lastYear}` : "";
	const range =
		firstMonth === lastMonth && !spansYears
			? `${firstDay} to ${lastDay} ${MONTH_NAMES[lastMonth]}${endYear}`
			: `${firstDay} ${MONTH_NAMES[firstMonth]}${startYear} to ${lastDay} ${MONTH_NAMES[lastMonth]}${endYear}`;

	const month =
		firstMonth === lastMonth && !spansYears
			? `${MONTH_NAMES[firstMonth]}${endYear}`
			: `${MONTHS[firstMonth]}${showYear ? ` ${firstYear}` : ""} – ${MONTHS[lastMonth]}${endYear}`;
	return { range, month };
}

export function weekPage(monday: string, today: string): WeekPage {
	const mondayAt = utcMs(monday);
	const todayMs = utcMs(today);
	const days: WeekDay[] = [];
	for (let index = 0; index < WEEK_DAYS; index += 1) {
		days.push(slotOf(mondayAt + index * DAY_MS, todayMs));
	}
	const open = days.filter((day) => day.state === "open");
	const first = utcMs(firstMonday(today));
	const isFirst = mondayAt === first;
	const lastInRange = Math.min(mondayAt + (WEEK_DAYS - 1) * DAY_MS, LAST_MS);
	const labels = labelsOf(
		mondayAt,
		lastInRange,
		new Date(todayMs).getUTCFullYear(),
	);
	const nextMs = mondayAt + WEEK_DAYS * DAY_MS;
	const previousMs = mondayAt - WEEK_DAYS * DAY_MS;
	return {
		monday,
		days,
		query:
			open[0] === undefined ? null : { from: open[0].date, days: open.length },
		isFirst,
		previous: isFirst || previousMs < first ? null : dateOf(previousMs),
		next: nextMs > LAST_MS ? null : dateOf(nextMs),
		rangeLabel: labels.range,
		monthLabel: labels.month,
	};
}

export function headerLine(page: WeekPage, openCount: number): string {
	return `${page.rangeLabel} · ${openCount} ${openCount === 1 ? "task" : "tasks"}`;
}

/** The first open day of the page, or null when it has none. */
export function defaultPressedDay(page: WeekPage): string | null {
	return page.days.find((day) => day.state === "open")?.date ?? null;
}

/** The page step of a swipe: 1 to the next week, -1 to the previous, 0 for none. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
	if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) {
		return dx < 0 ? 1 : -1;
	}
	return 0;
}
