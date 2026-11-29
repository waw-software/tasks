import type { TasksBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { TASKS_CHANNELS, type TasksMethod } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import { registerTasksHandlers } from "./tasks-ipc";
import type { DesktopConnection } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const TASK_ID = "abcdef01-2345-4678-9abc-def012345678";
const QUERY = { date: "2026-11-22", tz: "Europe/Kyiv" };

function fakeIpc() {
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const ipc: IpcMainLike = {
		handle: (channel, listener) => {
			handlers.set(channel, listener);
		},
	};
	const event: IpcEventLike = { senderFrame: { url: APP_URL } };
	/** As ipcMain does: a throw of the listener rejects the invoke. */
	async function invoke(channel: string, ...args: unknown[]) {
		const listener = handlers.get(channel);
		if (!listener) throw new Error(`no handler for ${channel}`);
		return await listener(event, ...args);
	}
	return { handlers, ipc, invoke };
}

/** Task calls that record into one log and answer with sentinels. */
function loggingTasks() {
	const log: unknown[][] = [];
	const answers = new Map<TasksMethod, object>();
	function answer<T>(method: TasksMethod, ...args: unknown[]): Promise<T> {
		log.push([method, ...args]);
		const value = { ok: true, value: method };
		answers.set(method, value);
		return Promise.resolve(value as T);
	}
	const tasks: TasksBridge = {
		today: (query) => answer("today", query),
		setCompleted: (id, completed) => answer("setCompleted", id, completed),
	};
	return { tasks, log, answers };
}

/** The task handlers over a fake that records every call. */
function registered(trusted: boolean) {
	const { handlers, ipc, invoke } = fakeIpc();
	const { tasks, log, answers } = loggingTasks();
	registerTasksHandlers(ipc, tasks, () => trusted);
	return { handlers, log, answers, invoke };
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

	it("REQ-004 registers exactly the two task channels", () => {
		const { handlers } = registered(true);

		expect([...handlers.keys()].sort()).toEqual(
			Object.values(TASKS_CHANNELS).sort(),
		);
		expect(handlers.size).toBe(2);
	});
});

describe("wireConnection: task calls", () => {
	it("REQ-004 during shutdown both channels refuse", async () => {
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

		await expect(invoke(TASKS_CHANNELS.today, QUERY)).rejects.toThrow(
			/^refused$/,
		);
		await expect(
			invoke(TASKS_CHANNELS.setCompleted, TASK_ID, true),
		).rejects.toThrow(/^refused$/);
		expect(log).toStrictEqual([["today", QUERY]]);
	});
});
