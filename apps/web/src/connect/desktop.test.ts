import type { DesktopBridge } from "@waw/api-contract/connect";
import { describe, expect, it, vi } from "vitest";
import { createDesktopConnectAdapter, findDesktopBridge } from "./desktop.ts";

type Bridge = DesktopBridge["connect"];

const names = [
	"load",
	"submit",
	"recheck",
	"acknowledgeLimited",
	"signOut",
	"probe",
] as const;

const link = `https://localhost:8443/pair#token=waw_pair_${"p".repeat(43)}`;
const input = { kind: "pairing", link } as const;
const probeOrigin = "https://tasks.example.com";

/** Every method is a spy that answers with the same value. */
function fakeBridge(answer: () => Promise<never>) {
	return {
		load: vi.fn(answer),
		submit: vi.fn(answer),
		recheck: vi.fn(answer),
		acknowledgeLimited: vi.fn(answer),
		signOut: vi.fn(answer),
		probe: vi.fn(answer),
	} satisfies Bridge;
}

describe("desktop connect adapter", () => {
	it("REQ-007 AC-28 findDesktopBridge returns the connect object only when all six calls are functions", () => {
		const bridge = fakeBridge(() => new Promise<never>(() => {}));
		const { probe: _probe, ...five } = bridge;
		const hosts = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: { connect: null } },
			{ wawDesktop: 1 },
			{ wawDesktop: { connect: five } },
			{ wawDesktop: { connect: { ...bridge, signOut: "signOut" } } },
		];

		for (const host of hosts) expect(findDesktopBridge(host)).toBeNull();
		expect(findDesktopBridge({ wawDesktop: { connect: bridge } })).toBe(bridge);
	});

	it.each<[(typeof names)[number], unknown[]]>([
		["load", []],
		["submit", [input]],
		["recheck", []],
		["acknowledgeLimited", []],
		["signOut", []],
		["probe", [probeOrigin]],
	])(
		"REQ-007 AC-28 bridge replies pass through unchanged: %s",
		async (name, args) => {
			const sentinel = { ok: true, value: null } as never;
			const bridge = fakeBridge(async () => sentinel);
			const adapter = createDesktopConnectAdapter(bridge);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			expect(await call(...args)).toBe(sentinel);
			expect(bridge[name].mock.calls).toEqual([args]);
		},
	);

	it.each([
		"load",
		"submit",
		"recheck",
		"acknowledgeLimited",
		"signOut",
	] as const)(
		"REQ-007 AC-28 a refused call resolves to a failure without the error text: %s",
		async (name) => {
			const adapter = createDesktopConnectAdapter(
				fakeBridge(async () => {
					throw new Error(
						"Error invoking remote method 'waw:connect:load': Error: refused",
					);
				}),
			);

			const result = await (name === "submit"
				? adapter.submit(input)
				: adapter[name]());

			expect(result).toEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain("refused");
			expect(JSON.stringify(result)).not.toContain("Error");
		},
	);

	it("REQ-007 AC-28 a refused probe resolves to refused", async () => {
		const adapter = createDesktopConnectAdapter(
			fakeBridge(async () => {
				throw new Error(
					"Error invoking remote method 'waw:connect:probe': Error: refused",
				);
			}),
		);

		const result = await adapter.probe(probeOrigin);

		expect(result).toEqual({ ok: false, error: "refused" });
		expect(JSON.stringify(result)).not.toContain("Error invoking");
	});
});
