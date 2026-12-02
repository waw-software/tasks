import { QUICK_ADD_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";

export const QUICK_ADD_ACCELERATOR = "CommandOrControl+Shift+A";

/** The app event the end-to-end test emits in place of a real key press. */
export const QUICK_ADD_TEST_EVENT = "waw-quick-add";

export type QuickAddOpener = {
	trigger(): void;
	rendererReady(): void;
	rendererGone(): void;
};

/**
 * Shows or opens the window, and sends the open request once, only after the
 * renderer said it is ready; a request made before that waits.
 */
export function createQuickAddOpener(deps: {
	hasWindow(): boolean;
	showWindow(): void;
	openWindow(): void;
	send(): void;
}): QuickAddOpener {
	let ready = false;
	let pending = false;

	function flush(): void {
		if (ready && pending) {
			pending = false;
			deps.send();
		}
	}

	return {
		trigger() {
			if (deps.hasWindow()) deps.showWindow();
			else deps.openWindow();
			pending = true;
			flush();
		},
		rendererReady() {
			ready = true;
			flush();
		},
		rendererGone() {
			ready = false;
		},
	};
}

/** Registers the global shortcut; returns what removes it. A taken shortcut only warns. */
export function registerQuickAddShortcut(deps: {
	globalShortcut: {
		register(accelerator: string, callback: () => void): boolean;
		unregister(accelerator: string): void;
	};
	onTrigger(): void;
	warn(line: string): void;
}): () => void {
	const registered = deps.globalShortcut.register(QUICK_ADD_ACCELERATOR, () =>
		deps.onTrigger(),
	);
	if (!registered) {
		deps.warn(
			`desktop: the shortcut ${QUICK_ADD_ACCELERATOR} is taken by another app; quick add works from the Add task button`,
		);
		return () => {};
	}
	return () => deps.globalShortcut.unregister(QUICK_ADD_ACCELERATOR);
}

/** The page's ready call: from the trusted frame only, and without arguments. */
export function registerQuickAddReady(
	ipc: IpcMainLike,
	isTrusted: (event: IpcEventLike) => boolean,
	onReady: () => void,
): void {
	ipc.handle(QUICK_ADD_CHANNELS.ready, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 0) throw new Error("refused");
		onReady();
		return undefined;
	});
}
