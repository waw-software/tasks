import type { TasksBridge } from "@waw/api-contract/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TASKS_CHANNELS, type TasksMethod } from "../preload/channels";
import { createDesktopConnection } from "./connection";
import {
	type FakeRoute,
	fakeServer,
	HEALTH_FULL,
	MINTED,
	memoryStore,
	ORIGIN,
	unusedFilters,
	unusedProjects,
	unusedUpcoming,
} from "./connection.fakes";
import { type IpcEventLike, type IpcMainLike, isTrustedSender } from "./ipc";
import { parseNewTaskInput, registerTasksHandlers } from "./tasks-ipc";
import type { DesktopConnection } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const TASK_ID = "abcdef01-2345-4678-9abc-def012345678";
const QUERY = { date: "2026-11-22", tz: "Europe/Kyiv" };
const PARSE_BODY = { date: "2026-12-02", text: "Buy milk tomorrow" };
const FULL_INPUT = {
	title: "Buy milk",
	dueDate: "2026-12-03",
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	priority: 1,
};
/** 4097 UTF-16 units made of supplementary characters. */
const ASTRAL_4097 = `${"😀".repeat(2048)}a`;
/** 4096 UTF-16 units, the longest accepted. */
const ASTRAL_4096 = "😀".repeat(2048);

const CHANNELS: [string, unknown[]][] = [
	["waw:tasks:today", [QUERY]],
	["waw:tasks:set-completed", [TASK_ID, true]],
	["waw:tasks:parse", [PARSE_BODY]],
	["waw:tasks:parse-cancel", []],
	["waw:tasks:create", [{ title: "Buy milk" }]],
];

function fakeIpc() {
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const ipc: IpcMainLike = {
		handle: (channel, listener) => {
			handlers.set(channel, listener);
		},
	};
	const event: IpcEventLike = { senderFrame: { url: APP_URL } };
	/** As ipcMain does: a throw of the listener rejects the invoke. */
	async function invokeAs(
		from: IpcEventLike,
		channel: string,
		...args: unknown[]
	) {
		const listener = handlers.get(channel);
		if (!listener) throw new Error(`no handler for ${channel}`);
		return await listener(from, ...args);
	}
	function invoke(channel: string, ...args: unknown[]) {
		return invokeAs(event, channel, ...args);
	}
	return { handlers, ipc, invoke, invokeAs };
}

type LoggedMethod = TasksMethod | "parse" | "cancelParse" | "create";

/** Task calls that record into one log and answer with sentinels. */
function loggingTasks() {
	const log: unknown[][] = [];
	const answers = new Map<LoggedMethod, object>();
	function answer<T>(method: LoggedMethod, ...args: unknown[]): Promise<T> {
		log.push([method, ...args]);
		const value = { ok: true, value: method };
		answers.set(method, value);
		return Promise.resolve(value as T);
	}
	const tasks: TasksBridge = {
		today: (query) => answer("today", query),
		setCompleted: (id, completed, ...rest: unknown[]) =>
			answer("setCompleted", id, completed, ...rest),
		parse: (body) => answer("parse", body),
		// Logs what it receives, so an exact log proves that no argument was forwarded.
		cancelParse: async (...rest: unknown[]) => {
			log.push(["cancelParse", ...rest]);
		},
		create: (input) => answer("create", input),
	};
	return { tasks, log, answers };
}

/** Observes a call at once, so a rejection never goes unhandled while a test asserts. */
function settledOf(call: Promise<unknown>) {
	return Promise.allSettled([call]).then(([outcome]) => outcome);
}

/** A payload that records every way a handler could look at it. */
function inspected<T extends object>(target: T) {
	const reads: string[] = [];
	const payload = new Proxy(target, {
		get(object, key, receiver) {
			reads.push(`get ${String(key)}`);
			return Reflect.get(object, key, receiver);
		},
		has(object, key) {
			reads.push(`has ${String(key)}`);
			return Reflect.has(object, key);
		},
		ownKeys(object) {
			reads.push("ownKeys");
			return Reflect.ownKeys(object);
		},
		getOwnPropertyDescriptor(object, key) {
			reads.push(`descriptor ${String(key)}`);
			return Reflect.getOwnPropertyDescriptor(object, key);
		},
		getPrototypeOf(object) {
			reads.push("getPrototypeOf");
			return Reflect.getPrototypeOf(object);
		},
	});
	return { payload, reads };
}

