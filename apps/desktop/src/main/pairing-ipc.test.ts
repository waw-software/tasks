import type { PairingBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { PAIRING_CHANNELS } from "../preload/channels";
import { createDesktopConnection } from "./connection";
import {
	fakeServer,
	HEALTH_FULL,
	MINTED,
	memoryStore,
	ORIGIN,
	PAIRING_EXPIRES_AT,
	PAIRING_ISSUED,
	PAIRING_LINK,
} from "./connection.fakes";
import { type IpcEventLike, type IpcMainLike, isTrustedSender } from "./ipc";
import { registerPairingHandlers } from "./pairing-ipc";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";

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

/** A pairing bridge that counts its calls and answers with one sentinel. */
function countingPairing() {
	const sentinel = { ok: true, value: "sentinel" };
	const state = { calls: 0 };
	const pairing: PairingBridge = {
		issue: () => {
			state.calls += 1;
			return Promise.resolve(sentinel as never);
		},
	};
	return { pairing, sentinel, state };
}

describe("registerPairingHandlers", () => {
	it("REQ-007 registers exactly waw:pairing:issue", () => {
		const { ipc, handlers } = fakeIpc();
		registerPairingHandlers(ipc, countingPairing().pairing, () => true);

		expect([...handlers.keys()]).toEqual(["waw:pairing:issue"]);
		expect(PAIRING_CHANNELS.issue).toBe("waw:pairing:issue");
	});

	it("REQ-007 issue from the trusted main frame returns the bridge's answer", async () => {
		const { ipc, invoke } = fakeIpc();
		const { pairing, sentinel, state } = countingPairing();
		registerPairingHandlers(ipc, pairing, () => true);

		await expect(invoke(PAIRING_CHANNELS.issue)).resolves.toBe(sentinel);
		expect(state.calls).toBe(1);
	});

	it("REQ-007 untrusted sender refused", async () => {
		const { ipc, invoke } = fakeIpc();
		const { pairing, state } = countingPairing();
		registerPairingHandlers(ipc, pairing, () => false);

		await expect(invoke(PAIRING_CHANNELS.issue)).rejects.toThrow(/^refused$/);
		expect(state.calls).toBe(0);

		const second = fakeIpc();
		const real = countingPairing();
		const mainFrame = { url: APP_URL };
		registerPairingHandlers(second.ipc, real.pairing, (event) =>
			isTrustedSender(event, { mainFrame: () => mainFrame, appUrl: APP_URL }),
		);
		const subFrame = { url: APP_URL };

		await expect(
			second.invokeAs({ senderFrame: subFrame }, PAIRING_CHANNELS.issue),
		).rejects.toThrow(/^refused$/);
		expect(real.state.calls).toBe(0);
		await expect(
			second.invokeAs({ senderFrame: mainFrame }, PAIRING_CHANNELS.issue),
		).resolves.toBe(real.sentinel);
	});

	it.each([[undefined], [{}], ["https://x"]])(
		"REQ-007 an argument refused",
		async (argument) => {
			const { ipc, invoke } = fakeIpc();
			const { pairing, state } = countingPairing();
			registerPairingHandlers(ipc, pairing, () => true);

			await expect(invoke(PAIRING_CHANNELS.issue, argument)).rejects.toThrow(
				/^refused$/,
			);
			expect(state.calls).toBe(0);
		},
	);
});

describe("wireConnection: pairing", () => {
	function wired() {
		const server = fakeServer({
			"GET /health": { status: 200, body: HEALTH_FULL },
			"GET /tokens/current": { status: 200, body: { id: MINTED.id } },
			"POST /tokens/pairing": PAIRING_ISSUED,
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
		const { ipc, invoke } = fakeIpc();
		const shutdown = wireConnection({
			ipc,
			connection,
			isTrustedSender: () => true,
			quit: () => undefined,
		});
		return { server, connection, invoke, shutdown };
	}

	it("REQ-007 AC-28 a signed-in desktop issues through waw:pairing:issue with its Bearer", async () => {
		const { server, connection, invoke } = wired();
		await connection.load();

		const result = (await invoke(PAIRING_CHANNELS.issue)) as {
			ok: boolean;
			value: { pairingLink: string; linkHost: string; expiresAt: string };
		};

		expect(result.ok).toBe(true);
		expect(result.value.pairingLink === PAIRING_LINK).toBe(true);
		// PAIRING_LINK in connection.fakes.ts has the host tasks.example.test.
		expect(result.value.linkHost).toBe("tasks.example.test");
		expect(result.value.expiresAt).toBe(PAIRING_EXPIRES_AT);
		const last = server.requests.at(-1);
		expect(last?.method).toBe("POST");
		expect(last?.url).toBe(`${ORIGIN}/tokens/pairing`);
		expect(last?.headers.authorization === `Bearer ${MINTED.token}`).toBe(true);
	});

	it("REQ-007 during shutdown waw:pairing:issue refuses", async () => {
		const { server, connection, invoke, shutdown } = wired();
		await connection.load();
		const before = server.requests.length;

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		await expect(invoke(PAIRING_CHANNELS.issue)).rejects.toThrow(/^refused$/);
		expect(server.requests.length).toBe(before);
		expect(
			server.requests.some(
				(request) => request.url === `${ORIGIN}/tokens/pairing`,
			),
		).toBe(false);
	});
});
