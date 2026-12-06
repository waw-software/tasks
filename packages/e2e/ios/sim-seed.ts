// The pure logic of the iOS simulator harness (sim-server.ts): the fixtures, the control
// commands and every line the harness derives from outside data.

/** The fixtures that are plain task lists. */
export type TaskFixtureName =
	| "mixed"
	| "all-done"
	| "done-before-due"
	| "empty"
	| "detail";

export type FixtureName = TaskFixtureName | "projects" | "upcoming" | "filters";

export interface SeedTask {
	title: string;
	priority: 1 | 2 | 3 | 4;
	dueDate: string;
	completed: boolean;
	dueTime?: string;
	recurrence?: string;
	description?: string;
	labels?: string[];
	subtasks?: string[];
}

function wallClock(
	instant: number,
	timeZone: string,
): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
	const format = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
	for (const part of format.formatToParts(instant)) {
		parts[part.type] = part.value;
	}
	return parts;
}

/** The calendar date of an instant in a time zone, as "YYYY-MM-DD". */
export function localDate(now: Date, timeZone: string): string {
	const { year, month, day } = wallClock(now.getTime(), timeZone);
	return `${year}-${month}-${day}`;
}

// A copy of the date arithmetic in apps/core-server/src/tasks/local-day.ts.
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

export function addDays(date: string, days: number): string {
	const result = toUtcDate(date);
	result.setUTCDate(result.getUTCDate() + days);
	return formatDate(result);
}

/** How far the zone's wall clock is ahead of UTC at an instant on a whole second. */
function offsetAt(instant: number, timeZone: string): number {
	const parts = wallClock(instant, timeZone);
	const wall = utcMidnight(
		Number(parts.year),
		Number(parts.month),
		Number(parts.day),
	);
	wall.setUTCHours(
		Number(parts.hour),
		Number(parts.minute),
		Number(parts.second),
	);
	return wall.getTime() - instant;
}

/** The instant at which the zone's wall clock reads 12:00 on the date. */
export function noonOf(date: string, timeZone: string): string {
	const guess = toUtcDate(date).setUTCHours(12);
	const first = guess - offsetAt(guess, timeZone);
	// The offset at the result differs when it changes between the guess and the result.
	return new Date(guess - offsetAt(first, timeZone)).toISOString();
}

/** A completion on the day before a task that is due today. */
export function completedAtBeforeDue(today: string, timeZone: string): string {
	return noonOf(addDays(today, -1), timeZone);
}

type FixtureRow = [
	title: string,
	priority: SeedTask["priority"],
	dueInDays: number,
	completed: boolean,
	extras?: (dueDate: string) => Partial<SeedTask>,
];

const FIXTURES: Record<TaskFixtureName, readonly FixtureRow[]> = {
	mixed: [
		["Send the invoice to the client", 1, -3, false],
		["Pay rent", 1, 0, false],
		["Review the pull request", 2, 0, false],
		["Buy milk", 4, 0, false],
		["Call the dentist", 4, 0, false],
		["Water the plants", 4, 0, true],
		["Book the train tickets", 3, 0, true],
		["Prepare the slides", 2, 1, false],
		["Renew the passport", 4, 1, false],
	],
	"all-done": [
		["Pay rent", 1, 0, true],
		["Review the pull request", 2, 0, true],
		["Buy milk", 4, 0, true],
		["Call the dentist", 4, 0, true],
		["Prepare the slides", 2, 1, false],
		["Renew the passport", 4, 1, false],
	],
	"done-before-due": [["Pay rent", 1, 0, true]],
	empty: [],
	detail: [
		[
			"Pay rent",
			1,
			0,
			false,
			(dueDate) => ({
				dueTime: "09:00",
				recurrence: `FREQ=MONTHLY;BYMONTHDAY=${Number(dueDate.slice(8, 10))}`,
				description:
					"Transfer to the landlord's account and keep the confirmation.",
				labels: ["money"],
				subtasks: [
					"Check the amount",
					"Make the transfer",
					"Save the confirmation",
				],
			}),
		],
		["Buy milk", 4, 0, false],
		["Call the dentist", 4, 0, false],
	],
};

/** The tasks of a fixture for the local date `today`, in creation order. */
export function fixtureTasks(name: TaskFixtureName, today: string): SeedTask[] {
	return FIXTURES[name].map(
		([title, priority, dueInDays, completed, extras]) => {
			const dueDate = addDays(today, dueInDays);
			return {
				title,
				priority,
				dueDate,
				completed,
				...extras?.(dueDate),
			};
		},
	);
}

