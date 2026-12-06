import type { UpcomingBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { unusedFilters, unusedProjects } from "./connection.fakes";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import type { DesktopConnection } from "./types";
import { registerUpcomingHandlers } from "./upcoming-ipc";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const WEEK = "waw:upcoming:week";
const FROM = "2026-11-23";

class Query {
	from = FROM;
	days = 7;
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

/** An upcoming bridge that records every argument list and answers a sentinel. */
function loggingUpcoming() {
	const log: unknown[][] = [];
	const upcoming: UpcomingBridge = {
		week: (...args: unknown[]) => {
			log.push(["week", ...args]);
			return Promise.resolve({ ok: true, value: "week" } as never);
		},
	};
	return { upcoming, log };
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

function registered(trusted: boolean) {
	const { handlers, ipc, invoke } = fakeIpc();
	const { upcoming, log } = loggingUpcoming();
	registerUpcomingHandlers(ipc, upcoming, () => trusted);
	return { handlers, log, invoke };
}

async function expectRefused(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).rejects.toThrow(/^refused$/);
	expect(log).toStrictEqual([]);
}

async function expectInvalid(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).resolves.toStrictEqual({
		ok: false,
		error: "invalid-input",
	});
	expect(log).toStrictEqual([]);
}

describe("registerUpcomingHandlers", () => {
	it("REQ-004 refuses an untrusted sender", async () => {
		const { log, invoke } = registered(false);
		const { payload, reads } = inspected({ from: FROM, days: 7 });

		await expectRefused(invoke(WEEK, payload), log);
		await expectRefused(invoke(WEEK), log);
		await expectRefused(invoke(WEEK, payload, "extra"), log);
		expect(reads).toStrictEqual([]);
	});

	it("REQ-004 answers invalid-input for a missing from, days 0, 8, 1.5, a string days and an extra key", async () => {
		const { log, invoke } = registered(true);
		const calls: unknown[][] = [
			[{ days: 7 }],
			[{ from: FROM, days: 0 }],
			[{ from: FROM, days: 8 }],
			[{ from: FROM, days: 1.5 }],
			[{ from: FROM, days: "7" }],
			[{ from: FROM, days: 7, tz: "Europe/Kyiv" }],
			[{ from: "2026-02-30", days: 7 }],
			[{ from: 20261123, days: 7 }],
			[{ from: FROM, days: Number.NaN }],
			[{ from: FROM }],
			[null],
			[[FROM, 7]],
			[],
			[{ from: FROM, days: 7 }, "extra"],
			[{ from: FROM, days: 7.0001 }],
			[{ from: FROM, days: Number.POSITIVE_INFINITY }],
			[new Query()],
			[Object.assign(Object.create(null), { from: FROM, days: 7 })],
		];

		for (const args of calls) await expectInvalid(invoke(WEEK, ...args), log);

		expect(log).toStrictEqual([]);
	});

	it("REQ-004 forwards a valid query", async () => {
		const { handlers, log, invoke } = registered(true);
		const sent = { from: FROM, days: 7 };

		expect([...handlers.keys()]).toStrictEqual([WEEK]);
		expect(await invoke(WEEK, sent)).toStrictEqual({
			ok: true,
			value: "week",
		});
		expect(await invoke(WEEK, { from: "2026-12-31", days: 1 })).toStrictEqual({
			ok: true,
			value: "week",
		});

		expect(log).toStrictEqual([
			["week", { from: FROM, days: 7 }],
			["week", { from: "2026-12-31", days: 1 }],
		]);
		expect(log[0]?.[1]).not.toBe(sent);
	});
});

describe("wireConnection: upcoming", () => {
	it("REQ-004 wireConnection serves waw:upcoming:week and refuses it from the first quit request on", async () => {
		const { ipc, invoke } = fakeIpc();
		const { upcoming, log } = loggingUpcoming();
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
			upcoming,
			filters: unusedFilters(),
			pairing: { issue: unused },
		};
		const shutdown = wireConnection({
			ipc,
			connection,
			isTrustedSender: () => true,
			quit: () => undefined,
		});

		expect(await invoke(WEEK, { from: FROM, days: 7 })).toStrictEqual({
			ok: true,
			value: "week",
		});

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		await expect(invoke(WEEK, { from: FROM, days: 7 })).rejects.toThrow(
			/^refused$/,
		);
		expect(log).toStrictEqual([["week", { from: FROM, days: 7 }]]);
	});
});
