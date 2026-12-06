import type { ProjectsBridge } from "@waw/api-contract/connect";
import { describe, expect, it } from "vitest";
import { unusedFilters, unusedUpcoming } from "./connection.fakes";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import { parseProjectPatch, registerProjectsHandlers } from "./projects-ipc";
import type { DesktopConnection } from "./types";
import { wireConnection } from "./wiring";

const APP_URL = "file:///x/apps/web/dist/index.html";
const ID = "abcdef01-2345-4678-9abc-def012345678";
const ID_2 = "01234567-89ab-4cde-8f01-23456789abcd";
const DATE = "2026-11-22";

const LIST = "waw:projects:list";
const SECTIONS = "waw:projects:sections";
const TASKS = "waw:projects:tasks";
const CASCADE = "waw:projects:cascade";
const INBOX = "waw:projects:inbox";
const CREATE = "waw:projects:create";
const UPDATE = "waw:projects:update";
const REMOVE = "waw:projects:remove";
const CREATE_SECTION = "waw:projects:create-section";
const RENAME_SECTION = "waw:projects:rename-section";
const REMOVE_SECTION = "waw:projects:remove-section";
const MOVE = "waw:projects:move";
const UPDATE_LABEL = "waw:projects:update-label";
const REMOVE_LABEL = "waw:projects:remove-label";

/** Every channel with the method it calls and one valid argument list. */
const CHANNELS: [string, string, unknown[]][] = [
	[LIST, "list", [DATE]],
	[SECTIONS, "sections", [ID]],
	[TASKS, "tasks", [ID]],
	[CASCADE, "cascade", [ID]],
	[INBOX, "inbox", []],
	[CREATE, "create", [{ name: "Home", color: "red", pinned: true }]],
	[UPDATE, "update", [ID, { name: "Home" }]],
	[REMOVE, "remove", [ID]],
	[CREATE_SECTION, "createSection", [ID, "Errands"]],
	[RENAME_SECTION, "renameSection", [ID, "Errands"]],
	[REMOVE_SECTION, "removeSection", [ID]],
	[MOVE, "move", [ID, { projectId: ID_2, sectionId: null }, DATE]],
	[UPDATE_LABEL, "updateLabel", [ID, { name: "money" }]],
	[REMOVE_LABEL, "removeLabel", [ID]],
];

function fakeIpc() {
	const handlers = new Map<string, Parameters<IpcMainLike["handle"]>[1]>();
	const ipc: IpcMainLike = {
		handle: (channel, listener) => {
			handlers.set(channel, listener);
		},
	};
	const event: IpcEventLike = { senderFrame: { url: APP_URL } };
	/** As ipcMain does: a throw of the listener rejects the invoke. */
	async function invokeAs(
		from: IpcEventLike,
		channel: string,
		...args: unknown[]
	) {
		const listener = handlers.get(channel);
		if (!listener) throw new Error(`no handler for ${channel}`);
		return await listener(from, ...args);
	}
	function invoke(channel: string, ...args: unknown[]) {
		return invokeAs(event, channel, ...args);
	}
	return { handlers, ipc, invoke, invokeAs };
}

/** Projects calls that record into one log and answer with sentinels. */
function loggingProjects() {
	const log: unknown[][] = [];
	function answer<T>(method: string, ...args: unknown[]): Promise<T> {
		log.push([method, ...args]);
		return Promise.resolve({ ok: true, value: method } as T);
	}
	// Each method logs every argument it receives, so an extra one fails a test.
	const projects: ProjectsBridge = {
		list: (...args: unknown[]) => answer("list", ...args),
		sections: (...args: unknown[]) => answer("sections", ...args),
		tasks: (...args: unknown[]) => answer("tasks", ...args),
		cascade: (...args: unknown[]) => answer("cascade", ...args),
		inbox: (...args: unknown[]) => answer("inbox", ...args),
		create: (...args: unknown[]) => answer("create", ...args),
		update: (...args: unknown[]) => answer("update", ...args),
		remove: (...args: unknown[]) => answer("remove", ...args),
		createSection: (...args: unknown[]) => answer("createSection", ...args),
		renameSection: (...args: unknown[]) => answer("renameSection", ...args),
		removeSection: (...args: unknown[]) => answer("removeSection", ...args),
		move: (...args: unknown[]) => answer("move", ...args),
		updateLabel: (...args: unknown[]) => answer("updateLabel", ...args),
		removeLabel: (...args: unknown[]) => answer("removeLabel", ...args),
	};
	return { projects, log };
}

