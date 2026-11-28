import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guard } from "./electron-guard.ts";
import {
	checkProfile,
	expectedBackend,
	launchArgs,
	launchDesktop,
	newProfile,
	resolveExecutable,
	storeSwitches,
} from "./electron-launch.ts";

// Playwright's Electron launcher is the boundary: no Electron is started.
const launch = vi.hoisted(() => vi.fn());
vi.mock("playwright", () => ({ _electron: { launch } }));

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const BAD_PROFILE =
	"launch: the profile must be a waw-e2e-desktop- directory inside the temporary directory";
const MISSING_BINARY =
	"Electron binary missing: run pnpm --filter @waw/desktop exec install-electron";
// A made-up value in the shape of a real credential.
const TOKEN = `waw_dev_${"A".repeat(43)}`;

const made: string[] = [];
const platform = Object.getOwnPropertyDescriptor(
	process,
	"platform",
) as PropertyDescriptor;

function usePlatform(value: NodeJS.Platform): void {
	Object.defineProperty(process, "platform", { ...platform, value });
}

async function tempDir(prefix: string, parent = tmpdir()): Promise<string> {
	const dir = await mkdtemp(join(parent, prefix));
	made.push(dir);
	return dir;
}

beforeEach(() => {
	launch.mockReset();
});

afterEach(async () => {
	Object.defineProperty(process, "platform", platform);
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	for (const path of made.splice(0)) {
		await rm(path, { recursive: true, force: true });
	}
});

describe("storeSwitches", () => {
	it.each([
		["darwin", "secure", ["--use-mock-keychain"]],
		["linux", "secure", ["--password-store=gnome-libsecret"]],
		["linux", "basic", ["--password-store=basic"]],
	] as const)("E8 selects the %s %s store", (os, mode, switches) => {
		expect(storeSwitches(os, mode)).toEqual(switches);
	});

	it.each([
		["darwin", "basic"],
		["win32", "secure"],
		["win32", "basic"],
	] as const)("E8 refuses %s/%s", (os, mode) => {
		expect(() => storeSwitches(os, mode)).toThrow(
			new Error(`unsupported store ${os}/${mode}`),
		);
	});
});

describe("expectedBackend", () => {
	it.each([
		["linux", "secure", "gnome_libsecret"],
		["linux", "basic", "basic_text"],
		["darwin", "secure", null],
	] as const)("E8 expects for %s %s: %s", (os, mode, backend) => {
		expect(expectedBackend(os, mode)).toBe(backend);
	});
});

// Chromium's own requests, such as the component updater's, would reach the
// guard and fail the run.
const NO_BACKGROUND_NETWORK = [
	"--disable-background-networking",
	"--disable-component-update",
	"--disable-domain-reliability",
	"--no-pings",
	"--disable-sync",
	"--metrics-recording-only",
];

describe("launchArgs", () => {
	const o = {
		desktopDir: "/repo/apps/desktop",
		profile: "/tmp/waw-e2e-desktop-x",
		guardUrl: "http://127.0.0.1:4000",
	};

	it("E8 proxies everything, loopback included, with the mock keychain on darwin", () => {
		expect(launchArgs({ ...o, platform: "darwin", mode: "secure" })).toEqual([
			"/repo/apps/desktop",
			"--user-data-dir=/tmp/waw-e2e-desktop-x",
			"--proxy-server=http://127.0.0.1:4000",
			"--proxy-bypass-list=<-loopback>",
			"--use-mock-keychain",
			...NO_BACKGROUND_NETWORK,
		]);
	});

	it.each([
		["linux", "secure"],
		["linux", "basic"],
		["darwin", "secure"],
	] as const)(
		"E8 switches Chromium's background networking off on %s %s",
		(platform, mode) => {
			expect(launchArgs({ ...o, platform, mode })).toEqual(
				expect.arrayContaining(NO_BACKGROUND_NETWORK),
			);
		},
	);

	it("E8 names the password store on linux", () => {
		expect(launchArgs({ ...o, platform: "linux", mode: "basic" })).toEqual([
			"/repo/apps/desktop",
			"--user-data-dir=/tmp/waw-e2e-desktop-x",
			"--proxy-server=http://127.0.0.1:4000",
			"--proxy-bypass-list=<-loopback>",
			"--password-store=basic",
			...NO_BACKGROUND_NETWORK,
		]);
	});
});

