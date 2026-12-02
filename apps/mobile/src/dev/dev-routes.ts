// The dev links of the app, and the one door to the dev module: a release build
// loads nothing under src/dev.
import type { FlowControl, ScreenName } from "../connect/ConnectFlow";
import type { QuickAddActions } from "../quick-add/useQuickAdd";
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
	| "today-refresh"
	| "quick-add-open"
	| "quick-add-type-sample"
	| "quick-add-tomorrow"
	| "quick-add-p2"
	| "quick-add-submit";

export const QUICK_ADD_SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";
export const TYPE_STEP_MS = 120;

let typing: ReturnType<typeof setTimeout> | null = null;

/** Types the sample into quick add one character at a time, like a person. */
function typeSample(actions: QuickAddActions | undefined): void {
	if (typing !== null) clearTimeout(typing);
	typing = null;
	if (!actions) return;
	const step = (length: number): void => {
		actions.setText(QUICK_ADD_SAMPLE.slice(0, length));
		if (length >= QUICK_ADD_SAMPLE.length) {
			typing = null;
			return;
		}
		typing = setTimeout(() => step(length + 1), TYPE_STEP_MS);
	};
	step(1);
}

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
	"quick-add-open": {
		on: ["shell"],
		act: (control) => control.quickAdd?.open(),
	},
	"quick-add-type-sample": {
		on: ["shell"],
		act: (control) => typeSample(control.quickAdd),
	},
	"quick-add-tomorrow": {
		on: ["shell"],
		act: (control) => control.quickAdd?.chooseDate("tomorrow"),
	},
	"quick-add-p2": {
		on: ["shell"],
		act: (control) => control.quickAdd?.choosePriority(2),
	},
	"quick-add-submit": {
		on: ["shell"],
		act: (control) => control.quickAdd?.submit(),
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
