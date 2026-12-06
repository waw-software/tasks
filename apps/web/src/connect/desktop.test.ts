import type {
	DesktopBridge,
	FiltersBridge,
	ProjectsBridge,
	TaskDetailBridge,
	TasksBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import { describe, expect, it, vi } from "vitest";
import {
	createDesktopConnectAdapter,
	createDesktopFiltersAdapter,
	createDesktopPairingAdapter,
	createDesktopProjectsAdapter,
	createDesktopTaskDetailAdapter,
	createDesktopTasksAdapter,
	createDesktopUpcomingAdapter,
	findDesktopBridge,
	findDesktopFilters,
	findDesktopPairing,
	findDesktopProjects,
	findDesktopQuickAddRequests,
	findDesktopTaskDetail,
	findDesktopTasks,
	findDesktopUpcoming,
} from "./desktop.ts";

type Bridge = DesktopBridge["connect"];

const names = [
	"load",
	"submit",
	"recheck",
	"acknowledgeLimited",
	"signOut",
	"probe",
] as const;

const link = `https://localhost:8443/pair#token=waw_pair_${"p".repeat(43)}`;
const input = { kind: "pairing", link } as const;
const probeOrigin = "https://tasks.example.com";

/** Every method is a spy that answers with the same value. */
function fakeBridge(answer: () => Promise<never>) {
	return {
		load: vi.fn(answer),
		submit: vi.fn(answer),
		recheck: vi.fn(answer),
		acknowledgeLimited: vi.fn(answer),
		signOut: vi.fn(answer),
		probe: vi.fn(answer),
	} satisfies Bridge;
}

describe("desktop connect adapter", () => {
	it("REQ-007 AC-28 findDesktopBridge returns the connect object only when all six calls are functions", () => {
		const bridge = fakeBridge(() => new Promise<never>(() => {}));
		const { probe: _probe, ...five } = bridge;
		const hosts = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: { connect: null } },
			{ wawDesktop: 1 },
			{ wawDesktop: { connect: five } },
			{ wawDesktop: { connect: { ...bridge, signOut: "signOut" } } },
		];

		for (const host of hosts) expect(findDesktopBridge(host)).toBeNull();
		expect(findDesktopBridge({ wawDesktop: { connect: bridge } })).toBe(bridge);
	});

	it.each<[(typeof names)[number], unknown[]]>([
		["load", []],
		["submit", [input]],
		["recheck", []],
		["acknowledgeLimited", []],
		["signOut", []],
		["probe", [probeOrigin]],
	])(
		"REQ-007 AC-28 bridge replies pass through unchanged: %s",
		async (name, args) => {
			const sentinel = { ok: true, value: null } as never;
			const bridge = fakeBridge(async () => sentinel);
			const adapter = createDesktopConnectAdapter(bridge);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			expect(await call(...args)).toBe(sentinel);
			expect(bridge[name].mock.calls).toEqual([args]);
		},
	);

	it.each([
		"load",
		"submit",
		"recheck",
		"acknowledgeLimited",
		"signOut",
	] as const)(
		"REQ-007 AC-28 a refused call resolves to a failure without the error text: %s",
		async (name) => {
			const adapter = createDesktopConnectAdapter(
				fakeBridge(async () => {
					throw new Error(
						"Error invoking remote method 'waw:connect:load': Error: refused",
					);
				}),
			);

			const result = await (name === "submit"
				? adapter.submit(input)
				: adapter[name]());

			expect(result).toEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain("refused");
			expect(JSON.stringify(result)).not.toContain("Error");
		},
	);

	it("REQ-007 AC-28 a refused probe resolves to refused", async () => {
		const adapter = createDesktopConnectAdapter(
			fakeBridge(async () => {
				throw new Error(
					"Error invoking remote method 'waw:connect:probe': Error: refused",
				);
			}),
		);

		const result = await adapter.probe(probeOrigin);

		expect(result).toEqual({ ok: false, error: "refused" });
		expect(JSON.stringify(result)).not.toContain("Error invoking");
	});
});

const taskId = "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60";
const todayQuery = { date: "2026-11-22", tz: "Europe/Kyiv" };