describe("checkProfile", () => {
	it("E8 passes a new profile and returns its canonical path", async () => {
		const profile = await tempDir("waw-e2e-desktop-");
		expect(await checkProfile(profile)).toBe(await realpath(profile));
	});

	it("E8 newProfile makes a canonical directory that passes", async () => {
		const profile = await newProfile();
		made.push(profile);
		expect(basename(profile)).toMatch(/^waw-e2e-desktop-.+/);
		expect(dirname(profile)).toBe(await realpath(tmpdir()));
		expect(await checkProfile(profile)).toBe(profile);
	});

	it("E8 refuses the temporary directory itself", async () => {
		await expect(checkProfile(tmpdir())).rejects.toThrow(
			new Error(BAD_PROFILE),
		);
	});

	it("E8 refuses a directory with another prefix", async () => {
		await expect(checkProfile(await tempDir("waw-x-"))).rejects.toThrow(
			new Error(BAD_PROFILE),
		);
	});

	it("E8 refuses a link that leads outside the temporary directory", async () => {
		await mkdir(join(REPO_ROOT, "out"), { recursive: true });
		const outside = await tempDir("waw-e2e-desktop-", join(REPO_ROOT, "out"));
		const link = join(await tempDir("waw-link-"), "waw-e2e-desktop-link");
		await symlink(outside, link);
		await expect(checkProfile(link)).rejects.toThrow(new Error(BAD_PROFILE));
	});

	it("E8 refuses a missing path", async () => {
		const missing = join(await tempDir("waw-x-"), "waw-e2e-desktop-missing");
		await expect(checkProfile(missing)).rejects.toThrow(new Error(BAD_PROFILE));
	});

	it("E8 refuses a file", async () => {
		const file = join(await tempDir("waw-x-"), "waw-e2e-desktop-file");
		await writeFile(file, "");
		await expect(checkProfile(file)).rejects.toThrow(new Error(BAD_PROFILE));
	});
});

/** A repository with both builds and an installed Electron, all empty files. */
async function fixtureRepo(): Promise<string> {
	const root = await realpath(await tempDir("waw-repo-"));
	const electron = "apps/desktop/node_modules/electron";
	const files: Record<string, string> = {
		"apps/desktop/package.json": "{}",
		"apps/desktop/out/main/index.js": "",
		"apps/web/dist/index.html": "",
		[`${electron}/package.json`]: '{"name":"electron"}',
		[`${electron}/path.txt`]: "electron-bin\n",
		[`${electron}/dist/electron-bin`]: "",
	};
	for (const [path, content] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), content);
	}
	return root;
}

describe("resolveExecutable", () => {
	it("E8 finds the executable that path.txt names", async () => {
		const desktopDir = join(await fixtureRepo(), "apps/desktop");
		expect(resolveExecutable(desktopDir)).toBe(
			join(desktopDir, "node_modules/electron/dist/electron-bin"),
		);
	});

	// A deleted package.json would not do: Node would go on to NODE_PATH, which
	// pnpm sets, and may find the repository's own installed Electron there.
	it("E8 says how to install Electron when the package does not resolve", async () => {
		const desktopDir = join(await fixtureRepo(), "apps/desktop");
		await writeFile(
			join(desktopDir, "node_modules/electron/package.json"),
			'{"name":"electron","exports":{}}',
		);
		expect(() => resolveExecutable(desktopDir)).toThrow(
			new Error(MISSING_BINARY),
		);
	});

	it.each(["path.txt", "dist/electron-bin"])(
		"E8 says how to install Electron when its %s is missing",
		async (file) => {
			const desktopDir = join(await fixtureRepo(), "apps/desktop");
			await rm(join(desktopDir, "node_modules/electron", file));
			expect(() => resolveExecutable(desktopDir)).toThrow(
				new Error(MISSING_BINARY),
			);
		},
	);
});

const GUARD_PORT = 4555;

function fakeGuard(refused: string[] = []): Guard {
	return {
		url: `http://127.0.0.1:${GUARD_PORT}`,
		refused: () => [...refused],
		close: async () => {},
	};
}

type VerifyProc = (
	request: { hostname: string; certificate: { fingerprint: string } },
	callback: (result: number) => void,
) => void;

/**
 * An isolated app as Playwright shows it. `evaluate` runs the function against
 * a fake of Electron's main-process modules, and `state` is what a test changes.
 */
