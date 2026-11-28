// Starts the built desktop app so that it can reach only what its guard proxy
// allows, on a temporary profile and never on the real keychain. Every check
// fails closed.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, realpath, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { withCleanup } from "./cleanup.ts";
import type { Guard } from "./electron-guard.ts";
import { redact } from "./redact.ts";

export type StoreMode = "secure" | "basic";
export type Desktop = {
	app: ElectronApplication;
	win: Page;
	profile: string;
	close(): Promise<void>;
};

const PROFILE_PREFIX = "waw-e2e-desktop-";
const BAD_PROFILE = `launch: the profile must be a ${PROFILE_PREFIX} directory inside the temporary directory`;
const MISSING_BINARY =
	"Electron binary missing: run pnpm --filter @waw/desktop exec install-electron";
// Loopback too: without <-loopback> Chromium would go there directly.
const PROXY_PROBES = ["https://example.com/", "http://127.0.0.1:1/"];
// Chromium's own requests, such as the component updater's on Linux, are no part
// of the app under test: the guard would refuse them and fail the run.
const NO_BACKGROUND_NETWORK = [
	"--disable-background-networking",
	"--disable-component-update",
	"--disable-domain-reliability",
	"--no-pings",
	"--disable-sync",
	"--metrics-recording-only",
];
// Off macOS, a dictionary download starts while Electron does, before any call
// to the app can stop it. Chromium reads these before that.
const NO_SPELLCHECK_PREFERENCES = {
	browser: { enable_spellchecking: false },
	spellcheck: {
		dictionaries: [],
		dictionary: "",
		use_spelling_service: false,
	},
};
const URL_TIMEOUT_MS = 15_000;
const POLL_MS = 100;

export function storeSwitches(
	platform: NodeJS.Platform,
	mode: StoreMode,
): string[] {
	if (platform === "darwin" && mode === "secure") {
		return ["--use-mock-keychain"];
	}
	if (platform === "linux") {
		return [
			`--password-store=${mode === "secure" ? "gnome-libsecret" : "basic"}`,
		];
	}
	throw new Error(`unsupported store ${platform}/${mode}`);
}

export function expectedBackend(
	platform: NodeJS.Platform,
	mode: StoreMode,
): string | null {
	if (platform !== "linux") return null;
	return mode === "secure" ? "gnome_libsecret" : "basic_text";
}

export async function newProfile(): Promise<string> {
	return realpath(await mkdtemp(join(tmpdir(), PROFILE_PREFIX)));
}

export async function checkProfile(profile: string): Promise<string> {
	const [path, temp] = await Promise.all([
		// A path that resolves to nothing is no profile either.
		realpath(profile).catch(() => null),
		realpath(tmpdir()),
	]);
	if (
		path === null ||
		!path.startsWith(`${temp}${sep}`) ||
		!basename(path).startsWith(PROFILE_PREFIX) ||
		!(await stat(path)).isDirectory()
	) {
		throw new Error(BAD_PROFILE);
	}
	return path;
}

export function resolveExecutable(desktopDir: string): string {
	let electronDir: string;
	try {
		const require = createRequire(join(desktopDir, "package.json"));
		electronDir = dirname(require.resolve("electron/package.json"));
	} catch {
		throw new Error(MISSING_BINARY);
	}
	const pathFile = join(electronDir, "path.txt");
	if (!existsSync(pathFile)) {
		throw new Error(MISSING_BINARY);
	}
	const executable = join(
		electronDir,
		"dist",
		readFileSync(pathFile, "utf8").trim(),
	);
	if (!existsSync(executable)) {
		throw new Error(MISSING_BINARY);
	}
	return executable;
}

export function launchArgs(o: {
	desktopDir: string;
	profile: string;
	guardUrl: string;
	platform: NodeJS.Platform;
	mode: StoreMode;
}): string[] {
	return [
		o.desktopDir,
		`--user-data-dir=${o.profile}`,
		`--proxy-server=${o.guardUrl}`,
		"--proxy-bypass-list=<-loopback>",
		...storeSwitches(o.platform, o.mode),
		...NO_BACKGROUND_NETWORK,
	];
}

/**
 * A secure launch on Linux writes to whatever keyring the D-Bus session offers.
 * CI sets the marker only inside the session it made for the run, so a direct
 * run on someone's desktop never reaches their keyring.
 */
function assertPrivateKeyring(): void {
	if (
		process.env.WAW_E2E_PRIVATE_KEYRING !== "1" ||
		!process.env.DBUS_SESSION_BUS_ADDRESS
	) {
		throw new Error(
			'launch: a secure launch on Linux needs the private keyring session of the "electron e2e" step in .github/workflows/e2e.yml',
		);
	}
}

/** A relaunch keeps what the app saved: only a new profile gets the file. */
async function seedPreferences(profile: string): Promise<void> {
	const file = join(profile, "Preferences");
	if (!existsSync(file)) {
		await writeFile(file, JSON.stringify(NO_SPELLCHECK_PREFERENCES));
	}
}

function redacted(error: unknown): Error {
	return new Error(
		redact(error instanceof Error ? error.message : String(error)),
	);
}