/** Every task call is a spy that answers with the same value. */
function fakeTasks(answer: () => Promise<never>) {
	return {
		today: vi.fn(answer),
		setCompleted: vi.fn(answer),
		parse: vi.fn(answer),
		cancelParse: vi.fn(answer),
		create: vi.fn(answer),
	} satisfies TasksBridge;
}

const taskCalls: [keyof TasksBridge, unknown[]][] = [
	["today", [todayQuery]],
	["setCompleted", [taskId, true]],
	["parse", [{ date: "2026-12-02", text: "Buy milk" }]],
	["create", [{ title: "Buy milk" }]],
];

describe("desktop tasks adapter", () => {
	it("REQ-004 findDesktopTasks is null without tasks", () => {
		const tasks = fakeTasks(() => new Promise<never>(() => {}));
		const connect = fakeBridge(() => new Promise<never>(() => {}));
		const hosts = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: { connect } },
			{ wawDesktop: { connect, tasks: null } },
			{ wawDesktop: { tasks: { today: tasks.today } } },
			{
				wawDesktop: {
					tasks: { today: tasks.today, setCompleted: tasks.setCompleted },
				},
			},
			{
				wawDesktop: {
					tasks: { today: "x", setCompleted: tasks.setCompleted },
				},
			},
			{ wawDesktop: { tasks: { ...tasks, create: "x" } } },
		];

		for (const host of hosts) expect(findDesktopTasks(host)).toBeNull();
		expect(findDesktopTasks({ wawDesktop: { tasks } })).toBe(tasks);
	});

	it.each(["today", "setCompleted", "parse", "cancelParse", "create"] as const)(
		"REQ-005 findDesktopTasks is null when the bridge lacks %s",
		(missing) => {
			const { [missing]: _removed, ...rest } = fakeTasks(
				() => new Promise<never>(() => {}),
			);

			expect(findDesktopTasks({ wawDesktop: { tasks: rest } })).toBeNull();
		},
	);

	it.each(taskCalls)(
		"REQ-004 desktop tasks replies pass through unchanged: %s",
		async (name, args) => {
			const sentinel = { ok: true, value: null } as never;
			const bridge = fakeTasks(async () => sentinel);
			const adapter = createDesktopTasksAdapter(bridge);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			expect(await call(...args)).toBe(sentinel);
			expect(bridge[name].mock.calls).toEqual([args]);
		},
	);

	it.each(taskCalls)(
		"REQ-004 a refused task call resolves to invalid-response without the error text: %s",
		async (name, args) => {
			const adapter = createDesktopTasksAdapter(
				fakeTasks(async () => {
					throw new Error(
						"Error invoking remote method 'waw:tasks:today': Error: refused",
					);
				}),
			);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			const result = await call(...args);

			expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain("refused");
			expect(JSON.stringify(result)).not.toContain("Error");
		},
	);

	it("REQ-003 AC-13 the tasks adapter forwards setCompleted's date", async () => {
		const bridge = fakeTasks(async () => ({ ok: true, value: null }) as never);
		const adapter = createDesktopTasksAdapter(bridge);

		await adapter.setCompleted(taskId, true, "2026-11-22");
		await adapter.setCompleted(taskId, true);
		await adapter.setCompleted(taskId, false);

		expect(bridge.setCompleted.mock.calls).toStrictEqual([
			[taskId, true, "2026-11-22"],
			[taskId, true],
			[taskId, false],
		]);
		expect(bridge.setCompleted.mock.calls[1]).toHaveLength(2);
		expect(bridge.setCompleted.mock.calls[2]).toHaveLength(2);
	});

	it("REQ-005 a refused cancelParse resolves undefined", async () => {
		const adapter = createDesktopTasksAdapter(
			fakeTasks(async () => {
				throw new Error(
					"Error invoking remote method 'waw:tasks:parse-cancel': Error: refused",
				);
			}),
		);

		expect(await adapter.cancelParse()).toBeUndefined();
	});
});

const detailMethods = [
	"get",
	"update",
	"remove",
	"complete",
	"addSubtask",
	"labels",
	"createLabel",
] as const;

/** Every task detail call is a spy that answers with the same value. */
function fakeTaskDetail(answer: () => Promise<never>) {
	return {
		get: vi.fn(answer),
		update: vi.fn(answer),
		remove: vi.fn(answer),
		complete: vi.fn(answer),
		addSubtask: vi.fn(answer),
		labels: vi.fn(answer),
		createLabel: vi.fn(answer),
	} satisfies TaskDetailBridge;
}

