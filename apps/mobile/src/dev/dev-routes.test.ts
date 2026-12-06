import { fireEvent, render, screen } from "@testing-library/react-native";
import { createElement } from "react";
import type { FlowControl, ScreenName } from "../connect/ConnectFlow";
import { scannedInput } from "../connect/connect-text";
import {
	actionsEnabled,
	type DevAction,
	DevScreen,
	devRoute,
	localServer,
	NOT_PAIRING_QR,
	QUICK_ADD_SAMPLE,
	runDevAction,
	simulatedCamera,
	TYPE_STEP_MS,
	UNREACHABLE_PAIRING_QR,
} from "./dev-routes";

// The fixtures use no real camera: the native module is never reached.
jest.mock("expo-camera", () => ({}));

const ENV = [
	"EXPO_PUBLIC_WAW_DEV_ACTIONS",
	"EXPO_PUBLIC_WAW_DEV_SERVER_URL",
	"EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN",
] as const;
const saved = ENV.map((name) => [name, process.env[name]] as const);

function setEnv(name: (typeof ENV)[number], value: string | undefined) {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

beforeEach(() => {
	for (const name of ENV) setEnv(name, undefined);
});

afterAll(() => {
	for (const [name, value] of saved) setEnv(name, value);
});

// Synthetic: shaped like a device token, accepted by no server.
const TOKEN = `waw_dev_${"t".repeat(43)}`;
const LOCAL = "http://127.0.0.1:3100";
/** The jest timeout of the first DevScreen render, which loads its modules cold. */
const COLD_FIRST_RENDER_MS = 30_000;
const BASE = "exp://127.0.0.1:8081/--";

const ACTIONS: DevAction[] = [
	"connect-local",
	"open-scan",
	"sign-out",
	"continue-limited",
	"check-again",
	"try-again",
	"back",
	"scan-not-pairing",
	"scan-pairing-unreachable",
	"today-complete-first",
	"today-show-completed",
	"today-reopen-first",
	"today-refresh",
];

const TODAY_ACTIONS: DevAction[] = [
	"today-complete-first",
	"today-show-completed",
	"today-reopen-first",
	"today-refresh",
];

const DETAIL_ACTIONS = [
	"detail-open-first",
	"detail-back",
	"detail-subtask-add",
	"detail-subtask-check-first",
	"detail-set-p2",
	"detail-label-new",
	"detail-repeat-monthly",
	"detail-complete",
	"detail-delete-confirm",
	"quick-add-set-label",
	"quick-add-open-date",
] as unknown as DevAction[];

const PROJECT_ACTIONS = [
	"browse-open",
	"inbox-open",
	"inbox-move-first-home",
	"project-open-home",
	"project-open-work",
	"section-add-bills",
	"project-archive",
	"project-unarchive",
	"project-delete-confirm",
	"label-edit-money-rename",
	"label-delete-money",
	"quick-add-project",
] as unknown as DevAction[];

const UPCOMING_ACTIONS = [
	"upcoming-open",
	"upcoming-next-week",
	"upcoming-this-week",
	...[1, 2, 3, 4, 5, 6, 7].map((n) => `upcoming-press-${n}`),
	"upcoming-complete-first",
	"upcoming-add",
	"today-plan-week",
] as unknown as DevAction[];

const NAV_METHODS = [
	"openBrowse",
	"openInbox",
	"openProject",
	"moveFirstInbox",
	"addSection",
	"archiveOpenProject",
	"unarchiveOpenProject",
	"deleteOpenProject",
	"renameLabel",
	"deleteLabel",
] as const;

/** NavActions methods that return void: they cannot miss a target. */
const VOID_NAV_METHODS: readonly string[] = ["openBrowse", "openInbox"];

/** A shell control whose `nav` is a set of jest.fn; the boolean ones find their target. */
function navControl() {
	const base = fakeControl("shell");
	const nav = Object.fromEntries(
		NAV_METHODS.map((name) => [
			name,
			VOID_NAV_METHODS.includes(name) ? jest.fn() : jest.fn(() => true),
		]),
	) as Record<(typeof NAV_METHODS)[number], jest.Mock>;
	const control = { ...base.control, nav } as unknown as FlowControl;
	return { control, nav, calls: base.calls };
}

/** An action name the DevAction union does not list yet, or lists as a template literal. */
const devAction = (name: string) => name as unknown as DevAction;

const FILTER_METHODS = [
	"openSearch",
	"searchText",
	"tapChip",
	"pickOption",
	"sheetState",
	"searchState",
	"saveAsFilter",
	"openFilter",
	"editFilterOpen",
	"editFilterSave",
	"showLabelTasks",
] as const;

type FilterMethod = (typeof FILTER_METHODS)[number];

/** The filters actions as they appear in a link, with the method each calls and its arguments. */
const FILTERS_CALLS: [string, FilterMethod, unknown[]][] = [
	["search-open", "openSearch", []],
	["search-type-rent", "searchText", ["rent"]],
	["search-chip-tap-project", "tapChip", ["project"]],
	["search-chip-tap-priority", "tapChip", ["priority"]],
	["search-chip-tap-label", "tapChip", ["label"]],
	["search-chip-tap-due", "tapChip", ["due"]],
	["search-sheet-pick-Home", "pickOption", ["Home"]],
	["search-sheet-state", "sheetState", []],
	["search-state", "searchState", []],
	["search-save-as-Rent", "saveAsFilter", ["Rent"]],
	["filter-open-Rent", "openFilter", ["Rent"]],
	["filter-edit-open", "editFilterOpen", []],
	["filter-edit-save", "editFilterSave", [null]],
	["filter-edit-save-Home%20rent", "editFilterSave", ["Home rent"]],
	["label-show-tasks-money", "showLabelTasks", ["money"]],
];

const FILTERS_URL_ACTIONS = FILTERS_CALLS.map(([name]) => name);

/** A shell control whose `filters` is a set of jest.fn; every one finds its target. */
function filtersControl() {
	const base = fakeControl("shell");
	const filters = Object.fromEntries(
		FILTER_METHODS.map((name) => [
			name,
			jest.fn(() =>
				name === "sheetState" || name === "searchState" ? "line" : true,
			),
		]),
	) as Record<FilterMethod, jest.Mock>;
	const control = { ...base.control, filters } as unknown as FlowControl;
	return { control, filters, calls: base.calls };
}

const QUICK_ADD_ACTIONS = [
	"quick-add-open",
	"quick-add-type-sample",
	"quick-add-tomorrow",
	"quick-add-p2",
	"quick-add-submit",
] as unknown as DevAction[];

describe("devRoute", () => {
	it.each(["connect", "scan-qr", "scan-qr-denied", "update-server"])(
		"REQ-007 AC-28 opens the %s fixture screen from any dev host, with actions disabled",
		(name) => {
			expect(devRoute(`exp://192.168.1.5:8081/--/gallery/${name}`)).toEqual({
				kind: "screen",
				screen: name,
			});
		},
	);

	it.each(ACTIONS)(
		"REQ-007 AC-28 gives the %s action for a loopback link while actions are enabled",
		(action) => {
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(`${BASE}/dev/do/${action}`)).toEqual({
				kind: "action",
				action,
			});
		},
	);

	it.each([
		["a LAN address", "exp://192.168.1.5:8081/--/dev/do/sign-out"],
		["another port", "exp://127.0.0.1:8082/--/dev/do/sign-out"],
		["no port", "exp://127.0.0.1/--/dev/do/sign-out"],
		["localhost by name", "exp://localhost:8081/--/dev/do/sign-out"],
		[
			"a host that only starts alike",
			"exp://127.0.0.1.example:8081/--/dev/do/sign-out",
		],
		[
			"the loopback address as a user name",
			"exp://127.0.0.1:8081@192.168.1.5:8081/--/dev/do/sign-out",
		],
		["a query string", `${BASE}/dev/do/sign-out?x=1`],
		["an empty query string", `${BASE}/dev/do/sign-out?`],
		["a query string on a screen", `${BASE}/gallery/connect?token=x`],
		["an unknown action", `${BASE}/dev/do/erase`],
		["an inherited name", `${BASE}/dev/do/constructor`],
		["an unknown screen", `${BASE}/gallery/rows`],
		["a longer path", `${BASE}/dev/do/sign-out/now`],
		["a path without the marker", "exp://127.0.0.1:8081/dev/do/sign-out"],
		["the runtime check", `${BASE}/dev/runtime-check`],
		["text that is no URL", "dev/do/sign-out"],
		["no link", null],
		[
			"a today action from a LAN address",
			"exp://192.168.1.5:8081/--/dev/do/today-complete-first",
		],
		["a today action with a query", `${BASE}/dev/do/today-refresh?x=1`],
		[
			"a today action over https",
			"https://127.0.0.1:8081/--/dev/do/today-complete-first",
		],
		[
			"a today action over http",
			"http://127.0.0.1:8081/--/dev/do/today-refresh",
		],
		[
			"a today action over exps",
			"exps://127.0.0.1:8081/--/dev/do/today-show-completed",
		],
		["an action over https", "https://127.0.0.1:8081/--/dev/do/sign-out"],
	])("REQ-007 AC-28 refuses %s", (_name, url) => {
		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

		expect(devRoute(url)).toBeNull();
	});

	it.each([undefined, "", "0", "true"])(
		"REQ-007 AC-28 refuses actions while the flag is %j",
		(flag) => {
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);

			expect(actionsEnabled()).toBe(false);
			expect(devRoute(`${BASE}/dev/do/sign-out`)).toBeNull();
		},
	);

	it("REQ-004 each today dev action acts only on shell and only from 127.0.0.1:8081 with the flag", () => {
		for (const action of TODAY_ACTIONS) {
			const url = `${BASE}/dev/do/${action}`;
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`exp://localhost:8081/--/dev/do/${action}`)).toBeNull();

			const { control, calls } = fakeControl("shell");
			delete control.today;

			expect(() => runDevAction(action, control)).not.toThrow();
			expect(calls).toEqual([]);
		}
	});

	it("REQ-005 each quick-add dev action acts only on shell and only from 127.0.0.1:8081 with the flag", () => {
		for (const action of QUICK_ADD_ACTIONS) {
			const url = `${BASE}/dev/do/${action}`;
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`exp://localhost:8081/--/dev/do/${action}`)).toBeNull();

			const { control, calls } = fakeControl("shell");
			delete control.quickAdd;

			expect(() => runDevAction(action, control)).not.toThrow();
			expect(calls).toEqual([]);

			for (const name of SCREENS.filter((other) => other !== "shell")) {
				const other = fakeControl(name);
				runDevAction(action, other.control);
				expect(other.calls).toEqual([]);
			}
		}
	});

	it("REQ-004 every new dev action is listed", () => {
		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

		expect(PROJECT_ACTIONS).toHaveLength(12);
		for (const action of PROJECT_ACTIONS) {
			expect(devRoute(`${BASE}/dev/do/${action}`)).toEqual({
				kind: "action",
				action,
			});
		}
	});

	it("REQ-004 each projects dev action acts only on shell and only from 127.0.0.1:8081 with the flag", () => {
		for (const action of PROJECT_ACTIONS) {
			const url = `${BASE}/dev/do/${action}`;
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`exp://localhost:8081/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`${url}?x=1`)).toBeNull();
			expect(devRoute(`https://127.0.0.1:8081/--/dev/do/${action}`)).toBeNull();

			for (const name of SCREENS.filter((other) => other !== "shell")) {
				const { control, nav, calls } = navControl();
				const other = { ...control, screen: name } as FlowControl;
				expect(runDevAction(action, other)).toBe("not-here");
				expect(calls).toEqual([]);
				for (const method of NAV_METHODS) {
					expect(nav[method]).not.toHaveBeenCalled();
				}
			}
		}
	});

	it("REQ-010 AC-34 each projects dev action is no-target without control.nav", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			for (const action of PROJECT_ACTIONS) {
				const { control, calls } = fakeControl("shell");
				Reflect.deleteProperty(control, "nav");
				Reflect.deleteProperty(control, "quickAdd");

				expect(runDevAction(action, control)).toBe("no-target");
				expect(calls).toEqual([]);
			}
		} finally {
			info.mockRestore();
		}
	});

	it.each<[string, string]>([
		["browse-open", "openBrowse"],
		["inbox-open", "openInbox"],
	])(
		"REQ-004 %s calls the void nav.%s and always reports done",
		(action, method) => {
			const info = jest.spyOn(console, "info").mockImplementation(() => {});
			try {
				const { control, nav } = navControl();

				expect(runDevAction(action as DevAction, control)).toBe("done");

				for (const name of NAV_METHODS) {
					expect(nav[name]).toHaveBeenCalledTimes(name === method ? 1 : 0);
				}
				expect(
					nav[method as (typeof NAV_METHODS)[number]],
				).toHaveBeenCalledWith();
			} finally {
				info.mockRestore();
			}
		},
	);

	it.each<[string, string, unknown[]]>([
		["inbox-move-first-home", "moveFirstInbox", ["Home", "Bills"]],
		["project-open-home", "openProject", ["Home"]],
		["project-open-work", "openProject", ["Work"]],
		["section-add-bills", "addSection", ["Bills"]],
		["project-archive", "archiveOpenProject", []],
		["project-unarchive", "unarchiveOpenProject", []],
		["project-delete-confirm", "deleteOpenProject", []],
		["label-edit-money-rename", "renameLabel", ["money", "Money"]],
		["label-delete-money", "deleteLabel", ["money"]],
	])(
		"REQ-004 %s calls nav.%s with %j and reports done, or no-target when it finds nothing",
		(action, method, args) => {
			const info = jest.spyOn(console, "info").mockImplementation(() => {});
			try {
				const { control, nav } = navControl();

				expect(runDevAction(action as DevAction, control)).toBe("done");

				for (const name of NAV_METHODS) {
					expect(nav[name]).toHaveBeenCalledTimes(name === method ? 1 : 0);
				}
				expect(
					nav[method as (typeof NAV_METHODS)[number]],
				).toHaveBeenCalledWith(...args);

				const miss = navControl();
				miss.nav[method as (typeof NAV_METHODS)[number]]?.mockReturnValue(
					false,
				);

				expect(runDevAction(action as DevAction, miss.control)).toBe(
					"no-target",
				);
			} finally {
				info.mockRestore();
			}
		},
	);

	it("REQ-005 quick-add-project types Fix the gate into the open quick add", () => {
		const { control, calls } = fakeControl("shell");

		expect(runDevAction("quick-add-project" as DevAction, control)).toBe(
			"done",
		);

		expect(calls).toEqual([["quickAdd.setText", "Fix the gate"]]);
	});

	it("REQ-010 AC-34 each detail dev action acts only on shell and only from 127.0.0.1:8081 with the flag", () => {
		for (const action of DETAIL_ACTIONS) {
			const url = `${BASE}/dev/do/${action}`;
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`exp://localhost:8081/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`${url}?x=1`)).toBeNull();
			expect(devRoute(`https://127.0.0.1:8081/--/dev/do/${action}`)).toBeNull();

			for (const name of SCREENS.filter((other) => other !== "shell")) {
				const other = fakeControl(name);
				runDevAction(action, other.control);
				expect(other.calls).toEqual([]);
			}
		}
	});

	it("REQ-003 each upcoming action is known only from 127.0.0.1:8081 with the flag", () => {
		expect(UPCOMING_ACTIONS).toHaveLength(13);
		for (const action of UPCOMING_ACTIONS) {
			const url = `${BASE}/dev/do/${action}`;
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${action}`)).toBeNull();
			expect(devRoute(`${url}?x=1`)).toBeNull();
		}
		for (const unknown of ["upcoming-press-0", "upcoming-press-8"]) {
			expect(devRoute(`${BASE}/dev/do/${unknown}`)).toBeNull();
		}
	});

	it("REQ-010 AC-34 each upcoming action is no-target without the Upcoming tab", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			for (const action of UPCOMING_ACTIONS) {
				// An M8 server lists projects but not upcoming: Browse navigation works.
				const { control, nav, calls } = navControl();
				Reflect.deleteProperty(control, "upcoming");

				expect(runDevAction(action, control)).toBe("no-target");
				expect(calls).toEqual([]);
				for (const method of NAV_METHODS) {
					expect(nav[method]).not.toHaveBeenCalled();
				}
			}
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-010 AC-34 each upcoming action calls the Upcoming control and is done", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const expected: [string, string, unknown[]][] = [
				["upcoming-open", "open", []],
				["upcoming-next-week", "nextWeek", []],
				["upcoming-this-week", "thisWeek", []],
				...[1, 2, 3, 4, 5, 6, 7].map((n): [string, string, unknown[]] => [
					`upcoming-press-${n}`,
					"press",
					[n],
				]),
				["upcoming-complete-first", "completeFirst", []],
				["upcoming-add", "add", ["Call Anna"]],
				["today-plan-week", "planWeek", []],
			];
			for (const [action, method, args] of expected) {
				const upcoming = {
					open: jest.fn(() => true),
					nextWeek: jest.fn(() => true),
					thisWeek: jest.fn(() => true),
					press: jest.fn(() => true),
					completeFirst: jest.fn(() => true),
					add: jest.fn(() => true),
					planWeek: jest.fn(() => true),
				} as Record<string, jest.Mock>;
				const { control } = fakeControl("shell");
				Object.assign(control, { upcoming });

				expect(runDevAction(action as unknown as DevAction, control)).toBe(
					"done",
				);
				expect(upcoming[method]).toHaveBeenCalledWith(...args);

				for (const miss of Object.values(upcoming)) miss.mockReturnValue(false);
				expect(runDevAction(action as unknown as DevAction, control)).toBe(
					"no-target",
				);
			}
			expect(
				runDevAction(
					"upcoming-open" as unknown as DevAction,
					fakeControl("connect").control,
				),
			).toBe("not-here");
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-004 today-open calls the tab bar's openToday", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const openToday = jest.fn(() => true);
			const { control } = fakeControl("shell");
			Object.assign(control, { nav: { openToday } });

			expect(runDevAction(devAction("today-open"), control)).toBe("done");
			expect(openToday).toHaveBeenCalledTimes(1);
			expect(openToday).toHaveBeenCalledWith();

			openToday.mockReturnValue(false);
			expect(runDevAction(devAction("today-open"), control)).toBe("no-target");

			const bare = fakeControl("shell");
			Reflect.deleteProperty(bare.control, "nav");
			expect(runDevAction(devAction("today-open"), bare.control)).toBe(
				"no-target",
			);
			expect(runDevAction(devAction("today-open"), null)).toBe("not-here");
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-010 AC-34 each filters action is no-target without the Search tab", () => {
		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			for (const name of FILTERS_URL_ACTIONS) {
				// A server with projects but no filters: Browse navigation works.
				const { control, nav, calls } = navControl();
				Reflect.deleteProperty(control, "filters");
				const route = devRoute(`${BASE}/dev/do/${name}`);

				expect(route?.kind).toBe("action");
				if (route?.kind !== "action") continue;
				expect(runDevAction(route.action, control)).toBe("no-target");
				expect(calls).toEqual([]);
				for (const method of NAV_METHODS) {
					expect(nav[method]).not.toHaveBeenCalled();
				}
			}
		} finally {
			info.mockRestore();
		}
	});

	it.each(FILTERS_CALLS)(
		"REQ-004 %s calls filters.%s with the decoded argument and is no-target when it finds nothing",
		(name, method, args) => {
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");
			const info = jest.spyOn(console, "info").mockImplementation(() => {});
			try {
				const route = devRoute(`${BASE}/dev/do/${name}`);
				if (route?.kind !== "action") throw new Error("not an action");
				const hit = filtersControl();

				expect(runDevAction(route.action, hit.control)).toBe("done");
				for (const other of FILTER_METHODS) {
					expect(hit.filters[other]).toHaveBeenCalledTimes(
						other === method ? 1 : 0,
					);
				}
				expect(hit.filters[method]).toHaveBeenCalledWith(...args);

				const miss = filtersControl();
				// The two state actions find nothing when the line is null.
				miss.filters[method]?.mockReturnValue(
					method === "sheetState" || method === "searchState" ? null : false,
				);
				expect(runDevAction(route.action, miss.control)).toBe("no-target");
			} finally {
				info.mockRestore();
			}
		},
	);

	it("REQ-004 search-chip-tap-project is no-target when the chip is not rendered", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const { control, filters } = filtersControl();
			filters.tapChip?.mockReturnValue(false);

			expect(runDevAction(devAction("search-chip-tap-project"), control)).toBe(
				"no-target",
			);

			filters.tapChip?.mockReturnValue(true);

			expect(runDevAction(devAction("search-chip-tap-project"), control)).toBe(
				"done",
			);
			expect(filters.tapChip).toHaveBeenLastCalledWith("project");
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-004 search-sheet-pick-Home is no-target with no open sheet", () => {
		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const { control, filters } = filtersControl();
			filters.pickOption?.mockReturnValue(false);

			expect(runDevAction(devAction("search-sheet-pick-Home"), control)).toBe(
				"no-target",
			);

			filters.pickOption?.mockReturnValue(true);

			expect(runDevAction(devAction("search-sheet-pick-Home"), control)).toBe(
				"done",
			);
			expect(filters.pickOption).toHaveBeenLastCalledWith("Home");

			const route = devRoute(
				`${BASE}/dev/do/search-sheet-pick-Priority%201%20or%202`,
			);
			expect(route).toEqual({
				kind: "action",
				action: "search-sheet-pick-Priority 1 or 2",
			});
			if (route?.kind !== "action") return;
			expect(runDevAction(route.action, control)).toBe("done");
			expect(filters.pickOption).toHaveBeenLastCalledWith("Priority 1 or 2");
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-004 search-sheet-state and search-state print their lines", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const { control, filters } = filtersControl();
			filters.sheetState?.mockReturnValue(
				"sheet=project ticked=none first=Any",
			);
			filters.searchState?.mockReturnValue(
				"chips=Project|Priority|Label|Date open=2 completed=1",
			);

			expect(runDevAction(devAction("search-sheet-state"), control)).toBe(
				"done",
			);
			expect(runDevAction(devAction("search-state"), control)).toBe("done");

			expect(info.mock.calls.map((args) => args.join(" "))).toEqual([
				"waw-dev search-sheet-state sheet=project ticked=none first=Any",
				"waw-dev search-sheet-state done",
				"waw-dev search-state chips=Project|Priority|Label|Date open=2 completed=1",
				"waw-dev search-state done",
			]);

			info.mockClear();
			filters.sheetState?.mockReturnValue(null);
			filters.searchState?.mockReturnValue(null);

			expect(runDevAction(devAction("search-sheet-state"), control)).toBe(
				"no-target",
			);
			expect(runDevAction(devAction("search-state"), control)).toBe(
				"no-target",
			);
			expect(info.mock.calls.map((args) => args.join(" "))).toEqual([
				"waw-dev search-sheet-state no-target",
				"waw-dev search-state no-target",
			]);
		} finally {
			info.mockRestore();
		}
	});

	it("REQ-004 each filters action is known only from 127.0.0.1:8081 with the flag", () => {
		for (const name of FILTERS_URL_ACTIONS) {
			const url = `${BASE}/dev/do/${name}`;
			const decoded = decodeURIComponent(name);
			for (const flag of [undefined, "0"]) {
				setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", flag);
				expect(devRoute(url)).toBeNull();
			}
			setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

			expect(devRoute(url)).toEqual({ kind: "action", action: decoded });
			expect(devRoute(`exp://127.0.0.1:8082/--/dev/do/${name}`)).toBeNull();
			expect(devRoute(`exp://localhost:8081/--/dev/do/${name}`)).toBeNull();
			expect(devRoute(`${url}?x=1`)).toBeNull();
			expect(devRoute(`${url}?`)).toBeNull();
			expect(devRoute(`https://127.0.0.1:8081/--/dev/do/${name}`)).toBeNull();

			for (const other of SCREENS.filter((screen) => screen !== "shell")) {
				const { control, filters } = filtersControl();
				expect(
					runDevAction(devAction(decoded), { ...control, screen: other }),
				).toBe("not-here");
				for (const method of FILTER_METHODS) {
					expect(filters[method]).not.toHaveBeenCalled();
				}
			}
		}

		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");
		const refused = [
			"search-chip-tap-week",
			"search-chip-tap-",
			"search-type-",
			"search-type-%E0%A4%A",
			"search-type-a%01b",
			"search-type-a%C2%85b",
			`search-type-${"a".repeat(121)}`,
			"search-sheet-pick-",
			"filter-edit-save-%",
		];
		for (const name of refused) {
			expect(devRoute(`${BASE}/dev/do/${name}`), name).toBeNull();
		}
		expect(devRoute(`${BASE}/dev/do/search-type-${"a".repeat(120)}`)).toEqual({
			kind: "action",
			action: `search-type-${"a".repeat(120)}`,
		});
	});

	it("REQ-007 AC-28 enables actions for the flag 1", () => {
		setEnv("EXPO_PUBLIC_WAW_DEV_ACTIONS", "1");

		expect(actionsEnabled()).toBe(true);
	});
});

