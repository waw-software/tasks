import { describe, expect, it, vi } from "vitest";
import type { RequestFn } from "../src/connection-types.js";
import {
	PROJECT_COLORS,
	PROJECTS_MAX,
	SECTIONS_MAX,
	SECTIONS_PAGE_MAX,
} from "../src/project-fields.js";
import {
	createProject,
	createSection,
	decodeCascadeCounts,
	decodeInbox,
	decodeProject,
	decodeProjectList,
	decodeProjectTasks,
	decodeSection,
	decodeSectionPage,
	deleteProject,
	deleteSection,
	getCascadeCounts,
	getInbox,
	getProjectTasks,
	LIST_MAX_REPLY_BYTES,
	listProjects,
	listSections,
	renameSection,
	updateProject,
} from "../src/projects-client.js";
import type { ConnectReply } from "../src/reply.js";
import {
	deleteLabel,
	updateLabel,
	updateTask,
} from "../src/task-detail-client.js";
import {
	TASK_MAX_REPLY_BYTES,
	TODAY_MAX_REPLY_BYTES,
	type TasksAuth,
} from "../src/today-client.js";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const P_ID = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const P2_ID = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4e";
const S_ID = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const L_ID = "5a1c2d3e-4b5f-4a6b-9c7d-8e9f0a1b2c3d";
const TOKEN = "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9";
const ORIGIN = "https://tasks.example.com";
const DATE = "2026-11-22";
const CREATED_AT = "2026-11-20T09:00:00.000Z";

const BEARER: TasksAuth = { kind: "bearer", token: TOKEN };
const COOKIE: TasksAuth = { kind: "cookie" };
const INVALID_INPUT = { ok: false, error: "invalid-input" };

const PROJECT = {
	id: P_ID,
	name: "Home",
	color: "blue",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: CREATED_AT,
	openTasks: 3,
};
const SECTION = {
	id: S_ID,
	projectId: P_ID,
	name: "Bills",
	createdAt: CREATED_AT,
};
const LABEL = { id: L_ID, name: "money", color: "amber" };
const LIST = { projects: [PROJECT], counts: { inbox: 2, today: 5 } };
const PAGE = { sections: [SECTION], next: null };
const CASCADE = { tasks: 5, sections: 2, subProjects: 1 };
const INBOX = { tasks: [], count: 0 };
const PROJECT_TASKS = {
	project: PROJECT,
	sections: [{ ...SECTION, tasks: 2 }],
	tasks: [],
	count: 0,
	completed: { tasks: [], count: 0 },
};
const INVALID_RESPONSE = { ok: false, error: "invalid-response" };

function reply(status: number, body?: unknown): ConnectReply {
	return {
		status,
		headers: { get: () => null },
		text: async () => (body === undefined ? "" : JSON.stringify(body)),
	};
}

function answering(response: ConnectReply) {
	const request = vi.fn<RequestFn<null>>();
	request.mockResolvedValue(response);
	return request;
}

type Request = ReturnType<typeof answering>;

/** The url and init of the first request. */
function sent(request: Request) {
	const [url, init] = request.mock.calls[0] ?? ["", undefined];
	return {
		url,
		method: init?.method,
		body: init?.body,
		headers: init?.headers as Record<string, string> | undefined,
		redirect: init?.redirect,
	};
}