const detailCalls: [keyof TaskDetailBridge, unknown[]][] = [
	["get", [taskId, "2026-11-22"]],
	["update", [taskId, { dueDate: null }, "2026-11-22"]],
	["remove", [taskId]],
	["complete", [taskId, true, "2026-11-22"]],
	["addSubtask", [taskId, "Fold"]],
	["labels", []],
	["createLabel", ["money"]],
];

describe("desktop task detail adapter", () => {
	it("REQ-002 an incomplete taskDetail namespace gives null", () => {
		const detail = fakeTaskDetail(() => new Promise<never>(() => {}));
		const hosts: { wawDesktop?: unknown }[] = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: {} },
			{ wawDesktop: { taskDetail: null } },
			{ wawDesktop: { taskDetail: { ...detail, labels: "x" } } },
			...detailMethods.map((missing) => {
				const { [missing]: _removed, ...rest } = detail;
				return { wawDesktop: { taskDetail: rest } };
			}),
		];

		for (const host of hosts) expect(findDesktopTaskDetail(host)).toBeNull();
		expect(findDesktopTaskDetail({ wawDesktop: { taskDetail: detail } })).toBe(
			detail,
		);
	});

	it.each(detailCalls)(
		"REQ-002 detail replies pass through unchanged: %s",
		async (name, args) => {
			const sentinel = { ok: true, value: null } as never;
			const bridge = fakeTaskDetail(async () => sentinel);
			const adapter = createDesktopTaskDetailAdapter(bridge);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			expect(await call(...args)).toBe(sentinel);
			expect(bridge[name].mock.calls).toStrictEqual([args]);
		},
	);

	it("REQ-002 a refused detail call resolves to invalid-response without the error text", async () => {
		const adapter = createDesktopTaskDetailAdapter(
			fakeTaskDetail(async () => {
				throw new Error(
					"Error invoking remote method 'waw:task-detail:get': Error: refused",
				);
			}),
		);

		for (const [name, args] of detailCalls) {
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			const result = await call(...args);

			expect(result, name).toStrictEqual({
				ok: false,
				error: "invalid-response",
			});
			expect(JSON.stringify(result), name).not.toContain("refused");
			expect(JSON.stringify(result), name).not.toContain("Error");
		}
	});
});

const projectMethods = [
	"list",
	"sections",
	"tasks",
	"cascade",
	"inbox",
	"create",
	"update",
	"remove",
	"createSection",
	"renameSection",
	"removeSection",
	"move",
	"updateLabel",
	"removeLabel",
] as const;

/** Every projects call is a spy that answers with the same value. */
function fakeProjects(answer: () => Promise<never>) {
	return {
		list: vi.fn(answer),
		sections: vi.fn(answer),
		tasks: vi.fn(answer),
		cascade: vi.fn(answer),
		inbox: vi.fn(answer),
		create: vi.fn(answer),
		update: vi.fn(answer),
		remove: vi.fn(answer),
		createSection: vi.fn(answer),
		renameSection: vi.fn(answer),
		removeSection: vi.fn(answer),
		move: vi.fn(answer),
		updateLabel: vi.fn(answer),
		removeLabel: vi.fn(answer),
	} satisfies ProjectsBridge;
}

const projectCalls: [keyof ProjectsBridge, unknown[]][] = [
	["list", ["2026-11-22"]],
	["sections", [taskId]],
	["tasks", [taskId]],
	["cascade", [taskId]],
	["inbox", []],
	["create", [{ name: "Home", pinned: true }]],
	["update", [taskId, { pinned: true }]],
	["remove", [taskId]],
	["createSection", [taskId, "Errands"]],
	["renameSection", [taskId, "Errands"]],
	["removeSection", [taskId]],
	["move", [taskId, { projectId: taskId, sectionId: null }, "2026-11-22"]],
	["updateLabel", [taskId, { name: "money" }]],
	["removeLabel", [taskId]],
];

