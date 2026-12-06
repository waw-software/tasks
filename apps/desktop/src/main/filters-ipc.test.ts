import type { FiltersBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { unusedProjects, unusedUpcoming } from "./connection.fakes";
import { registerFiltersHandlers } from "./filters-ipc";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import type { DesktopConnection } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const SEARCH = "waw:filters:search";
const LIST = "waw:filters:list";
const TASKS = "waw:filters:tasks";
const CREATE = "waw:filters:create";
const UPDATE = "waw:filters:update";
const D = "2026-12-06";
const ID = "abcdef01-2345-4678-9abc-def012345678";
const UPPER_ID = "ABCDEF01-2345-4678-9ABC-DEF012345678";

class Q {
	conditions = {};
	date = D;
}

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

/** A filters bridge that records every argument list and answers a sentinel. */
function loggingFilters() {
	const log: unknown[][] = [];
	function method(name: string) {
		return (...args: unknown[]) => {
			log.push([name, ...args]);
			return Promise.resolve({ ok: true, value: name } as never);
		};
	}
	const filters: FiltersBridge = {
		search: method("search"),
		list: method("list"),
		tasks: method("tasks"),
		create: method("create"),
		update: method("update"),
	};
	return { filters, log };
}

/** A payload that records every way a handler could look at it. */
function inspected<T extends object>(target: T, reads: string[]) {
	return new Proxy(target, {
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
}

function registered(trusted: boolean) {
	const { handlers, ipc, invoke } = fakeIpc();
	const { filters, log } = loggingFilters();
	registerFiltersHandlers(ipc, filters, () => trusted);
	return { handlers, log, invoke };
}

const INVALID = { ok: false, error: "invalid-input" };

async function expectInvalid(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).resolves.toStrictEqual(INVALID);
	expect(log).toStrictEqual([]);
}

describe("registerFiltersHandlers", () => {
	it("REQ-004 refuses an untrusted sender", async () => {
		const { log, invoke } = registered(false);
		const reads: string[] = [];
		const query = () => inspected({ conditions: {}, date: D }, reads);
		const input = () =>
			inspected({ name: "Rent", conditions: { text: "r" } }, reads);
		const patch = () => inspected({ name: "Bills" }, reads);
		const valid: [string, () => unknown[]][] = [
			[SEARCH, () => [query()]],
			[LIST, () => [D]],
			[TASKS, () => [ID, D]],
			[CREATE, () => [input()]],
			[UPDATE, () => [ID, patch()]],
		];

		for (const [channel, args] of valid) {
			await expectInvalid(invoke(channel, ...args()), log);
			await expectInvalid(invoke(channel), log);
			await expectInvalid(invoke(channel, ...args(), "extra"), log);
		}
		expect(reads).toStrictEqual([]);
	});

	const INVALID_CASES: [string, string, unknown[]][] = [
		["search: an extra key", SEARCH, [{ conditions: {}, date: D, tz: "x" }]],
		[
			"search: an unknown condition key",
			SEARCH,
			[{ conditions: { color: "red" }, date: D }],
		],
		[
			"search: text over 200 code points",
			SEARCH,
			[{ conditions: { text: "a".repeat(201) }, date: D }],
		],
		[
			"search: a newline in the text",
			SEARCH,
			[{ conditions: { text: "a\nb" }, date: D }],
		],
		[
			"search: a bad calendar date",
			SEARCH,
			[{ conditions: {}, date: "2026-02-30" }],
		],
		["search: a numeric date", SEARCH, [{ conditions: {}, date: 20261206 }]],
		[
			"search: a string preview",
			SEARCH,
			[{ conditions: {}, date: D, preview: "yes" }],
		],
		[
			"search: text over 200 code points made of surrogate pairs",
			SEARCH,
			[{ conditions: { text: "😀".repeat(201) }, date: D }],
		],
		["search: no date", SEARCH, [{ conditions: {} }]],
		["search: no conditions", SEARCH, [{ date: D }]],
		["search: null conditions", SEARCH, [{ conditions: null, date: D }]],
		["search: array conditions", SEARCH, [{ conditions: [], date: D }]],
		["search: null", SEARCH, [null]],
		["search: an array", SEARCH, [[D]]],
		["search: a class instance", SEARCH, [new Q()]],
		[
			"search: a null-prototype object",
			SEARCH,
			[Object.assign(Object.create(null), { conditions: {}, date: D })],
		],
		[
			"search: an own __proto__ key",
			SEARCH,
			[JSON.parse('{"conditions":{},"date":"2026-12-06","__proto__":{"x":1}}')],
		],
		[
			"search: an own __proto__ condition key",
			SEARCH,
			[{ conditions: JSON.parse('{"__proto__":{"text":"a"}}'), date: D }],
		],
		["search: no arguments", SEARCH, []],
		["search: two arguments", SEARCH, [{ conditions: {}, date: D }, "extra"]],
		["list: a bad date", LIST, ["2026-02-30"]],
		["list: no arguments", LIST, []],
		["list: two arguments", LIST, [D, "x"]],
		["tasks: a non-uuid id", TASKS, ["x", D]],
		["tasks: a path in the id", TASKS, ["../filters", D]],
		["tasks: a bad month", TASKS, [ID, "2026-13-01"]],
		["tasks: no date", TASKS, [ID]],
		[
			"create: an extra key",
			CREATE,
			[{ name: "Rent", conditions: { text: "r" }, color: "red" }],
		],
		[
			"create: a name over 480 units",
			CREATE,
			[{ name: "a".repeat(481), conditions: { text: "r" } }],
		],
		[
			"create: a name of 481 UTF-16 units made of surrogate pairs",
			CREATE,
			[{ name: `${"😀".repeat(240)}a`, conditions: { text: "r" } }],
		],
		[
			"create: a numeric name",
			CREATE,
			[{ name: 5, conditions: { text: "r" } }],
		],
		[
			"create: a non-uuid project",
			CREATE,
			[{ name: "Rent", conditions: { project: "x" } }],
		],
		["create: no conditions", CREATE, [{ name: "Rent" }]],
		["update: a non-uuid id", UPDATE, ["x", { name: "R" }]],
		["update: an empty patch", UPDATE, [ID, {}]],
		["update: an extra key", UPDATE, [ID, { name: "R", pinned: true }]],
		["update: a name over 480 units", UPDATE, [ID, { name: "a".repeat(481) }]],
		[
			"update: a due value that is not a choice",
			UPDATE,
			[ID, { conditions: { due: "next-7-days" } }],
		],
	];

	it.each(INVALID_CASES)(
		"REQ-004 answers invalid-input and forwards nothing: %s",
		async (_name, channel, args) => {
			const { log, invoke } = registered(true);
			await expectInvalid(invoke(channel, ...args), log);
		},
	);

	it("REQ-004 forwards each valid call", async () => {
		const { handlers, log, invoke } = registered(true);
		const search = {
			conditions: { text: " rent ", project: UPPER_ID, priority: "p1" },
			date: D,
		};
		const preview = { conditions: {}, date: D, preview: true };
		const create = {
			name: "a".repeat(480),
			conditions: { due: "today" },
		};
		const rename = { name: "Bills" };
		const reconditioned = { conditions: { label: ID } };
		const emojiSearch = { conditions: { text: "😀".repeat(200) }, date: D };
		const emojiCreate = {
			name: "😀".repeat(240),
			conditions: { text: "r" },
		};

		expect([...handlers.keys()]).toStrictEqual([
			SEARCH,
			LIST,
			TASKS,
			CREATE,
			UPDATE,
		]);
		expect(await invoke(SEARCH, search)).toStrictEqual({
			ok: true,
			value: "search",
		});
		expect(await invoke(SEARCH, preview)).toStrictEqual({
			ok: true,
			value: "search",
		});
		expect(await invoke(LIST, D)).toStrictEqual({ ok: true, value: "list" });
		expect(await invoke(TASKS, ID, D)).toStrictEqual({
			ok: true,
			value: "tasks",
		});
		expect(await invoke(CREATE, create)).toStrictEqual({
			ok: true,
			value: "create",
		});
		expect(await invoke(UPDATE, ID, rename)).toStrictEqual({
			ok: true,
			value: "update",
		});
		expect(await invoke(UPDATE, ID, reconditioned)).toStrictEqual({
			ok: true,
			value: "update",
		});
		expect(await invoke(SEARCH, emojiSearch)).toStrictEqual({
			ok: true,
			value: "search",
		});
		expect(await invoke(CREATE, emojiCreate)).toStrictEqual({
			ok: true,
			value: "create",
		});

		expect(log).toStrictEqual([
			[
				"search",
				{
					conditions: { text: "rent", project: ID, priority: "p1" },
					date: D,
				},
			],
			["search", { conditions: {}, date: D, preview: true }],
			["list", D],
			["tasks", ID, D],
			["create", { name: "a".repeat(480), conditions: { due: "today" } }],
			["update", ID, { name: "Bills" }],
			["update", ID, { conditions: { label: ID } }],
			["search", emojiSearch],
			["create", emojiCreate],
		]);
		const forwarded = (index: number, position = 1) =>
			log[index]?.[position] as { conditions: object };
		expect(forwarded(0)).not.toBe(search);
		expect(forwarded(0).conditions).not.toBe(search.conditions);
		expect(forwarded(1)).not.toBe(preview);
		expect(forwarded(4)).not.toBe(create);
		expect(forwarded(4).conditions).not.toBe(create.conditions);
		expect(log[5]?.[2]).not.toBe(rename);
		expect(forwarded(6, 2)).not.toBe(reconditioned);
		expect(forwarded(6, 2).conditions).not.toBe(reconditioned.conditions);
	});

	it("REQ-004 refuses search, create and update text over 1024 UTF-16 units before the condition check", async () => {
		const { log, invoke } = registered(true);
		const long = { text: `${" ".repeat(1024)}a` };
		const edge = { text: `${" ".repeat(1023)}a` };

		await expectInvalid(invoke(SEARCH, { conditions: long, date: D }), log);
		await expectInvalid(
			invoke(CREATE, { name: "Rent", conditions: long }),
			log,
		);
		await expectInvalid(invoke(UPDATE, ID, { conditions: long }), log);

		expect(await invoke(SEARCH, { conditions: edge, date: D })).toStrictEqual({
			ok: true,
			value: "search",
		});
		expect(log).toStrictEqual([
			["search", { conditions: { text: "a" }, date: D }],
		]);
	});
});

describe("wireConnection: filters", () => {
	it("REQ-004 wireConnection serves waw:filters:search and refuses it from the first quit request on", async () => {
		const { ipc, invoke } = fakeIpc();
		const { filters, log } = loggingFilters();
		const unused = () => Promise.reject(new Error("unused"));
		const connection: DesktopConnection = {
			load: unused,
			submit: unused,
			recheck: unused,
			acknowledgeLimited: unused,
			signOut: unused,
			probe: unused,
			discard: () => new Promise<void>(() => undefined),
			tasks: {
				today: unused,
				setCompleted: unused,
				parse: unused,
				cancelParse: async () => undefined,
				create: unused,
			},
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
			filters,
			pairing: { issue: unused },
		};
		const shutdown = wireConnection({
			ipc,
			connection,
			isTrustedSender: () => true,
			quit: () => undefined,
		});
		const query = { conditions: { text: "rent" }, date: D };

		expect(await invoke(SEARCH, query)).toStrictEqual({
			ok: true,
			value: "search",
		});

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		await expect(invoke(SEARCH, query)).resolves.toStrictEqual(INVALID);
		expect(log).toStrictEqual([["search", query]]);
	});
});
