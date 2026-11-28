import type { DesktopBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { CONNECT_CHANNELS, type ConnectMethod } from "../preload/channels";
import {
	type FrameLike,
	type IpcEventLike,
	type IpcMainLike,
	isTrustedSender,
	registerConnectHandlers,
} from "./ipc";

const APP_URL = "file:///x/apps/web/dist/index.html";

function senderCheck(senderFrame: FrameLike | null, main: FrameLike | null) {
	return isTrustedSender(
		{ senderFrame },
		{ mainFrame: () => main, appUrl: APP_URL },
	);
}

function mainFrameAt(url: string) {
	const frame = { url };
	return senderCheck(frame, frame);
}

/** The handlers over a connection that records every call into one log. */
function registered(trusted: boolean) {
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const ipc: IpcMainLike = {
		handle: (channel, listener) => {
			handlers.set(channel, listener);
		},
	};
	const log: unknown[][] = [];
	const answers = new Map<ConnectMethod, object>();
	function answer<T>(method: ConnectMethod, ...args: unknown[]): Promise<T> {
		log.push([method, ...args]);
		const value = { ok: true, value: method };
		answers.set(method, value);
		return Promise.resolve(value as T);
	}
	const connection: DesktopBridge["connect"] = {
		load: () => answer("load"),
		submit: (input) => answer("submit", input),
		recheck: () => answer("recheck"),
		acknowledgeLimited: () => answer("acknowledgeLimited"),
		signOut: () => answer("signOut"),
		probe: (text) => answer("probe", text),
	};
	registerConnectHandlers(ipc, connection, () => trusted);
	const event: IpcEventLike = { senderFrame: { url: APP_URL } };
	/** As ipcMain does: a throw of the listener rejects the invoke. */
	async function invoke(method: ConnectMethod, ...args: unknown[]) {
		const listener = handlers.get(CONNECT_CHANNELS[method]);
		if (!listener) throw new Error(`no handler for ${method}`);
		return await listener(event, ...args);
	}
	return { handlers, log, answers, invoke };
}

describe("isTrustedSender", () => {
	it("REQ-007 AC-28: accepts the window's main frame on the app URL, with any hash", () => {
		expect(mainFrameAt(APP_URL)).toBe(true);
		expect(mainFrameAt(`${APP_URL}#/gallery`)).toBe(true);
		expect(mainFrameAt(`${APP_URL}#`)).toBe(true);
	});

	const main = { url: APP_URL };

	it.each([
		[
			"another frame with the same URL",
			() => senderCheck({ url: APP_URL }, main),
		],
		["no sender frame", () => senderCheck(null, main)],
		["no main frame", () => senderCheck(main, null)],
		["neither frame", () => senderCheck(null, null)],
		[
			"the main frame on another file",
			() => mainFrameAt("file:///x/other.html"),
		],
		[
			"the main frame on a remote page",
			() => mainFrameAt("https://evil.example/"),
		],
		["the main frame on about:blank", () => mainFrameAt("about:blank")],
		[
			"the main frame on the app URL with a query mark",
			() => mainFrameAt(`${APP_URL}?`),
		],
	])("REQ-007 AC-28: refuses other senders: %s", (_name, check) => {
		expect(check()).toBe(false);
	});
});

describe("registerConnectHandlers", () => {
	it("REQ-007 AC-28: a refused sender gets a rejection and the connection is not called", async () => {
		const { invoke, log } = registered(false);

		await expect(
			invoke("submit", { kind: "pairing", link: "l" }),
		).rejects.toThrow(/^refused$/);

		expect(log).toEqual([]);
	});

	it("REQ-007 AC-28: a trusted call returns the connection answer", async () => {
		const { invoke, answers } = registered(true);

		const result = await invoke("load");

		expect(answers.get("load")).toBeDefined();
		expect(result).toBe(answers.get("load"));
	});

	it.each<ConnectMethod>(["load", "recheck", "acknowledgeLimited", "signOut"])(
		"REQ-007 AC-28: each argument-less call reaches its own connection method: %s",
		async (method) => {
			const { invoke, log, answers } = registered(true);

			const result = await invoke(method, "extra");

			expect(log).toStrictEqual([[method]]);
			expect(result).toBe(answers.get(method));
		},
	);

	it("REQ-007 AC-28: submit passes only the known fields", async () => {
		const { invoke, log } = registered(true);
		const known = { kind: "manual", serverUrl: "https://a.test", token: "t" };

		await invoke("submit", { ...known, extra: 1 });

		expect(log).toStrictEqual([["submit", known]]);
	});

	it.each<[string, ConnectMethod, unknown]>([
		["submit with null", "submit", null],
		["submit with a string", "submit", "x"],
		["submit with a pairing without a link", "submit", { kind: "pairing" }],
		[
			"submit with a server URL that is not a string",
			"submit",
			{ kind: "manual", serverUrl: 1, token: "t" },
		],
		["submit with another kind", "submit", { kind: "other" }],
		[
			"submit with a link that is too long",
			"submit",
			{ kind: "pairing", link: "a".repeat(4097) },
		],
		["probe with a number", "probe", 42],
		["probe with a text that is too long", "probe", "a".repeat(4097)],
	])(
		"REQ-007 AC-28: malformed submit and probe input is refused: %s",
		async (_name, method, input) => {
			const { invoke, log } = registered(true);

			await expect(invoke(method, input)).rejects.toThrow(/^refused$/);

			expect(log).toEqual([]);
		},
	);

	it("REQ-007 AC-28: registers exactly the six channels", () => {
		const { handlers } = registered(true);

		expect([...handlers.keys()].sort()).toEqual(
			Object.values(CONNECT_CHANNELS).sort(),
		);
		expect(handlers.size).toBe(6);
	});
});