describe("desktop projects adapter", () => {
	it("REQ-010 a preload without every projects call is ignored", () => {
		const projects = fakeProjects(() => new Promise<never>(() => {}));
		const hosts: { wawDesktop?: unknown }[] = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: {} },
			{ wawDesktop: { projects: null } },
			{ wawDesktop: { projects: "x" } },
			{ wawDesktop: { projects: { ...projects, move: "x" } } },
			...projectMethods.map((missing) => {
				const { [missing]: _removed, ...rest } = projects;
				return { wawDesktop: { projects: rest } };
			}),
		];

		for (const host of hosts) expect(findDesktopProjects(host)).toBeNull();
		expect(findDesktopProjects({ wawDesktop: { projects } })).toBe(projects);
	});

	it.each(projectCalls)(
		"REQ-010 projects replies pass through unchanged: %s",
		async (name, args) => {
			const sentinel = { ok: true, value: null } as never;
			const bridge = fakeProjects(async () => sentinel);
			const adapter = createDesktopProjectsAdapter(bridge);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			expect(await call(...args)).toBe(sentinel);
			expect(bridge[name].mock.calls).toStrictEqual([args]);
		},
	);

	it.each(projectCalls)(
		"REQ-010 a refused projects call resolves to invalid-response without the error text: %s",
		async (name, args) => {
			const adapter = createDesktopProjectsAdapter(
				fakeProjects(async () => {
					throw new Error("secret detail");
				}),
			);
			const call = adapter[name] as (...values: unknown[]) => Promise<unknown>;

			const result = await call(...args);

			expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
		},
	);
});

const upcomingQuery = { from: "2026-11-23", days: 7 };

function fakeUpcoming(answer: () => Promise<never>) {
	return { week: vi.fn(answer) } satisfies UpcomingBridge;
}

describe("desktop upcoming adapter", () => {
	it("REQ-004 findDesktopUpcoming is null without the namespace or the call", () => {
		const upcoming = fakeUpcoming(() => new Promise<never>(() => {}));
		const connect = fakeBridge(() => new Promise<never>(() => {}));
		const hosts: { wawDesktop?: unknown }[] = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: {} },
			{ wawDesktop: { connect } },
			{ wawDesktop: { upcoming: null } },
			{ wawDesktop: { upcoming: "x" } },
			{ wawDesktop: { upcoming: {} } },
			{ wawDesktop: { upcoming: { week: "x" } } },
		];

		for (const host of hosts) expect(findDesktopUpcoming(host)).toBeNull();
		expect(findDesktopUpcoming({ wawDesktop: { connect, upcoming } })).toBe(
			upcoming,
		);
	});

	it("REQ-004 the upcoming adapter passes a reply through and a refused week resolves to invalid-response", async () => {
		const sentinel = { ok: true, value: null } as never;
		const bridge = fakeUpcoming(async () => sentinel);

		expect(await createDesktopUpcomingAdapter(bridge).week(upcomingQuery)).toBe(
			sentinel,
		);
		expect(bridge.week.mock.calls).toStrictEqual([[upcomingQuery]]);

		const refusing = fakeUpcoming(async () => {
			throw new Error("secret detail");
		});
		const result =
			await createDesktopUpcomingAdapter(refusing).week(upcomingQuery);

		expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
		expect(JSON.stringify(result)).not.toContain("secret");
	});
});

const FILTER_CALLS = ["search", "list", "tasks", "create", "update"] as const;

function fakeFilters(answer: () => Promise<never>) {
	return {
		search: vi.fn(answer),
		list: vi.fn(answer),
		tasks: vi.fn(answer),
		create: vi.fn(answer),
		update: vi.fn(answer),
	} satisfies FiltersBridge;
}