describe("projects decoders", () => {
	it("REQ-010 AC-36 decodeProjectList and decodeSectionPage keep an added unknown key out and decode the rest", () => {
		expect(
			decodeProjectList({
				projects: [{ ...PROJECT, added: 1 }],
				counts: { inbox: 2, today: 5, added: 1 },
				added: true,
			}),
		).toStrictEqual({
			projects: [PROJECT],
			counts: { inbox: 2, today: 5 },
		});
		expect(
			decodeSectionPage({
				sections: [{ ...SECTION, added: 1 }],
				next: null,
				added: true,
			}),
		).toStrictEqual({ sections: [SECTION], next: null });
		expect(decodeSectionPage({ sections: [SECTION], next: S_ID })?.next).toBe(
			S_ID,
		);
		const hostile = decodeProject(
			JSON.parse(
				`${JSON.stringify(PROJECT).slice(0, -1)},"__proto__":{"x":1}}`,
			),
		);
		expect(Object.keys(hostile ?? {}).sort()).toStrictEqual([
			"archivedAt",
			"color",
			"createdAt",
			"id",
			"name",
			"openTasks",
			"parentId",
			"pinned",
		]);
		expect(Object.getPrototypeOf(hostile)).toBe(Object.prototype);
		expect("x" in (hostile ?? {})).toBe(false);
	});

	it("decodeProjectTasks keeps each section's tasks count", () => {
		const sections = [
			{ ...SECTION, tasks: 0 },
			{ ...SECTION, id: ID, name: "Repairs", tasks: 3 },
		];

		expect(
			decodeProjectTasks({ ...PROJECT_TASKS, sections })?.sections,
		).toStrictEqual(sections);
	});

	it("refuses a section without tasks or with a negative count", () => {
		for (const bad of [{}, { tasks: -1 }, { tasks: 1.5 }, { tasks: "3" }]) {
			expect(
				decodeProjectTasks({
					...PROJECT_TASKS,
					sections: [{ ...SECTION, ...bad }],
				}),
			).toBeNull();
			expect(
				decodeProjectTasks({
					...PROJECT_TASKS,
					sections: [
						{ ...SECTION, tasks: 2 },
						{ ...SECTION, ...bad },
					],
				}),
			).toBeNull();
		}
		expect(
			decodeSectionPage({ sections: [SECTION], next: null }),
		).toStrictEqual({ sections: [SECTION], next: null });
	});

	it.each<[string, Record<string, unknown>]>([
		["colour pink", { color: "pink" }],
		["colour Blue", { color: "Blue" }],
		["colour 3", { color: 3 }],
		["id x", { id: "x" }],
		["id ../x", { id: "../x" }],
		["parentId x", { parentId: "x" }],
		["pinned string", { pinned: "false" }],
		["archivedAt 30 Feb", { archivedAt: "2026-02-30T00:00:00.000Z" }],
		["createdAt empty", { createdAt: "" }],
		["openTasks -1", { openTasks: -1 }],
		["openTasks 1.5", { openTasks: 1.5 }],
		["name 5", { name: 5 }],
		["openTasks missing", { openTasks: undefined }],
	])("decodeProject refuses a bad colour / id: %s", (_, override) => {
		expect(decodeProject({ ...PROJECT, ...override })).toBeNull();
	});

	it("decodeProject refuses a bad colour / id in the other decoders and keeps the six colours", () => {
		expect(decodeSection({ ...SECTION, projectId: "x" })).toBeNull();
		expect(
			decodeProjectList({
				projects: [PROJECT, { ...PROJECT, id: "x" }],
				counts: { inbox: 0, today: 0 },
			}),
		).toBeNull();
		const many = Array.from({ length: PROJECTS_MAX + 1 }, () => PROJECT);
		expect(
			decodeProjectList({ projects: many, counts: { inbox: 0, today: 0 } }),
		).toBeNull();
		expect(
			decodeProjectList({
				projects: [PROJECT],
				counts: { inbox: -1, today: 0 },
			}),
		).toBeNull();
		expect(decodeSectionPage({ sections: [SECTION], next: "x" })).toBeNull();
		const sections = Array.from(
			{ length: SECTIONS_PAGE_MAX + 1 },
			() => SECTION,
		);
		expect(decodeSectionPage({ sections, next: null })).toBeNull();
		expect(
			decodeCascadeCounts({ tasks: 5, sections: 2, subProjects: -1 }),
		).toBeNull();
		expect(
			decodeCascadeCounts({ tasks: 5, sections: 2, subProjects: 1, added: 1 }),
		).toStrictEqual({ tasks: 5, sections: 2, subProjects: 1 });
		const tooManySections = Array.from({ length: SECTIONS_MAX + 1 }, () => ({
			...SECTION,
			tasks: 0,
		}));
		expect(
			decodeProjectTasks({ ...PROJECT_TASKS, sections: tooManySections }),
		).toBeNull();
		expect(PROJECT_COLORS).toHaveLength(6);
		for (const color of PROJECT_COLORS) {
			expect(decodeProject({ ...PROJECT, color })?.color).toBe(color);
		}
	});
});