export interface ProjectSeed {
	key: string;
	name: string;
	color: string;
	parent?: string;
	archived?: boolean;
}

export interface ProjectSeedTask {
	title: string;
	/** The key of a project, or null for the Inbox. */
	project: string | null;
	/** The name of a section of that project. */
	section: string | null;
	dueDate: string | null;
	priority: 1 | 2 | 3 | 4;
	completed: boolean;
	labels?: string[];
}

export interface ProjectsFixture {
	projects: ProjectSeed[];
	sections: { project: string; name: string }[];
	tasks: ProjectSeedTask[];
}

/** The projects fixture: Home (with Bills and Repairs), Work, an archived Old, and two Inbox tasks. Only the first task is due, on `today`. */
export function projectsFixture(today: string): ProjectsFixture {
	const task = (
		title: string,
		project: string | null,
		section: string | null,
		priority: ProjectSeedTask["priority"],
		extras: Partial<ProjectSeedTask> = {},
	): ProjectSeedTask => ({
		title,
		project,
		section,
		dueDate: null,
		priority,
		completed: false,
		...extras,
	});
	return {
		projects: [
			{ key: "home", name: "Home", color: "red" },
			{ key: "work", name: "Work", color: "blue" },
			{
				key: "old",
				name: "Old",
				color: "green",
				parent: "home",
				archived: true,
			},
		],
		sections: [
			{ project: "home", name: "Bills" },
			{ project: "home", name: "Repairs" },
			{ project: "old", name: "Boxes" },
		],
		tasks: [
			task("Pay rent", "home", "Bills", 1, {
				dueDate: today,
				labels: ["money"],
			}),
			task("Electricity bill", "home", "Bills", 2, { labels: ["money"] }),
			task("Fix the tap", "home", "Repairs", 3),
			task("Water the plants", "home", null, 4),
			task("Prepare the slides", "work", null, 2),
			task("Review the pull request", "work", null, 4),
			task("Book the train tickets", "work", null, 3, {
				completed: true,
				labels: ["money"],
			}),
			task("Sort the boxes", "old", "Boxes", 4),
			task("Buy milk", null, null, 4),
			task("Call the dentist", null, null, 4),
		],
	};
}

export function seededProjectsLine(fixture: ProjectsFixture): string {
	const open = fixture.tasks.filter((task) => !task.completed).length;
	const inbox = fixture.tasks.filter((task) => task.project === null).length;
	return `seeded projects projects=${fixture.projects.length} sections=${fixture.sections.length} inbox=${inbox} open=${open} done=${fixture.tasks.length - open}`;
}

export interface UpcomingFixture {
	tasks: SeedTask[];
}

const WEEKLY_MONDAY = "FREQ=WEEKLY;BYDAY=MO";

/** The first Monday strictly after the date. */
function mondayAfter(date: string): string {
	const weekday = toUtcDate(date).getUTCDay();
	return addDays(date, (8 - weekday) % 7 || 7);
}

/**
 * The upcoming fixture: 2 tasks tomorrow, 1 on day 2, 1 on day 4 (day 1 is tomorrow) and a
 * weekly task on the Monday after day 4, so day 3 has nothing planned. Nothing is due today.
 */
export function upcomingFixture(today: string): UpcomingFixture {
	const task = (
		title: string,
		priority: SeedTask["priority"],
		dueDate: string,
		extras: Partial<SeedTask> = {},
	): SeedTask => ({ title, priority, dueDate, completed: false, ...extras });
	const day4 = addDays(today, 4);
	return {
		tasks: [
			task("Send the invoice", 1, addDays(today, 1)),
			task("Buy milk", 4, addDays(today, 1)),
			task("Call the dentist", 3, addDays(today, 2)),
			task("Renew the passport", 2, day4),
			task("Water the plants", 4, mondayAfter(day4), {
				recurrence: WEEKLY_MONDAY,
			}),
		],
	};
}

export function seededUpcomingLine(fixture: UpcomingFixture): string {
	const dates = [...new Set(fixture.tasks.map((task) => task.dueDate))].sort();
	const count = (date: string | undefined) =>
		fixture.tasks.filter(
			(task) => task.recurrence === undefined && task.dueDate === date,
		).length;
	const weekly = fixture.tasks.filter(
		(task) => task.recurrence !== undefined,
	).length;
	return `seeded upcoming tomorrow=${count(dates[0])} day2=${count(dates[1])} day4=${count(dates[2])} weekly=${weekly}`;
}

