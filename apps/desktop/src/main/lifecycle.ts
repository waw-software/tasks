/** How long a quit may wait for an unsaved credential to be revoked. */
export const QUIT_REVOKE_TIMEOUT_MS = 3000;

export type QuitEvent = { preventDefault(): void };

export type Shutdown = {
	onBeforeQuit(event: QuitEvent): void;
	isShuttingDown(): boolean;
};

/** Holds the quit back until the credential is discarded, then quits again. */
export function createShutdown(opts: {
	discard(timeoutMs: number): Promise<void>;
	quit(): void;
	timeoutMs?: number;
}): Shutdown {
	let state: "running" | "discarding" | "done" = "running";

	return {
		onBeforeQuit: (event) => {
			if (state === "done") return;
			event.preventDefault();
			if (state === "discarding") return;
			state = "discarding";
			const finish = () => {
				// Set first: quit() asks to quit again, and that one must pass.
				state = "done";
				opts.quit();
			};
			// Called here, not in a later turn: discard sets its quit barrier before
			// this handler returns, so no pending step sends a request first.
			let discarding: Promise<void>;
			try {
				discarding = opts.discard(opts.timeoutMs ?? QUIT_REVOKE_TIMEOUT_MS);
			} catch (error) {
				discarding = Promise.reject(error);
			}
			// discard enforces the limit itself. A failed one must not block the quit.
			void discarding.then(finish, finish);
		},
		isShuttingDown: () => state !== "running",
	};
}

export type WindowLike = {
	isMinimized(): boolean;
	restore(): void;
	show(): void;
	focus(): void;
};

export type SingleInstanceApp = {
	requestSingleInstanceLock(): boolean;
	quit(): void;
	isReady(): boolean;
	on(event: "second-instance", listener: () => void): unknown;
};

/**
 * Keeps one instance per profile. Returns false when another one holds the
 * profile: this one is quitting and must set up nothing else.
 */
export function claimSingleInstance(
	app: SingleInstanceApp,
	windows: { current(): WindowLike | null; create(): void },
): boolean {
	if (!app.requestSingleInstanceLock()) {
		app.quit();
		return false;
	}
	app.on("second-instance", () => {
		// Before that no window can be made; startup opens the first one.
		if (!app.isReady()) return;
		const window = windows.current();
		if (window === null) {
			windows.create();
			return;
		}
		if (window.isMinimized()) window.restore();
		window.show();
		window.focus();
	});
	return true;
}
