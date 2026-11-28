import { join } from "node:path";
import { electronApp, optimizer } from "@electron-toolkit/utils";
import {
	app,
	BrowserWindow,
	ipcMain,
	net,
	type Session,
	safeStorage,
	shell,
} from "electron";
import { createDesktopConnection } from "./connection";
import { createCredentialStore, secureBox } from "./credential-store";
import { isTrustedSender } from "./ipc";
import { claimSingleInstance, type WindowLike } from "./lifecycle";
import { createTransport } from "./transport";
import {
	appUrlOf,
	externalLinkTarget,
	isAppUrl,
	resolveWebTarget,
	type WebTarget,
} from "./web-target";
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

function createWindow(target: WebTarget, appUrl: string): void {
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
	});

	window.on("ready-to-show", () => {
		window.show();
	});

	const { webContents } = window;
	const stayOnApp = (event: { url: string; preventDefault(): void }) => {
		if (!isAppUrl(event.url, appUrl)) event.preventDefault();
	};
	webContents.on("will-navigate", stayOnApp);
	webContents.on("will-frame-navigate", stayOnApp);
	webContents.on("will-redirect", stayOnApp);
	webContents.on("will-attach-webview", (event) => {
		event.preventDefault();
	});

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

function start(): void {
	app.whenReady().then(() => {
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

		const shutdown = wireConnection({
			ipc: ipcMain,
			connection,
			isTrustedSender: (event) =>
				isTrustedSender(event, {
					mainFrame: () => mainWindow?.webContents.mainFrame ?? null,
					appUrl,
				}),
			quit: () => app.quit(),
		});
		app.on("before-quit", shutdown.onBeforeQuit);

		openWindow = () => createWindow(target, appUrl);
		openWindow();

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
