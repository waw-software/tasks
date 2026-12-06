import type {
	DesktopBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { createBridge, type Listen } from "./bridge";
import {
	CONNECT_CHANNELS,
	type ConnectMethod,
	QUICK_ADD_CHANNELS,
} from "./channels";

const noListen: Listen = () => () => {};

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
	method: keyof TasksBridge;
	channel: string;
	args: unknown[];
	call: (tasks: TasksBridge) => Promise<unknown>;
}[] = [
	{
		method: "today",
		channel: "waw:tasks:today",
		args: [QUERY],
		call: (t) => t.today(QUERY),
	},
	{
		method: "setCompleted",
		channel: "waw:tasks:set-completed",
		args: [TASK_ID, true],
		call: (t) => t.setCompleted(TASK_ID, true),
	},
	{
		method: "parse",
		channel: "waw:tasks:parse",
		args: [{ date: "2026-12-02", text: "Buy milk" }],
		call: (t) => t.parse({ date: "2026-12-02", text: "Buy milk" }),
	},
	{
		method: "cancelParse",
		channel: "waw:tasks:parse-cancel",
		args: [],
		call: (t) => t.cancelParse(),
	},
	{
		method: "create",
		channel: "waw:tasks:create",
		args: [{ title: "Buy milk", priority: 2 }],
		call: (t) => t.create({ title: "Buy milk", priority: 2 }),
	},
];

const DETAIL_CALLS: {
	method: string;
	channel: string;
	args: unknown[];
	call: (detail: TaskDetailBridge) => Promise<unknown>;
}[] = [
	{
		method: "get",
		channel: "waw:task-detail:get",
		args: [TASK_ID, "2026-11-22"],
		call: (d) => d.get(TASK_ID, "2026-11-22"),
	},
	{
		method: "update",
		channel: "waw:task-detail:update",
		args: [TASK_ID, { title: "New" }, "2026-11-22"],
		call: (d) => d.update(TASK_ID, { title: "New" }, "2026-11-22"),
	},
	{
		method: "remove",
		channel: "waw:task-detail:remove",
		args: [TASK_ID],
		call: (d) => d.remove(TASK_ID),
	},
	{
		method: "complete",
		channel: "waw:task-detail:complete",
		args: [TASK_ID, true, "2026-11-22"],
		call: (d) => d.complete(TASK_ID, true, "2026-11-22"),
	},
	{
		method: "addSubtask",
		channel: "waw:task-detail:add-subtask",
		args: [TASK_ID, "Sub"],
		call: (d) => d.addSubtask(TASK_ID, "Sub"),
	},
	{
		method: "labels",
		channel: "waw:task-detail:labels",
		args: [],
		call: (d) => d.labels(),
	},
	{
		method: "createLabel",
		channel: "waw:task-detail:create-label",
		args: ["money"],
		call: (d) => d.createLabel("money"),
	},
];

const SECTION_ID = "01234567-89ab-4cde-8f01-23456789abcd";
const TO_INBOX = { projectId: null, sectionId: null };