type FiltersProjectKey = "home" | "work" | "personal";

export interface FiltersFixture {
	projects: { key: FiltersProjectKey; name: string; color: string }[];
	tasks: {
		title: string;
		project: FiltersProjectKey | null;
		priority: 1 | 2 | 3 | 4;
		dueDate: string | null;
		labels?: string[];
		completed: boolean;
	}[];
	filters: {
		name: string;
		conditions: { priority?: "p1"; project?: "work"; due?: "this-week" };
	}[];
}

/**
 * The filters fixture: three projects, ten tasks and two filters. "Priority 1" matches 3 open
 * tasks and "This week at work" 5; a task due tomorrow is always in this week.
 */
export function filtersFixture(today: string): FiltersFixture {
	const tomorrow = addDays(today, 1);
	return {
		projects: [
			{ key: "home", name: "Home", color: "red" },
			{ key: "work", name: "Work", color: "blue" },
			{ key: "personal", name: "Personal", color: "green" },
		],
		tasks: [
			{
				title: "Pay rent",
				project: "home",
				priority: 3,
				dueDate: today,
				labels: ["money"],
				completed: false,
			},
			{
				title: "Renew the rental insurance",
				project: "personal",
				priority: 2,
				dueDate: tomorrow,
				labels: ["money"],
				completed: false,
			},
			{
				title: "Pay rent",
				project: "home",
				priority: 1,
				dueDate: null,
				labels: ["money"],
				completed: true,
			},
			{
				title: "Send the invoice to the client",
				project: "work",
				priority: 1,
				dueDate: today,
				labels: ["calls"],
				completed: false,
			},
			{
				title: "Call the bank",
				project: "personal",
				priority: 1,
				dueDate: today,
				labels: ["calls"],
				completed: false,
			},
			{
				title: "Book the flights",
				project: "work",
				priority: 1,
				dueDate: tomorrow,
				completed: false,
			},
			{
				title: "Review the pull request",
				project: "work",
				priority: 2,
				dueDate: tomorrow,
				labels: ["waiting"],
				completed: false,
			},
			{
				title: "Prepare the slides",
				project: "work",
				priority: 3,
				dueDate: today,
				completed: false,
			},
			{
				title: "Plan the sprint",
				project: "work",
				priority: 4,
				dueDate: tomorrow,
				completed: false,
			},
			{
				title: "Buy groceries",
				project: "personal",
				priority: 4,
				dueDate: null,
				labels: ["errands"],
				completed: false,
			},
		],
		filters: [
			{ name: "Priority 1", conditions: { priority: "p1" } },
			{
				name: "This week at work",
				conditions: { project: "work", due: "this-week" },
			},
		],
	};
}

export function seededFiltersLine(fixture: FiltersFixture): string {
	return `seeded filters tasks=${fixture.tasks.length} filters=${fixture.filters.length}`;
}

/** The statement of the "reset" command. */
export const RESET_SQL =
	"TRUNCATE task_labels, labels, tasks, sections, projects, filters";

export function seededLine(
	name: TaskFixtureName,
	tasks: readonly SeedTask[],
	today: string,
): string {
	const tomorrow = addDays(today, 1);
	const open = tasks.filter((task) => !task.completed);
	const overdue = open.filter((task) => task.dueDate < today).length;
	const dueToday = open.filter((task) => task.dueDate === today).length;
	const dueTomorrow = open.filter((task) => task.dueDate === tomorrow).length;
	const done = tasks.length - open.length;
	return `seeded ${name} overdue=${overdue} today=${dueToday} tomorrow=${dueTomorrow} done=${done}`;
}

export function storedLine(completedAt: string): string {
	return `stored completed_at=${completedAt}`;
}

export function tasksLine(open: number, completed: number): string {
	return `tasks open=${open} completed=${completed}`;
}

/** The newest task as saved, for the quick-add journey. */
export interface LastTask {
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: number;
}

/** The "last-task" line: every saved field of the newest task, or "none". A title that holds a credential prefix is not printed. */
export function lastTaskLine(task: LastTask | null): string {
	if (task === null) return "last-task none";
	const title = task.title.includes("waw_") ? "?" : JSON.stringify(task.title);
	return `last-task title=${title} dueDate=${task.dueDate ?? "null"} dueTime=${task.dueTime ?? "null"} recurrence=${task.recurrence ?? "null"} priority=${task.priority}`;
}