/** A payload that records every way a handler could look at it. */
function inspected<T extends object>(target: T) {
	const reads: string[] = [];
	const payload = new Proxy(target, {
		get(object, key, receiver) {
			reads.push(`get ${String(key)}`);
			return Reflect.get(object, key, receiver);
		},
		has(object, key) {
			reads.push(`has ${String(key)}`);
			return Reflect.has(object, key);
		},
		ownKeys(object) {
			reads.push("ownKeys");
			return Reflect.ownKeys(object);
		},
		getOwnPropertyDescriptor(object, key) {
			reads.push(`descriptor ${String(key)}`);
			return Reflect.getOwnPropertyDescriptor(object, key);
		},
		getPrototypeOf(object) {
			reads.push("getPrototypeOf");
			return Reflect.getPrototypeOf(object);
		},
	});
	return { payload, reads };
}

/** The projects handlers over a fake that records every call. */
function registered(trusted: boolean) {
	const { handlers, ipc, invoke, invokeAs } = fakeIpc();
	const { projects, log } = loggingProjects();
	registerProjectsHandlers(ipc, projects, () => trusted);
	return { handlers, log, invoke, invokeAs };
}

async function expectRefused(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).rejects.toThrow(/^refused$/);
	expect(log).toStrictEqual([]);
}

async function expectInvalid(
	call: Promise<unknown>,
	log: unknown[][],
): Promise<void> {
	await expect(call).resolves.toStrictEqual({
		ok: false,
		error: "invalid-input",
	});
	expect(log).toStrictEqual([]);
}

const BAD_IDS: [string, unknown][] = [
	["x", "x"],
	["../x", "../x"],
	["urn:uuid:<id>", `urn:uuid:${ID}`],
	["<id> and a newline", `${ID}\n`],
	["a number", 1],
	["undefined", undefined],
];

const BAD_AFTERS: [string, unknown][] = [
	["x", "x"],
	["a number", 1],
	["undefined", undefined],
	["<id> and a newline", `${ID}\n`],
];

const BAD_DATES: [string, unknown][] = [
	["2026-1-22", "2026-1-22"],
	["2026-02-30", "2026-02-30"],
	["a number", 20261122],
	["undefined", undefined],
];

const BAD_NAMES: [string, unknown][] = [
	["empty", ""],
	["blank", "   "],
	["121 chars", "a".repeat(121)],
	["121 astral chars", "𝒜".repeat(121)],
	["a control character", "a\u0007b"],
	["a lone surrogate", "\uD800"],
	["1025 units valid once trimmed", `${" ".repeat(1021)}Home`],
	["a number", 1],
	["null", null],
];

const BAD_LABEL_NAMES: [string, unknown][] = [
	["a space", "has space"],
	["an @", "@money"],
	["empty", ""],
	["65 code points", "é".repeat(65)],
	["1025 units", "a".repeat(1025)],
	["a number", 1],
];

const BAD_PROJECT_COLORS: [string, unknown][] = [
	["pink", "pink"],
	["RED", "RED"],
	["a number", 1],
	["null", null],
];

const BAD_LABEL_HUES: [string, unknown][] = [
	["a project colour", "red"],
	["pink", "pink"],
	["a number", 1],
	["null", null],
];

const proto = JSON.parse('{"__proto__": {"name": "x"}}') as object;