const PROJECTS_CALLS: {
	method: keyof ProjectsBridge;
	channel: string;
	args: unknown[];
	call: (projects: ProjectsBridge) => Promise<unknown>;
}[] = [
	{
		method: "list",
		channel: "waw:projects:list",
		args: ["2026-11-22"],
		call: (p) => p.list("2026-11-22"),
	},
	{
		method: "sections",
		channel: "waw:projects:sections",
		args: [null],
		call: (p) => p.sections(null),
	},
	{
		method: "tasks",
		channel: "waw:projects:tasks",
		args: [TASK_ID],
		call: (p) => p.tasks(TASK_ID),
	},
	{
		method: "cascade",
		channel: "waw:projects:cascade",
		args: [TASK_ID],
		call: (p) => p.cascade(TASK_ID),
	},
	{
		method: "inbox",
		channel: "waw:projects:inbox",
		args: [],
		call: (p) => p.inbox(),
	},
	{
		method: "create",
		channel: "waw:projects:create",
		args: [{ name: "Home", color: "red" }],
		call: (p) => p.create({ name: "Home", color: "red" }),
	},
	{
		method: "update",
		channel: "waw:projects:update",
		args: [TASK_ID, { pinned: true }],
		call: (p) => p.update(TASK_ID, { pinned: true }),
	},
	{
		method: "remove",
		channel: "waw:projects:remove",
		args: [TASK_ID],
		call: (p) => p.remove(TASK_ID),
	},
	{
		method: "createSection",
		channel: "waw:projects:create-section",
		args: [TASK_ID, "Errands"],
		call: (p) => p.createSection(TASK_ID, "Errands"),
	},
	{
		method: "renameSection",
		channel: "waw:projects:rename-section",
		args: [SECTION_ID, "Chores"],
		call: (p) => p.renameSection(SECTION_ID, "Chores"),
	},
	{
		method: "removeSection",
		channel: "waw:projects:remove-section",
		args: [SECTION_ID],
		call: (p) => p.removeSection(SECTION_ID),
	},
	{
		method: "move",
		channel: "waw:projects:move",
		args: [TASK_ID, TO_INBOX, "2026-11-22"],
		call: (p) => p.move(TASK_ID, TO_INBOX, "2026-11-22"),
	},
	{
		method: "updateLabel",
		channel: "waw:projects:update-label",
		args: [TASK_ID, { color: "violet" }],
		call: (p) => p.updateLabel(TASK_ID, { color: "violet" }),
	},
	{
		method: "removeLabel",
		channel: "waw:projects:remove-label",
		args: [TASK_ID],
		call: (p) => p.removeLabel(TASK_ID),
	},
];

