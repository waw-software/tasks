const DAY_MS = 86_400_000;
const MAX_ZONE_LENGTH = 64;

// Date.UTC would read the years 0 to 99 as 1900 to 1999.
function utcMidnight(year: number, month: number, day: number): Date {
	const date = new Date(0);
	date.setUTCFullYear(year, month - 1, day);
	return date;
}

function formatDate(date: Date): string {
	const year = String(date.getUTCFullYear()).padStart(4, "0");
	const month = String(date.getUTCMonth() + 1).padStart(2, "0");
	const day = String(date.getUTCDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function toUtcDate(text: string): Date {
	const [year, month, day] = text.split("-").map(Number) as [
		number,
		number,
		number,
	];
	return utcMidnight(year, month, day);
}

export function parseCalendarDate(text: string): string | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text.startsWith("0000")) {
		return null;
	}
	// An impossible month or day rolls over, so it does not read back unchanged.
	return formatDate(toUtcDate(text)) === text ? text : null;
}

export function isTimeZone(name: string): boolean {
	if (name.length < 1 || name.length > MAX_ZONE_LENGTH) {
		return false;
	}
	try {
		new Intl.DateTimeFormat("en", { timeZone: name });
		return true;
	} catch {
		return false;
	}
}

export function addDays(date: string, days: number): string {
	const result = toUtcDate(date);
	result.setUTCDate(result.getUTCDate() + days);
	return formatDate(result);
}

/** The wall-clock date of an instant, as the time of its UTC midnight. */
function wallDay(format: Intl.DateTimeFormat, instant: number): number {
	const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
	for (const part of format.formatToParts(instant)) {
		parts[part.type] = part.value;
	}
	// The day before 0001-01-01 is in year 0, which Intl calls 1 BC.
	const year = parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year);
	return utcMidnight(year, Number(parts.month), Number(parts.day)).getTime();
}

// A search instead of an offset correction: where a DST change skips midnight,
// no instant reads 00:00, and where it repeats midnight, two instants do.
function firstInstantOf(format: Intl.DateTimeFormat, day: number): Date {
	// No zone is a full day away from UTC. Zone changes fall on whole seconds.
	let before = (day - DAY_MS) / 1000;
	let reached = (day + DAY_MS) / 1000;
	while (reached - before > 1) {
		const middle = Math.floor((before + reached) / 2);
		if (wallDay(format, middle * 1000) < day) {
			before = middle;
		} else {
			reached = middle;
		}
	}
	return new Date(reached * 1000);
}

export function localDayBounds(
	date: string,
	tz: string,
): { start: Date; end: Date } {
	if (parseCalendarDate(date) === null) {
		throw new Error("invalid calendar date");
	}
	if (!isTimeZone(tz)) {
		throw new Error("invalid time zone");
	}
	const format = new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		era: "short",
		year: "numeric",
		month: "numeric",
		day: "numeric",
	});
	const day = toUtcDate(date).getTime();
	return {
		start: firstInstantOf(format, day),
		end: firstInstantOf(format, day + DAY_MS),
	};
}