describe("desktop filters adapter", () => {
	it("REQ-004 findDesktopFilters is null without the namespace or a call", () => {
		const filters = fakeFilters(() => new Promise<never>(() => {}));
		const connect = fakeBridge(() => new Promise<never>(() => {}));
		const hosts: { wawDesktop?: unknown }[] = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: {} },
			{ wawDesktop: { connect } },
			{ wawDesktop: { filters: null } },
			{ wawDesktop: { filters: "x" } },
			{ wawDesktop: { filters: {} } },
		];
		for (const name of FILTER_CALLS) {
			const { [name]: _missing, ...rest } = filters;
			hosts.push({ wawDesktop: { filters: rest } });
			hosts.push({ wawDesktop: { filters: { ...filters, [name]: "x" } } });
		}

		for (const host of hosts) expect(findDesktopFilters(host)).toBeNull();
		expect(findDesktopFilters({ wawDesktop: { connect, filters } })).toBe(
			filters,
		);
	});

	it("REQ-004 the filters adapter passes each reply through and a refused call resolves to invalid-response", async () => {
		const sentinel = { ok: true, value: null } as never;
		const query = { conditions: { text: "rent" }, date: "2026-12-06" };
		const input = { name: "Rent", conditions: { text: "rent" } };
		const patch = { name: "Bills" };
		const id = "abcdef01-2345-4678-9abc-def012345678";
		const bridge = fakeFilters(async () => sentinel);
		const adapter = createDesktopFiltersAdapter(bridge);

		expect(await adapter.search(query)).toBe(sentinel);
		expect(await adapter.list("2026-12-06")).toBe(sentinel);
		expect(await adapter.tasks(id, "2026-12-06")).toBe(sentinel);
		expect(await adapter.create(input)).toBe(sentinel);
		expect(await adapter.update(id, patch)).toBe(sentinel);
		expect(bridge.search.mock.calls).toStrictEqual([[query]]);
		expect(bridge.list.mock.calls).toStrictEqual([["2026-12-06"]]);
		expect(bridge.tasks.mock.calls).toStrictEqual([[id, "2026-12-06"]]);
		expect(bridge.create.mock.calls).toStrictEqual([[input]]);
		expect(bridge.update.mock.calls).toStrictEqual([[id, patch]]);

		const refusing = createDesktopFiltersAdapter(
			fakeFilters(async () => {
				throw new Error("secret detail");
			}),
		);
		const results = [
			await refusing.search(query),
			await refusing.list("2026-12-06"),
			await refusing.tasks(id, "2026-12-06"),
			await refusing.create(input),
			await refusing.update(id, patch),
		];
		for (const result of results) {
			expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
			expect(JSON.stringify(result)).not.toContain("secret");
		}
		expect(Object.isFrozen(adapter)).toBe(true);
	});
});

describe("desktop pairing adapter", () => {
	it("REQ-007 findDesktopPairing is null without a pairing object with issue", () => {
		const connect = fakeBridge(() => new Promise<never>(() => {}));
		const hosts = [
			{},
			{ wawDesktop: null },
			{ wawDesktop: { connect } },
			{ wawDesktop: { pairing: null } },
			{ wawDesktop: { pairing: {} } },
			{ wawDesktop: { pairing: { issue: "x" } } },
		];

		for (const host of hosts) expect(findDesktopPairing(host)).toBeNull();
	});

	it("REQ-007 findDesktopPairing returns the preload's pairing object", () => {
		const pairing = { issue: vi.fn() };

		expect(findDesktopPairing({ wawDesktop: { pairing } })).toBe(pairing);
	});

	it("REQ-007 the pairing adapter passes the limited flag through", async () => {
		const limited = {
			ok: false,
			error: "invalid-response",
			limited: true,
		} as const;
		const adapter = createDesktopPairingAdapter({
			issue: async () => limited,
		});

		const result = await adapter.issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({
			ok: false,
			error: "invalid-response",
			limited: true,
		});
	});

	it("REQ-007 a rejected pairing call resolves invalid-response", async () => {
		const adapter = createDesktopPairingAdapter({
			issue: async () => {
				throw new Error("refused");
			},
		});

		const result = await adapter.issue();

		expect(result.ok).toBe(false);
		expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
	});
});

describe("desktop quick-add requests", () => {
	it("REQ-005 AC-25 findDesktopQuickAddRequests is null without onQuickAddRequest", () => {
		const hosts = [
			{},
			{ wawDesktop: {} },
			{ wawDesktop: { onQuickAddRequest: "x" } },
		];
		for (const host of hosts)
			expect(findDesktopQuickAddRequests(host)).toBeNull();

		const stop = vi.fn();
		const onQuickAddRequest = vi.fn((_listener: () => void) => stop);
		const requests = findDesktopQuickAddRequests({
			wawDesktop: { onQuickAddRequest },
		});
		const listener = () => {};

		const unsubscribe = requests?.subscribe(listener);

		expect(onQuickAddRequest.mock.calls).toEqual([[listener]]);
		expect(unsubscribe).toBe(stop);
	});
});
