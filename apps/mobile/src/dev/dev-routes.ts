// The dev links of the app, and the one door to the dev module: a release build
// loads nothing under src/dev.
import type { ChipKind } from "@waw/api-contract/today";
import type { FlowControl, ScreenName } from "../connect/ConnectFlow";
import type { QuickAddActions } from "../quick-add/useQuickAdd";
import {
	DEV_NEW_LABEL,
	DEV_PROJECT_TASK,
	DEV_QUICK_ADD_LABEL,
	DEV_SUBTASK_TITLE,
	DEV_UPCOMING_TASK,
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
type ExactDevAction =
	| "today-open"
	| "search-open"
	| "search-sheet-state"
	| "search-state"
	| "filter-edit-open"
	| "filter-edit-save"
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
	| "quick-add-submit"
	| "quick-add-set-label"
	| "quick-add-open-date"
	| "detail-open-first"
	| "detail-back"
	| "detail-subtask-add"
	| "detail-subtask-check-first"
	| "detail-set-p2"
	| "detail-label-new"
	| "detail-repeat-monthly"
	| "detail-complete"
	| "detail-delete-confirm"
	| "browse-open"
	| "inbox-open"
	| "inbox-move-first-home"
	| "project-open-home"
	| "project-open-work"
	| "section-add-bills"
	| "project-archive"
	| "project-unarchive"
	| "project-delete-confirm"
	| "label-edit-money-rename"
	| "label-delete-money"
	| "quick-add-project"
	| "upcoming-open"
	| "upcoming-next-week"
	| "upcoming-this-week"
	| UpcomingPressAction
	| "upcoming-complete-first"
	| "upcoming-add"
	| "today-plan-week";

/** The argument of a parameterised action is part of its name, decoded. */
export type DevAction =
	| ExactDevAction
	| `search-chip-tap-${ChipKind}`
	| `search-type-${string}`
	| `search-sheet-pick-${string}`
	| `search-save-as-${string}`
	| `filter-open-${string}`
	| `filter-edit-save-${string}`
	| `label-show-tasks-${string}`;

type UpcomingPressDay = 1 | 2 | 3 | 4 | 5 | 6 | 7;
type UpcomingPressAction = `upcoming-press-${UpcomingPressDay}`;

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

/** `done`; `no-target`: the screen fits and there is nothing to act on; `not-here`: the screen does not fit. */
export type DevActionResult = "done" | "no-target" | "not-here";

/** Runs `call` on the target when there is one; false when there is none. */
function on<T>(target: T | undefined, call: (target: T) => void): boolean {
	if (target === undefined) return false;
	call(target);
	return true;
}

type ActionEntry = {
	on: readonly ScreenName[];
	act(control: FlowControl): boolean;
};

/** Logs the line of a state action for the host harness; false when there is none. */
function printState(name: string, line: string | null | undefined): boolean {
	if (line === null || line === undefined) return false;
	console.info(`waw-dev ${name} ${line}`);
	return true;
}

const CHIP_KINDS: readonly ChipKind[] = ["project", "priority", "label", "due"];

type ParamEntry = {
	prefix: string;
	/** Whether the decoded argument fits; default: any. */
	accepts?(arg: string): boolean;
	on: readonly ScreenName[];
	act(control: FlowControl, arg: string): boolean;
};

/** Actions whose name ends in an argument: `search-type-rent`. */
const PARAM_ACTIONS: readonly ParamEntry[] = [
	{
		prefix: "search-type-",
		on: ["shell"],
		act: (c, a) => c.filters?.searchText(a) ?? false,
	},
	{
		prefix: "search-chip-tap-",
		accepts: (a) => (CHIP_KINDS as readonly string[]).includes(a),
		on: ["shell"],
		act: (c, a) => c.filters?.tapChip(a as ChipKind) ?? false,
	},
	{
		prefix: "search-sheet-pick-",
		on: ["shell"],
		act: (c, a) => c.filters?.pickOption(a) ?? false,
	},
	{
		prefix: "search-save-as-",
		on: ["shell"],
		act: (c, a) => c.filters?.saveAsFilter(a) ?? false,
	},
	{
		prefix: "filter-open-",
		on: ["shell"],
		act: (c, a) => c.filters?.openFilter(a) ?? false,
	},
	{
		prefix: "filter-edit-save-",
		on: ["shell"],
		act: (c, a) => c.filters?.editFilterSave(a) ?? false,
	},
	{
		prefix: "label-show-tasks-",
		on: ["shell"],
		act: (c, a) => c.filters?.showLabelTasks(a) ?? false,
	},
];

// A control character (C0, DEL, C1) in a name would reach a log line as text.
function hasControlCharacter(text: string): boolean {
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

const MAX_ARGUMENT = 120;

function paramEntry(action: string): { entry: ParamEntry; arg: string } | null {
	for (const entry of PARAM_ACTIONS) {
		if (!action.startsWith(entry.prefix)) continue;
		const arg = action.slice(entry.prefix.length);
		const length = [...arg].length;
		if (length < 1 || length > MAX_ARGUMENT || hasControlCharacter(arg))
			continue;
		if (entry.accepts && !entry.accepts(arg)) continue;
		return { entry, arg };
	}
	return null;
}

const PRESS_DAYS: readonly UpcomingPressDay[] = [1, 2, 3, 4, 5, 6, 7];

/** `upcoming-press-1` .. `upcoming-press-7`: press the nth day of the strip. */
const PRESS_ACTIONS = Object.fromEntries(
	PRESS_DAYS.map((n): [UpcomingPressAction, ActionEntry] => [
		`upcoming-press-${n}`,
		{ on: ["shell"], act: (control) => control.upcoming?.press(n) ?? false },
	]),
) as Record<UpcomingPressAction, ActionEntry>;

/** The screens each action fits, and what it does there: false is no target. */
const ACTIONS: Record<ExactDevAction, ActionEntry> = {
	...PRESS_ACTIONS,
	"today-open": {
		on: ["shell"],
		act: (control) => control.nav?.openToday() ?? false,
	},
	"search-open": {
		on: ["shell"],
		act: (control) => control.filters?.openSearch() ?? false,
	},
	"search-sheet-state": {
		on: ["shell"],
		act: (control) =>
			printState("search-sheet-state", control.filters?.sheetState()),
	},
	"search-state": {
		on: ["shell"],
		act: (control) =>
			printState("search-state", control.filters?.searchState()),
	},
	"filter-edit-open": {
		on: ["shell"],
		act: (control) => control.filters?.editFilterOpen() ?? false,
	},
	"filter-edit-save": {
		on: ["shell"],
		act: (control) => control.filters?.editFilterSave(null) ?? false,
	},
	"upcoming-open": {
		on: ["shell"],
		act: (control) => control.upcoming?.open() ?? false,
	},
	"upcoming-next-week": {
		on: ["shell"],
		act: (control) => control.upcoming?.nextWeek() ?? false,
	},
	"upcoming-this-week": {
		on: ["shell"],
		act: (control) => control.upcoming?.thisWeek() ?? false,
	},
	"upcoming-complete-first": {
		on: ["shell"],
		act: (control) => control.upcoming?.completeFirst() ?? false,
	},
	"upcoming-add": {
		on: ["shell"],
		act: (control) => control.upcoming?.add(DEV_UPCOMING_TASK) ?? false,
	},
	"today-plan-week": {
		on: ["shell"],
		act: (control) => control.upcoming?.planWeek() ?? false,
	},
	"connect-local": {
		on: ["connect"],
		act: (control) => {
			const server = localServer();
			if (!server) return false;
			control.submit({ kind: "manual", ...server });
			return true;
		},
	},
	"open-scan": {
		on: ["connect"],
		act: (control) => {
			control.openScan();
			return true;
		},
	},
	"sign-out": {
		on: ["shell"],
		act: (control) => {
			control.signOut();
			return true;
		},
	},
	"continue-limited": {
		on: ["update"],
		act: (control) => {
			control.continueLimited();
			return true;
		},
	},
	"check-again": {
		on: ["update", "shell"],
		act: (control) => {
			control.checkAgain();
			return true;
		},
	},
	"try-again": {
		on: ["keychain", "retry"],
		act: (control) => {
			control.tryAgain();
			return true;
		},
	},
	back: {
		on: ["scan"],
		act: (control) => {
			control.back();
			return true;
		},
	},
	"scan-not-pairing": {
		on: ["scan"],
		act: (control) => {
			control.scan(NOT_PAIRING_QR);
			return true;
		},
	},
	"scan-pairing-unreachable": {
		on: ["scan"],
		act: (control) => {
			control.scan(UNREACHABLE_PAIRING_QR);
			return true;
		},
	},
	"today-complete-first": {
		on: ["shell"],
		act: (control) => on(control.today, (t) => t.completeFirst()),
	},
	"today-show-completed": {
		on: ["shell"],
		act: (control) => on(control.today, (t) => t.showCompleted()),
	},
	"today-reopen-first": {
		on: ["shell"],
		act: (control) => on(control.today, (t) => t.reopenFirstCompleted()),
	},
	"today-refresh": {
		on: ["shell"],
		act: (control) => on(control.today, (t) => t.refresh()),
	},
	"quick-add-open": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.open()),
	},
	"quick-add-type-sample": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => typeSample(q)),
	},
	"quick-add-tomorrow": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.chooseDate("tomorrow")),
	},
	"quick-add-p2": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.choosePriority(2)),
	},
	"quick-add-submit": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.submit()),
	},
	"quick-add-set-label": {
		on: ["shell"],
		act: (control) =>
			on(control.quickAdd, (q) => q.addLabel(DEV_QUICK_ADD_LABEL)),
	},
	"quick-add-open-date": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.openDate()),
	},
	"detail-open-first": {
		on: ["shell"],
		act: (control) => control.today?.openFirst() ?? false,
	},
	"detail-back": {
		on: ["shell"],
		act: (control) => on(control.detail, (d) => d.back()),
	},
	"detail-subtask-add": {
		on: ["shell"],
		act: (control) =>
			on(control.detail, (d) => d.addSubtask(DEV_SUBTASK_TITLE)),
	},
	"detail-subtask-check-first": {
		on: ["shell"],
		act: (control) => control.detail?.checkFirstSubtask() ?? false,
	},
	"detail-set-p2": {
		on: ["shell"],
		act: (control) => on(control.detail, (d) => d.setPriority(2)),
	},
	"detail-label-new": {
		on: ["shell"],
		act: (control) => on(control.detail, (d) => d.addNewLabel(DEV_NEW_LABEL)),
	},
	"detail-repeat-monthly": {
		on: ["shell"],
		act: (control) => control.detail?.repeatMonthly() ?? false,
	},
	"detail-complete": {
		on: ["shell"],
		act: (control) => on(control.detail, (d) => d.complete()),
	},
	"detail-delete-confirm": {
		on: ["shell"],
		act: (control) => on(control.detail, (d) => d.deleteConfirmed()),
	},
	"browse-open": {
		on: ["shell"],
		act: (control) => on(control.nav, (n) => n.openBrowse()),
	},
	"inbox-open": {
		on: ["shell"],
		act: (control) => on(control.nav, (n) => n.openInbox()),
	},
	"inbox-move-first-home": {
		on: ["shell"],
		act: (control) => control.nav?.moveFirstInbox("Home", "Bills") ?? false,
	},
	"project-open-home": {
		on: ["shell"],
		act: (control) => control.nav?.openProject("Home") ?? false,
	},
	"project-open-work": {
		on: ["shell"],
		act: (control) => control.nav?.openProject("Work") ?? false,
	},
	"section-add-bills": {
		on: ["shell"],
		act: (control) => control.nav?.addSection("Bills") ?? false,
	},
	"project-archive": {
		on: ["shell"],
		act: (control) => control.nav?.archiveOpenProject() ?? false,
	},
	"project-unarchive": {
		on: ["shell"],
		act: (control) => control.nav?.unarchiveOpenProject() ?? false,
	},
	"project-delete-confirm": {
		on: ["shell"],
		act: (control) => control.nav?.deleteOpenProject() ?? false,
	},
	"label-edit-money-rename": {
		on: ["shell"],
		act: (control) => control.nav?.renameLabel("money", "Money") ?? false,
	},
	"label-delete-money": {
		on: ["shell"],
		act: (control) => control.nav?.deleteLabel("money") ?? false,
	},
	"quick-add-project": {
		on: ["shell"],
		act: (control) => on(control.quickAdd, (q) => q.setText(DEV_PROJECT_TASK)),
	},
};