describe("projects requests", () => {
	it("createProject body writes only set keys", async () => {
		const request = answering(reply(201, PROJECT));
		await expect(
			createProject(request, null, ORIGIN, BEARER, { name: "Home" }),
		).resolves.toStrictEqual({ ok: true, value: PROJECT });
		expect(sent(request)).toStrictEqual({
			url: "https://tasks.example.com/projects",
			method: "POST",
			body: '{"name":"Home"}',
			redirect: "error",
			headers: {
				accept: "application/json",
				authorization: `Bearer ${TOKEN}`,
				"content-type": "application/json",
			},
		});
		const full = answering(reply(201, PROJECT));
		await createProject(full, null, ORIGIN, BEARER, {
			pinned: true,
			parentId: P2_ID,
			color: "red",
			name: "Home",
		});
		expect(sent(full).body).toBe(
			`{"name":"Home","color":"red","parentId":"${P2_ID}","pinned":true}`,
		);
		const unpinned = answering(reply(201, PROJECT));
		await createProject(unpinned, null, ORIGIN, BEARER, {
			name: "Home",
			pinned: false,
		});
		expect(sent(unpinned).body).toBe('{"name":"Home","pinned":false}');
		for (const input of [
			{ name: "" },
			{ name: "a\u0007" },
			{ name: "a".repeat(121) },
			{ name: "Home", color: "pink" },
			{ name: "Home", parentId: "x" },
		]) {
			const refused = answering(reply(201, PROJECT));
			await expect(
				createProject(refused, null, ORIGIN, BEARER, input as never),
			).resolves.toStrictEqual(INVALID_INPUT);
			expect(refused).not.toHaveBeenCalled();
		}
	});

	it("updateProject body holds exactly the patch keys, null parentId kept", async () => {
		const request = answering(reply(200, PROJECT));
		await updateProject(request, null, ORIGIN, BEARER, P_ID, {
			parentId: null,
		});
		expect(sent(request).url).toBe(`${ORIGIN}/projects/${P_ID}`);
		expect(sent(request).method).toBe("PATCH");
		expect(sent(request).body).toBe('{"parentId":null}');
		const both = answering(reply(200, PROJECT));
		await updateProject(both, null, ORIGIN, BEARER, P_ID, {
			archived: true,
			name: "Work",
		});
		expect(sent(both).body).toBe('{"name":"Work","archived":true}');
		const empty = answering(reply(200, PROJECT));
		await expect(
			updateProject(empty, null, ORIGIN, BEARER, P_ID, {}),
		).resolves.toStrictEqual(INVALID_INPUT);
		expect(empty).not.toHaveBeenCalled();
		const other = answering(reply(200, { ...PROJECT, id: P2_ID }));
		await expect(
			updateProject(other, null, ORIGIN, BEARER, P_ID, { pinned: true }),
		).resolves.toStrictEqual({ ok: false, error: "invalid-response" });
	});

	it("listSections sends after only when non-null", async () => {
		const page = { sections: [SECTION], next: null };
		const first = answering(reply(200, page));
		await expect(
			listSections(first, null, ORIGIN, BEARER, null),
		).resolves.toStrictEqual({ ok: true, value: page });
		expect(sent(first).url).toBe("https://tasks.example.com/sections");
		const next = answering(reply(200, page));
		await expect(
			listSections(next, null, ORIGIN, BEARER, S_ID),
		).resolves.toStrictEqual({ ok: true, value: page });
		expect(sent(next).url).toBe(
			`https://tasks.example.com/sections?after=${S_ID}`,
		);
		for (const after of ["../x", ""]) {
			const refused = answering(reply(200, page));
			await expect(
				listSections(refused, null, ORIGIN, BEARER, after),
			).resolves.toStrictEqual(INVALID_INPUT);
			expect(refused).not.toHaveBeenCalled();
		}
	});

	const CONFLICTS: [
		string,
		(r: Request) => Promise<unknown>,
		unknown,
		string,
	][] = [
		[
			"createProject",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			{ error: "name_taken" },
			"name-taken",
		],
		[
			"createProject",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			{ error: "too_many_projects" },
			"limit-reached",
		],
		[
			"createSection",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			{ error: "too_many_sections" },
			"limit-reached",
		],
		[
			"renameSection",
			(r) => renameSection(r, null, ORIGIN, BEARER, S_ID, "Rent"),
			{ error: "name_taken" },
			"name-taken",
		],
		[
			"updateLabel",
			(r) => updateLabel(r, null, ORIGIN, BEARER, L_ID, { name: "x" }),
			{ error: "name_taken" },
			"name-taken",
		],
		[
			"updateProject",
			(r) => updateProject(r, null, ORIGIN, BEARER, P_ID, { pinned: true }),
			{ error: "parent_archived" },
			"conflict",
		],
		[
			"updateProject",
			(r) => updateProject(r, null, ORIGIN, BEARER, P_ID, { pinned: true }),
			{ error: "conflict" },
			"conflict",
		],
		[
			"createProject",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			undefined,
			"conflict",
		],
		[
			"createProject",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			{ error: 5 },
			"conflict",
		],
		[
			"updateTask (M7)",
			(r) => updateTask(r, null, ORIGIN, BEARER, ID, { title: "Pay" }, DATE),
			{ error: "name_taken" },
			"conflict",
		],
	];

	it.each(CONFLICTS)(
		"409 name_taken → name-taken, too_many_projects → limit-reached, parent_archived → conflict: %s %j → %s",
		async (_, call, body, expected) => {
			await expect(call(answering(reply(409, body)))).resolves.toStrictEqual({
				ok: false,
				error: expected,
			});
		},
	);

	it("deleteProject maps 404 to not-found and 400 to invalid-input", async () => {
		await expect(
			deleteProject(answering(reply(404)), null, ORIGIN, BEARER, P_ID),
		).resolves.toStrictEqual({ ok: false, error: "not-found" });
		await expect(
			deleteProject(answering(reply(400)), null, ORIGIN, BEARER, P_ID),
		).resolves.toStrictEqual(INVALID_INPUT);
	});

	type Row = [
		string,
		(r: Request, auth: TasksAuth, id?: string) => Promise<unknown>,
		string,
		string,
		string | undefined,
		ConnectReply,
		boolean,
		unknown,
	];
	const ROWS: Row[] = [
		[
			"listProjects",
			(r, a) => listProjects(r, null, ORIGIN, a, DATE),
			"GET",
			`/projects?date=${DATE}`,
			undefined,
			reply(200, LIST),
			false,
			{ ok: true, value: LIST },
		],
		[
			"listSections",
			(r, a) => listSections(r, null, ORIGIN, a, null),
			"GET",
			"/sections",
			undefined,
			reply(200, PAGE),
			false,
			{ ok: true, value: PAGE },
		],
		[
			"getProjectTasks",
			(r, a, id = P_ID) => getProjectTasks(r, null, ORIGIN, a, id),
			"GET",
			`/projects/${P_ID}/tasks`,
			undefined,
			reply(200, PROJECT_TASKS),
			true,
			{ ok: true, value: PROJECT_TASKS },
		],
		[
			"getCascadeCounts",
			(r, a, id = P_ID) => getCascadeCounts(r, null, ORIGIN, a, id),
			"GET",
			`/projects/${P_ID}/cascade`,
			undefined,
			reply(200, CASCADE),
			true,
			{ ok: true, value: CASCADE },
		],
		[
			"getInbox",
			(r, a) => getInbox(r, null, ORIGIN, a),
			"GET",
			"/inbox",
			undefined,
			reply(200, INBOX),
			false,
			{ ok: true, value: INBOX },
		],
		[
			"createProject",
			(r, a) => createProject(r, null, ORIGIN, a, { name: "Home" }),
			"POST",
			"/projects",
			'{"name":"Home"}',
			reply(201, PROJECT),
			false,
			{ ok: true, value: PROJECT },
		],
		[
			"updateProject",
			(r, a, id = P_ID) =>
				updateProject(r, null, ORIGIN, a, id, { pinned: true }),
			"PATCH",
			`/projects/${P_ID}`,
			'{"pinned":true}',
			reply(200, PROJECT),
			true,
			{ ok: true, value: PROJECT },
		],
		[
			"deleteProject",
			(r, a, id = P_ID) => deleteProject(r, null, ORIGIN, a, id),
			"DELETE",
			`/projects/${P_ID}`,
			undefined,
			reply(204),
			true,
			{ ok: true, value: null },
		],
		[
			"createSection",
			(r, a, id = P_ID) => createSection(r, null, ORIGIN, a, id, "Bills"),
			"POST",
			"/sections",
			`{"projectId":"${P_ID}","name":"Bills"}`,
			reply(201, SECTION),
			true,
			{ ok: true, value: SECTION },
		],
		[
			"renameSection",
			(r, a, id = S_ID) => renameSection(r, null, ORIGIN, a, id, "Rent"),
			"PATCH",
			`/sections/${S_ID}`,
			'{"name":"Rent"}',
			reply(200, SECTION),
			true,
			{ ok: true, value: SECTION },
		],
		[
			"deleteSection",
			(r, a, id = S_ID) => deleteSection(r, null, ORIGIN, a, id),
			"DELETE",
			`/sections/${S_ID}`,
			undefined,
			reply(204),
			true,
			{ ok: true, value: null },
		],
		[
			"updateLabel",
			(r, a, id = L_ID) =>
				updateLabel(r, null, ORIGIN, a, id, { color: "amber" }),
			"PATCH",
			`/labels/${L_ID}`,
			'{"color":"amber"}',
			reply(200, LABEL),
			true,
			{ ok: true, value: { id: L_ID, name: "money", color: "amber" } },
		],
		[
			"deleteLabel",
			(r, a, id = L_ID) => deleteLabel(r, null, ORIGIN, a, id),
			"DELETE",
			`/labels/${L_ID}`,
			undefined,
			reply(204),
			true,
			{ ok: true, value: null },
		],
	];

	it.each(ROWS)(
		"every call sends the Authorization header from the core and never a token in the URL: %s",
		async (_, call, method, path, body, response, takesId, expected) => {
			const bearer = answering(response);
			await expect(call(bearer, BEARER)).resolves.toStrictEqual(expected);
			expect(bearer).toHaveBeenCalledTimes(1);
			const one = sent(bearer);
			expect(one.url).toBe(`${ORIGIN}${path}`);
			expect(one.method).toBe(method);
			expect(one.body).toBe(body);
			expect(one.redirect).toBe("error");
			expect(one.headers?.authorization).toBe(`Bearer ${TOKEN}`);
			expect(one.url).not.toContain(TOKEN);
			const cookie = answering(response);
			await call(cookie, COOKIE);
			expect(sent(cookie).headers).not.toHaveProperty("authorization");
			if (takesId) {
				const refused = answering(response);
				await expect(call(refused, BEARER, "../x")).resolves.toStrictEqual(
					INVALID_INPUT,
				);
				expect(refused).not.toHaveBeenCalled();
			}
		},
	);

	const WRONG: [string, (r: Request) => Promise<unknown>, ConnectReply][] = [
		[
			"createSection reply for another project",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			reply(201, { ...SECTION, projectId: P2_ID }),
		],
		[
			"renameSection reply for another section",
			(r) => renameSection(r, null, ORIGIN, BEARER, S_ID, "Bills"),
			reply(200, { ...SECTION, id: ID }),
		],
		[
			"updateProject reply for another project",
			(r) => updateProject(r, null, ORIGIN, BEARER, P_ID, { pinned: true }),
			reply(200, { ...PROJECT, id: P2_ID }),
		],
		[
			"updateLabel reply for another label",
			(r) => updateLabel(r, null, ORIGIN, BEARER, L_ID, { color: "amber" }),
			reply(200, { ...LABEL, id: ID }),
		],
		[
			"getProjectTasks reply for another project",
			(r) => getProjectTasks(r, null, ORIGIN, BEARER, P_ID),
			reply(200, { ...PROJECT_TASKS, project: { ...PROJECT, id: P2_ID } }),
		],
		[
			"createProject reply with another name",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			reply(201, { ...PROJECT, name: "Work" }),
		],
		[
			"createProject answered 200",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			reply(200, PROJECT),
		],
		[
			"createSection answered 200",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			reply(200, SECTION),
		],
		[
			"deleteProject answered 200",
			(r) => deleteProject(r, null, ORIGIN, BEARER, P_ID),
			reply(200, {}),
		],
		[
			"deleteSection answered 200",
			(r) => deleteSection(r, null, ORIGIN, BEARER, S_ID),
			reply(200, {}),
		],
		[
			"deleteLabel answered 200",
			(r) => deleteLabel(r, null, ORIGIN, BEARER, L_ID),
			reply(200, {}),
		],
	];

	it.each(WRONG)(
		"a reply for another object or with a wrong status is invalid-response: %s",
		async (_, call, response) => {
			await expect(call(answering(response))).resolves.toStrictEqual(
				INVALID_RESPONSE,
			);
		},
	);

	const REFUSED_WITH_OBJECT: [
		string,
		(r: Request) => Promise<unknown>,
		unknown,
		string,
	][] = [
		[
			"createProject name_taken",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			{ ...PROJECT, error: "name_taken" },
			"name-taken",
		],
		[
			"createProject too_many_projects",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			{ ...PROJECT, error: "too_many_projects" },
			"limit-reached",
		],
		[
			"createSection too_many_sections",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			{ ...SECTION, error: "too_many_sections" },
			"limit-reached",
		],
		[
			"createSection name_taken",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			{ ...SECTION, error: "name_taken" },
			"name-taken",
		],
	];

	it.each(REFUSED_WITH_OBJECT)(
		"a 409 that also carries a project or section is a refusal, not a success: %s",
		async (_, call, body, expected) => {
			await expect(call(answering(reply(409, body)))).resolves.toStrictEqual({
				ok: false,
				error: expected,
			});
		},
	);

	const CAPPED: [
		string,
		(r: Request) => Promise<unknown>,
		number,
		number,
		unknown,
	][] = [
		[
			"listProjects",
			(r) => listProjects(r, null, ORIGIN, BEARER, DATE),
			200,
			LIST_MAX_REPLY_BYTES,
			LIST,
		],
		[
			"listSections",
			(r) => listSections(r, null, ORIGIN, BEARER, null),
			200,
			LIST_MAX_REPLY_BYTES,
			PAGE,
		],
		[
			"getInbox",
			(r) => getInbox(r, null, ORIGIN, BEARER),
			200,
			TODAY_MAX_REPLY_BYTES,
			INBOX,
		],
		[
			"getProjectTasks",
			(r) => getProjectTasks(r, null, ORIGIN, BEARER, P_ID),
			200,
			TODAY_MAX_REPLY_BYTES,
			PROJECT_TASKS,
		],
		[
			"getCascadeCounts",
			(r) => getCascadeCounts(r, null, ORIGIN, BEARER, P_ID),
			200,
			TASK_MAX_REPLY_BYTES,
			CASCADE,
		],
		[
			"createProject",
			(r) => createProject(r, null, ORIGIN, BEARER, { name: "Home" }),
			201,
			TASK_MAX_REPLY_BYTES,
			PROJECT,
		],
		[
			"updateProject",
			(r) => updateProject(r, null, ORIGIN, BEARER, P_ID, { pinned: true }),
			200,
			TASK_MAX_REPLY_BYTES,
			PROJECT,
		],
		[
			"createSection",
			(r) => createSection(r, null, ORIGIN, BEARER, P_ID, "Bills"),
			201,
			TASK_MAX_REPLY_BYTES,
			SECTION,
		],
		[
			"renameSection",
			(r) => renameSection(r, null, ORIGIN, BEARER, S_ID, "Rent"),
			200,
			TASK_MAX_REPLY_BYTES,
			SECTION,
		],
		[
			"updateLabel",
			(r) => updateLabel(r, null, ORIGIN, BEARER, L_ID, { color: "amber" }),
			200,
			TASK_MAX_REPLY_BYTES,
			LABEL,
		],
	];

	it.each(CAPPED)(
		"a reply over its cap is invalid-response: %s",
		async (_, call, status, cap, body) => {
			const padded = { ...(body as object), pad: "x".repeat(cap) };
			expect(size(padded)).toBeGreaterThan(cap);
			await expect(
				call(answering(reply(status, padded))),
			).resolves.toStrictEqual(INVALID_RESPONSE);
		},
		30_000,
	);

	it("a reply above the single-object cap is accepted where the cap is larger", async () => {
		for (const [call, body] of [
			[(r: Request) => listProjects(r, null, ORIGIN, BEARER, DATE), LIST],
			[(r: Request) => listSections(r, null, ORIGIN, BEARER, null), PAGE],
		] as const) {
			const padded = { ...body, pad: "x".repeat(TASK_MAX_REPLY_BYTES) };
			expect(size(padded)).toBeGreaterThan(TASK_MAX_REPLY_BYTES);
			expect(size(padded)).toBeLessThan(LIST_MAX_REPLY_BYTES);
			await expect(call(answering(reply(200, padded)))).resolves.toStrictEqual({
				ok: true,
				value: body,
			});
		}
		const inbox = { ...INBOX, pad: "x".repeat(LIST_MAX_REPLY_BYTES) };
		expect(size(inbox)).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		await expect(
			getInbox(answering(reply(200, inbox)), null, ORIGIN, BEARER),
		).resolves.toStrictEqual({ ok: true, value: INBOX });
	}, 30_000);
});

