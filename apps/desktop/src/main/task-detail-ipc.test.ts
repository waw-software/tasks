import type { TaskDetailBridge } from "@waw/api-contract/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopConnection } from "./connection";
import {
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
import { registerTaskDetailHandlers } from "./task-detail-ipc";
import type { DesktopConnection } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const TASK_ID = "abcdef01-2345-4678-9abc-def012345678";
const DATE = "2026-11-22";

const GET = "waw:task-detail:get";
const UPDATE = "waw:task-detail:update";
const REMOVE = "waw:task-detail:remove";
const COMPLETE = "waw:task-detail:complete";
const ADD_SUBTASK = "waw:task-detail:add-subtask";
const LABELS = "waw:task-detail:labels";
const CREATE_LABEL = "waw:task-detail:create-label";

/** Every channel with one valid call. */
const CHANNELS: [string, unknown[]][] = [
	[GET, [TASK_ID, DATE]],
	[UPDATE, [TASK_ID, { title: "Buy milk" }, DATE]],
	[REMOVE, [TASK_ID]],
	[COMPLETE, [TASK_ID, true, DATE]],
	[ADD_SUBTASK, [TASK_ID, "Buy oat milk"]],
	[LABELS, []],
	[CREATE_LABEL, ["money"]],
];

type LoggedMethod =
	| "get"
	| "update"
	| "remove"
	| "complete"
	| "addSubtask"
	| "labels"
	| "createLabel";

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

/** Task detail calls that record into one log and answer with sentinels. */
function loggingTaskDetail() {
	const log: unknown[][] = [];
	function answer<T>(method: LoggedMethod, ...args: unknown[]): Promise<T> {
		log.push([method, ...args]);
		return Promise.resolve({ ok: true, value: method } as T);
	}
	const taskDetail: TaskDetailBridge = {
		// Each method logs every argument it receives, so an extra one fails a test.
		get: (...args: unknown[]) => answer("get", ...args),
		update: (...args: unknown[]) => answer("update", ...args),
		remove: (...args: unknown[]) => answer("remove", ...args),
		complete: (...args: unknown[]) => answer("complete", ...args),
		addSubtask: (...args: unknown[]) => answer("addSubtask", ...args),
		labels: (...args: unknown[]) => answer("labels", ...args),
		createLabel: (...args: unknown[]) => answer("createLabel", ...args),
	};
	return { taskDetail, log };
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

/** The task detail handlers over a fake that records every call. */
function registered(trusted: boolean | (() => boolean)) {
	const { handlers, ipc, invoke, invokeAs } = fakeIpc();
	const { taskDetail, log } = loggingTaskDetail();
	registerTaskDetailHandlers(
		ipc,
		taskDetail,
		typeof trusted === "function" ? trusted : () => trusted,
	);
	return { handlers, log, invoke, invokeAs };
}

async function expectRefused(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).rejects.toThrow(/^refused$/);
	expect(log).toStrictEqual([]);
}

const ID_CALLS: [string, (id: unknown) => unknown[]][] = [
	[GET, (id) => [id, DATE]],
	[UPDATE, (id) => [id, { title: "Buy milk" }, DATE]],
	[REMOVE, (id) => [id]],
	[COMPLETE, (id) => [id, true, DATE]],
	[ADD_SUBTASK, (id) => [id, "Buy oat milk"]],
];

const BAD_IDS: [string, unknown][] = [
	["x", "x"],
	["../today", "../today"],
	["urn:uuid:<id>", `urn:uuid:${TASK_ID}`],
	["<id> and a newline", `${TASK_ID}\n`],
	["a number", 1],
];

const BAD_DATES: [string, unknown][] = [
	["2026-1-22", "2026-1-22"],
	["2026-02-30", "2026-02-30"],
	["a number", 20261122],
	["undefined", undefined],
];

describe("registerTaskDetailHandlers", () => {
	it("REQ-002 registers exactly the seven task-detail channels", () => {
		const { handlers } = registered(true);

		expect([...handlers.keys()].sort()).toStrictEqual(
			CHANNELS.map(([channel]) => channel).sort(),
		);
	});

	it.each(CHANNELS)(
		"REQ-002 untrusted sender refused: %s",
		async (channel, args) => {
			const { invoke, log } = registered(false);

			await expectRefused(invoke(channel, ...args), log);
		},
	);

	it("REQ-002 trust is checked before the argument count and before the payload is read", async () => {
		const { invoke, log } = registered(false);
		const { payload, reads } = inspected({ title: "Buy milk" });

		await expectRefused(invoke(UPDATE, TASK_ID, payload, DATE), log);
		await expectRefused(invoke(UPDATE, payload), log);
		await expectRefused(invoke(UPDATE, TASK_ID, payload, DATE, "extra"), log);

		expect(reads).toStrictEqual([]);
	});

	it.each(CHANNELS)(
		"REQ-002 trust is asked first on a wrong argument count: %s",
		async (channel, args) => {
			const isTrusted = vi.fn(() => false);
			const { invoke, log } = registered(isTrusted);
			const wrong = [
				...(args.length > 0 ? [args.slice(0, -1)] : []),
				[...args, "extra"],
			];

			for (const [index, wrongArgs] of wrong.entries()) {
				await expectRefused(invoke(channel, ...wrongArgs), log);
				expect(isTrusted).toHaveBeenCalledTimes(index + 1);
			}
		},
	);

	it.each(CHANNELS)(
		"REQ-002 a wrong argument count refused: %s",
		async (channel, args) => {
			const { invoke, log } = registered(true);

			if (args.length > 0) {
				await expectRefused(invoke(channel, ...args.slice(0, -1)), log);
			}
			await expectRefused(invoke(channel, ...args, "extra"), log);
			await expectRefused(invoke(channel, ...args, undefined), log);
		},
	);

	it("REQ-002 update with an unknown key refused", async () => {
		const { invoke, log } = registered(true);

		await expectRefused(
			invoke(UPDATE, TASK_ID, { title: "Buy milk", color: "red" }, DATE),
			log,
		);
	});

	it("REQ-002 update {} refused", async () => {
		const { invoke, log } = registered(true);

		await expectRefused(invoke(UPDATE, TASK_ID, {}, DATE), log);
	});

	it("REQ-002 update priority 5 refused", async () => {
		const { invoke, log } = registered(true);

		await expectRefused(invoke(UPDATE, TASK_ID, { priority: 5 }, DATE), log);
	});

	it("REQ-002 update title null refused", async () => {
		const { invoke, log } = registered(true);

		await expectRefused(invoke(UPDATE, TASK_ID, { title: null }, DATE), log);
	});

	const proto = JSON.parse('{"__proto__": {"title": "x"}}') as object;
	const REFUSED_PATCHES: [string, unknown][] = [
		["priority null", { priority: null }],
		["labels null", { labels: null }],
		["labels not an array", { labels: "money" }],
		["a __proto__ own key", proto],
		["a Date object as the patch", new Date(0)],
		["an array as the patch", [{ title: "Buy milk" }]],
		["recurrence FREQ=HOURLY", { recurrence: "FREQ=HOURLY" }],
		["dueTime 24:00", { dueTime: "24:00" }],
		["dueDate 2026-02-30", { dueDate: "2026-02-30" }],
		["title empty", { title: "" }],
		["title of 4,097 units", { title: "a".repeat(4097) }],
		["description 123", { description: 123 }],
		["description {}", { description: {} }],
		["labels with a number", { labels: ["ok", 1] }],
		["labels with a space", { labels: ["ok", "has space"] }],
		["labels with @", { labels: ["ok", "@money"] }],
		["labels with null", { labels: ["ok", null] }],
	];

	it.each(REFUSED_PATCHES)(
		"REQ-002 update refuses %s",
		async (_name, patch) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(UPDATE, TASK_ID, patch, DATE), log);
		},
	);

	it("REQ-002 update dueDate null accepted", async () => {
		const { invoke, log } = registered(true);

		await invoke(UPDATE, TASK_ID, { dueDate: null }, DATE);

		expect(log).toStrictEqual([["update", TASK_ID, { dueDate: null }, DATE]]);
	});

	it.each(["description", "dueTime", "recurrence"])(
		"REQ-002 update %s null accepted",
		async (key) => {
			const { invoke, log } = registered(true);

			await invoke(UPDATE, TASK_ID, { [key]: null }, DATE);

			expect(log).toStrictEqual([["update", TASK_ID, { [key]: null }, DATE]]);
		},
	);

	it("REQ-002 21 labels refused", async () => {
		const { invoke, log } = registered(true);
		const labels = (count: number) =>
			Array.from({ length: count }, (_, index) => `label${index}`);

		await invoke(UPDATE, TASK_ID, { labels: labels(20) }, DATE);
		expect(log).toStrictEqual([
			["update", TASK_ID, { labels: labels(20) }, DATE],
		]);

		log.length = 0;
		await expectRefused(
			invoke(UPDATE, TASK_ID, { labels: labels(21) }, DATE),
			log,
		);
	});

	it("REQ-002 a 65-code-point label refused", async () => {
		const { invoke, log } = registered(true);

		await expectRefused(
			invoke(UPDATE, TASK_ID, { labels: ["é".repeat(65)] }, DATE),
			log,
		);
		await invoke(UPDATE, TASK_ID, { labels: ["é".repeat(64)] }, DATE);
		await invoke(UPDATE, TASK_ID, { labels: ["𝒜".repeat(64)] }, DATE);

		expect(log).toStrictEqual([
			["update", TASK_ID, { labels: ["é".repeat(64)] }, DATE],
			["update", TASK_ID, { labels: ["𝒜".repeat(64)] }, DATE],
		]);
		expect("𝒜".repeat(64)).toHaveLength(128);
	});

	it("REQ-002 a 40,001-unit description refused", async () => {
		const { invoke, log } = registered(true);

		await invoke(UPDATE, TASK_ID, { description: "a".repeat(40_000) }, DATE);
		expect(log).toStrictEqual([
			["update", TASK_ID, { description: "a".repeat(40_000) }, DATE],
		]);

		log.length = 0;
		await expectRefused(
			invoke(UPDATE, TASK_ID, { description: "a".repeat(40_001) }, DATE),
			log,
		);
	});

	describe("REQ-002 bad id refused before the core is called", () => {
		for (const [channel, build] of ID_CALLS) {
			it.each(BAD_IDS)(`${channel} with %s`, async (_name, id) => {
				const { invoke, log } = registered(true);

				await expectRefused(invoke(channel, ...build(id)), log);
			});
		}
	});

	it.each(BAD_DATES)(
		"REQ-003 AC-13 complete with a bad date refused: %s",
		async (_name, date) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(COMPLETE, TASK_ID, true, date), log);
		},
	);

	it.each(BAD_DATES)(
		"REQ-002 a bad date refused on get and update: %s",
		async (_name, date) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(GET, TASK_ID, date), log);
			await expectRefused(
				invoke(UPDATE, TASK_ID, { title: "Buy milk" }, date),
				log,
			);
		},
	);

	it.each([
		["a string", "true"],
		["a number", 1],
	])(
		"REQ-003 AC-13 complete with a non-boolean completed refused: %s",
		async (_name, completed) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(COMPLETE, TASK_ID, completed, DATE), log);
		},
	);

	it.each([
		["empty", ""],
		["4,097 units", "a".repeat(4097)],
		["null", null],
		["a number", 1],
	])(
		"REQ-002 add-subtask refuses a title that is not text: %s",
		async (_name, title) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(ADD_SUBTASK, TASK_ID, title), log);
		},
	);

	it.each([
		["has space", "has space"],
		["@money", "@money"],
		["empty", ""],
		["65 code points", "é".repeat(65)],
		["a number", 1],
	])(
		"REQ-002 create-label refuses a name outside the label rule: %s",
		async (_name, name) => {
			const { invoke, log } = registered(true);

			await expectRefused(invoke(CREATE_LABEL, name), log);
		},
	);

	it("REQ-002 each channel forwards a fresh copy and returns the bridge's answer", async () => {
		const { invoke, log } = registered(true);
		const patch = { title: "Buy milk", labels: ["money", "home"] };
		const labels = ["money"];
		const calls: [string, unknown[], string][] = [
			[GET, [TASK_ID, DATE], "get"],
			[UPDATE, [TASK_ID, patch, DATE], "update"],
			[REMOVE, [TASK_ID], "remove"],
			[COMPLETE, [TASK_ID, false, DATE], "complete"],
			[ADD_SUBTASK, [TASK_ID, "Buy oat milk"], "addSubtask"],
			[LABELS, [], "labels"],
			[CREATE_LABEL, ["money"], "createLabel"],
		];

		for (const [channel, args, method] of calls) {
			expect(await invoke(channel, ...args)).toStrictEqual({
				ok: true,
				value: method,
			});
		}
		const [, updateCall] = log;
		expect(log).toStrictEqual([
			["get", TASK_ID, DATE],
			[
				"update",
				TASK_ID,
				{ title: "Buy milk", labels: ["money", "home"] },
				DATE,
			],
			["remove", TASK_ID],
			["complete", TASK_ID, false, DATE],
			["addSubtask", TASK_ID, "Buy oat milk"],
			["labels"],
			["createLabel", "money"],
		]);
		const sent = (updateCall?.[2] ?? {}) as typeof patch;
		expect(sent).not.toBe(patch);
		expect(sent.labels).not.toBe(patch.labels);

		log.length = 0;
		await invoke(UPDATE, TASK_ID, { labels }, DATE);
		expect(((log[0]?.[2] ?? {}) as { labels: string[] }).labels).not.toBe(
			labels,
		);
	});
});