describe("createBridge", () => {
	it("REQ-007 AC-28 REQ-004 REQ-005 REQ-002 REQ-010 the bridge has exactly the six connect calls, the five task calls, the upcoming week call, the seven task-detail calls, the fourteen projects calls, the five filters calls, pairing.issue, and also onQuickAddRequest", () => {
		const bridge = createBridge(async () => undefined, noListen);
		const methods: (keyof TasksBridge)[] = Object.keys(
			bridge.tasks,
		) as (keyof TasksBridge)[];

		expect(Object.keys(bridge)).toEqual([
			"connect",
			"tasks",
			"upcoming",
			"taskDetail",
			"projects",
			"filters",
			"pairing",
			"onQuickAddRequest",
		]);
		const filters = bridge.filters;
		if (filters === undefined) throw new Error("no filters");
		expect(Object.keys(filters).sort()).toEqual([
			"create",
			"list",
			"search",
			"tasks",
			"update",
		]);
		expect(Object.isFrozen(filters)).toBe(true);
		expect(Object.keys(bridge.upcoming)).toEqual(["week"]);
		expect(Object.isFrozen(bridge.upcoming)).toBe(true);
		expect(Object.keys(bridge.projects).sort()).toEqual([
			"cascade",
			"create",
			"createSection",
			"inbox",
			"list",
			"move",
			"remove",
			"removeLabel",
			"removeSection",
			"renameSection",
			"sections",
			"tasks",
			"update",
			"updateLabel",
		]);
		expect(Object.isFrozen(bridge.projects)).toBe(true);
		expect(Object.keys(bridge.taskDetail).sort()).toEqual([
			"addSubtask",
			"complete",
			"createLabel",
			"get",
			"labels",
			"remove",
			"update",
		]);
		expect(Object.isFrozen(bridge.taskDetail)).toBe(true);
		expect(Object.keys(bridge.pairing)).toEqual(["issue"]);
		expect(Object.isFrozen(bridge.pairing)).toBe(true);
		expect(methods.sort()).toEqual([
			"cancelParse",
			"create",
			"parse",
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
			}, noListen);

			await expect(call(bridge.connect)).resolves.toBe(sentinel);
			expect(seen).toEqual([[CONNECT_CHANNELS[method], ...args]]);
		},
	);

	it("REQ-007 AC-28: a rejected invoke rejects the call", async () => {
		const failure = new Error("refused");
		const bridge = createBridge(() => Promise.reject(failure), noListen);

		await expect(bridge.connect.load()).rejects.toBe(failure);
	});

	it.each(TASK_CALLS)(
		"REQ-004 REQ-005 each task call invokes its own channel with its arguments and returns the main process answer ($method)",
		async ({ channel, args, call }) => {
			const sentinel = { answerOf: channel };
			const seen: unknown[][] = [];
			const bridge = createBridge(async (name, ...rest) => {
				seen.push([name, ...rest]);
				return sentinel;
			}, noListen);

			await expect(call(bridge.tasks)).resolves.toBe(sentinel);
			expect(seen).toEqual([[channel, ...args]]);
		},
	);

	it("REQ-004 exposes upcoming.week on its channel", async () => {
		const query = { from: "2026-11-23", days: 7 };
		const sentinel = { answerOf: "waw:upcoming:week" };
		const seen: unknown[][] = [];
		const bridge = createBridge(async (name, ...rest) => {
			seen.push([name, ...rest]);
			return sentinel;
		}, noListen);

		await expect(bridge.upcoming.week(query)).resolves.toBe(sentinel);
		expect(seen).toStrictEqual([["waw:upcoming:week", query]]);
	});

	it("REQ-004 exposes filters.search, list, tasks, create and update on their channels", async () => {
		const id = "abcdef01-2345-4678-9abc-def012345678";
		const query = { conditions: { text: "rent" }, date: "2026-12-06" };
		const input = { name: "Rent", conditions: { text: "rent" } };
		const patch = { name: "Bills" };
		const sentinel = { answerOf: "filters" };
		const seen: unknown[][] = [];
		const bridge = createBridge(async (name, ...rest) => {
			seen.push([name, ...rest]);
			return sentinel;
		}, noListen);
		const filters = bridge.filters;
		if (filters === undefined) throw new Error("no filters");

		await expect(filters.search(query)).resolves.toBe(sentinel);
		await expect(filters.list("2026-12-06")).resolves.toBe(sentinel);
		await expect(filters.tasks(id, "2026-12-06")).resolves.toBe(sentinel);
		await expect(filters.create(input)).resolves.toBe(sentinel);
		await expect(filters.update(id, patch)).resolves.toBe(sentinel);

		expect(seen).toStrictEqual([
			["waw:filters:search", query],
			["waw:filters:list", "2026-12-06"],
			["waw:filters:tasks", id, "2026-12-06"],
			["waw:filters:create", input],
			["waw:filters:update", id, patch],
		]);
	});

	it.each(DETAIL_CALLS)(
		"REQ-002 each method forwards on its own channel only ($method)",
		async ({ channel, args, call }) => {
			const sentinel = { answerOf: channel };
			const seen: unknown[][] = [];
			const bridge = createBridge(async (name, ...rest) => {
				seen.push([name, ...rest]);
				return sentinel;
			}, noListen);

			await expect(call(bridge.taskDetail)).resolves.toBe(sentinel);
			expect(seen).toStrictEqual([[channel, ...args]]);
		},
	);

	it.each(PROJECTS_CALLS)(
		"REQ-010 each projects call forwards on its own channel only ($method)",
		async ({ channel, args, call }) => {
			const sentinel = { answerOf: channel };
			const seen: unknown[][] = [];
			const bridge = createBridge(async (name, ...rest) => {
				seen.push([name, ...rest]);
				return sentinel;
			}, noListen);

			await expect(call(bridge.projects)).resolves.toBe(sentinel);
			expect(seen).toStrictEqual([[channel, ...args]]);
		},
	);

	it("REQ-003 AC-13 setCompleted forwards a date only when given", async () => {
		const seen: unknown[][] = [];
		const bridge = createBridge(async (name, ...rest) => {
			seen.push([name, ...rest]);
			return undefined;
		}, noListen);

		await bridge.tasks.setCompleted(TASK_ID, true, "2026-11-22");
		await bridge.tasks.setCompleted(TASK_ID, true);

		expect(seen).toStrictEqual([
			["waw:tasks:set-completed", TASK_ID, true, "2026-11-22"],
			["waw:tasks:set-completed", TASK_ID, true],
		]);
	});

	it("REQ-004 REQ-005 a rejected invoke rejects a task call", async () => {
		const failure = new Error("refused");
		const { tasks } = createBridge(() => Promise.reject(failure), noListen);

		for (const { call } of TASK_CALLS) {
			await expect(call(tasks)).rejects.toBe(failure);
		}
	});
});