const A = "\u{1D49C}";
const T = "2026-11-20T09:00:00.000Z";

function id(i: number): string {
	return `3f2b8c1e-9a4d-4e7b-8c2a-${i.toString(16).padStart(12, "0")}`;
}

/** UTF-8 bytes of a string, by code point (independent of the code under test). */
function utf8Bytes(text: string): number {
	let bytes = 0;
	for (const character of text) {
		const code = character.codePointAt(0) ?? 0;
		bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
	}
	return bytes;
}

function size(value: unknown): number {
	return utf8Bytes(JSON.stringify(value));
}

function worstTask(i: number) {
	return {
		id: id(i),
		title: A.repeat(500),
		priority: 4,
		dueDate: "2026-11-22",
		dueTime: "23:59",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=31",
		completedAt: T,
		createdAt: T,
		parentId: null,
		labels: Array.from({ length: 20 }, (_, j) => ({
			id: id(100000 + j),
			name: A.repeat(64),
			color: "violet",
		})),
		subtasks: { done: 100, total: 100 },
		project: { id: id(1), name: A.repeat(120), color: "violet" },
		sectionId: id(9),
	};
}

function worstProject(i: number) {
	return {
		id: id(i),
		name: A.repeat(120),
		color: "violet",
		parentId: id(7),
		pinned: false,
		archivedAt: T,
		createdAt: T,
		openTasks: 500,
	};
}