/** The "parse-count" line: the POST /parse requests the server logged. */
export function parseCountLine(count: number): string {
	return `parse-count n=${count}`;
}

/** Whether a "server: ..." line is the outcome of a POST /parse request. */
export function isParseRequestLine(line: string): boolean {
	return line.startsWith("server: POST /parse -> ");
}

export function devicesLine(active: number, revoked: number): string {
	return `devices active=${active} revoked=${revoked}`;
}

/** A request the recorder saw: no header and no value, only names. */
export type RecordedLine = {
	method: string;
	path: string;
	bodyKeys: string[] | null;
	titleHasAt: boolean | null;
};

const REQUEST_PATH = /^\/[A-Za-z0-9/_-]*$/;
const BODY_KEY = /^[A-Za-z]{1,32}$/;

/** The "request" line of one recorded request, every part through an allowlist. */
export function requestLine(recorded: RecordedLine): string {
	const method = allowed(recorded.method, METHOD);
	const rawPath = allowed(recorded.path, REQUEST_PATH);
	const path = rawPath.includes("waw_") ? "?" : rawPath;
	const keys =
		recorded.bodyKeys === null || recorded.bodyKeys.length === 0
			? "none"
			: recorded.bodyKeys.map((key) => allowed(key, BODY_KEY)).join(",");
	const at =
		recorded.titleHasAt === null ? "-" : recorded.titleHasAt ? "yes" : "no";
	return `request ${method} ${path} keys=${keys} at=${at}`;
}

/** The line after the request lines. */
export function requestsDoneLine(count: number): string {
	return `requests n=${count}`;
}

/** What "requests" prints in a state without a recorder. */
export const REQUESTS_OFF = "requests off";

/** A task as saved, with its labels and subtasks, for the task-detail journey. */
export interface TaskRecord {
	title: string;
	dueDate: string | null;
	dueTime: string | null;
	recurrence: string | null;
	priority: number;
	completed: boolean;
	description: string | null;
	labels: string[];
	subtasks: { title: string; done: boolean }[];
	/** The live top-level rows with this title. */
	rows: number;
	/** The names of its project and section; null when it has none. */
	project: string | null;
	section: string | null;
}

const hide = (text: string): string => (text.includes("waw_") ? "?" : text);

/** The "filters" line: the names of the saved filters in creation order. Text that holds a credential prefix is not printed. */
export function filtersLine(names: readonly string[]): string {
	return `filters n=${names.length} names=${JSON.stringify(names.map(hide))}`;
}

/** The "task" line: the saved fields of one task, or "none". Text that holds a credential prefix is not printed. */
export function taskLine(task: TaskRecord | null): string {
	if (task === null) return "task none";
	return `task ${JSON.stringify({
		title: hide(task.title),
		dueDate: task.dueDate,
		dueTime: task.dueTime,
		recurrence: task.recurrence,
		priority: task.priority,
		completed: task.completed,
		description: task.description === null ? null : hide(task.description),
		labels: task.labels.map(hide),
		subtasks: task.subtasks.map((subtask) => ({
			title: hide(subtask.title),
			done: subtask.done,
		})),
		rows: task.rows,
		project: task.project === null ? null : hide(task.project),
		section: task.section === null ? null : hide(task.section),
	})}`;
}

export type Command =
	| {
			kind:
				| "down"
				| "up"
				| "up-old"
				| "up-no-today"
				| "up-no-quick-add"
				| "up-no-task-detail"
				| "up-no-projects"
				| "up-no-upcoming"
				| "up-no-filters"
				| "parse-count"
				| "last-task"
				| "requests"
				| "requests-clear"
				| "devices"
				| "filters"
				| "reset"
				| "tasks"
				| "exit";
	  }
	| { kind: "seed"; fixture: FixtureName }
	| { kind: "task"; title: string }
	| {
			kind: "error";
			line: "error unknown command" | "error unknown fixture";
	  };

const PLAIN_COMMANDS = [
	"down",
	"up",
	"up-old",
	"up-no-today",
	"up-no-quick-add",
	"up-no-task-detail",
	"up-no-projects",
	"up-no-upcoming",
	"up-no-filters",
	"parse-count",
	"last-task",
	"requests",
	"requests-clear",
	"devices",
	"filters",
	"reset",
	"tasks",
	"exit",
] as const;