/** Object arguments that are no plain object, for every patch/input slot. */
const NOT_PLAIN_OBJECTS: [string, unknown][] = [
	["an own __proto__ key", proto],
	["a Date object", new Date(0)],
	["an array", [{ name: "Home" }]],
	["null", null],
	["a string", "Home"],
];

const BAD_PROJECT_PATCHES: [string, unknown][] = [
	...NOT_PLAIN_OBJECTS,
	["an empty patch", {}],
	["an extra key", { name: "Home", position: 1 }],
	["pinned as a string", { pinned: "true" }],
	["pinned as a number", { pinned: 1 }],
	["archived as a string", { archived: "false" }],
	["parentId as a number", { parentId: 1 }],
	["parentId a bad id", { parentId: "x" }],
	["a bad colour", { color: "pink" }],
];

type Row = [string, unknown[]];

/** One row per (channel, malformed argument list). */
const MALFORMED: [string, string, unknown[]][] = [];
function rows(channel: string, label: string, list: Row[]) {
	for (const [what, args] of list) {
		MALFORMED.push([channel, `${label} ${what}`, args]);
	}
}

rows(
	LIST,
	"date",
	BAD_DATES.map(([what, date]) => [what, [date]]),
);
rows(
	SECTIONS,
	"after",
	BAD_AFTERS.map(([what, after]) => [what, [after]]),
);
for (const channel of [TASKS, CASCADE, REMOVE, REMOVE_SECTION, REMOVE_LABEL]) {
	rows(
		channel,
		"id",
		BAD_IDS.map(([what, id]) => [what, [id]]),
	);
}
rows(
	CREATE,
	"name",
	BAD_NAMES.map(([what, name]) => [what, [{ name }]]),
);
rows(
	CREATE,
	"color",
	BAD_PROJECT_COLORS.map(([what, color]) => [what, [{ name: "Home", color }]]),
);
rows(
	CREATE,
	"parentId",
	BAD_IDS.filter(([, id]) => id !== undefined).map(([what, parentId]) => [
		what,
		[{ name: "Home", parentId }],
	]),
);
rows(CREATE, "input", [
	...NOT_PLAIN_OBJECTS.map(([what, input]): Row => [what, [input]]),
	["without a name", [{ color: "red" }]],
	["an extra key", [{ name: "Home", archived: false }]],
	["parentId null", [{ name: "Home", parentId: null }]],
	["pinned as a string", [{ name: "Home", pinned: "true" }]],
	["pinned as a number", [{ name: "Home", pinned: 1 }]],
]);
rows(
	UPDATE,
	"id",
	BAD_IDS.map(([what, id]) => [what, [id, { name: "Home" }]]),
);
rows(
	UPDATE,
	"name",
	BAD_NAMES.map(([what, name]) => [what, [ID, { name }]]),
);
rows(
	UPDATE,
	"color",
	BAD_PROJECT_COLORS.map(([what, color]) => [what, [ID, { color }]]),
);
rows(
	UPDATE,
	"patch",
	BAD_PROJECT_PATCHES.map(([what, patch]) => [what, [ID, patch]]),
);
rows(
	CREATE_SECTION,
	"projectId",
	BAD_IDS.map(([what, id]) => [what, [id, "Errands"]]),
);
rows(
	CREATE_SECTION,
	"name",
	BAD_NAMES.map(([what, name]) => [what, [ID, name]]),
);
rows(
	RENAME_SECTION,
	"id",
	BAD_IDS.map(([what, id]) => [what, [id, "Errands"]]),
);
rows(
	RENAME_SECTION,
	"name",
	BAD_NAMES.map(([what, name]) => [what, [ID, name]]),
);
rows(
	MOVE,
	"taskId",
	BAD_IDS.map(([what, id]) => [
		what,
		[id, { projectId: ID_2, sectionId: null }, DATE],
	]),
);
rows(
	MOVE,
	"to.projectId",
	BAD_IDS.map(([what, projectId]) => [
		what,
		[ID, { projectId, sectionId: null }, DATE],
	]),
);
rows(
	MOVE,
	"to.sectionId",
	BAD_IDS.map(([what, sectionId]) => [
		what,
		[ID, { projectId: ID_2, sectionId }, DATE],
	]),
);
rows(CREATE, "input with an own __proto__ key on otherwise valid content", [
	["", [JSON.parse('{"name":"Home","__proto__":{"pinned":true}}')]],
]);
rows(UPDATE, "patch with an own __proto__ key on otherwise valid content", [
	["", [ID, JSON.parse('{"pinned":true,"__proto__":{"name":"x"}}')]],
]);
rows(
	UPDATE_LABEL,
	"patch with an own __proto__ key on otherwise valid content",
	[["", [ID, JSON.parse('{"name":"money","__proto__":{"color":"red"}}')]]],
);
rows(MOVE, "to with an own __proto__ key on otherwise valid content", [
	[
		"",
		[
			ID,
			JSON.parse('{"projectId":null,"sectionId":null,"__proto__":{}}'),
			DATE,
		],
	],
]);
rows(MOVE, "to", [
	["with a missing key", [ID, { projectId: ID_2 }, DATE]],
	[
		"with an extra key",
		[ID, { projectId: ID_2, sectionId: null, extra: 1 }, DATE],
	],
	["null", [ID, null, DATE]],
	["an array", [ID, [], DATE]],
	["a Date object", [ID, new Date(0), DATE]],
	["an own __proto__ key", [ID, proto, DATE]],
]);
rows(
	MOVE,
	"date",
	BAD_DATES.map(([what, date]) => [
		what,
		[ID, { projectId: null, sectionId: null }, date],
	]),
);
rows(
	UPDATE_LABEL,
	"id",
	BAD_IDS.map(([what, id]) => [what, [id, { name: "money" }]]),
);
rows(
	UPDATE_LABEL,
	"name",
	BAD_LABEL_NAMES.map(([what, name]) => [what, [ID, { name }]]),
);
rows(
	UPDATE_LABEL,
	"color",
	BAD_LABEL_HUES.map(([what, color]) => [what, [ID, { color }]]),
);
rows(UPDATE_LABEL, "patch", [
	...NOT_PLAIN_OBJECTS.map(([what, patch]): Row => [what, [ID, patch]]),
	["an empty patch", [ID, {}]],
	["an extra key", [ID, { name: "money", pinned: true }]],
]);
for (const [channel, , args] of CHANNELS) {
	if (args.length > 0) {
		rows(channel, "one argument fewer:", [
			[String(args.length - 1), args.slice(0, -1)],
		]);
	}
	rows(channel, "one extra argument:", [
		["a string", [...args, "extra"]],
		["undefined", [...args, undefined]],
	]);
}

