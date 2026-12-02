import { describe, expect, it, vi } from "vitest";
import type { GroupName, TaskView, TodayData } from "../src/today-client.js";
import {
	compareInGroup,
	dueDayLabel,
	localToday,
	msUntilNextLocalMidnight,
	overdueLabel,
	todayModel,
} from "../src/today-model.js";

function task(
	id: string,
	priority: TaskView["priority"],
	createdAt: string,
	extra: Partial<TaskView> = {},
): TaskView {
	return {
		id,
		title: `Task ${id}`,
		priority,
		dueDate: "2026-11-22",
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt,
		...extra,
	};
}

function data(partial: Partial<TodayData> = {}): TodayData {
	return {
		date: "2026-11-22",
		overdue: { tasks: [], count: 0 },
		today: { tasks: [], count: 0 },
		completed: { tasks: [], count: 0 },
		tomorrow: { tasks: [], count: 0 },
		progress: { done: 0, total: 0, left: 0 },
		...partial,
	};
}

function progress(done: number, left: number): TodayData["progress"] {
	return { done, total: done + left, left };
}

function sortedIds(group: GroupName, tasks: TaskView[]): string[] {
	return [...tasks]
		.sort((a, b) => compareInGroup(group, a, b))
		.map((item) => item.id);
}

function listed(count: number): TaskView[] {
	return Array.from({ length: count }, (_, index) =>
		task(`t${index}`, 4, "2026-11-20T09:00:00.000Z"),
	);
}

const EARLY = "2026-11-20T09:00:00.000Z";
const LATE = "2026-11-21T09:00:00.000Z";

describe("todayModel", () => {
	it("REQ-004 AC-15 subtitle variants: no count at total 0, '1 task left', '5 tasks left', 'all done'", () => {
		const subtitle = (done: number, left: number) =>
			todayModel(data({ progress: progress(done, left) })).subtitle;
		expect(subtitle(0, 0)).toBe("Sun 22 Nov");
		expect(subtitle(6, 1)).toBe("Sun 22 Nov · 1 task left");
		expect(subtitle(2, 5)).toBe("Sun 22 Nov · 5 tasks left");
		expect(subtitle(3, 0)).toBe("Sun 22 Nov · all done");
		expect(todayModel(data({ date: "2026-11-05" })).subtitle).toBe("Thu 5 Nov");
	});

	it("REQ-004 AC-16 state all-done with tomorrowSentence; null when tomorrow is empty", () => {
		const done = todayModel(
			data({
				progress: progress(3, 0),
				tomorrow: { tasks: [], count: 2 },
			}),
		);
		expect(done.state).toBe("all-done");
		expect(done.tomorrowSentence).toBe("Tomorrow starts with two tasks.");
		expect(
			todayModel(data({ progress: progress(3, 0) })).tomorrowSentence,
		).toBeNull();
		const open = todayModel(
			data({
				progress: progress(3, 1),
				tomorrow: { tasks: [task("a", 1, EARLY)], count: 1 },
			}),
		);
		expect(open.state).toBe("list");
		expect(open.tomorrowSentence).toBeNull();
	});

	it.each([
		[1, "Tomorrow starts with one task."],
		[9, "Tomorrow starts with nine tasks."],
		[10, "Tomorrow starts with 10 tasks."],
		[20, "Tomorrow starts with 20 tasks."],
	])("REQ-004 AC-16 tomorrowSentence for %i", (count, sentence) => {
		const model = todayModel(
			data({ progress: progress(3, 0), tomorrow: { tasks: [], count } }),
		);
		expect(model.tomorrowSentence).toBe(sentence);
	});

	it("REQ-004 AC-16 state empty when total is 0", () => {
		const tomorrow = {
			tasks: [task("a", 1, EARLY), task("b", 2, EARLY)],
			count: 2,
		};
		const model = todayModel(data({ tomorrow }));
		expect(model.state).toBe("empty");
		expect(model.subtitle).toBe("Sun 22 Nov");
		expect(model.tomorrowSentence).toBeNull();
		expect(model.groups.tomorrow).toEqual(tomorrow);
		expect(model.date).toBe("2026-11-22");
		expect(model.progress).toEqual({ done: 0, total: 0, left: 0 });
	});

	it("completedLabel null at 0, '2 completed today' at 2", () => {
		const label = (count: number, tasks: TaskView[]) =>
			todayModel(data({ completed: { tasks, count } })).completedLabel;
		expect(label(0, [])).toBeNull();
		expect(label(2, listed(2))).toBe("2 completed today");
		expect(label(205, listed(200))).toBe("205 completed today");
	});

	it("more = count − listed", () => {
		const model = todayModel(
			data({
				overdue: { tasks: listed(500), count: 502 },
				today: { tasks: [], count: 0 },
				completed: { tasks: listed(1), count: 0 },
			}),
		);
		expect(model.more).toEqual({
			overdue: 2,
			today: 0,
			completed: 0,
			tomorrow: 0,
		});
	});
});