// The only scheme an action is taken from: Expo's own, never a web link.
const ACTION_SCHEME = "exp:";
// The only origin an action is taken from: Metro on this machine's loopback.
const ACTION_HOST = "127.0.0.1:8081";
const ACTION_PATH = "/--/dev/do/";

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
	const at = link.pathname.indexOf(ACTION_PATH);
	if (at === -1) return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(link.pathname.slice(at + ACTION_PATH.length));
	} catch {
		return null;
	}
	if (Object.hasOwn(ACTIONS, decoded)) {
		return { kind: "action", action: decoded as ExactDevAction };
	}
	return paramEntry(decoded)
		? { kind: "action", action: decoded as DevAction }
		: null;
}

export function actionsEnabled(): boolean {
	return process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS === "1";
}

/**
 * Does nothing without a flow, or on a screen the action does not fit. Logs
 * one line with the result for the host harness.
 */
export function runDevAction(
	action: DevAction,
	control: FlowControl | null,
): DevActionResult {
	let result: DevActionResult = "not-here";
	const exact = Object.hasOwn(ACTIONS, action)
		? ACTIONS[action as ExactDevAction]
		: null;
	const param = exact === null ? paramEntry(action) : null;
	if (control && exact?.on.includes(control.screen)) {
		result = exact.act(control) ? "done" : "no-target";
	} else if (control && param?.entry.on.includes(control.screen)) {
		result = param.entry.act(control, param.arg) ? "done" : "no-target";
	}
	console.info(`waw-dev ${action} ${result}`);
	return result;
}