/** The task handlers over a fake that records every call. */
function registered(trusted: boolean) {
	const { handlers, ipc, invoke, invokeAs } = fakeIpc();
	const { tasks, log, answers } = loggingTasks();
	registerTasksHandlers(ipc, tasks, () => trusted);
	return { handlers, log, answers, invoke, invokeAs };
}

describe("registerTasksHandlers", () => {
	it("REQ-004 an untrusted frame is refused on both channels", async () => {
		const { invoke, log } = registered(false);

		await expect(invoke(TASKS_CHANNELS.today, QUERY)).rejects.toThrow(
			/^refused$/,
		);
		await expect(
			invoke(TASKS_CHANNELS.setCompleted, TASK_ID, true),
		).rejects.toThrow(/^refused$/);

		expect(log).toEqual([]);
	});

	it.each<[string, TasksMethod, unknown[]]>([
		["a null query", "today", [null]],
		["a string query", "today", ["2026-11-22"]],
		["an array query", "today", [[]]],
		["a query without tz", "today", [{ date: "2026-11-22" }]],
		["a query with an extra key", "today", [{ ...QUERY, extra: 1 }]],
		["a short date", "today", [{ ...QUERY, date: "2026-1-22" }]],
		["a date with a time", "today", [{ ...QUERY, date: "2026-11-22T00:00" }]],
		["a number date", "today", [{ ...QUERY, date: 22 }]],
		["an empty tz", "today", [{ ...QUERY, tz: "" }]],
		["a tz that is too long", "today", [{ ...QUERY, tz: "a".repeat(65) }]],
		["a number tz", "today", [{ ...QUERY, tz: 1 }]],
		["an id that is not a uuid", "setCompleted", ["x", true]],
		["a urn id", "setCompleted", [`urn:uuid:${TASK_ID}`, true]],
		["a path id", "setCompleted", ["../today", true]],
		["a number id", "setCompleted", [1, true]],
		["an id with a trailing newline", "setCompleted", [`${TASK_ID}\n`, true]],
		["a string flag", "setCompleted", [TASK_ID, "true"]],
		["a number flag", "setCompleted", [TASK_ID, 1]],
		["a null flag", "setCompleted", [TASK_ID, null]],
		["an undefined flag", "setCompleted", [TASK_ID, undefined]],
		["today with no argument", "today", []],
		["today with two arguments", "today", [QUERY, QUERY]],
		["set-completed with one argument", "setCompleted", [TASK_ID]],
		["set-completed with three arguments", "setCompleted", [TASK_ID, true, 1]],
	])(
		"REQ-004 malformed date, tz, id and completed are refused with no call: %s",
		async (_name, method, args) => {
			const { invoke, log } = registered(true);

			await expect(invoke(TASKS_CHANNELS[method], ...args)).rejects.toThrow(
				/^refused$/,
			);

			expect(log).toEqual([]);
		},
	);

	it("REQ-004 today forwards the query to connection.tasks", async () => {
		const { invoke, log, answers } = registered(true);
		const query = { ...QUERY };

		const result = await invoke(TASKS_CHANNELS.today, query);

		expect(log).toStrictEqual([["today", QUERY]]);
		expect(log[0]?.[1]).not.toBe(query);
		expect(answers.get("today")).toBeDefined();
		expect(result).toBe(answers.get("today"));

		const longest = { ...QUERY, tz: "a".repeat(64) };
		await invoke(TASKS_CHANNELS.today, longest);

		expect(log[1]).toStrictEqual(["today", longest]);
	});

	it("REQ-004 set-completed forwards the id and the flag", async () => {
		const { invoke, log, answers } = registered(true);

		for (const [id, completed] of [
			[TASK_ID, true],
			[TASK_ID.toUpperCase(), false],
		] as const) {
			const result = await invoke(TASKS_CHANNELS.setCompleted, id, completed);

			expect(log.at(-1)).toStrictEqual(["setCompleted", id, completed]);
			expect(answers.get("setCompleted")).toBeDefined();
			expect(result).toBe(answers.get("setCompleted"));
		}
		expect(log).toHaveLength(2);
	});

	it("REQ-004 REQ-005 registers exactly the five task channels", () => {
		const { handlers } = registered(true);

		expect([...handlers.keys()].sort()).toEqual([
			"waw:tasks:create",
			"waw:tasks:parse",
			"waw:tasks:parse-cancel",
			"waw:tasks:set-completed",
			"waw:tasks:today",
		]);
	});

	it.each(CHANNELS)(
		"REQ-005 a frame that is not the main frame is refused on %s and the main frame is accepted",
		async (channel, args) => {
			const { ipc, invokeAs } = fakeIpc();
			const { tasks, log } = loggingTasks();
			const mainFrame = { url: APP_URL };
			registerTasksHandlers(ipc, tasks, (event) =>
				isTrustedSender(event, { mainFrame: () => mainFrame, appUrl: APP_URL }),
			);

			await expect(
				invokeAs({ senderFrame: { url: APP_URL } }, channel, ...args),
			).rejects.toThrow(/^refused$/);
			expect(log).toEqual([]);

			await invokeAs({ senderFrame: mainFrame }, channel, ...args);
			expect(log).toHaveLength(1);
		},
	);

	it.each([
		["waw:tasks:today", () => ({ ...QUERY }), "today"],
		["waw:tasks:parse", () => ({ ...PARSE_BODY }), "parse"],
		["waw:tasks:create", () => ({ title: "Buy milk" }), "create"],
	] as const)(
		"REQ-005 a distinct frame with the same URL is refused before its payload is inspected: %s",
		async (channel, make, method) => {
			const { ipc, invokeAs } = fakeIpc();
			const { tasks, log } = loggingTasks();
			const mainFrame = { url: APP_URL };
			registerTasksHandlers(ipc, tasks, (event) =>
				isTrustedSender(event, { mainFrame: () => mainFrame, appUrl: APP_URL }),
			);
			const { payload, reads } = inspected(make());

			await expect(
				invokeAs({ senderFrame: { url: APP_URL } }, channel, payload),
			).rejects.toThrow(/^refused$/);

			expect(reads).toEqual([]);
			expect(log).toEqual([]);

			await invokeAs({ senderFrame: mainFrame }, channel, make());

			expect(log).toStrictEqual([[method, make()]]);
		},
	);

	it.each<[string, unknown[]]>([
		["waw:tasks:parse", [PARSE_BODY, PARSE_BODY]],
		["waw:tasks:parse-cancel", [1]],
		["waw:tasks:create", [{ title: "x" }, { title: "x" }]],
	])(
		"REQ-005 trust is checked before the argument count: %s",
		async (channel, args) => {
			const { ipc, invoke } = fakeIpc();
			const { tasks, log } = loggingTasks();
			let checked = 0;
			registerTasksHandlers(ipc, tasks, () => {
				checked += 1;
				return false;
			});

			await expect(invoke(channel, ...args)).rejects.toThrow(/^refused$/);

			expect(checked).toBe(1);
			expect(log).toEqual([]);
		},
	);

	it.each<[string, unknown[]]>([
		["no argument", []],
		["two arguments", [PARSE_BODY, PARSE_BODY]],
		["null", [null]],
		["a string", ["Buy milk"]],
		["an array", [[]]],
		["a Date", [new Date(0)]],
		["an extra key", [{ date: "2026-12-02", text: "x", extra: 1 }]],
		["only a date", [{ date: "2026-12-02" }]],
		["only a text", [{ text: "x" }]],
		["a number text", [{ date: "2026-12-02", text: 42 }]],
		["a null text", [{ date: "2026-12-02", text: null }]],
		["an undefined text", [{ date: "2026-12-02", text: undefined }]],
		["a null date", [{ date: null, text: "x" }]],
		["an undefined date", [{ date: undefined, text: "x" }]],
		["an empty text", [{ date: "2026-12-02", text: "" }]],
		["a short date", [{ date: "2026-1-22", text: "x" }]],
		["a date with a time", [{ date: "2026-11-22T00:00", text: "x" }]],
		[
			"a text of 4097 units of supplementary characters",
			[{ date: "2026-12-02", text: ASTRAL_4097 }],
		],
		[
			"a text of a million characters",
			[{ date: "2026-12-02", text: "a".repeat(1 << 20) }],
		],
		[
			"a __proto__ key",
			[JSON.parse('{"date":"2026-12-02","text":"x","__proto__":{}}')],
		],
		[
			"a constructor key",
			[{ date: "2026-12-02", text: "x", constructor: "x" }],
		],
		["a key that joins the two names", [{ "date,text": 1 }]],
		[
			"valid properties that are not enumerable",
			[
				Object.defineProperties(
					{ "date,text": 1 },
					{
						date: { value: "2026-12-02", enumerable: false },
						text: { value: "x", enumerable: false },
					},
				),
			],
		],
		[
			"a Date with valid own fields",
			[Object.assign(new Date(0), { date: "2026-12-02", text: "x" })],
		],
		["a date given as an array", [{ date: ["2026-12-02"], text: "x" }]],
	])(
		"REQ-005 a malformed parse body is refused with no call: %s",
		async (_name, args) => {
			const { invoke, log } = registered(true);

			await expect(invoke("waw:tasks:parse", ...args)).rejects.toThrow(
				/^refused$/,
			);

			expect(log).toEqual([]);
		},
	);

	it("REQ-005 parse forwards a fresh {date, text} and returns the main process answer", async () => {
		const { invoke, log, answers } = registered(true);
		const body = { ...PARSE_BODY };

		const pending = settledOf(invoke("waw:tasks:parse", body));

		// Nothing is awaited before the call reaches the core.
		expect(log).toStrictEqual([
			["parse", { date: "2026-12-02", text: "Buy milk tomorrow" }],
		]);
		expect(log[0]?.[1]).not.toBe(body);
		const outcome = await pending;
		const result = outcome?.status === "fulfilled" ? outcome.value : undefined;
		expect(answers.get("parse")).toBeDefined();
		expect(result).toBe(answers.get("parse"));

		await invoke("waw:tasks:parse", { date: "2026-12-02", text: ASTRAL_4096 });

		expect(log[1]).toStrictEqual([
			"parse",
			{ date: "2026-12-02", text: ASTRAL_4096 },
		]);
	});

	it.each<[string, unknown[]]>([
		["a number", [1]],
		["an object", [{}]],
		["undefined", [undefined]],
		["null", [null]],
	])(
		"REQ-005 parse-cancel with an argument is refused: %s",
		async (_name, args) => {
			const { invoke, log } = registered(true);

			await expect(invoke("waw:tasks:parse-cancel", ...args)).rejects.toThrow(
				/^refused$/,
			);

			expect(log).toEqual([]);
		},
	);

	it("REQ-005 parse-cancel forwards with no arguments", async () => {
		const { invoke, log } = registered(true);

		const pending = settledOf(invoke("waw:tasks:parse-cancel"));

		expect(log).toStrictEqual([["cancelParse"]]);
		expect(await pending).toStrictEqual({
			status: "fulfilled",
			value: undefined,
		});
	});

	it("REQ-005 parse reads each field once and checks only its shape", async () => {
		const { invoke, log } = registered(true);
		const reads = { date: 0, text: 0 };
		const payload = {
			get text() {
				reads.text += 1;
				return "x";
			},
			get date() {
				reads.date += 1;
				return "2026-02-30";
			},
		};

		await invoke("waw:tasks:parse", payload);

		expect(reads).toStrictEqual({ date: 1, text: 1 });
		expect(log).toStrictEqual([["parse", { date: "2026-02-30", text: "x" }]]);
		expect(Object.getPrototypeOf(log[0]?.[1])).toBe(Object.prototype);
	});

	it("REQ-005 create reads each field once and checks only its shape", async () => {
		const { invoke, log } = registered(true);
		const reads = { title: 0, dueDate: 0 };
		const payload = {
			get title() {
				reads.title += 1;
				return "x";
			},
			get dueDate() {
				reads.dueDate += 1;
				return "2026-02-30";
			},
		};

		await invoke("waw:tasks:create", payload);

		expect(reads).toStrictEqual({ title: 1, dueDate: 1 });
		expect(log).toStrictEqual([
			["create", { title: "x", dueDate: "2026-02-30" }],
		]);
		expect(Object.getPrototypeOf(log[0]?.[1])).toBe(Object.prototype);
	});

	it.each<[string, unknown[]]>([
		["no argument", []],
		["two arguments", [{ title: "x" }, { title: "x" }]],
		["null", [null]],
		["an array", [[]]],
		["an empty object", [{}]],
		["a number title", [{ title: 1 }]],
		["a null title", [{ title: null }]],
		["an empty title", [{ title: "" }]],
		[
			"a title of 4097 units of supplementary characters",
			[{ title: ASTRAL_4097 }],
		],
		["a title of a million characters", [{ title: "a".repeat(1 << 20) }]],
		["an extra key", [{ title: "x", extra: 1 }]],
		["a null dueDate", [{ title: "x", dueDate: null }]],
		["a null dueTime", [{ title: "x", dueTime: null }]],
		["a null recurrence", [{ title: "x", recurrence: null }]],
		["a null priority", [{ title: "x", priority: null }]],
		["an undefined dueDate", [{ title: "x", dueDate: undefined }]],
		["an undefined dueTime", [{ title: "x", dueTime: undefined }]],
		["an undefined recurrence", [{ title: "x", recurrence: undefined }]],
		["an undefined priority", [{ title: "x", priority: undefined }]],
		[
			"a Date with a valid own title",
			[Object.assign(new Date(0), { title: "x" })],
		],
		[
			"a non-enumerable title and an unknown key",
			[
				Object.defineProperties(
					{ extra: 1 },
					{ title: { value: "x", enumerable: false } },
				),
			],
		],
		["a short dueDate", [{ title: "x", dueDate: "2026-1-22" }]],
		["a number dueDate", [{ title: "x", dueDate: 20261202 }]],
		["a dueTime without a leading zero", [{ title: "x", dueTime: "9:00" }]],
		["a dueTime of 24:00", [{ title: "x", dueTime: "24:00" }]],
		["a dueTime of 09:60", [{ title: "x", dueTime: "09:60" }]],
		["an hourly recurrence", [{ title: "x", recurrence: "FREQ=HOURLY" }]],
		["an RRULE prefix", [{ title: "x", recurrence: "RRULE:FREQ=DAILY" }]],
		["an interval of 1", [{ title: "x", recurrence: "FREQ=DAILY;INTERVAL=1" }]],
		[
			"a recurrence of 201 units",
			[{ title: "x", recurrence: `FREQ=DAILY${";".repeat(191)}` }],
		],
		[
			"a recurrence of a million spaces",
			[{ title: "x", recurrence: `FREQ=DAILY${" ".repeat(1 << 20)}` }],
		],
		["priority 0", [{ title: "x", priority: 0 }]],
		["priority 5", [{ title: "x", priority: 5 }]],
		["priority 1.5", [{ title: "x", priority: 1.5 }]],
		["priority NaN", [{ title: "x", priority: Number.NaN }]],
		["priority Infinity", [{ title: "x", priority: Number.POSITIVE_INFINITY }]],
		["a string priority", [{ title: "x", priority: "1" }]],
		["a __proto__ key", [JSON.parse('{"title":"x","__proto__":{}}')]],
		["a constructor key", [{ title: "x", constructor: "x" }]],
	])(
		"REQ-005 a malformed new task is refused with no call: %s",
		async (_name, args) => {
			const { invoke, log } = registered(true);

			await expect(invoke("waw:tasks:create", ...args)).rejects.toThrow(
				/^refused$/,
			);

			expect(log).toEqual([]);
		},
	);

	it("REQ-005 create forwards only the keys that are set", async () => {
		const { invoke, log, answers } = registered(true);

		const titleOnly = { title: "Buy milk" };

		const pending = settledOf(invoke("waw:tasks:create", titleOnly));

		// Nothing is awaited before the call reaches the core.
		expect(log).toStrictEqual([["create", { title: "Buy milk" }]]);
		expect(log[0]?.[1]).not.toBe(titleOnly);
		expect(await pending).toStrictEqual({
			status: "fulfilled",
			value: answers.get("create"),
		});

		const full = { ...FULL_INPUT };
		await invoke("waw:tasks:create", full);

		expect(log[1]).toStrictEqual(["create", FULL_INPUT]);
		expect(log[1]?.[1]).not.toBe(full);
	});

	it.each<[string, Record<string, unknown>]>([
		["daily", { recurrence: "FREQ=DAILY" }],
		["weekdays", { recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" }],
		["sundays", { recurrence: "FREQ=WEEKLY;BYDAY=SU" }],
		["a large interval", { recurrence: "FREQ=YEARLY;INTERVAL=999" }],
		["the 31st", { recurrence: "FREQ=MONTHLY;BYMONTHDAY=31" }],
		["priority 2", { priority: 2 }],
		["priority 3", { priority: 3 }],
		["priority 4", { priority: 4 }],
		["midnight", { dueTime: "00:00" }],
		["the last minute", { dueTime: "23:59" }],
		["a title of 4096 units", { title: ASTRAL_4096 }],
	])("REQ-005 create accepts %s", async (_name, extra) => {
		const { invoke, log } = registered(true);
		const input = { title: "Buy milk", ...extra };

		await invoke("waw:tasks:create", input);

		expect(log).toStrictEqual([["create", input]]);
	});

	it("REQ-005 create with labels/description/parentId accepted; with 21 labels refused", async () => {
		const { invoke, log } = registered(true);
		const input = {
			title: "Buy milk",
			labels: ["money", "Calls"],
			description: "a\nb",
			parentId: TASK_ID,
		};

		const sent = { ...input };
		await invoke("waw:tasks:create", sent);

		expect(log).toStrictEqual([["create", input]]);
		const forwarded = log[0]?.[1] as { labels: string[] };
		expect(forwarded).not.toBe(sent);
		expect(forwarded.labels).toStrictEqual(sent.labels);
		expect(forwarded.labels).not.toBe(sent.labels);

		const twenty = {
			title: "x",
			labels: Array.from({ length: 20 }, (_, i) => `l${i}`),
		};
		await invoke("waw:tasks:create", { ...twenty });

		expect(log[1]).toStrictEqual(["create", twenty]);

		await expect(
			invoke("waw:tasks:create", {
				title: "x",
				labels: Array.from({ length: 21 }, (_, i) => `l${i}`),
			}),
		).rejects.toThrow(/^refused$/);
		expect(log).toHaveLength(2);
	});

	it.each<[string, Record<string, unknown>]>([
		["labels null", { labels: null }],
		["a 65-code-point label", { labels: ["a".repeat(65)] }],
		["a label with a space", { labels: ["has space"] }],
		["a description of 40,001 units", { description: "a".repeat(40_001) }],
		["a number description", { description: 1 }],
		["a parentId that is not a uuid", { parentId: "x" }],
	])("REQ-005 create refuses %s", async (_name, extra) => {
		const { invoke, log } = registered(true);

		await expect(
			invoke("waw:tasks:create", { title: "x", ...extra }),
		).rejects.toThrow(/^refused$/);

		expect(log).toEqual([]);
	});

	it.each<[string, unknown, { title: string; projectId: string } | null]>([
		["a task id", TASK_ID, { title: "Pay rent", projectId: TASK_ID }],
		["home", "home", null],
		["an empty string", "", null],
		["null", null, null],
		["a number", 42, null],
		["an object", {}, null],
	])(
		"REQ-005 AC-21 parseNewTaskInput keeps a task-id projectId and refuses any other (%s)",
		(_name, projectId, expected) => {
			expect(parseNewTaskInput({ title: "Pay rent", projectId })).toStrictEqual(
				expected,
			);
		},
	);

	it("REQ-005 AC-21 create forwards a projectId to tasks.create", async () => {
		const { invoke, log } = registered(true);
		const input = { title: "Pay rent", projectId: TASK_ID };

		await invoke("waw:tasks:create", { ...input });

		expect(log).toStrictEqual([["create", input]]);
	});

	it("REQ-004 set-completed with a third date argument accepted, with a bad date refused", async () => {
		const { invoke, log } = registered(true);

		await invoke(TASKS_CHANNELS.setCompleted, TASK_ID, true, "2026-11-22");

		expect(log).toStrictEqual([["setCompleted", TASK_ID, true, "2026-11-22"]]);

		const refused: unknown[][] = [
			[TASK_ID, true, "2026-02-30"],
			[TASK_ID, true, "2026-1-22"],
			[TASK_ID, true, undefined],
			[TASK_ID, true, 20261122],
			[TASK_ID, true, "2026-11-22", "2026-11-22"],
		];
		for (const args of refused) {
			await expect(
				invoke(TASKS_CHANNELS.setCompleted, ...args),
			).rejects.toThrow(/^refused$/);
		}
		expect(log).toHaveLength(1);
	});

	it("REQ-005 two parses reach the core in arrival order", async () => {
		const { invoke, log } = registered(true);
		const first = { date: "2026-12-02", text: "first" };
		const second = { date: "2026-12-02", text: "second" };

		const settled = Promise.allSettled([
			invoke("waw:tasks:parse", first),
			invoke("waw:tasks:parse", second),
		]);

		expect(log).toStrictEqual([
			["parse", first],
			["parse", second],
		]);
		expect((await settled).map((outcome) => outcome.status)).toStrictEqual([
			"fulfilled",
			"fulfilled",
		]);
	});
});

describe("wireConnection: task calls", () => {
	it("REQ-004 REQ-005 during shutdown every task channel refuses", async () => {
		const { ipc, invoke } = fakeIpc();
		const { tasks, log, answers } = loggingTasks();
		const unused = () => Promise.reject(new Error("unused"));
		const connection: DesktopConnection = {
			load: unused,
			submit: unused,
			recheck: unused,
			acknowledgeLimited: unused,
			signOut: unused,
			probe: unused,
			discard: () => new Promise<void>(() => undefined),
			tasks,
			taskDetail: {
				get: unused,
				update: unused,
				remove: unused,
				complete: unused,
				addSubtask: unused,
				labels: unused,
				createLabel: unused,
			},
			projects: unusedProjects(),
			upcoming: unusedUpcoming(),
			filters: unusedFilters(),
			pairing: { issue: unused },
		};
		const shutdown = wireConnection({
			ipc,
			connection,
			isTrustedSender: () => true,
			quit: () => undefined,
		});
		const before = await invoke(TASKS_CHANNELS.today, QUERY);
		expect(answers.get("today")).toBeDefined();
		expect(before).toBe(answers.get("today"));

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		for (const [channel, args] of CHANNELS) {
			await expect(invoke(channel, ...args)).rejects.toThrow(/^refused$/);
		}
		expect(log).toStrictEqual([["today", QUERY]]);
	});
});

/** The keys decodeTask fills for a task the server sent without the M7 or M8 keys. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};

const TASK_BODY = {
	id: TASK_ID,
	title: "Buy milk",
	priority: 2,
	dueDate: "2026-12-03",
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: "2026-12-02T08:00:00.000Z",
};

function parseReply(text: string, title = "Buy milk") {
	return {
		text,
		title,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
	};
}

describe("REQ-005 quick add over the real connection", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	async function wiredCore(routes: Record<string, FakeRoute>) {
		vi.useFakeTimers();
		const server = fakeServer({
			"GET /health": { status: 200, body: HEALTH_FULL },
			"GET /tokens/current": { status: 200, body: { id: MINTED.id } },
			...routes,
		});
		const connection = createDesktopConnection({
			store: memoryStore({
				kind: "found",
				connection: {
					serverUrl: ORIGIN,
					token: MINTED.token,
					limitedAck: null,
				},
			}),
			transport: server.transport,
		});
		const { ipc, invokeAs } = fakeIpc();
		const mainFrame = { url: APP_URL };
		wireConnection({
			ipc,
			connection,
			isTrustedSender: (event) =>
				isTrustedSender(event, { mainFrame: () => mainFrame, appUrl: APP_URL }),
			quit: () => undefined,
		});
		expect(await connection.load()).toMatchObject({
			ok: true,
			value: { serverUrl: ORIGIN, persisted: true },
		});
		const invoke = (channel: string, ...args: unknown[]) =>
			invokeAs({ senderFrame: mainFrame }, channel, ...args);
		return { server, invoke };
	}

	it("a second parse over IPC aborts the first", async () => {
		const { server, invoke } = await wiredCore({
			"POST /parse": "hang",
		});
		const first = { date: "2026-12-02", text: "first" };
		const second = { date: "2026-12-02", text: "second" };

		const parseRequests = () =>
			server.requests.filter(
				(request) =>
					request.method === "POST" && request.url.endsWith("/parse"),
			);
		const a = Promise.allSettled([invoke("waw:tasks:parse", first)]);
		await vi.advanceTimersByTimeAsync(0);
		expect(parseRequests()).toHaveLength(1);
		const signalA = await server.observed("POST /parse", 1);
		expect(signalA.aborted).toBe(false);

		const b = Promise.allSettled([invoke("waw:tasks:parse", second)]);
		await vi.advanceTimersByTimeAsync(0);
		expect(parseRequests()).toHaveLength(2);
		const signalB = await server.observed("POST /parse", 2);

		expect(signalA.aborted).toBe(true);
		expect(signalB.aborted).toBe(false);
		expect(await a).toStrictEqual([
			{ status: "fulfilled", value: { ok: false, error: "unreachable" } },
		]);
		expect(
			parseRequests().map((request) => JSON.parse(request.body ?? "null")),
		).toStrictEqual([
			{ text: "first", date: "2026-12-02" },
			{ text: "second", date: "2026-12-02" },
		]);

		await invoke("waw:tasks:parse-cancel");

		expect(signalB.aborted).toBe(true);
		expect(await b).toStrictEqual([
			{ status: "fulfilled", value: { ok: false, error: "unreachable" } },
		]);
	});

	it("create posts only the set keys with the device token", async () => {
		const { server, invoke } = await wiredCore({
			"POST /tasks": {
				status: 201,
				body: { ...TASK_BODY, unexpectedField: 1 },
			},
		});

		const result = await invoke("waw:tasks:create", { title: "Buy milk" });

		const sent = server.requests.find((request) =>
			request.url.endsWith("/tasks"),
		);
		expect(sent?.body).toBe('{"title":"Buy milk"}');
		expect(sent?.headers.authorization).toBe(`Bearer ${MINTED.token}`);
		expect(result).toStrictEqual({
			ok: true,
			value: { ...TASK_BODY, ...M7_DEFAULTS },
		});
	});

	it("a parse reply without the device token is decoded and returned", async () => {
		const { invoke } = await wiredCore({
			"POST /parse": { status: 200, body: parseReply("Buy milk") },
		});

		const parsed = await invoke("waw:tasks:parse", {
			date: "2026-12-02",
			text: "Buy milk",
		});

		expect(parsed).toStrictEqual({ ok: true, value: parseReply("Buy milk") });
	});

	it("a reply carrying the device token never reaches the renderer", async () => {
		const { server, invoke } = await wiredCore({
			"POST /parse": {
				status: 200,
				body: parseReply("Buy milk", `Buy ${MINTED.token}`),
			},
			"POST /tasks": {
				status: 201,
				body: { ...TASK_BODY, title: `Buy ${MINTED.token}` },
			},
		});

		const parsed = await invoke("waw:tasks:parse", {
			date: "2026-12-02",
			text: "Buy milk",
		});
		const created = await invoke("waw:tasks:create", { title: "Buy milk" });

		expect(
			server.requests
				.filter((request) => request.method === "POST")
				.map((request) => new URL(request.url).pathname),
		).toStrictEqual(["/parse", "/tasks"]);
		expect(parsed).toStrictEqual({ ok: false, error: "invalid-response" });
		expect(created).toStrictEqual({ ok: false, error: "invalid-response" });
		expect(JSON.stringify([parsed, created])).not.toContain(MINTED.token);
	});
});