describe("pairing", () => {
	it("REQ-007 pairing.issue invokes waw:pairing:issue with no argument and returns the main process answer", async () => {
		const sentinel = { answerOf: "waw:pairing:issue" };
		const seen: unknown[][] = [];
		const bridge = createBridge(async (channel, ...rest) => {
			seen.push([channel, ...rest]);
			return sentinel;
		}, noListen);

		await expect(bridge.pairing.issue()).resolves.toBe(sentinel);
		expect(seen).toEqual([["waw:pairing:issue"]]);
	});

	it("REQ-007 a rejected invoke rejects pairing.issue", async () => {
		const failure = new Error("refused");
		const bridge = createBridge(() => Promise.reject(failure), noListen);

		await expect(bridge.pairing.issue()).rejects.toBe(failure);
	});
});

/** A listen fake that records each subscription and a stop spy per subscription. */
function recordingListen(log: string[]) {
	const subscriptions: {
		channel: string;
		handler: (...args: unknown[]) => void;
		stops: number;
	}[] = [];
	const listen: Listen = (channel, handler) => {
		log.push(`listen:${channel}`);
		const subscription = { channel, handler, stops: 0 };
		subscriptions.push(subscription);
		return () => {
			subscription.stops += 1;
		};
	};
	return { listen, subscriptions };
}

describe("onQuickAddRequest", () => {
	it("REQ-005 AC-25 subscribing listens on waw:quick-add:open, then invokes waw:quick-add:ready", () => {
		const log: string[] = [];
		const invokeArgs: unknown[][] = [];
		const { listen } = recordingListen(log);
		const bridge = createBridge(async (channel, ...rest) => {
			log.push(`invoke:${channel}`);
			invokeArgs.push(rest);
		}, listen);

		bridge.onQuickAddRequest(() => {});

		expect(log).toEqual([
			`listen:${QUICK_ADD_CHANNELS.open}`,
			`invoke:${QUICK_ADD_CHANNELS.ready}`,
		]);
		expect(QUICK_ADD_CHANNELS.open).toBe("waw:quick-add:open");
		expect(QUICK_ADD_CHANNELS.ready).toBe("waw:quick-add:ready");
		expect(invokeArgs).toEqual([[]]);
	});

	it("REQ-005 the listener gets no event object", () => {
		const { listen, subscriptions } = recordingListen([]);
		const bridge = createBridge(async () => undefined, listen);
		const received: unknown[][] = [];

		bridge.onQuickAddRequest((...args: unknown[]) => {
			received.push(args);
		});
		subscriptions[0]?.handler({ sender: {} }, "x");

		expect(received).toEqual([[]]);
	});

	it("REQ-005 one listener at a time: a second subscription stops the first", () => {
		const { listen, subscriptions } = recordingListen([]);
		const bridge = createBridge(async () => undefined, listen);

		bridge.onQuickAddRequest(() => {});
		expect(subscriptions[0]?.stops).toBe(0);
		bridge.onQuickAddRequest(() => {});

		expect(subscriptions.map((s) => s.stops)).toEqual([1, 0]);
	});

	it("REQ-005 unsubscribe stops only its own subscription", () => {
		const { listen, subscriptions } = recordingListen([]);
		const bridge = createBridge(async () => undefined, listen);

		const first = bridge.onQuickAddRequest(() => {});
		const second = bridge.onQuickAddRequest(() => {});
		first();
		expect(subscriptions[1]?.stops).toBe(0);

		second();
		expect(subscriptions[1]?.stops).toBe(1);
	});

	it("REQ-005 a refused ready does not reject or throw", async () => {
		const { listen } = recordingListen([]);
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on("unhandledRejection", onUnhandled);
		try {
			const bridge = createBridge(
				() => Promise.reject(new Error("refused")),
				listen,
			);

			expect(typeof bridge.onQuickAddRequest(() => {})).toBe("function");
			await new Promise<void>((resolve) => setTimeout(resolve, 0));

			expect(unhandled).toEqual([]);
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});
});
