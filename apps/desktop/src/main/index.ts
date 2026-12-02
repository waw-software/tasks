import { join } from "node:path";
import { electronApp, optimizer } from "@electron-toolkit/utils";
import {
	app,
	BrowserWindow,
	globalShortcut,
	ipcMain,
	net,
	type Session,
	safeStorage,
	session,
	shell,
} from "electron";
import { QUICK_ADD_CHANNELS } from "../preload/channels";
import { createDesktopConnection } from "./connection";
import { createCredentialStore, secureBox } from "./credential-store";
import { type IpcEventLike, isTrustedSender } from "./ipc";
import { claimSingleInstance, type WindowLike } from "./lifecycle";
import {
	createQuickAddOpener,
	QUICK_ADD_TEST_EVENT,
	registerQuickAddReady,
	registerQuickAddShortcut,
} from "./quick-add-shortcut";
import { keepSpellcheckLocal } from "./spellcheck";
import { createTransport } from "./transport";
import {
	appUrlOf,
	externalLinkTarget,
	resolveWebTarget,
	type WebTarget,
} from "./web-target";
import { guardNavigation } from "./window-guard";
import { wireConnection } from "./wiring";

let mainWindow: BrowserWindow | null = null;
/** Does nothing until startup has what a window needs; startup opens the first. */
let openWindow: () => void = () => {};

const deniedSessions = new WeakSet<Session>();

/** The web client needs no permission, so every request and check is denied. */
function denyPermissions(session: Session): void {
	if (deniedSessions.has(session)) return;
	deniedSessions.add(session);
	session.setPermissionRequestHandler((_webContents, _permission, callback) =>
		callback(false),
	);
	session.setPermissionCheckHandler(() => false);
}

function createWindow(
	target: WebTarget,
	appUrl: string,
	onRendererGone: () => void,
): void {
	const window = new BrowserWindow({
		width: 1440,
		height: 900,
		title: "WAW Tasks",
		show: false,
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(__dirname, "../preload/index.js"),
			contextIsolation: true,
			nodeIntegration: false,
			nodeIntegrationInSubFrames: false,
			sandbox: true,
			webviewTag: false,
		},
	});
	mainWindow = window;

	window.on("closed", () => {
		mainWindow = null;
		onRendererGone();
	});

	window.on("ready-to-show", () => {
		window.show();
	});

	const { webContents } = window;
	guardNavigation(webContents, appUrl);

	// A new page, or a dead renderer, must say ready again before a request is sent.
	webContents.on("did-start-navigation", (details) => {
		if (details.isMainFrame && !details.isSameDocument) onRendererGone();
	});
	webContents.on("render-process-gone", () => onRendererGone());

	webContents.setWindowOpenHandler((details) => {
		const link = externalLinkTarget(details.url);
		if (link !== null) {
			shell.openExternal(link).catch(() => {
				console.warn("desktop: could not open a link in the browser");
			});
		}
		return { action: "deny" };
	});

	denyPermissions(webContents.session);

	if (target.kind === "url") {
		window.loadURL(target.url);
	} else {
		window.loadFile(target.path);
	}
}

/** The open window, as a second launch brings it back. */
function currentWindow(): WindowLike | null {
	const window = mainWindow;
	if (window === null) return null;
	return {
		isMinimized: () => window.isMinimized(),
		restore: () => window.restore(),
		show: () => window.show(),
		focus: () => {
			window.focus();
			// The user asked for the app by launching it again.
			if (process.platform === "darwin") app.focus({ steal: true });
		},
	};
}

/** Brings the open window to the front, as a quick-add request does. */
function showMainWindow(): void {
	const window = mainWindow;
	if (window === null) return;
	if (window.isMinimized()) window.restore();
	window.show();
	window.focus();
	if (process.platform === "darwin") app.focus({ steal: true });
}

function start(): void {
	app.whenReady().then(() => {
		keepSpellcheckLocal(
			session.defaultSession,
			process.platform,
			join(app.getPath("userData"), "dictionaries"),
		);
		electronApp.setAppUserModelId("software.waw.tasks");

		app.on("browser-window-created", (_, window) => {
			optimizer.watchWindowShortcuts(window);
		});

		const connection = createDesktopConnection({
			store: createCredentialStore({
				dir: app.getPath("userData"),
				box: secureBox(safeStorage, process.platform),
			}),
			transport: createTransport((url, init) => net.fetch(url, init)),
			onStoreProblem: () => {
				console.warn("desktop: could not remove the saved connection");
			},
		});
		const target = resolveWebTarget({
			isDev: import.meta.env.DEV,
			devUrl: process.env.WAW_WEB_URL,
			appPath: app.getAppPath(),
		});
		const appUrl = appUrlOf(target);

		const trusted = (event: IpcEventLike) =>
			isTrustedSender(event, {
				mainFrame: () => mainWindow?.webContents.mainFrame ?? null,
				appUrl,
			});

		const shutdown = wireConnection({
			ipc: ipcMain,
			connection,
			isTrustedSender: trusted,
			quit: () => app.quit(),
		});
		app.on("before-quit", shutdown.onBeforeQuit);

		const opener = createQuickAddOpener({
			hasWindow: () => mainWindow !== null,
			showWindow: showMainWindow,
			openWindow: () => openWindow(),
			send: () => mainWindow?.webContents.send(QUICK_ADD_CHANNELS.open),
		});
		// Like the other calls, refused from the first quit request on.
		registerQuickAddReady(
			ipcMain,
			(event) => !shutdown.isShuttingDown() && trusted(event),
			() => opener.rendererReady(),
		);
		// The end-to-end test emits this in place of a real key press; the page cannot reach it.
		(app as NodeJS.EventEmitter).on(QUICK_ADD_TEST_EVENT, () =>
			opener.trigger(),
		);

		openWindow = () =>
			createWindow(target, appUrl, () => opener.rendererGone());
		openWindow();

		const unregister = registerQuickAddShortcut({
			globalShortcut,
			onTrigger: () => opener.trigger(),
			warn: (line) => console.warn(line),
		});
		app.on("will-quit", unregister);

		app.on("activate", () => {
			if (BrowserWindow.getAllWindows().length === 0) openWindow();
		});
	});

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") {
			app.quit();
		}
	});
}

// Claimed before anything is set up: a second instance on this profile only quits.
const isFirstInstance = claimSingleInstance(app, {
	current: currentWindow,
	create: () => openWindow(),
});
if (isFirstInstance) start();