/** A flow on one screen that records what is called on it. */
function fakeControl(
	name: ScreenName,
	found: {
		openFirst?: boolean;
		checkFirstSubtask?: boolean;
		repeatMonthly?: boolean;
	} = {},
) {
	const calls: unknown[][] = [];
	const record =
		(handler: string) =>
		(...args: unknown[]) => {
			calls.push([handler, ...args]);
		};
	const recordFound =
		(handler: string, result: boolean | undefined) =>
		(...args: unknown[]) => {
			calls.push([handler, ...args]);
			return result ?? true;
		};
	const control = {
		today: {
			completeFirst: record("today.completeFirst"),
			showCompleted: record("today.showCompleted"),
			reopenFirstCompleted: record("today.reopenFirstCompleted"),
			refresh: record("today.refresh"),
			openFirst: recordFound("today.openFirst", found.openFirst),
		},
		quickAdd: {
			open: record("quickAdd.open"),
			setText: record("quickAdd.setText"),
			chooseDate: record("quickAdd.chooseDate"),
			choosePriority: record("quickAdd.choosePriority"),
			submit: record("quickAdd.submit"),
			openDate: record("quickAdd.openDate"),
			addLabel: record("quickAdd.addLabel"),
		},
		detail: {
			back: record("detail.back"),
			addSubtask: record("detail.addSubtask"),
			checkFirstSubtask: recordFound(
				"detail.checkFirstSubtask",
				found.checkFirstSubtask,
			),
			setPriority: record("detail.setPriority"),
			addNewLabel: record("detail.addNewLabel"),
			repeatMonthly: recordFound("detail.repeatMonthly", found.repeatMonthly),
			complete: record("detail.complete"),
			deleteConfirmed: record("detail.deleteConfirmed"),
		},
		...baseControl(name, record),
	} as unknown as FlowControl;
	return { control, calls };
}