describe("compareInGroup", () => {
	it("REQ-004 AC-15 compareInGroup orders P1 first then creation; overdue by date first", () => {
		const open = [
			task("d", 2, EARLY),
			task("c", 1, LATE),
			task("b", 1, EARLY),
			task("a", 1, LATE),
		];
		expect(sortedIds("today", open)).toEqual(["b", "a", "c", "d"]);
		expect(sortedIds("tomorrow", open)).toEqual(["b", "a", "c", "d"]);

		const overdue = [
			task("a", 1, EARLY, { dueDate: "2026-11-21" }),
			task("b", 4, LATE, { dueDate: "2026-11-19" }),
			task("c", 2, EARLY, { dueDate: "2026-11-21" }),
			task("e", 1, LATE, { dueDate: "2026-11-21" }),
			task("d", 1, LATE, { dueDate: "2026-11-21" }),
		];
		expect(sortedIds("overdue", overdue)).toEqual(["b", "a", "d", "e", "c"]);

		const completed = [
			task("c", 1, EARLY, { completedAt: "2026-11-22T08:00:00.000Z" }),
			task("b", 4, LATE, { completedAt: "2026-11-22T10:00:00.000Z" }),
			task("a", 4, LATE, { completedAt: "2026-11-22T08:00:00.000Z" }),
		];
		expect(sortedIds("completed", completed)).toEqual(["b", "a", "c"]);
	});
});

describe("overdueLabel", () => {
	it("overdueLabel Fri / 20 Nov / 20 Nov 2025", () => {
		const today = "2026-11-29";
		expect(overdueLabel("2026-11-27", today)).toBe("Fri");
		expect(overdueLabel("2026-11-23", today)).toBe("Mon");
		expect(overdueLabel("2026-11-22", today)).toBe("22 Nov");
		expect(overdueLabel("2026-11-20", today)).toBe("20 Nov");
		expect(overdueLabel("2025-11-20", today)).toBe("20 Nov 2025");
		expect(overdueLabel("2026-12-30", "2027-01-02")).toBe("Wed");
	});
});

describe("dueDayLabel", () => {
	it("REQ-005 AC-23 dueDayLabel Today / Tomorrow / Fri 4 Dec / Mon 4 Jan 2027", () => {
		for (const [dueDate, today, label] of [
			["2026-11-29", "2026-11-29", "Today"],
			["2026-11-30", "2026-11-29", "Tomorrow"],
			["2027-01-01", "2026-12-31", "Tomorrow"],
			["2026-12-04", "2026-11-29", "Fri 4 Dec"],
			["2027-01-04", "2026-11-29", "Mon 4 Jan 2027"],
			["2026-11-20", "2026-11-29", "Fri 20 Nov"],
		] as const) {
			expect(dueDayLabel(dueDate, today), `${dueDate} on ${today}`).toBe(label);
		}
	});
});

/** The instant the returned delay reaches. */
function midnightAfter(from: string, tz: string): number {
	const now = new Date(from);
	return now.getTime() + msUntilNextLocalMidnight(now, tz);
}

describe("local day", () => {
	it("localToday at 23:30 UTC is the next day in Asia/Tokyo", () => {
		const now = new Date("2026-11-28T23:30:00Z");
		expect(localToday(now, "Asia/Tokyo")).toBe("2026-11-29");
		expect(localToday(now, "UTC")).toBe("2026-11-28");
	});

	it("msUntilNextLocalMidnight across the Europe/Kyiv DST change", () => {
		const until = (from: string) =>
			msUntilNextLocalMidnight(new Date(from), "Europe/Kyiv");
		expect(until("2026-03-28T22:30:00Z")).toBe(81_000_000);
		expect(until("2026-10-24T21:30:00Z")).toBe(88_200_000);
		expect(until("2026-03-28T21:59:59.999Z")).toBe(1);
	});

	it("msUntilNextLocalMidnight where midnight is skipped (America/Santiago)", () => {
		expect(midnightAfter("2026-09-05T12:00:00Z", "America/Santiago")).toBe(
			Date.parse("2026-09-06T04:00:00.000Z"),
		);
	});

	it("msUntilNextLocalMidnight where midnight repeats (America/St_Johns)", () => {
		const until = (from: string) =>
			msUntilNextLocalMidnight(new Date(from), "America/St_Johns");
		expect(until("2009-11-01T02:00:00Z")).toBe(1_800_000);
		// The wall date is 31 October again.
		expect(until("2009-11-01T02:31:00Z")).toBe(3_540_000);
	});

	it("an invalid time zone throws RangeError", () => {
		const now = new Date("2026-11-29T12:00:00Z");
		expect(() => localToday(now, "Not/AZone")).toThrow(RangeError);
		expect(() => msUntilNextLocalMidnight(now, "Not/AZone")).toThrow(
			RangeError,
		);
	});
});

describe("@waw/api-contract/today", () => {
	it("@waw/api-contract/today loads no TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		vi.doMock("typebox/value", () => {
			throw new Error("typebox at runtime");
		});
		try {
			const entry = await import("../src/today.js");
			expect(entry.todayModel).toBeTypeOf("function");
			expect(entry.decodeToday).toBeTypeOf("function");
			expect(entry.fetchToday).toBeTypeOf("function");
			expect(entry.decodeParseResult).toBeTypeOf("function");
			expect(entry.parseQuickAdd).toBeTypeOf("function");
			expect(entry.createTask).toBeTypeOf("function");
			expect(entry.createTaskBody).toBeTypeOf("function");
			expect(entry.highlightSegments).toBeTypeOf("function");
			expect(entry.quickAddChips).toBeTypeOf("function");
			expect(entry.shownKinds).toBeTypeOf("function");
			expect(entry.taskInputOf).toBeTypeOf("function");
			expect(entry.scheduleTextOf).toBeTypeOf("function");
			expect(entry.recurrenceText).toBeTypeOf("function");
			expect(entry.manualDueDate).toBeTypeOf("function");
			// The negative control: a module that needs TypeBox does not load.
			await expect(import("../src/tasks.js")).rejects.toThrow();
			await expect(import("typebox/value")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.doUnmock("typebox/value");
			vi.resetModules();
		}
	});
});
