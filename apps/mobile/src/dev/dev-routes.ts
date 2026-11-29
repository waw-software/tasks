// The dev links of the app, and the one door to the dev module: a release build
// loads nothing under src/dev.
import type { FlowControl, ScreenName } from "../connect/ConnectFlow";
import {
	localServer,
	NOT_PAIRING_QR,
	UNREACHABLE_PAIRING_QR,
} from "./dev-fixtures";

export { DevScreen, simulatedCamera } from "./DevScreens";
export {
	localServer,
	NOT_PAIRING_QR,
	UNREACHABLE_PAIRING_QR,
} from "./dev-fixtures";

export type DevScreenName =
	| "connect"
	| "scan-qr"
	| "scan-qr-denied"
	| "update-server";
export type DevAction =
	| "connect-local"
	| "open-scan"
	| "sign-out"
	| "continue-limited"
	| "check-again"
	| "try-again"
	| "back"
	| "scan-not-pairing"
	| "scan-pairing-unreachable"
	| "today-complete-first"
	| "today-show-completed"
	| "today-reopen-first"
	| "today-refresh";

const SCREENS: readonly DevScreenName[] = [
	"connect",
	"scan-qr",
	"scan-qr-denied",
	"update-server",
];

/** The screens each action fits, and what it does there. */
const ACTIONS: Record<
	DevAction,
	{ on: readonly ScreenName[]; act(control: FlowControl): void }
> = {
	"connect-local": {
		on: ["connect"],
		act: (control) => {
			const server = localServer();
			if (server) control.submit({ kind: "manual", ...server });
		},
	},
	"open-scan": { on: ["connect"], act: (control) => control.openScan() },
	"sign-out": { on: ["shell"], act: (control) => control.signOut() },
	"continue-limited": {
		on: ["update"],
		act: (control) => control.continueLimited(),
	},
	"check-again": {
		on: ["update", "shell"],
		act: (control) => control.checkAgain(),
	},
	"try-again": {
		on: ["keychain", "retry"],
		act: (control) => control.tryAgain(),
	},
	back: { on: ["scan"], act: (control) => control.back() },
	"scan-not-pairing": {
		on: ["scan"],
		act: (control) => control.scan(NOT_PAIRING_QR),
	},
	"scan-pairing-unreachable": {
		on: ["scan"],
		act: (control) => control.scan(UNREACHABLE_PAIRING_QR),
	},
	"today-complete-first": {
		on: ["shell"],
		act: (control) => control.today?.completeFirst(),
	},
	"today-show-completed": {
		on: ["shell"],
		act: (control) => control.today?.showCompleted(),
	},
	"today-reopen-first": {
		on: ["shell"],
		act: (control) => control.today?.reopenFirstCompleted(),
	},
	"today-refresh": {
		on: ["shell"],
		act: (control) => control.today?.refresh(),
	},
};

// The only scheme an action is taken from: Expo's own, never a web link.
const ACTION_SCHEME = "exp:";
// The only origin an action is taken from: Metro on this machine's loopback.
const ACTION_HOST = "127.0.0.1:8081";

function parse(url: string): URL | null {
	try {
		return new URL(url);
	} catch {
		return null;
	}
}

export function devRoute(
	url: string | null,
):
	| { kind: "screen"; screen: DevScreenName }
	| { kind: "action"; action: DevAction }
	| null {
	// The raw text: URL reports an empty query as none.
	if (url === null || url.includes("?")) return null;
	const link = parse(url);
	if (link === null) return null;

	const screen = SCREENS.find((name) =>
		link.pathname.endsWith(`/--/gallery/${name}`),
	);
	if (screen) return { kind: "screen", screen };

	if (
		link.protocol !== ACTION_SCHEME ||
		link.host !== ACTION_HOST ||
		!actionsEnabled()
	)
		return null;
	const action = (Object.keys(ACTIONS) as DevAction[]).find((name) =>
		link.pathname.endsWith(`/--/dev/do/${name}`),
	);
	return action ? { kind: "action", action } : null;
}

export function actionsEnabled(): boolean {
	return process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS === "1";
}

/** Does nothing without a flow, or on a screen the action does not fit. */
export function runDevAction(
	action: DevAction,
	control: FlowControl | null,
): void {
	if (control && ACTIONS[action].on.includes(control.screen)) {
		ACTIONS[action].act(control);
	}
}
