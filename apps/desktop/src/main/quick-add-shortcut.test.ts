import { describe, expect, it } from "vitest";
import { QUICK_ADD_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import {
	createQuickAddOpener,
	QUICK_ADD_ACCELERATOR,
	registerQuickAddReady,
	registerQuickAddShortcut,
} from "./quick-add-shortcut";

const APP_URL = "file:///x/apps/web/dist/index.html";

/** An opener whose dependencies record into one ordered log. */
function fakeOpener(initiallyHasWindow: boolean) {
	const log: string[] = [];
	const state = { hasWindow: initiallyHasWindow };
	const opener = createQuickAddOpener({
		hasWindow: () => state.hasWindow,
		showWindow: () => {
			log.push("show");
		},
		openWindow: () => {
			log.push("open");
		},
		send: () => {
			log.push("send");
		},
	});
	return { opener, log };
}

function fakeGlobalShortcut(registers: boolean) {
	const registered: [string, () => void][] = [];
	const unregistered: string[] = [];
	return {
		registered,
		unregistered,
		globalShortcut: {
			register: (accelerator: string, callback: () => void) => {
				registered.push([accelerator, callback]);
				return registers;
			},
			unregister: (accelerator: string) => {
				unregistered.push(accelerator);
			},
		},
	};
}

function fakeIpc() {
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const ipc: IpcMainLike = {
		handle: (channel, listener) => {
			handlers.set(channel, listener);
		},
	};
	const event: IpcEventLike = { senderFrame: { url: APP_URL } };
	async function invoke(channel: string, ...args: unknown[]) {
		const listener = handlers.get(channel);
		if (!listener) throw new Error(`no handler for ${channel}`);
		return await listener(event, ...args);
	}
	return { ipc, invoke };
}

describe("createQuickAddOpener", () => {
	it("REQ-005 AC-25 with no window: openWindow, nothing sent until rendererReady, then exactly one send", () => {
		const { opener, log } = fakeOpener(false);

		opener.trigger();
		expect(log).toEqual(["open"]);

		opener.rendererReady();
		expect(log).toEqual(["open", "send"]);

		opener.rendererReady();
		expect(log).toEqual(["open", "send"]);
	});

	it("REQ-005 AC-25 with a ready window: show and send at once", () => {
		const { opener, log } = fakeOpener(true);

		opener.rendererReady();
		opener.trigger();

		expect(log).toEqual(["show", "send"]);
	});

	it("REQ-005 AC-25 after rendererGone the next trigger waits again", () => {
		const { opener, log } = fakeOpener(true);

		opener.rendererReady();
		opener.trigger();
		expect(log).toEqual(["show", "send"]);

		opener.rendererGone();
		opener.trigger();
		expect(log).toEqual(["show", "send", "show"]);

		opener.rendererReady();
		expect(log).toEqual(["show", "send", "show", "send"]);
	});

	it("REQ-005 AC-25 two triggers before ready open one dialog", () => {
		const { opener, log } = fakeOpener(false);

		opener.trigger();
		opener.trigger();
		opener.rendererReady();

		expect(log.filter((entry) => entry === "send")).toEqual(["send"]);
	});
});

describe("registerQuickAddShortcut", () => {
	it("REQ-005 AC-25 registers CommandOrControl+Shift+A and its press triggers", () => {
		const { globalShortcut, registered } = fakeGlobalShortcut(true);
		const warnings: string[] = [];
		let triggers = 0;

		registerQuickAddShortcut({
			globalShortcut,
			onTrigger: () => {
				triggers += 1;
			},
			warn: (line) => {
				warnings.push(line);
			},
		});

		expect(QUICK_ADD_ACCELERATOR).toBe("CommandOrControl+Shift+A");
		expect(registered.map(([accelerator]) => accelerator)).toEqual([
			"CommandOrControl+Shift+A",
		]);
		registered[0]?.[1]();
		expect(triggers).toBe(1);
		expect(warnings).toEqual([]);
	});

	it("REQ-005 AC-25 a taken shortcut warns one line and the app goes on", () => {
		const { globalShortcut, unregistered } = fakeGlobalShortcut(false);
		const warnings: string[] = [];

		const unregister = registerQuickAddShortcut({
			globalShortcut,
			onTrigger: () => {},
			warn: (line) => {
				warnings.push(line);
			},
		});
		unregister();

		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("CommandOrControl+Shift+A");
		expect(unregistered).toEqual([]);
	});

	it("REQ-005 AC-25 unregisters the shortcut", () => {
		const { globalShortcut, unregistered } = fakeGlobalShortcut(true);

		const unregister = registerQuickAddShortcut({
			globalShortcut,
			onTrigger: () => {},
			warn: () => {},
		});
		expect(unregistered).toEqual([]);
		unregister();

		expect(unregistered).toEqual(["CommandOrControl+Shift+A"]);
	});
});

describe("registerQuickAddReady", () => {
	it("REQ-005 AC-25 ready from the trusted frame marks the renderer ready", async () => {
		const { ipc, invoke } = fakeIpc();
		let ready = 0;

		registerQuickAddReady(
			ipc,
			() => true,
			() => {
				ready += 1;
			},
		);

		await expect(invoke(QUICK_ADD_CHANNELS.ready)).resolves.toBeUndefined();
		expect(ready).toBe(1);
	});

	it("REQ-005 ready is refused from an untrusted sender or with arguments", async () => {
		const untrusted = fakeIpc();
		let untrustedReady = 0;
		registerQuickAddReady(
			untrusted.ipc,
			() => false,
			() => {
				untrustedReady += 1;
			},
		);
		await expect(untrusted.invoke(QUICK_ADD_CHANNELS.ready)).rejects.toThrow(
			"refused",
		);
		expect(untrustedReady).toBe(0);

		const trusted = fakeIpc();
		let trustedReady = 0;
		registerQuickAddReady(
			trusted.ipc,
			() => true,
			() => {
				trustedReady += 1;
			},
		);
		await expect(trusted.invoke(QUICK_ADD_CHANNELS.ready, {})).rejects.toThrow(
			"refused",
		);
		expect(trustedReady).toBe(0);
	});
});