describe("registerProjectsHandlers", () => {
	it("REQ-010 registers exactly the fourteen projects channels", () => {
		const { handlers } = registered(true);

		expect([...handlers.keys()].sort()).toStrictEqual([
			"waw:projects:cascade",
			"waw:projects:create",
			"waw:projects:create-section",
			"waw:projects:inbox",
			"waw:projects:list",
			"waw:projects:move",
			"waw:projects:remove",
			"waw:projects:remove-label",
			"waw:projects:remove-section",
			"waw:projects:rename-section",
			"waw:projects:sections",
			"waw:projects:tasks",
			"waw:projects:update",
			"waw:projects:update-label",
		]);
	});

	it.each(CHANNELS.map(([channel, , args]) => [channel, args] as const))(
		"REQ-010 every projects channel refuses an untrusted sender: %s",
		async (channel, args) => {
			const { invoke, log } = registered(false);

			await expectRefused(invoke(channel, ...args), log);
		},
	);

	it.each([
		[CREATE, (p: object) => [p], { name: "Home" }],
		[UPDATE, (p: object) => [ID, p], { name: "Home" }],
		[MOVE, (p: object) => [ID, p, DATE], { projectId: ID_2, sectionId: null }],
		[UPDATE_LABEL, (p: object) => [ID, p], { name: "money" }],
	] as const)(
		"REQ-010 trust is checked before the argument count and before the payload is read: %s",
		async (channel, build, content) => {
			const { invoke, log } = registered(false);
			const { payload, reads } = inspected({ ...content });
			const args = build(payload);

			await expectRefused(invoke(channel, ...args), log);
			await expectRefused(invoke(channel, ...args.slice(1)), log);
			await expectRefused(invoke(channel, ...args, "extra"), log);

			expect(reads).toStrictEqual([]);
		},
	);

	it.each(MALFORMED)(
		"REQ-010 every projects channel refuses malformed input (bad id, bad after, 121-char name, control char, bad colour, extra patch key, non-boolean pinned, bad date) with invalid-input: %s %s",
		async (channel, _what, args) => {
			const { invoke, log } = registered(true);

			await expectInvalid(invoke(channel, ...args), log);
		},
	);

	it("REQ-010 every projects channel forwards valid calls", async () => {
		const { invoke, log } = registered(true);
		const input = { name: "Home", color: "red", pinned: true };
		const patch = { name: "Home", archived: true };
		const to = { projectId: ID_2, sectionId: ID };
		const labelPatch = { name: "money", color: "violet" };
		const calls: [string, unknown[], string][] = [
			[LIST, [DATE], "list"],
			[SECTIONS, [ID], "sections"],
			[TASKS, [ID], "tasks"],
			[CASCADE, [ID], "cascade"],
			[INBOX, [], "inbox"],
			[CREATE, [input], "create"],
			[UPDATE, [ID, patch], "update"],
			[REMOVE, [ID], "remove"],
			[CREATE_SECTION, [ID, "Errands"], "createSection"],
			[RENAME_SECTION, [ID, "Errands"], "renameSection"],
			[REMOVE_SECTION, [ID], "removeSection"],
			[MOVE, [ID, to, DATE], "move"],
			[UPDATE_LABEL, [ID, labelPatch], "updateLabel"],
			[REMOVE_LABEL, [ID], "removeLabel"],
		];

		for (const [channel, args, method] of calls) {
			expect(await invoke(channel, ...args)).toStrictEqual({
				ok: true,
				value: method,
			});
		}

		expect(log).toStrictEqual([
			["list", DATE],
			["sections", ID],
			["tasks", ID],
			["cascade", ID],
			["inbox"],
			["create", { name: "Home", color: "red", pinned: true }],
			["update", ID, { name: "Home", archived: true }],
			["remove", ID],
			["createSection", ID, "Errands"],
			["renameSection", ID, "Errands"],
			["removeSection", ID],
			["move", ID, { projectId: ID_2, sectionId: ID }, DATE],
			["updateLabel", ID, { name: "money", color: "violet" }],
			["removeLabel", ID],
		]);
		const objectArgs = [
			[log[5]?.[1], input],
			[log[6]?.[2], patch],
			[log[11]?.[2], to],
			[log[12]?.[2], labelPatch],
		];
		for (const [sent, original] of objectArgs) {
			expect(sent).not.toBe(original);
		}
	});

	it.each([
		["a 120-char name on create", CREATE, [{ name: "a".repeat(120) }]],
		["a 120-astral-char name on create", CREATE, [{ name: "𝒜".repeat(120) }]],
		["a 120-char name on update", UPDATE, [ID, { name: "a".repeat(120) }]],
		[
			"a 1024-unit name valid once trimmed",
			CREATE,
			[{ name: `${" ".repeat(1020)}Home` }],
		],
		[
			"move to a project",
			MOVE,
			[ID, { projectId: ID_2, sectionId: null }, DATE],
		],
		["a 120-char section name", CREATE_SECTION, [ID, "a".repeat(120)]],
		["a 120-char section rename", RENAME_SECTION, [ID, "a".repeat(120)]],
		["sections(null)", SECTIONS, [null]],
		["update parentId null", UPDATE, [ID, { parentId: null }]],
		["update parentId an id", UPDATE, [ID, { parentId: ID_2 }]],
		["update archived false", UPDATE, [ID, { archived: false }]],
		["move to Inbox", MOVE, [ID, { projectId: null, sectionId: null }, DATE]],
		["updateLabel colour violet", UPDATE_LABEL, [ID, { color: "violet" }]],
		["create parentId an id", CREATE, [{ name: "Home", parentId: ID_2 }]],
	])(
		"REQ-010 every projects channel forwards the accepted boundary: %s",
		async (_what, channel, args) => {
			const { invoke, log } = registered(true);

			await invoke(channel, ...args);

			const method = CHANNELS.find(([name]) => name === channel)?.[1];
			expect(log).toStrictEqual([[method, ...args]]);
		},
	);
});

