import type { DesktopBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { createBridge } from "./bridge";
import { CONNECT_CHANNELS, type ConnectMethod } from "./channels";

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

describe("createBridge", () => {
	it("REQ-007 AC-28: the bridge has exactly the six connect calls", () => {
		const bridge = createBridge(async () => undefined);

		expect(Object.keys(bridge)).toEqual(["connect"]);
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
});