function isFixtureName(name: string): name is FixtureName {
	return (
		Object.hasOwn(FIXTURES, name) ||
		name === "projects" ||
		name === "upcoming" ||
		name === "filters"
	);
}

/** Reads one control line. An error never quotes the line: it may hold anything. */
export function parseCommand(line: string): Command {
	const text = line.trim();
	const kind = PLAIN_COMMANDS.find((command) => command === text);
	if (kind !== undefined) {
		return { kind };
	}
	if (text.startsWith("task ")) {
		const title = text.slice("task ".length).trim();
		return title.length >= 1 && title.length <= 500
			? { kind: "task", title }
			: { kind: "error", line: "error unknown command" };
	}
	const [word, fixture, ...rest] = text.split(" ");
	if (word !== "seed" || rest.length > 0) {
		return { kind: "error", line: "error unknown command" };
	}
	if (fixture === undefined || !isFixtureName(fixture)) {
		return { kind: "error", line: "error unknown fixture" };
	}
	return { kind: "seed", fixture };
}

interface LogEntry {
	reqId?: unknown;
	req?: { method?: unknown; route?: unknown } | null;
	res?: { statusCode?: unknown } | null;
	msg?: unknown;
}

function parseLogLine(line: string): LogEntry | null {
	try {
		const entry: unknown = JSON.parse(line);
		return typeof entry === "object" ? entry : null;
	} catch {
		// Not a log line: the server also writes plain text.
		return null;
	}
}

function allowed(value: unknown, pattern: RegExp): string {
	return typeof value === "string" && pattern.test(value) ? value : "?";
}

function isHttpStatus(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 100 &&
		value <= 599
	);
}

const METHOD = /^[A-Z]{3,7}$/;
const ROUTE = /^(\(no route\)|\/[A-Za-z0-9/:*._-]*)$/;

// A credential in a path passes ROUTE, so the prefix of every WAW one is refused too.
function allowedRoute(value: unknown): string {
	const route = allowed(value, ROUTE);
	return route.includes("waw_") ? "?" : route;
}

/** Turns the server's log into "server: METHOD route -> status" lines. Only these three fields leave it, each through an allowlist. `push` takes complete lines. */
export function createRequestLog(): { push(text: string): string[] } {
	// The method and route of each request that has no outcome yet, by reqId.
	const pending = new Map<unknown, string>();
	return {
		push(text) {
			const lines: string[] = [];
			for (const raw of text.split("\n")) {
				const entry = parseLogLine(raw);
				if (entry === null) continue;
				if (entry.msg === "incoming request") {
					const method = allowed(entry.req?.method, METHOD);
					const route = allowedRoute(entry.req?.route);
					pending.set(entry.reqId, `${method} ${route}`);
				} else if (
					entry.msg === "request completed" ||
					entry.msg === "request errored"
				) {
					const request = pending.get(entry.reqId);
					if (request === undefined) continue;
					pending.delete(entry.reqId);
					const status = entry.res?.statusCode;
					lines.push(
						`server: ${request} -> ${isHttpStatus(status) ? status : "?"}`,
					);
				}
			}
			return lines;
		},
	};
}

const DATABASE_PATH = /^\/waw_e2e_[0-9a-f]{12}$/;

/** Whether the URL names a database that withDatabase creates and drops. */
export function isDisposableDatabaseUrl(url: string): boolean {
	const parsed = URL.parse(url);
	return (
		parsed !== null &&
		(parsed.protocol === "postgres:" || parsed.protocol === "postgresql:") &&
		DATABASE_PATH.test(parsed.pathname)
	);
}

export type Failure =
	| "the database could not be created"
	| "the server did not start"
	| "the setup claim failed"
	| "the env file could not be written"
	| "a database query failed"
	| "the server did not stop";

const ERROR_CODE = /^[A-Z0-9_]{2,40}$/;

/** An error line with at most an allowlisted code or an HTTP status from the error. Never its message: that can carry a password or a credential. */
export function failureLine(failure: Failure, error?: unknown): string {
	const { code, status } = (error ?? {}) as {
		code?: unknown;
		status?: unknown;
	};
	if (typeof code === "string" && ERROR_CODE.test(code)) {
		return `error ${failure} (${code})`;
	}
	if (isHttpStatus(status)) {
		return `error ${failure} (status ${status})`;
	}
	return `error ${failure}`;
}
