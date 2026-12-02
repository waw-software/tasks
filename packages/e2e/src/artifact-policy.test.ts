import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative } from "node:path";
import type { PlaywrightTestConfig } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let electron: PlaywrightTestConfig;
let web: PlaywrightTestConfig;

beforeAll(async () => {
	// The configs refuse to load without a database URL; none is used here.
	vi.stubEnv("DATABASE_URL", "postgres://policy@127.0.0.1:1/policy");
	electron = (await import("../playwright.electron.config.ts")).default;
	web = (await import("../playwright.config.ts")).default;
});

afterAll(() => {
	vi.unstubAllEnvs();
});

const OFF = "off";

describe("artifact policy of the pairing journeys", () => {
	it("REQ-007 the Electron config keeps trace, screenshot and video off, the list reporter only, a temp outputDir and preserveOutput never", () => {
		expect(electron.use?.trace).toBe(OFF);
		expect(electron.use?.screenshot).toBe(OFF);
		expect(electron.use?.video).toBe(OFF);
		expect(electron.reporter).toEqual([["list"]]);

		const outputDir = electron.outputDir;
		expect(typeof outputDir).toBe("string");
		const fromTemp = relative(tmpdir(), String(outputDir));
		expect(fromTemp.startsWith("..")).toBe(false);
		expect(isAbsolute(fromTemp)).toBe(false);

		expect(electron.preserveOutput).toBe("never");

		for (const project of electron.projects ?? []) {
			for (const key of ["trace", "screenshot", "video"] as const) {
				const value = project.use?.[key];
				expect(value === undefined || value === OFF).toBe(true);
			}
		}
	});

	it("REQ-007 every pair-phone-* spec is in the Electron config and none is in the web config", () => {
		const specs = readdirSync(new URL("../tests", import.meta.url))
			.filter((name) => /^pair-phone-.*\.spec\.ts$/.test(name))
			.sort();
		expect(specs).toEqual([
			"pair-phone-electron.spec.ts",
			"pair-phone-web.spec.ts",
		]);

		const electronMatch = electron.testMatch;
		const webMatch = web.testMatch;
		if (!Array.isArray(electronMatch) || !Array.isArray(webMatch)) {
			throw new Error("both testMatch lists must be arrays");
		}
		expect(electronMatch.every((entry) => typeof entry === "string")).toBe(
			true,
		);
		expect(webMatch.every((entry) => typeof entry === "string")).toBe(true);

		for (const spec of specs) {
			expect(electronMatch.includes(spec), `${spec} in Electron config`).toBe(
				true,
			);
			expect(webMatch.includes(spec), `${spec} in web config`).toBe(false);
		}
		for (const entry of webMatch) {
			expect(/[*?{]/.test(String(entry)), `glob in ${entry}`).toBe(false);
		}
	});
});