describe("parseProjectPatch", () => {
	it("REQ-010 parseProjectPatch keeps exactly the known keys", () => {
		const patch = {
			name: "Home",
			color: "red",
			parentId: null,
			pinned: true,
			archived: false,
		};

		const parsed = parseProjectPatch(patch);

		expect(parsed).toStrictEqual({
			name: "Home",
			color: "red",
			parentId: null,
			pinned: true,
			archived: false,
		});
		expect(parsed).not.toBe(patch);
		expect(parseProjectPatch({})).toBeNull();
		expect(parseProjectPatch({ name: "Home", position: 1 })).toBeNull();
		expect(parseProjectPatch({ pinned: "true" })).toBeNull();
	});
});

describe("wireConnection: projects calls", () => {
	it("REQ-010 during shutdown every projects channel refuses", async () => {
		const { ipc, invoke } = fakeIpc();
		const { projects, log } = loggingProjects();
		const unused = () => Promise.reject(new Error("unused"));
		const connection: DesktopConnection = {
			load: unused,
			submit: unused,
			recheck: unused,
			acknowledgeLimited: unused,
			signOut: unused,
			probe: unused,
			discard: () => new Promise<void>(() => undefined),
			tasks: {
				today: unused,
				setCompleted: unused,
				parse: unused,
				cancelParse: async () => undefined,
				create: unused,
			},
			taskDetail: {
				get: unused,
				update: unused,
				remove: unused,
				complete: unused,
				addSubtask: unused,
				labels: unused,
				createLabel: unused,
			},
			projects,
			upcoming: unusedUpcoming(),
			filters: unusedFilters(),
			pairing: { issue: unused },
		};
		const shutdown = wireConnection({
			ipc,
			connection,
			isTrustedSender: () => true,
			quit: () => undefined,
		});
		expect(await invoke(LIST, DATE)).toStrictEqual({
			ok: true,
			value: "list",
		});

		shutdown.onBeforeQuit({ preventDefault: () => undefined });

		const watched = {
			[CREATE]: inspected({ name: "Home" }),
			[UPDATE]: inspected({ name: "Home" }),
			[MOVE]: inspected({ projectId: ID_2, sectionId: null }),
			[UPDATE_LABEL]: inspected({ name: "money" }),
		};
		const watchedArgs: Record<string, unknown[]> = {
			[CREATE]: [watched[CREATE].payload],
			[UPDATE]: [ID, watched[UPDATE].payload],
			[MOVE]: [ID, watched[MOVE].payload, DATE],
			[UPDATE_LABEL]: [ID, watched[UPDATE_LABEL].payload],
		};
		for (const [channel, , args] of CHANNELS) {
			await expect(
				invoke(channel, ...(watchedArgs[channel] ?? args)),
			).rejects.toThrow(/^refused$/);
		}
		expect(log).toStrictEqual([["list", DATE]]);
		expect(Object.values(watched).map((entry) => entry.reads)).toStrictEqual([
			[],
			[],
			[],
			[],
		]);
	});
});
