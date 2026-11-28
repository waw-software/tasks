import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { type CaptureDeps, captureElectron } from "./capture-electron.ts";
import type { Route } from "./electron-guard.ts";
import type { Desktop } from "./electron-launch.ts";

const made: string[] = [];

afterEach(async () => {
	for (const path of made.splice(0)) {
		await rm(path, { recursive: true, force: true });
	}
});

const item = { id: "connect.electron", readyHeading: "Connect to your server" };

/** A repository with both builds as empty files, and no Electron. */
async function fixture() {
	const repoRoot = await mkdtemp(join(tmpdir(), "waw-capture-"));
	made.push(repoRoot);
	for (const file of [
		"apps/desktop/out/main/index.js",
		"apps/web/dist/index.html",
	]) {
		await mkdir(dirname(join(repoRoot, file)), { recursive: true });
		await writeFile(join(repoRoot, file), "");
	}
	const outDir = join(repoRoot, "out");
	await mkdir(outDir);
	return { repoRoot, outDir };
}

/** Fake boundaries that record what the capture did with them, in order. */
function fakeDeps(repoRoot: string) {
	const profile = join(repoRoot, "waw-e2e-desktop-fake");
	const events: string[] = [];
	const routes: (readonly Route[])[] = [];
	const launches: Parameters<CaptureDeps["launchDesktop"]>[0][] = [];
	const guard = {
		url: "http://127.0.0.1:4555",
		refused: () => [],
		close: async () => {
			events.push("guard.close");
		},
	};
	const win = {
		url: () => pathToFileURL(join(repoRoot, "apps/web/dist/index.html")).href,
		evaluate: async () => {
			events.push("hash");
		},
		getByRole: (_role: string, options: { name: string }) => ({
			waitFor: async () => {
				events.push(`heading ${options.name}`);
			},
		}),
		screenshot: async ({ path }: { path: string }) => {
			events.push("screenshot");
			await writeFile(path, "png");
		},
	};
	const desktop = {
		app: {},
		win,
		profile,
		close: async () => {
			events.push("desktop.close");
		},
	};
	const deps: CaptureDeps = {
		newProfile: async () => profile,
		startGuard: async (allowed) => {
			routes.push(allowed);
			return guard;
		},
		launchDesktop: async (opts) => {
			launches.push(opts);
			return desktop as unknown as Desktop;
		},
		removeProfile: async (dir) => {
			events.push(`removeProfile ${dir}`);
		},
	};
	return { deps, desktop, guard, profile, events, routes, launches };
}

describe("captureElectron", () => {
	it("E8 E10 the electron capture launches on a temporary profile behind a guard that allows nothing", async () => {
		const { repoRoot, outDir } = await fixture();
		const fake = fakeDeps(repoRoot);

		const path = await captureElectron(item, outDir, repoRoot, fake.deps);

		expect(fake.routes).toEqual([[]]);
		expect(fake.launches).toHaveLength(1);
		expect(fake.launches[0]).toEqual({
			repoRoot,
			profile: fake.profile,
			guard: fake.guard,
			mode: process.platform === "linux" ? "basic" : "secure",
		});
		expect(path).toBe(join(outDir, "connect.electron.actual.png"));
		expect(existsSync(path)).toBe(true);
		// No hash was asked for, and the profile goes after the app and the guard.
		expect(fake.events).toEqual([
			"heading Connect to your server",
			"screenshot",
			"desktop.close",
			"guard.close",
			`removeProfile ${fake.profile}`,
		]);
	});

	it("E10 goes to the screen's hash before it waits for the heading", async () => {
		const { repoRoot, outDir } = await fixture();
		const fake = fakeDeps(repoRoot);

		await captureElectron(
			{ id: "shell.electron", readyHeading: "WAW Tasks", hash: "#/gallery" },
			outDir,
			repoRoot,
			fake.deps,
		);

		expect(fake.events.slice(0, 3)).toEqual([
			"hash",
			"heading WAW Tasks",
			"screenshot",
		]);
	});

	it("E8 a failed launch still removes the profile and stops the guard", async () => {
		const { repoRoot, outDir } = await fixture();
		const fake = fakeDeps(repoRoot);
		const failure = new Error("launch: the Chromium sandbox is off");
		fake.deps.launchDesktop = () => Promise.reject(failure);

		await expect(
			captureElectron(item, outDir, repoRoot, fake.deps),
		).rejects.toBe(failure);

		expect(fake.events).toEqual([
			"guard.close",
			`removeProfile ${fake.profile}`,
		]);
	});

	it("E8 a rejected desktop.close() still stops the guard and removes the profile", async () => {
		const { repoRoot, outDir } = await fixture();
		const fake = fakeDeps(repoRoot);
		const refusal = "launch: guard refused 1 destination(s): example.com:443";
		fake.desktop.close = () => Promise.reject(new Error(refusal));

		await expect(
			captureElectron(item, outDir, repoRoot, fake.deps),
		).rejects.toThrow(refusal);

		expect(fake.events.slice(-2)).toEqual([
			"guard.close",
			`removeProfile ${fake.profile}`,
		]);
	});
});
