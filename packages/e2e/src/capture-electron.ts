import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { withCleanup } from "./cleanup.ts";
import { type Guard, type Route, startGuard } from "./electron-guard.ts";
import { type Desktop, launchDesktop, newProfile } from "./electron-launch.ts";

export type ElectronCapture = {
	id: string;
	readyHeading: string;
	hash?: string;
};

export type CaptureDeps = {
	newProfile(): Promise<string>;
	startGuard(routes: readonly Route[]): Promise<Guard>;
	launchDesktop(opts: Parameters<typeof launchDesktop>[0]): Promise<Desktop>;
	removeProfile(dir: string): Promise<void>;
};

const HEADING_TIMEOUT_MS = 15_000;

const realDeps: CaptureDeps = {
	newProfile,
	startGuard,
	launchDesktop,
	removeProfile: (dir) => rm(dir, { recursive: true, force: true }),
};

export async function captureElectron(
	item: ElectronCapture,
	outDir: string,
	repoRoot: string,
	deps: CaptureDeps = realDeps,
): Promise<string> {
	const mainFile = join(repoRoot, "apps/desktop/out/main/index.js");
	if (!existsSync(mainFile)) {
		throw new Error(
			`desktop build missing: ${mainFile}; run pnpm --filter @waw/desktop build`,
		);
	}
	const webIndex = join(repoRoot, "apps/web/dist/index.html");
	if (!existsSync(webIndex)) {
		throw new Error(
			`web build missing: ${webIndex}; run pnpm --filter @waw/web build`,
		);
	}

	return withCleanup(async (defer) => {
		// A temporary profile, never the user's own, and no way to any server.
		const profile = await deps.newProfile();
		defer(() => deps.removeProfile(profile));
		const guard = await deps.startGuard([]);
		defer(() => guard.close());
		const desktop = await deps.launchDesktop({
			repoRoot,
			profile,
			guard,
			// A capture saves nothing, so Linux needs no keyring for it.
			mode: process.platform === "linux" ? "basic" : "secure",
		});
		defer(() => desktop.close());

		const { win } = desktop;
		if (item.hash !== undefined) {
			await win.evaluate((h) => {
				window.location.hash = h;
			}, item.hash);
		}
		await win
			.getByRole("heading", { level: 1, name: item.readyHeading, exact: true })
			.waitFor({ state: "visible", timeout: HEADING_TIMEOUT_MS });
		const path = join(outDir, `${item.id}.actual.png`);
		await win.screenshot({ path, animations: "disabled" });
		return path;
	});
}