function baseControl(
	name: ScreenName,
	record: (handler: string) => (...args: unknown[]) => void,
) {
	return {
		screen: name,
		submit: record("submit"),
		scan: record("scan"),
		openScan: record("openScan"),
		back: record("back"),
		signOut: record("signOut"),
		continueLimited: record("continueLimited"),
		checkAgain: record("checkAgain"),
		tryAgain: record("tryAgain"),
	};
}

const SCREENS: ScreenName[] = [
	"loading",
	"keychain",
	"retry",
	"connect",
	"scan",
	"update",
	"shell",
];

describe("runDevAction", () => {
	it.each<[DevAction, ScreenName[], unknown[]]>([
		[
			"connect-local",
			["connect"],
			["submit", { kind: "manual", serverUrl: LOCAL, token: TOKEN }],
		],
		["open-scan", ["connect"], ["openScan"]],
		["sign-out", ["shell"], ["signOut"]],
		["continue-limited", ["update"], ["continueLimited"]],
		["check-again", ["update", "shell"], ["checkAgain"]],
		["try-again", ["keychain", "retry"], ["tryAgain"]],
		["back", ["scan"], ["back"]],
		["scan-not-pairing", ["scan"], ["scan", "https://example.com/hello"]],
		[
			"scan-pairing-unreachable",
			["scan"],
			["scan", `https://localhost:1/pair#token=waw_pair_${"x".repeat(43)}`],
		],
		["today-complete-first", ["shell"], ["today.completeFirst"]],
		["today-show-completed", ["shell"], ["today.showCompleted"]],
		["today-reopen-first", ["shell"], ["today.reopenFirstCompleted"]],
		["today-refresh", ["shell"], ["today.refresh"]],
		["quick-add-open", ["shell"], ["quickAdd.open"]],
		["quick-add-tomorrow", ["shell"], ["quickAdd.chooseDate", "tomorrow"]],
		["quick-add-p2", ["shell"], ["quickAdd.choosePriority", 2]],
		["quick-add-submit", ["shell"], ["quickAdd.submit"]],
		["detail-open-first", ["shell"], ["today.openFirst"]],
		["detail-back", ["shell"], ["detail.back"]],
		[
			"detail-subtask-add",
			["shell"],
			["detail.addSubtask", "Call the landlord"],
		],
		["detail-subtask-check-first", ["shell"], ["detail.checkFirstSubtask"]],
		["detail-set-p2", ["shell"], ["detail.setPriority", 2]],
		["detail-label-new", ["shell"], ["detail.addNewLabel", "bills"]],
		["detail-repeat-monthly", ["shell"], ["detail.repeatMonthly"]],
		["detail-complete", ["shell"], ["detail.complete"]],
		["detail-delete-confirm", ["shell"], ["detail.deleteConfirmed"]],
		["quick-add-set-label", ["shell"], ["quickAdd.addLabel", "errands"]],
		["quick-add-open-date", ["shell"], ["quickAdd.openDate"]],
	] as [DevAction, ScreenName[], unknown[]][])(
		"REQ-007 AC-28 %s acts only on a fitting screen",
		(action, fitting, expected) => {
			setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_URL", LOCAL);
			setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN", TOKEN);

			for (const name of SCREENS) {
				const { control, calls } = fakeControl(name);

				runDevAction(action, control);

				expect([name, calls]).toEqual([
					name,
					fitting.includes(name) ? [expected] : [],
				]);
			}
		},
	);

	it("REQ-007 AC-28 connect-local sends nothing without a local server fixture", () => {
		const { control, calls } = fakeControl("connect");

		runDevAction("connect-local", control);

		expect(calls).toEqual([]);
	});

	it("REQ-007 AC-28 does nothing without a flow", () => {
		for (const action of ACTIONS) {
			expect(() => runDevAction(action, null)).not.toThrow();
		}
	});
});

