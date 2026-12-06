import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

if (!process.env.DATABASE_URL) {
	throw new Error(
		"DATABASE_URL must point to a disposable PostgreSQL database for the e2e tests",
	);
}

// The Electron journeys handle live tokens: no trace, screenshot, video, HTML report or
// artifact, and the output directory is a temporary one outside the upload path.
export default defineConfig({
	testDir: "tests",
	// journeys that handle live tokens or pairing links
	testMatch: [
		"connect-electron.spec.ts",
		"filters-electron.spec.ts",
		"pair-phone-electron.spec.ts",
		"pair-phone-web.spec.ts",
		"pairing-electron.spec.ts",
		"projects-electron.spec.ts",
		"quick-add-electron.spec.ts",
		"task-detail-electron.spec.ts",
		"today-electron.spec.ts",
		"upcoming-electron.spec.ts",
		"update-electron.spec.ts",
	],
	retries: 0,
	workers: 1,
	forbidOnly: true,
	outputDir: join(tmpdir(), "waw-e2e-electron"),
	preserveOutput: "never",
	reporter: [["list"]],
	use: { trace: "off", screenshot: "off", video: "off" },
});