async function isolatedApp() {
	const repoRoot = await fixtureRepo();
	const profile = await newProfile();
	made.push(profile);
	const index = pathToFileURL(join(repoRoot, "apps/web/dist/index.html")).href;
	const state = {
		userData: profile,
		switches: [] as string[],
		proxy: (_url: string) => `PROXY 127.0.0.1:${GUARD_PORT}`,
		backend: "gnome_libsecret",
		encryption: true,
		windowUrl: index,
		verify: null as VerifyProc | null,
		events: [] as string[],
		spellcheck: [] as string[],
	};
	const main = {
		app: {
			whenReady: async () => {
				state.spellcheck.push("ready");
			},
			getPath: (name: string) => (name === "userData" ? state.userData : ""),
			commandLine: {
				hasSwitch: (name: string) => state.switches.includes(name),
			},
		},
		session: {
			defaultSession: {
				resolveProxy: async (url: string) => state.proxy(url),
				setSpellCheckerEnabled: (enable: boolean) => {
					state.spellcheck.push(`enabled ${enable}`);
				},
				setSpellCheckerLanguages: (languages: string[]) => {
					state.spellcheck.push(`languages ${JSON.stringify(languages)}`);
				},
				setCertificateVerifyProc: (proc: VerifyProc) => {
					state.events.push("pin");
					state.verify = proc;
				},
			},
		},
		safeStorage: {
			getSelectedStorageBackend: () => state.backend,
			isEncryptionAvailable: () => state.encryption,
		},
	};
	const win = {
		url: () => state.windowUrl,
		reload: async () => {
			state.events.push("reload");
		},
	};
	const app = {
		firstWindow: vi.fn(async () => win),
		evaluate: async (
			fn: (electron: typeof main, arg: unknown) => unknown,
			arg?: unknown,
		) => fn(main, arg),
		close: vi.fn(async () => {
			state.events.push("close");
		}),
	};
	launch.mockResolvedValue(app);
	return { repoRoot, profile, state, app, win };
}