describe("runDevAction result", () => {
	const missing = (control: FlowControl, key: string) =>
		Reflect.deleteProperty(control, key);
	const logged = (info: jest.SpyInstance) =>
		info.mock.calls.map((args) => args.join(" "));

	it("REQ-010 AC-34 runDevAction reports not-here, no-target and done", () => {
		const info = jest.spyOn(console, "info").mockImplementation(() => {});
		try {
			const result = (action: string, control: FlowControl | null) =>
				(
					runDevAction as unknown as (
						action: string,
						control: FlowControl | null,
					) => unknown
				)(action, control);

			// no flow, and a screen that does not fit
			expect(result("detail-back", null)).toBe("not-here");
			expect(result("detail-back", fakeControl("connect").control)).toBe(
				"not-here",
			);
			expect(result("quick-add-open-date", fakeControl("update").control)).toBe(
				"not-here",
			);

			// a fitting screen with nothing to act on
			const noDetail = fakeControl("shell");
			missing(noDetail.control, "detail");
			expect(result("detail-back", noDetail.control)).toBe("no-target");
			expect(result("detail-complete", noDetail.control)).toBe("no-target");
			expect(noDetail.calls).toEqual([]);

			const noQuickAdd = fakeControl("shell");
			missing(noQuickAdd.control, "quickAdd");
			expect(result("quick-add-open-date", noQuickAdd.control)).toBe(
				"no-target",
			);
			expect(result("quick-add-set-label", noQuickAdd.control)).toBe(
				"no-target",
			);

			const noRow = fakeControl("shell", { openFirst: false });
			expect(result("detail-open-first", noRow.control)).toBe("no-target");
			expect(noRow.calls).toEqual([["today.openFirst"]]);

			const noSubtask = fakeControl("shell", { checkFirstSubtask: false });
			expect(result("detail-subtask-check-first", noSubtask.control)).toBe(
				"no-target",
			);

			const noRepeat = fakeControl("shell", { repeatMonthly: false });
			expect(result("detail-repeat-monthly", noRepeat.control)).toBe(
				"no-target",
			);

			// the screen fits and there is a target
			const target = fakeControl("shell");
			expect(result("detail-open-first", target.control)).toBe("done");
			expect(result("detail-subtask-check-first", target.control)).toBe("done");
			expect(result("detail-repeat-monthly", target.control)).toBe("done");
			expect(result("detail-complete", target.control)).toBe("done");
			expect(result("quick-add-open-date", target.control)).toBe("done");

			expect(logged(info)).toEqual([
				"waw-dev detail-back not-here",
				"waw-dev detail-back not-here",
				"waw-dev quick-add-open-date not-here",
				"waw-dev detail-back no-target",
				"waw-dev detail-complete no-target",
				"waw-dev quick-add-open-date no-target",
				"waw-dev quick-add-set-label no-target",
				"waw-dev detail-open-first no-target",
				"waw-dev detail-subtask-check-first no-target",
				"waw-dev detail-repeat-monthly no-target",
				"waw-dev detail-open-first done",
				"waw-dev detail-subtask-check-first done",
				"waw-dev detail-repeat-monthly done",
				"waw-dev detail-complete done",
				"waw-dev quick-add-open-date done",
			]);
		} finally {
			info.mockRestore();
		}
	});
});