async function waitForUrl(win: Page, expected: string): Promise<void> {
	const deadline = Date.now() + URL_TIMEOUT_MS;
	while (win.url() !== expected && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
	if (win.url() !== expected) {
		throw new Error(
			`launch: the window loaded ${win.url()}, expected ${expected}`,
		);
	}
}

function assertNothingRefused(guard: Guard): void {
	const refused = guard.refused();
	if (refused.length > 0) {
		throw new Error(
			`launch: guard refused ${refused.length} destination(s): ${refused.join(", ")}`,
		);
	}
}

/**
 * Off macOS, Electron downloads spellchecker dictionaries from Chromium's
 * servers, which the guard refuses. macOS uses the system's spellchecker.
 */
async function disableSpellchecker(app: ElectronApplication): Promise<void> {
	await app.evaluate(async ({ app, session }) => {
		// There is no default session before the app is ready.
		await app.whenReady();
		session.defaultSession.setSpellCheckerEnabled(false);
		session.defaultSession.setSpellCheckerLanguages([]);
	});
}

/** The first window, once the app has proved to be cut off as asked. */
async function isolatedWindow(
	app: ElectronApplication,
	expected: {
		profile: string;
		guard: Guard;
		mode: StoreMode;
		url: string;
	},
): Promise<Page> {
	const win = await app.firstWindow();

	const userData = await app.evaluate(({ app }) => app.getPath("userData"));
	if (userData !== expected.profile) {
		throw new Error(
			`launch: userData is ${userData}, expected ${expected.profile}`,
		);
	}

	const unsandboxed = await app.evaluate(({ app }) =>
		app.commandLine.hasSwitch("no-sandbox"),
	);
	if (unsandboxed) {
		throw new Error("launch: the Chromium sandbox is off (--no-sandbox)");
	}

	const proxies = await app.evaluate(
		({ session }, urls) =>
			Promise.all(urls.map((url) => session.defaultSession.resolveProxy(url))),
		PROXY_PROBES,
	);
	const proxy = `PROXY ${new URL(expected.guard.url).host}`;
	for (const [index, url] of PROXY_PROBES.entries()) {
		if (proxies[index] !== proxy) {
			throw new Error(
				`launch: ${url} resolves to ${proxies[index]}, expected ${proxy}`,
			);
		}
	}

	// Only Linux has a choice of backends.
	const backend = expectedBackend(process.platform, expected.mode);
	if (backend !== null) {
		const selected = await app.evaluate(({ safeStorage }) =>
			safeStorage.getSelectedStorageBackend(),
		);
		if (selected !== backend) {
			throw new Error(
				`launch: the storage backend is ${selected}, expected ${backend}`,
			);
		}
		if (
			expected.mode === "secure" &&
			!(await app.evaluate(({ safeStorage }) =>
				safeStorage.isEncryptionAvailable(),
			))
		) {
			throw new Error("launch: the secure store cannot encrypt");
		}
	}

	await waitForUrl(win, expected.url);
	assertNothingRefused(expected.guard);
	return win;
}

/** Accepts this certificate for localhost and no other certificate. */
async function pinCertificate(
	app: ElectronApplication,
	pinned: string,
): Promise<void> {
	await app.evaluate(({ session }, fingerprint) => {
		session.defaultSession.setCertificateVerifyProc((request, callback) => {
			callback(
				request.hostname === "localhost" &&
					request.certificate.fingerprint === fingerprint
					? 0
					: -2,
			);
		});
	}, pinned);
}

/**
 * `close()` closes the app and fails if the guard refused anything. The guard
 * and the profile stay: whoever made them removes them.
 */
export async function launchDesktop(opts: {
	repoRoot: string;
	profile: string;
	guard: Guard;
	mode: StoreMode;
	pinFingerprint?: string;
}): Promise<Desktop> {
	const { guard, mode, pinFingerprint } = opts;
	if (process.platform === "linux" && mode === "secure") {
		assertPrivateKeyring();
	}
	const desktopDir = join(opts.repoRoot, "apps/desktop");
	const mainFile = join(desktopDir, "out/main/index.js");
	if (!existsSync(mainFile)) {
		throw new Error(
			`desktop build missing: ${mainFile}; run pnpm --filter @waw/desktop build`,
		);
	}
	const webIndex = join(opts.repoRoot, "apps/web/dist/index.html");
	if (!existsSync(webIndex)) {
		throw new Error(
			`web build missing: ${webIndex}; run pnpm --filter @waw/web build`,
		);
	}
	const profile = await checkProfile(opts.profile);
	const executablePath = resolveExecutable(desktopDir);
	const args = launchArgs({
		desktopDir,
		profile,
		guardUrl: guard.url,
		platform: process.platform,
		mode,
	});
	await seedPreferences(profile);

	const app = await _electron
		// Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
		.launch({ executablePath, cwd: desktopDir, chromiumSandbox: true, args })
		.catch((error: unknown) => {
			throw redacted(error);
		});
	try {
		// First of all: a download may start as soon as the session exists.
		if (process.platform === "linux") await disableSpellchecker(app);
		const url = pathToFileURL(webIndex).href;
		const win = await isolatedWindow(app, { profile, guard, mode, url });
		if (pinFingerprint !== undefined) {
			await pinCertificate(app, pinFingerprint);
			// A saved connection is checked as soon as the page loads, possibly
			// before the pin. The reload makes the app check it with the pin set.
			await win.reload();
			await waitForUrl(win, url);
		}
		return {
			app,
			win,
			profile,
			async close() {
				await app.close();
				assertNothingRefused(guard);
			},
		};
	} catch (error) {
		return withCleanup(async (defer) => {
			defer(() => app.close());
			throw redacted(error);
		});
	}
}