describe("launchDesktop", () => {
	beforeEach(() => {
		usePlatform("darwin");
		// As inside CI's private keyring session, whatever this machine has.
		vi.stubEnv("WAW_E2E_PRIVATE_KEYRING", "1");
		vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/tmp/private-bus");
	});

	it.each<[string, string | undefined, string | undefined]>([
		["without the marker", undefined, "unix:path=/tmp/desktop-bus"],
		["with another marker value", "true", "unix:path=/tmp/desktop-bus"],
		["without a D-Bus session", "1", undefined],
		["with an empty D-Bus address", "1", ""],
	])("E8 on linux secure mode spawns nothing %s", async (_, marker, bus) => {
		usePlatform("linux");
		vi.stubEnv("WAW_E2E_PRIVATE_KEYRING", marker);
		vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", bus);
		const { repoRoot, profile } = await isolatedApp();
		await expect(
			launchDesktop({
				repoRoot,
				profile,
				guard: fakeGuard(),
				mode: "secure",
			}),
		).rejects.toThrow(
			new Error(
				'launch: a secure launch on Linux needs the private keyring session of the "electron e2e" step in .github/workflows/e2e.yml',
			),
		);
		expect(launch).not.toHaveBeenCalled();
	});

	it("E8 on linux secure mode launches inside the private keyring session", async () => {
		usePlatform("linux");
		const { repoRoot, profile } = await isolatedApp();
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(launch).toHaveBeenCalledTimes(1);
	});

	it.each<[NodeJS.Platform, "secure" | "basic"]>([
		["darwin", "secure"],
		["linux", "basic"],
	])("E8 %s %s mode needs no private keyring session", async (os, mode) => {
		usePlatform(os);
		vi.stubEnv("WAW_E2E_PRIVATE_KEYRING", undefined);
		vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", undefined);
		const { repoRoot, profile, state } = await isolatedApp();
		state.backend = "basic_text";
		await launchDesktop({ repoRoot, profile, guard: fakeGuard(), mode });
		expect(launch).toHaveBeenCalledTimes(1);
	});

	it("E8 launches sandboxed on the profile, behind the guard", async () => {
		const { repoRoot, profile, state, app, win } = await isolatedApp();
		const desktop = await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		const desktopDir = join(repoRoot, "apps/desktop");
		expect(launch.mock.calls).toEqual([
			[
				{
					executablePath: join(
						desktopDir,
						"node_modules/electron/dist/electron-bin",
					),
					cwd: desktopDir,
					chromiumSandbox: true,
					args: [
						desktopDir,
						`--user-data-dir=${profile}`,
						`--proxy-server=http://127.0.0.1:${GUARD_PORT}`,
						"--proxy-bypass-list=<-loopback>",
						"--use-mock-keychain",
						...NO_BACKGROUND_NETWORK,
					],
				},
			],
		]);
		expect(desktop.app).toBe(app);
		expect(desktop.win).toBe(win);
		expect(desktop.profile).toBe(profile);
		// No pin was asked for, so none is set.
		expect(state.events).toEqual([]);
	});

	it.each([
		["apps/desktop/out/main/index.js", /^desktop build missing: /],
		["apps/web/dist/index.html", /^web build missing: /],
	])("E8 spawns nothing without %s", async (file, message) => {
		const { repoRoot, profile } = await isolatedApp();
		await rm(join(repoRoot, file));
		await expect(
			launchDesktop({
				repoRoot,
				profile,
				guard: fakeGuard(),
				mode: "secure",
			}),
		).rejects.toThrow(message);
		expect(launch).not.toHaveBeenCalled();
	});

	it("E8 spawns nothing on a profile outside the rule", async () => {
		const { repoRoot } = await isolatedApp();
		await expect(
			launchDesktop({
				repoRoot,
				profile: await tempDir("waw-x-"),
				guard: fakeGuard(),
				mode: "secure",
			}),
		).rejects.toThrow(new Error(BAD_PROFILE));
		expect(launch).not.toHaveBeenCalled();
	});

	type State = Awaited<ReturnType<typeof isolatedApp>>["state"];

	it.each<[string, (state: State) => void, RegExp]>([
		[
			"another userData",
			(s) => {
				s.userData = "/home/someone/.config/WAW Tasks";
			},
			/^launch: userData is \/home\/someone\/\.config\/WAW Tasks, expected /,
		],
		[
			"no Chromium sandbox",
			(s) => {
				s.switches = ["no-sandbox"];
			},
			/^launch: the Chromium sandbox is off/,
		],
		[
			"a direct route to the internet",
			(s) => {
				s.proxy = (url) =>
					url.includes("example.com")
						? "DIRECT"
						: `PROXY 127.0.0.1:${GUARD_PORT}`;
			},
			/^launch: https:\/\/example\.com\/ resolves to DIRECT, expected PROXY 127\.0\.0\.1:4555$/,
		],
		[
			"a direct route to loopback",
			(s) => {
				s.proxy = (url) =>
					url.includes("127.0.0.1:1/")
						? "DIRECT"
						: `PROXY 127.0.0.1:${GUARD_PORT}`;
			},
			/^launch: http:\/\/127\.0\.0\.1:1\/ resolves to DIRECT, /,
		],
		[
			"another page",
			(s) => {
				s.windowUrl = "about:blank";
				// The wait for the page ends at once.
				vi.spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(60_000);
			},
			/^launch: the window loaded about:blank, expected file:/,
		],
	])("E8 closes the app on %s", async (_, breakIt, message) => {
		const { repoRoot, profile, state, app } = await isolatedApp();
		breakIt(state);
		await expect(
			launchDesktop({
				repoRoot,
				profile,
				guard: fakeGuard(),
				mode: "secure",
				pinFingerprint: "sha256/pin",
			}),
		).rejects.toThrow(message);
		expect(app.close).toHaveBeenCalledTimes(1);
		// Nothing was pinned or reloaded.
		expect(state.events).toEqual(["close"]);
	});

	it.each<["secure" | "basic", string, boolean, RegExp]>([
		[
			"secure",
			"basic_text",
			true,
			/^launch: the storage backend is basic_text, expected gnome_libsecret$/,
		],
		[
			"basic",
			"gnome_libsecret",
			true,
			/^launch: the storage backend is gnome_libsecret, expected basic_text$/,
		],
		[
			"secure",
			"gnome_libsecret",
			false,
			/^launch: the secure store cannot encrypt$/,
		],
	])(
		"E8 on linux %s mode closes the app on backend %s, encryption %s",
		async (mode, backend, encryption, message) => {
			usePlatform("linux");
			const { repoRoot, profile, state, app } = await isolatedApp();
			state.backend = backend;
			state.encryption = encryption;
			await expect(
				launchDesktop({ repoRoot, profile, guard: fakeGuard(), mode }),
			).rejects.toThrow(message);
			expect(app.close).toHaveBeenCalledTimes(1);
		},
	);

	it("E8 accepts basic_text without encryption in basic mode on linux", async () => {
		usePlatform("linux");
		const { repoRoot, profile, state, app } = await isolatedApp();
		state.backend = "basic_text";
		state.encryption = false;
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "basic",
		});
		expect(app.close).not.toHaveBeenCalled();
	});

	it("E8 on linux turns the spellchecker, and its dictionary download, off before it waits for the window", async () => {
		usePlatform("linux");
		const { repoRoot, profile, state, app, win } = await isolatedApp();
		app.firstWindow.mockImplementation(async () => {
			state.spellcheck.push("first window");
			return win;
		});
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(state.spellcheck).toEqual([
			"ready",
			"enabled false",
			"languages []",
			"first window",
		]);
	});

	it("E8 on darwin leaves the system's spellchecker alone", async () => {
		const { repoRoot, profile, state } = await isolatedApp();
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(state.spellcheck).toEqual([]);
	});

	it("E8 closes the app when the guard already refused a destination", async () => {
		const { repoRoot, profile, app } = await isolatedApp();
		await expect(
			launchDesktop({
				repoRoot,
				profile,
				guard: fakeGuard(["example.com:443", "<invalid>"]),
				mode: "secure",
			}),
		).rejects.toThrow(
			new Error(
				"launch: guard refused 2 destination(s): example.com:443, <invalid>",
			),
		);
		expect(app.close).toHaveBeenCalledTimes(1);
	});

	it("E9 redacts a launch failure and keeps it when closing fails too", async () => {
		const stderr: string[] = [];
		vi.spyOn(console, "error").mockImplementation((line) => {
			stderr.push(String(line));
		});
		const { repoRoot, profile, app } = await isolatedApp();
		app.firstWindow.mockRejectedValue(new Error(`no window: ${TOKEN}`));
		app.close.mockRejectedValue(new Error(`no exit: ${TOKEN}`));
		const message = await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		}).catch((error: Error) => error.message);
		expect(message).toBe("no window: <credential>");
		expect(stderr).toEqual(["cleanup: no exit: <credential>"]);
	});

	it("E9 redacts a failure of the spawn itself", async () => {
		const { repoRoot, profile } = await isolatedApp();
		launch.mockRejectedValue(new Error(`spawn failed: ${TOKEN}`));
		const message = await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		}).catch((error: Error) => error.message);
		expect(message).toBe("spawn failed: <credential>");
	});

	it("E8 turns spellchecking off in a fresh profile's preferences", async () => {
		const { repoRoot, profile } = await isolatedApp();
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(
			JSON.parse(await readFile(join(profile, "Preferences"), "utf8")),
		).toStrictEqual({
			browser: { enable_spellchecking: false },
			spellcheck: {
				dictionaries: [],
				dictionary: "",
				use_spelling_service: false,
			},
		});
	});

	it("E8 keeps the preferences a profile already has, as on a relaunch", async () => {
		const { repoRoot, profile } = await isolatedApp();
		const saved = '{"saved":"by the first run"}';
		await writeFile(join(profile, "Preferences"), saved);
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(await readFile(join(profile, "Preferences"), "utf8")).toBe(saved);
	});

	it("E8 has the preferences in place before Electron starts", async () => {
		const { repoRoot, profile, app } = await isolatedApp();
		let atSpawn: boolean | undefined;
		launch.mockImplementation(async () => {
			atSpawn = existsSync(join(profile, "Preferences"));
			return app;
		});
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		expect(atSpawn).toBe(true);
	});

	it("E8 pins one certificate for localhost, then reloads", async () => {
		const { repoRoot, profile, state } = await isolatedApp();
		await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
			pinFingerprint: "sha256/pin",
		});
		expect(state.events).toEqual(["pin", "reload"]);
		const verdict = (hostname: string, fingerprint: string) => {
			let result: number | undefined;
			state.verify?.({ hostname, certificate: { fingerprint } }, (value) => {
				result = value;
			});
			return result;
		};
		expect(verdict("localhost", "sha256/pin")).toBe(0);
		expect(verdict("localhost", "sha256/other")).toBe(-2);
		expect(verdict("example.com", "sha256/pin")).toBe(-2);
	});

	it("E8 close() closes the app and then fails on a refused destination", async () => {
		const { repoRoot, profile, state } = await isolatedApp();
		const refused: string[] = [];
		let guardClosed = false;
		const desktop = await launchDesktop({
			repoRoot,
			profile,
			guard: {
				...fakeGuard(),
				refused: () => [...refused],
				close: async () => {
					guardClosed = true;
				},
			},
			mode: "secure",
		});
		refused.push("example.com:443");
		await expect(desktop.close()).rejects.toThrow(
			new Error("launch: guard refused 1 destination(s): example.com:443"),
		);
		expect(state.events).toEqual(["close"]);
		// The guard and the profile are the caller's to remove.
		expect(guardClosed).toBe(false);
		expect(await checkProfile(profile)).toBe(profile);
	});

	it("E8 close() passes when the guard refused nothing", async () => {
		const { repoRoot, profile, state } = await isolatedApp();
		const desktop = await launchDesktop({
			repoRoot,
			profile,
			guard: fakeGuard(),
			mode: "secure",
		});
		await expect(desktop.close()).resolves.toBeUndefined();
		expect(state.events).toEqual(["close"]);
	});
});