describe("quick-add-type-sample", () => {
	const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";
	const typed = (calls: unknown[][]) =>
		calls
			.filter(([name]) => name === "quickAdd.setText")
			.map(([, text]) => text);
	const prefixes = (length: number) =>
		Array.from({ length }, (_, index) => SAMPLE.slice(0, index + 1));

	beforeEach(() => {
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
	});

	afterEach(() => {
		jest.clearAllTimers();
		jest.useRealTimers();
	});

	it("REQ-005 AC-22 the sample and the step are the agreed literals", () => {
		expect(QUICK_ADD_SAMPLE).toBe(SAMPLE);
		expect(TYPE_STEP_MS).toBe(120);
	});

	it("REQ-005 AC-22 quick-add-type-sample types the sample one character at a time", () => {
		const { control, calls } = fakeControl("shell");

		runDevAction("quick-add-type-sample" as DevAction, control);

		expect(typed(calls)).toEqual(["P"]);
		jest.advanceTimersByTime(41 * 120);
		expect(typed(calls)).toEqual(prefixes(42));
		expect(typed(calls).at(-1)).toBe(SAMPLE);
		jest.advanceTimersByTime(1000);
		expect(typed(calls)).toEqual(prefixes(42));
	});

	it("REQ-005 AC-22 a second run restarts from the first character and stops the first", () => {
		const first = fakeControl("shell");
		const second = fakeControl("shell");

		runDevAction("quick-add-type-sample" as DevAction, first.control);
		jest.advanceTimersByTime(20 * 120);
		expect(typed(first.calls)).toEqual(prefixes(21));

		runDevAction("quick-add-type-sample" as DevAction, second.control);
		expect(typed(second.calls)).toEqual(["P"]);
		jest.advanceTimersByTime(5000);

		expect(typed(first.calls)).toEqual(prefixes(21));
		expect(typed(second.calls)).toEqual(prefixes(42));
	});
});