function worstSection(i: number) {
	return {
		id: id(i),
		projectId: id(7),
		name: A.repeat(120),
		createdAt: T,
	};
}

describe("projects client limits", () => {
	it("REQ-010 T23 boundary: worst-case ProjectList (500 projects, 120 × '𝒜' names), SectionPage (500 sections, 120 × '𝒜'), InboxList (500 tasks with 500 × '𝒜' titles, 20 labels of 64 × '𝒜', a 120 × '𝒜' project) and ProjectTasks (700 such tasks, 200 sections) each encode under their limit and decode", async () => {
		const list = {
			projects: Array.from({ length: 500 }, (_, i) => worstProject(i)),
			counts: { inbox: 500, today: 1000 },
		};
		const page = {
			sections: Array.from({ length: 500 }, (_, i) => worstSection(i)),
			next: id(499),
		};
		const inbox = {
			tasks: Array.from({ length: 500 }, (_, i) => worstTask(i)),
			count: 500,
		};
		const projectTasks = {
			project: { ...worstProject(1), parentId: null },
			sections: Array.from({ length: 200 }, (_, i) => ({
				...worstSection(i),
				tasks: 500,
			})),
			tasks: Array.from({ length: 500 }, (_, i) => worstTask(i)),
			count: 500,
			completed: {
				tasks: Array.from({ length: 200 }, (_, i) => worstTask(1000 + i)),
				count: 200,
			},
		};
		expect(LIST_MAX_REPLY_BYTES).toBe(1_048_576);
		expect(size(list)).toBeGreaterThan(350_000);
		expect(size(list)).toBeLessThan(LIST_MAX_REPLY_BYTES);
		expect(size(page)).toBeGreaterThan(310_000);
		expect(size(page)).toBeLessThan(LIST_MAX_REPLY_BYTES);
		expect(size(inbox)).toBeGreaterThan(4_700_000);
		expect(size(inbox)).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		expect(size(projectTasks)).toBeGreaterThan(6_700_000);
		expect(size(projectTasks)).toBeLessThan(TODAY_MAX_REPLY_BYTES);
		expect(TASK_MAX_REPLY_BYTES).toBeLessThan(TODAY_MAX_REPLY_BYTES);

		const decodedList = decodeProjectList(list);
		expect(decodedList?.projects).toHaveLength(500);
		expect(decodedList?.projects[0]?.name).toBe(A.repeat(120));
		expect(decodeSectionPage(page)?.sections).toHaveLength(500);
		const decodedInbox = decodeInbox(inbox);
		expect(decodedInbox?.tasks).toHaveLength(500);
		expect(decodedInbox?.tasks[0]?.project).toStrictEqual({
			id: id(1),
			name: A.repeat(120),
			color: "violet",
		});
		expect(decodedInbox?.tasks[0]?.labels).toHaveLength(20);
		const decodedTasks = decodeProjectTasks(projectTasks);
		expect(decodedTasks?.tasks).toHaveLength(500);
		expect(decodedTasks?.completed.tasks).toHaveLength(200);
		expect(decodedTasks?.sections).toHaveLength(200);
		expect(decodedTasks?.count).toBe(500);

		const through = [
			listProjects(answering(reply(200, list)), null, ORIGIN, BEARER, DATE),
			listSections(answering(reply(200, page)), null, ORIGIN, BEARER, null),
			getInbox(answering(reply(200, inbox)), null, ORIGIN, BEARER),
			getProjectTasks(
				answering(reply(200, projectTasks)),
				null,
				ORIGIN,
				BEARER,
				id(1),
			),
		];
		for (const result of await Promise.all(through)) {
			expect(result.ok).toBe(true);
		}
		await expect(
			listProjects(
				answering(
					reply(200, { ...list, pad: "x".repeat(LIST_MAX_REPLY_BYTES) }),
				),
				null,
				ORIGIN,
				BEARER,
				DATE,
			),
		).resolves.toStrictEqual({ ok: false, error: "invalid-response" });
	}, 30_000);

	it("the projects client loads no TypeBox at runtime", async () => {
		vi.resetModules();
		vi.doMock("typebox", () => {
			throw new Error("typebox at runtime");
		});
		try {
			await expect(import("../src/projects-client.js")).resolves.toMatchObject({
				decodeProjectList: expect.any(Function),
			});
			// The negative control: a module that does load TypeBox fails here.
			await expect(import("../src/tasks.js")).rejects.toThrow();
		} finally {
			vi.doUnmock("typebox");
			vi.resetModules();
		}
	});
});
