import { describe, expect, it } from "vitest";
import {
	addDays,
	isTimeZone,
	localDayBounds,
	parseCalendarDate,
} from "../src/tasks/local-day.js";

function isoBounds(date: string, tz: string) {
	const { start, end } = localDayBounds(date, tz);
	return { start: start.toISOString(), end: end.toISOString() };
}

describe("local day", () => {
	it.each([
		{
			tz: "Europe/Kyiv",
			start: "2026-11-27T22:00:00.000Z",
			end: "2026-11-28T22:00:00.000Z",
		},
		{
			tz: "America/Los_Angeles",
			start: "2026-11-28T08:00:00.000Z",
			end: "2026-11-29T08:00:00.000Z",
		},
		{
			tz: "Pacific/Kiritimati",
			start: "2026-11-27T10:00:00.000Z",
			end: "2026-11-28T10:00:00.000Z",
		},
	])(
		"REQ-004 AC-15 bounds of 2026-11-28 in Europe/Kyiv, America/Los_Angeles and Pacific/Kiritimati",
		({ tz, start, end }) => {
			expect(isoBounds("2026-11-28", tz)).toStrictEqual({ start, end });
		},
	);

	it("REQ-004 the DST days 2026-03-29 and 2026-10-25 in Europe/Kyiv are 23 h and 25 h", () => {
		const spring = localDayBounds("2026-03-29", "Europe/Kyiv");
		const autumn = localDayBounds("2026-10-25", "Europe/Kyiv");

		expect(spring.start.toISOString()).toBe("2026-03-28T22:00:00.000Z");
		expect(spring.end.toISOString()).toBe("2026-03-29T21:00:00.000Z");
		expect(spring.end.getTime() - spring.start.getTime()).toBe(23 * 3600_000);
		expect(autumn.start.toISOString()).toBe("2026-10-24T21:00:00.000Z");
		expect(autumn.end.toISOString()).toBe("2026-10-25T22:00:00.000Z");
		expect(autumn.end.getTime() - autumn.start.getTime()).toBe(25 * 3600_000);
	});

	it("REQ-004 a day whose midnight is skipped starts at its first instant (America/Santiago 2026-09-06)", () => {
		expect(isoBounds("2026-09-06", "America/Santiago")).toStrictEqual({
			start: "2026-09-06T04:00:00.000Z",
			end: "2026-09-07T03:00:00.000Z",
		});
	});

	it("2028-02-29 valid; 2026-02-29, 2026-13-01, 2026-1-1 rejected", () => {
		expect(parseCalendarDate("2028-02-29")).toBe("2028-02-29");
		expect(parseCalendarDate("0001-01-01")).toBe("0001-01-01");
		for (const text of [
			"2026-02-29",
			"2026-13-01",
			"2026-1-1",
			"2026-11-28T00:00",
			"",
			"0000-01-01",
			"2026-04-31",
			"2026-11-00",
		]) {
			expect(parseCalendarDate(text), JSON.stringify(text)).toBeNull();
		}
	});

	it("an unknown zone and a 65-character name rejected", () => {
		expect(isTimeZone("Europe/Kyiv")).toBe(true);
		expect(isTimeZone("UTC")).toBe(true);
		expect(isTimeZone("Mars/Olympus")).toBe(false);
		expect(isTimeZone("")).toBe(false);
		expect(isTimeZone("A".repeat(65))).toBe(false);
		expect(() => localDayBounds("2026-11-28", "Mars/Olympus")).toThrow(
			/^invalid time zone$/,
		);
		expect(() => localDayBounds("2026-02-29", "Europe/Kyiv")).toThrow(
			/^invalid calendar date$/,
		);
	});

	it("addDays across month and year end", () => {
		expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
		expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
		expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
		expect(addDays("2026-11-28", 0)).toBe("2026-11-28");
		expect(addDays("0099-12-31", 1)).toBe("0100-01-01");
	});
});