describe("dev fixtures", () => {
	it("REQ-007 AC-28 localServer gives the loopback server and its token", () => {
		setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_URL", LOCAL);
		setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN", TOKEN);

		expect(localServer()).toEqual({ serverUrl: LOCAL, token: TOKEN });
	});

	it.each<[string, string | undefined, string | undefined]>([
		["no address", undefined, TOKEN],
		["no token", LOCAL, undefined],
		["a trailing slash", `${LOCAL}/`, TOKEN],
		["another port", "http://127.0.0.1:3101", TOKEN],
		["another name", "http://localhost:3100", TOKEN],
		["a LAN address", "http://192.168.1.5:3100", TOKEN],
		["https", "https://127.0.0.1:3100", TOKEN],
		["a longer host", `${LOCAL}.example.com`, TOKEN],
		["a short token", LOCAL, TOKEN.slice(0, -1)],
		["a long token", LOCAL, `${TOKEN}t`],
		["a pairing token", LOCAL, `waw_pair_${"t".repeat(43)}`],
		["a padded token", LOCAL, ` ${TOKEN}`],
	])("REQ-007 AC-28 localServer refuses %s", (_name, url, token) => {
		setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_URL", url);
		setEnv("EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN", token);

		expect(localServer()).toBeNull();
	});

	it("REQ-007 AC-28 the QR fixtures are a non-pairing code and a pairing link to a closed loopback port", () => {
		expect(scannedInput(NOT_PAIRING_QR)).toBeNull();
		expect(scannedInput(UNREACHABLE_PAIRING_QR)).toEqual({
			kind: "pairing",
			link: UNREACHABLE_PAIRING_QR,
			host: "localhost:1",
		});
	});

	it.each(["granted", "denied"] as const)(
		"REQ-007 AC-28 the simulated camera reports %s",
		(status) => {
			expect(simulatedCamera(status).usePermission()[0]).toEqual({
				status,
				canAskAgain: status === "granted",
			});
		},
	);

	it.each([
		["connect", ["Connect to your server", "Server reachable · API v1"]],
		["scan-qr", ["Scan the QR code", "Simulated camera"]],
		["scan-qr-denied", ["Camera access is off", "Open Settings"]],
		["update-server", ["Your server needs an update", "API v2"]],
	] as const)(
		"REQ-007 AC-28 DevScreen shows the %s fixture",
		async (name, texts) => {
			await render(
				createElement(DevScreen, { screen: name, onBack: jest.fn() }),
			);

			for (const text of texts) {
				expect(await screen.findByText(text)).toBeOnTheScreen();
			}
		},
		// The first render of the file loads the connect screens, the QR scanner and the fonts cold:
		// about 2 s here, on the base as well, and several times that on a loaded CI runner.
		COLD_FIRST_RENDER_MS,
	);

	it.each([
		["scan-qr", "Back"],
		["scan-qr-denied", "Enter URL manually"],
		["update-server", "Continue with limited features"],
		["connect", "Scan QR code"],
	] as const)(
		"REQ-007 AC-28 DevScreen leaves %s through %s",
		async (name, button) => {
			const onBack = jest.fn();
			await render(createElement(DevScreen, { screen: name, onBack }));

			await fireEvent.press(screen.getByRole("button", { name: button }));

			expect(onBack).toHaveBeenCalledTimes(1);
		},
	);
});