describe("wireConnection: task detail calls", () => {
	it("REQ-002 during shutdown every task-detail channel refuses", async () => {
		const { ipc, invoke } = fakeIpc();
		const { taskDetail, log } = loggingTaskDetail();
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
			taskDetail,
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
		expect(await invoke(GET, TASK_ID, DATE)).toStrictEqual({
			ok: true,
			value: "get",
		});

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		for (const [channel, args] of CHANNELS) {
			await expect(invoke(channel, ...args)).rejects.toThrow(/^refused$/);
		}
		expect(log).toStrictEqual([["get", TASK_ID, DATE]]);
	});
});

describe("task detail over the real connection", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("REQ-002 a detail reply carrying the device token never reaches the renderer", async () => {
		vi.useFakeTimers();
		const server = fakeServer({
			"GET /health": { status: 200, body: HEALTH_FULL },
			"GET /tokens/current": { status: 200, body: { id: MINTED.id } },
			[`GET /tasks/${TASK_ID}`]: {
				status: 200,
				body: {
					id: TASK_ID,
					title: `Buy ${MINTED.token}`,
					priority: 2,
					dueDate: DATE,
					dueTime: null,
					recurrence: null,
					completedAt: null,
					createdAt: "2026-11-02T08:00:00.000Z",
					subtaskItems: [],
					nextDueDate: null,
				},
			},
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
		expect(await connection.load()).toMatchObject({ ok: true });
		const { ipc, invokeAs } = fakeIpc();
		const mainFrame = { url: APP_URL };
		registerTaskDetailHandlers(ipc, connection.taskDetail, (event) =>
			isTrustedSender(event, { mainFrame: () => mainFrame, appUrl: APP_URL }),
		);

		const reply = await invokeAs(
			{ senderFrame: mainFrame },
			GET,
			TASK_ID,
			DATE,
		);

		expect(
			server.requests
				.filter((request) => request.url.includes("/tasks/"))
				.map((request) => `${request.method} ${request.url}`),
		).toStrictEqual([`GET ${ORIGIN}/tasks/${TASK_ID}?date=${DATE}`]);
		expect(reply).toStrictEqual({ ok: false, error: "invalid-response" });
		expect(JSON.stringify(reply)).not.toContain(MINTED.token);
	});
});
