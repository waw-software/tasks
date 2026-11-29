import type { DesktopBridge, TasksBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { createBridge } from "./bridge";
import {
	CONNECT_CHANNELS,
	type ConnectMethod,
	TASKS_CHANNELS,
	type TasksMethod,
} from "./channels";

const LINK = "https://tasks.example.com/pair#token=abc";

const CALLS: {
	method: ConnectMethod;
	args: unknown[];
	call: (connect: DesktopBridge["connect"]) => Promise<unknown>;
}[] = [
	{ method: "load", args: [], call: (c) => c.load() },
	{
		method: "submit",
		args: [{ kind: "pairing", link: LINK }],
		call: (c) => c.submit({ kind: "pairing", link: LINK }),
	},
	{ method: "recheck", args: [], call: (c) => c.recheck() },
	{
		method: "acknowledgeLimited",
		args: [],
		call: (c) => c.acknowledgeLimited(),
	},
	{ method: "signOut", args: [], call: (c) => c.signOut() },
	{ method: "probe", args: [LINK], call: (c) => c.probe(LINK) },
];

const QUERY = { date: "2026-11-22", tz: "Europe/Kyiv" };
const TASK_ID = "abcdef01-2345-4678-9abc-def012345678";

const TASK_CALLS: {
	method: TasksMethod;
	args: unknown[];
	call: (tasks: TasksBridge) => Promise<unknown>;
}[] = [
	{ method: "today", args: [QUERY], call: (t) => t.today(QUERY) },
	{
		method: "setCompleted",
		args: [TASK_ID, true],
		call: (t) => t.setCompleted(TASK_ID, true),
	},
];

function tasksOf(bridge: DesktopBridge): TasksBridge {
	if (!bridge.tasks) throw new Error("the bridge has no task calls");
	return bridge.tasks;
}

describe("createBridge", () => {
	it("REQ-007 AC-28 REQ-004 the bridge has exactly the six connect calls and the two task calls", () => {
		const bridge = createBridge(async () => undefined);

		expect(Object.keys(bridge)).toEqual(["connect", "tasks"]);
		expect(Object.keys(bridge.tasks ?? {}).sort()).toEqual([
			"setCompleted",
			"today",
		]);
		expect(Object.isFrozen(bridge.tasks)).toBe(true);
		expect(Object.keys(bridge.connect).sort()).toEqual([
			"acknowledgeLimited",
			"load",
			"probe",
			"recheck",
			"signOut",
			"submit",
		]);
	});

	it.each(CALLS)(
		"REQ-007 AC-28: each call invokes its own channel with its argument and returns the main process answer ($method)",
		async ({ method, args, call }) => {
			const sentinel = { answerOf: CONNECT_CHANNELS[method] };
			const seen: unknown[][] = [];
			const bridge = createBridge(async (channel, ...rest) => {
				seen.push([channel, ...rest]);
				return sentinel;
			});

			await expect(call(bridge.connect)).resolves.toBe(sentinel);
			expect(seen).toEqual([[CONNECT_CHANNELS[method], ...args]]);
		},
	);

	it("REQ-007 AC-28: a rejected invoke rejects the call", async () => {
		const failure = new Error("refused");
		const bridge = createBridge(() => Promise.reject(failure));

		await expect(bridge.connect.load()).rejects.toBe(failure);
	});

	it.each(TASK_CALLS)(
		"REQ-004 each task call invokes its own channel with its arguments and returns the main process answer ($method)",
		async ({ method, args, call }) => {
			const sentinel = { answerOf: TASKS_CHANNELS[method] };
			const seen: unknown[][] = [];
			const bridge = createBridge(async (channel, ...rest) => {
				seen.push([channel, ...rest]);
				return sentinel;
			});

			await expect(call(tasksOf(bridge))).resolves.toBe(sentinel);
			expect(seen).toEqual([[TASKS_CHANNELS[method], ...args]]);
		},
	);

	it("REQ-004 a rejected invoke rejects a task call", async () => {
		const failure = new Error("refused");
		const tasks = tasksOf(createBridge(() => Promise.reject(failure)));

		for (const { call } of TASK_CALLS) {
			await expect(call(tasks)).rejects.toBe(failure);
		}
	});
});
