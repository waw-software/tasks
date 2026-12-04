import { describe, expect, it } from "vitest";
import {
	completedAtBeforeDue,
	createRequestLog,
	devicesLine,
	failureLine,
	fixtureTasks,
	isDisposableDatabaseUrl,
	isParseRequestLine,
	lastTaskLine,
	localDate,
	parseCommand,
	parseCountLine,
	requestLine,
	requestsDoneLine,
	seededLine,
	storedLine,
	taskLine,
	tasksLine,
} from "../ios/sim-seed.ts";

// Made-up values in the shape of real credentials.
const fake = (family: string, fill: string) =>
	`waw_${family}_${fill.repeat(43)}`;

const FIXTURES = ["mixed", "all-done", "done-before-due", "empty"] as const;

describe("sim-seed", () => {
	it("REQ-004 the mixed fixture's due dates are D-3, D, D+1 for a given D", () => {
		expect(fixtureTasks("mixed", "2026-03-01")).toEqual([
			{
				title: "Send the invoice to the client",
				priority: 1,
				dueDate: "2026-02-26",
				completed: false,
			},
			{
				title: "Pay rent",
				priority: 1,
				dueDate: "2026-03-01",
				completed: false,
			},
			{
				title: "Review the pull request",
				priority: 2,
				dueDate: "2026-03-01",
				completed: false,
			},
			{
				title: "Buy milk",
				priority: 4,
				dueDate: "2026-03-01",
				completed: false,
			},
			{
				title: "Call the dentist",
				priority: 4,
				dueDate: "2026-03-01",
				completed: false,
			},
			{
				title: "Water the plants",
				priority: 4,
				dueDate: "2026-03-01",
				completed: true,
			},
			{
				title: "Book the train tickets",
				priority: 3,
				dueDate: "2026-03-01",
				completed: true,
			},
			{
				title: "Prepare the slides",
				priority: 2,
				dueDate: "2026-03-02",
				completed: false,
			},
			{
				title: "Renew the passport",
				priority: 4,
				dueDate: "2026-03-02",
				completed: false,
			},
		]);
		expect(fixtureTasks("mixed", "2026-01-01")[0]?.dueDate).toBe("2025-12-29");

		const instant = new Date("2026-11-28T23:30:00Z");
		expect(localDate(instant, "Europe/Kyiv")).toBe("2026-11-29");
		expect(localDate(instant, "America/Los_Angeles")).toBe("2026-11-28");

		const line = (name: (typeof FIXTURES)[number]) =>
			seededLine(name, fixtureTasks(name, "2026-03-01"), "2026-03-01");
		expect(line("mixed")).toBe(
			"seeded mixed overdue=1 today=4 tomorrow=2 done=2",
		);
		expect(line("all-done")).toBe(
			"seeded all-done overdue=0 today=0 tomorrow=2 done=4",
		);
		expect(line("done-before-due")).toBe(
			"seeded done-before-due overdue=0 today=0 tomorrow=0 done=1",
		);
		expect(line("empty")).toBe(
			"seeded empty overdue=0 today=0 tomorrow=0 done=0",
		);
	});

	it("REQ-004 AC-16 done-before-due's completed_at is 12:00 of D-1 in the given zone", () => {
		expect(completedAtBeforeDue("2026-11-29", "Europe/Kyiv")).toBe(
			"2026-11-28T10:00:00.000Z",
		);
		// The day daylight saving time starts.
		expect(completedAtBeforeDue("2026-03-09", "America/New_York")).toBe(
			"2026-03-08T16:00:00.000Z",
		);
		expect(completedAtBeforeDue("2026-10-04", "Australia/Lord_Howe")).toBe(
			"2026-10-03T01:30:00.000Z",
		);
		expect(fixtureTasks("done-before-due", "2026-11-29")).toEqual([
			{
				title: "Pay rent",
				priority: 1,
				dueDate: "2026-11-29",
				completed: true,
			},
		]);
	});

	it("no seed line contains waw_", () => {
		const lines = FIXTURES.map((name) =>
			seededLine(name, fixtureTasks(name, "2026-03-01"), "2026-03-01"),
		);
		lines.push(
			storedLine("2026-11-28T10:00:00.000Z"),
			tasksLine(7, 2),
			devicesLine(1, 0),
		);

		const unknownFixture = parseCommand(`seed ${fake("dev", "x")}`);
		const unknownCommand = parseCommand("waw_setup_x");
		expect(unknownFixture).toEqual({
			kind: "error",
			line: "error unknown fixture",
		});
		expect(unknownCommand).toEqual({
			kind: "error",
			line: "error unknown command",
		});
		for (const command of [unknownFixture, unknownCommand]) {
			if (command.kind === "error") lines.push(command.line);
		}

		const log = [
			{
				level: 30,
				setupCode: fake("setup", "x"),
				msg: "First-run setup code",
			},
			{
				reqId: "req-1",
				req: { method: "POST", route: "/tasks" },
				msg: "incoming request",
			},
			{ reqId: "req-1", res: { statusCode: 201 }, msg: "request completed" },
			{
				reqId: "req-2",
				req: { method: "POST", route: "/pair/waw_pair_abc" },
				msg: "incoming request",
			},
			{ reqId: "req-2", res: { statusCode: 200 }, msg: "request completed" },
			{
				reqId: "req-3",
				req: { method: "POST", route: "/tasks/:id/complete" },
				msg: "incoming request",
			},
			{ reqId: "req-3", res: { statusCode: 200 }, msg: "request completed" },
		]
			.map((entry) => `${JSON.stringify(entry)}\n`)
			.join("");
		const requests = createRequestLog().push(log);
		expect(requests).toEqual([
			"server: POST /tasks -> 201",
			"server: POST ? -> 200",
			"server: POST /tasks/:id/complete -> 200",
		]);
		lines.push(...requests);

		for (const line of lines) {
			expect(line).not.toMatch(/waw_/);
		}
	});

	it("the database guard accepts only a waw_e2e_ database", () => {
		const base = "postgres://u:p@127.0.0.1:5432";
		expect(isDisposableDatabaseUrl(`${base}/waw_e2e_0123456789ab`)).toBe(true);
		for (const url of [
			`${base}/postgres`,
			`${base}/waw_e2e_0123456789AB`,
			`${base}/waw_e2e_0123456789abc`,
			`${base}/waw_e2e_0123456789ab/x`,
			`${base}/xwaw_e2e_0123456789ab`,
			"http://127.0.0.1/waw_e2e_0123456789ab",
			"not a url",
		]) {
			expect(isDisposableDatabaseUrl(url), url).toBe(false);
		}
	});

	it("a failure line carries no message text", () => {
		const error = new Error(
			`connect to postgres://admin:s3cret@db/postgres failed with ${fake("dev", "x")}`,
		);
		const withCode = (code: string) =>
			failureLine(
				"a database query failed",
				Object.assign(error, { code: code }),
			);
		const lines = [
			withCode("28P01"),
			withCode("bad code!"),
			failureLine("the setup claim failed", { status: 409 }),
		];
		expect(lines).toEqual([
			"error a database query failed (28P01)",
			"error a database query failed",
			"error the setup claim failed (status 409)",
		]);
		for (const line of lines) {
			expect(line).not.toMatch(/s3cret|postgres:\/\/|waw_/);
		}
	});

	it.each([
		["down", { kind: "down" }],
		["up", { kind: "up" }],
		["up-old", { kind: "up-old" }],
		["up-no-today", { kind: "up-no-today" }],
		["up-no-quick-add", { kind: "up-no-quick-add" }],
		["parse-count", { kind: "parse-count" }],
		["last-task", { kind: "last-task" }],
		["  up-no-quick-add ", { kind: "up-no-quick-add" }],
		["  parse-count ", { kind: "parse-count" }],
		["  last-task ", { kind: "last-task" }],
		["parse-count x", { kind: "error", line: "error unknown command" }],
		["devices", { kind: "devices" }],
		["reset", { kind: "reset" }],
		["tasks", { kind: "tasks" }],
		["exit", { kind: "exit" }],
		["  down ", { kind: "down" }],
		["  up ", { kind: "up" }],
		["  up-old ", { kind: "up-old" }],
		["  up-no-today ", { kind: "up-no-today" }],
		["  devices ", { kind: "devices" }],
		["  reset ", { kind: "reset" }],
		["  tasks ", { kind: "tasks" }],
		["  exit ", { kind: "exit" }],
		["seed mixed", { kind: "seed", fixture: "mixed" }],
		["seed all-done", { kind: "seed", fixture: "all-done" }],
		["seed done-before-due", { kind: "seed", fixture: "done-before-due" }],
		["seed empty", { kind: "seed", fixture: "empty" }],
		["seed", { kind: "error", line: "error unknown fixture" }],
		["seed nope", { kind: "error", line: "error unknown fixture" }],
		["UP", { kind: "error", line: "error unknown command" }],
		["up now", { kind: "error", line: "error unknown command" }],
	])("parseCommand reads each control command: %j", (text, command) => {
		expect(parseCommand(text)).toEqual(command);
	});

	it("REQ-005 lastTaskLine prints every saved field", () => {
		expect(
			lastTaskLine({
				title: "Pay rent #Home @money",
				dueDate: "2026-12-03",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 2,
			}),
		).toBe(
			'last-task title="Pay rent #Home @money" dueDate=2026-12-03 dueTime=09:00 recurrence=FREQ=MONTHLY;BYMONTHDAY=1 priority=2',
		);
		expect(
			lastTaskLine({
				title: "Buy milk",
				dueDate: null,
				dueTime: null,
				recurrence: null,
				priority: 4,
			}),
		).toBe(
			'last-task title="Buy milk" dueDate=null dueTime=null recurrence=null priority=4',
		);
		expect(lastTaskLine(null)).toBe("last-task none");
		expect(
			lastTaskLine({
				title: `Pay ${fake("dev", "x")}`,
				dueDate: null,
				dueTime: null,
				recurrence: null,
				priority: 4,
			}),
		).toBe(
			"last-task title=? dueDate=null dueTime=null recurrence=null priority=4",
		);
	});

	it("REQ-005 parse requests are counted from the server lines", () => {
		expect(isParseRequestLine("server: POST /parse -> 200")).toBe(true);
		expect(isParseRequestLine("server: POST /parse -> 400")).toBe(true);
		expect(isParseRequestLine("server: POST /tasks -> 201")).toBe(false);
		expect(isParseRequestLine("server: GET /parse -> 404")).toBe(false);
		expect(isParseRequestLine("server: POST /parse2 -> 404")).toBe(false);
		expect(parseCountLine(3)).toBe("parse-count n=3");
	});

	it("REQ-002 the detail fixture is Pay rent monthly on D's day at 09:00 with @money and three subtasks, plus two P4 tasks", () => {
		const tasks = fixtureTasks("detail" as never, "2026-12-04");

		expect(tasks).toEqual([
			{
				title: "Pay rent",
				priority: 1,
				dueDate: "2026-12-04",
				completed: false,
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=4",
				description:
					"Transfer to the landlord's account and keep the confirmation.",
				labels: ["money"],
				subtasks: [
					"Check the amount",
					"Make the transfer",
					"Save the confirmation",
				],
			},
			{
				title: "Buy milk",
				priority: 4,
				dueDate: "2026-12-04",
				completed: false,
			},
			{
				title: "Call the dentist",
				priority: 4,
				dueDate: "2026-12-04",
				completed: false,
			},
		]);
		expect(seededLine("detail" as never, tasks, "2026-12-04")).toBe(
			"seeded detail overdue=0 today=3 tomorrow=0 done=0",
		);
		expect(fixtureTasks("detail" as never, "2026-12-17")[0]?.recurrence).toBe(
			"FREQ=MONTHLY;BYMONTHDAY=17",
		);
	});

	it.each([
		[
			{
				method: "POST",
				path: "/tasks",
				bodyKeys: ["title", "dueDate", "dueTime", "recurrence", "priority"],
				titleHasAt: true,
			},
			"request POST /tasks keys=title,dueDate,dueTime,recurrence,priority at=yes",
		],
		[
			{
				method: "POST",
				path: "/tasks/complete",
				bodyKeys: null,
				titleHasAt: null,
			},
			"request POST /tasks/complete keys=none at=-",
		],
		[
			{ method: "PATCH", path: "/tasks", bodyKeys: [], titleHasAt: false },
			"request PATCH /tasks keys=none at=no",
		],
		[
			{
				method: "GET",
				path: `/tasks/${fake("dev", "x")}`,
				bodyKeys: null,
				titleHasAt: null,
			},
			"request GET ? keys=none at=-",
		],
		[
			{
				method: "PATCH",
				path: "/tasks",
				bodyKeys: ["a b", "title"],
				titleHasAt: null,
			},
			"request PATCH /tasks keys=?,title at=-",
		],
		[
			{ method: "post", path: "/tasks", bodyKeys: null, titleHasAt: null },
			"request ? /tasks keys=none at=-",
		],
	])(
		"REQ-010 AC-34 requestLine prints method, path, keys and at without values: %j",
		(recorded, line) => {
			expect(requestLine(recorded)).toBe(line);
		},
	);

	it("REQ-010 AC-34 requestsDoneLine counts the requests", () => {
		expect(requestsDoneLine(4)).toBe("requests n=4");
	});

	it("REQ-002 taskLine prints fields, label names and subtasks; waw_ text is hidden", () => {
		const record = {
			title: "Pay rent",
			dueDate: "2026-12-04",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=4",
			priority: 1,
			completed: false,
			description: "Transfer to the landlord's account.",
			labels: ["money", "bills"],
			subtasks: [
				{ title: "Check the amount", done: true },
				{ title: "Make the transfer", done: false },
			],
			rows: 1,
		};

		expect(taskLine(null)).toBe("task none");
		expect(taskLine(record)).toBe(
			'task {"title":"Pay rent","dueDate":"2026-12-04","dueTime":"09:00","recurrence":"FREQ=MONTHLY;BYMONTHDAY=4","priority":1,"completed":false,"description":"Transfer to the landlord\'s account.","labels":["money","bills"],"subtasks":[{"title":"Check the amount","done":true},{"title":"Make the transfer","done":false}],"rows":1}',
		);

		const hidden = taskLine({
			...record,
			title: `Pay ${fake("dev", "x")}`,
			description: `See ${fake("dev", "y")}`,
			labels: [`m${fake("dev", "z")}`],
			subtasks: [{ title: fake("dev", "w"), done: false }],
		});
		expect(hidden).not.toMatch(/waw_/);
		expect(hidden).toContain('"title":"?"');
		expect(hidden).toContain('"description":"?"');
		expect(hidden).toContain('"labels":["?"]');
		expect(hidden).toContain('"subtasks":[{"title":"?","done":false}]');
		expect(
			taskLine({
				...record,
				dueDate: null,
				dueTime: null,
				recurrence: null,
				description: null,
				labels: [],
				subtasks: [],
				rows: 2,
			}),
		).toBe(
			'task {"title":"Pay rent","dueDate":null,"dueTime":null,"recurrence":null,"priority":1,"completed":false,"description":null,"labels":[],"subtasks":[],"rows":2}',
		);
	});

	it.each([
		["up-no-task-detail", { kind: "up-no-task-detail" }],
		["  up-no-task-detail ", { kind: "up-no-task-detail" }],
		["requests", { kind: "requests" }],
		["requests-clear", { kind: "requests-clear" }],
		["task Pay rent", { kind: "task", title: "Pay rent" }],
		["task   Pay rent  ", { kind: "task", title: "Pay rent" }],
		["task", { kind: "error", line: "error unknown command" }],
		["task ", { kind: "error", line: "error unknown command" }],
		[
			`task ${"a".repeat(501)}`,
			{ kind: "error", line: "error unknown command" },
		],
		["requests x", { kind: "error", line: "error unknown command" }],
		["requests-clear x", { kind: "error", line: "error unknown command" }],
		["seed detail", { kind: "seed", fixture: "detail" }],
	])(
		"parseCommand reads up-no-task-detail, requests, requests-clear and task <title>: %j",
		(text, command) => {
			expect(parseCommand(text)).toEqual(command);
		},
	);
});
