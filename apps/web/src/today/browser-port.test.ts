import type {
	ProjectsBridge,
	TaskDetailBridge,
} from "@waw/api-contract/connect";
import { TODAY_MAX_REPLY_BYTES } from "@waw/api-contract/today";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createBrowserFiltersPort,
	createBrowserProjectsPort,
	createBrowserTaskDetailPort,
	createBrowserTodayPort,
	createBrowserUpcomingPort,
} from "./browser-port.ts";
import { FIXTURE_DATE, fixtureTask, mixedData } from "./today-fixtures.ts";

const origin = "https://tasks.example.com";
const id = "3f2b8c1e-9a4d-4e6b-8c2a-1d5f7a9b0c3e";
const query = { date: FIXTURE_DATE, tz: "Europe/Kyiv" };
/** The keys decodeTask fills for a task the server sent without the M7 or M8 keys. */
const M7_DEFAULTS = {
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	project: null,
	sectionId: null,
};

const done = fixtureTask({
	id,
	title: "Pay rent",
	completedAt: "2026-11-22T09:00:00.000Z",
});
const open = fixtureTask({ id, title: "Pay rent" });

type Answer = { status: number; body: unknown } | Error;

/** Answers the requests in order and records each one. */
function fakeFetcher(...answers: Answer[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		const answer = answers.shift();
		if (answer === undefined) throw new Error("unexpected request");
		if (answer instanceof Error) throw answer;
		return new Response(JSON.stringify(answer.body), { status: answer.status });
	};
	return { calls, fetcher };
}

function expectCookieRequest(init: RequestInit | undefined, method: string) {
	expect(init?.method).toBe(method);
	expect(init?.credentials).toBe("same-origin");
	expect(init?.cache).toBe("no-store");
	expect(init?.redirect).toBe("error");
	expect(new Headers(init?.headers).has("authorization")).toBe(false);
}

afterEach(() => {
	vi.useRealTimers();
});

describe("createBrowserTodayPort", () => {
	it("REQ-004 today sends GET <origin>/today?date=…&tz=… with credentials same-origin, cache no-store, redirect error and no Authorization header", async () => {
		const { calls, fetcher } = fakeFetcher({ status: 200, body: mixedData });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/today?date=2026-11-22&tz=Europe%2FKyiv",
		]);
		expectCookieRequest(calls[0]?.init, "GET");
		expect(result).toMatchObject({ ok: true, value: { date: "2026-11-22" } });
	});

	it("REQ-004 setCompleted(id, true) POSTs …/tasks/<id>/complete and (id, false) POSTs …/uncomplete, with the cookie and no Authorization", async () => {
		const { calls, fetcher } = fakeFetcher(
			{ status: 200, body: done },
			{ status: 200, body: open },
		);
		const port = createBrowserTodayPort(origin, fetcher);

		const completed = await port.setCompleted(id, true);
		const uncompleted = await port.setCompleted(id, false);

		expect(calls.map((call) => call.url)).toEqual([
			`https://tasks.example.com/tasks/${id}/complete`,
			`https://tasks.example.com/tasks/${id}/uncomplete`,
		]);
		expectCookieRequest(calls[0]?.init, "POST");
		expectCookieRequest(calls[1]?.init, "POST");
		expect(completed).toEqual({ ok: true, value: { ...done, ...M7_DEFAULTS } });
		expect(uncompleted).toEqual({
			ok: true,
			value: { ...open, ...M7_DEFAULTS },
		});
	});

	it('REQ-004 a 401 {error:"unauthorized"} is unauthorized', async () => {
		const refusal = { status: 401, body: { error: "unauthorized" } };
		const { fetcher } = fakeFetcher(refusal, refusal);
		const port = createBrowserTodayPort(origin, fetcher);

		const expected = { ok: false, error: "unauthorized" };
		expect(await port.today(query)).toEqual(expected);
		expect(await port.setCompleted(id, true)).toEqual(expected);
	});

	it('a 403 {error:"csrf_forbidden"} on setCompleted is csrf-forbidden', async () => {
		const { fetcher } = fakeFetcher({
			status: 403,
			body: { error: "csrf_forbidden" },
		});

		const result = await createBrowserTodayPort(origin, fetcher).setCompleted(
			id,
			true,
		);

		expect(result).toEqual({ ok: false, error: "csrf-forbidden" });
	});

	it("a fetcher that rejects is unreachable", async () => {
		const { fetcher } = fakeFetcher(
			new TypeError("Failed to fetch"),
			new TypeError("Failed to fetch"),
		);
		const port = createBrowserTodayPort(origin, fetcher);

		const expected = { ok: false, error: "unreachable" };
		await expect(port.today(query)).resolves.toEqual(expected);
		await expect(port.setCompleted(id, true)).resolves.toEqual(expected);
	});

	it("REQ-004 a reply whose body stalls is unreachable after the timeout", async () => {
		vi.useFakeTimers();
		let signal: AbortSignal | undefined;
		const fetcher = async (_url: string, init: RequestInit) => {
			signal = init.signal ?? undefined;
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('{"date":"2026-'));
					signal?.addEventListener("abort", () => {
						controller.error(new DOMException("aborted", "AbortError"));
					});
				},
			});
			return new Response(body, { status: 200 });
		};

		let settled = false;
		const pending = createBrowserTodayPort(origin, fetcher)
			.today(query)
			.then((result) => {
				settled = true;
				return result;
			});
		await vi.advanceTimersByTimeAsync(9_999);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		expect(await pending).toEqual({ ok: false, error: "unreachable" });
		expect(signal?.aborted).toBe(true);
	});

	it("a Today reply over 3 MiB is invalid-response", async () => {
		// A valid Today reply: only its size is wrong.
		const unpadded = JSON.stringify({ ...mixedData, pad: "" }).length;
		const body = {
			...mixedData,
			pad: "x".repeat(TODAY_MAX_REPLY_BYTES + 1 - unpadded),
		};
		const { fetcher } = fakeFetcher({ status: 200, body });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(result).toEqual({ ok: false, error: "invalid-response" });
	});

	it("the signal is aborted once the exchange is over", async () => {
		const { calls, fetcher } = fakeFetcher({ status: 200, body: mixedData });

		const result = await createBrowserTodayPort(origin, fetcher).today(query);

		expect(result.ok).toBe(true);
		expect(calls[0]?.init.signal?.aborted).toBe(true);
	});
});

describe("createBrowserTodayPort setCompleted date", () => {
	it("REQ-003 AC-13 setCompleted with a date posts {date} with the cookie", async () => {
		const { calls, fetcher } = fakeFetcher(
			{ status: 200, body: done },
			{ status: 200, body: done },
		);
		const port = createBrowserTodayPort(origin, fetcher);

		await port.setCompleted(id, true, "2026-11-22");
		await port.setCompleted(id, true);

		expect(calls.map((call) => call.url)).toEqual([
			`https://tasks.example.com/tasks/${id}/complete`,
			`https://tasks.example.com/tasks/${id}/complete`,
		]);
		expectCookieRequest(calls[0]?.init, "POST");
		expect(calls[0]?.init.body).toBe('{"date":"2026-11-22"}');
		expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe(
			"application/json",
		);
		expectCookieRequest(calls[1]?.init, "POST");
		expect(calls[1]?.init.body).toBeUndefined();
		expect(new Headers(calls[1]?.init.headers).has("content-type")).toBe(false);
	});
});

const parentId = "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f60";
const detailBody = {
	...open,
	...M7_DEFAULTS,
	subtaskItems: [],
	nextDueDate: null,
	section: null,
};
const label = { id: parentId, name: "money", color: "green" };
const subtask = { ...open, ...M7_DEFAULTS, parentId };

/** One row per detail call: the request it sends and what its reply decodes to. */
const detailRows: {
	name: string;
	call: (port: TaskDetailBridge) => Promise<unknown>;
	method: string;
	url: string;
	body: string | undefined;
	answer: { status: number; body: unknown };
	value: unknown;
}[] = [
	{
		name: "get",
		call: (port) => port.get(id, FIXTURE_DATE),
		method: "GET",
		url: `${origin}/tasks/${id}?date=2026-11-22`,
		body: undefined,
		answer: { status: 200, body: detailBody },
		value: detailBody,
	},
	{
		name: "update",
		call: (port) => port.update(id, { priority: 1 }, FIXTURE_DATE),
		method: "PATCH",
		url: `${origin}/tasks/${id}?date=2026-11-22`,
		body: '{"priority":1}',
		answer: { status: 200, body: detailBody },
		value: detailBody,
	},
	{
		name: "remove",
		call: (port) => port.remove(id),
		method: "DELETE",
		url: `${origin}/tasks/${id}`,
		body: undefined,
		answer: { status: 204, body: undefined },
		value: null,
	},
	{
		name: "complete",
		call: (port) => port.complete(id, true, FIXTURE_DATE),
		method: "POST",
		url: `${origin}/tasks/${id}/complete`,
		body: '{"date":"2026-11-22"}',
		answer: { status: 200, body: { ...done, nextOccurrence: null } },
		value: { task: { ...done, ...M7_DEFAULTS }, next: null },
	},
	{
		name: "complete false",
		call: (port) => port.complete(id, false, FIXTURE_DATE),
		method: "POST",
		url: `${origin}/tasks/${id}/uncomplete`,
		body: '{"date":"2026-11-22"}',
		answer: { status: 200, body: { ...open, nextOccurrence: null } },
		value: { task: { ...open, ...M7_DEFAULTS }, next: null },
	},
	{
		name: "addSubtask",
		call: (port) => port.addSubtask(parentId, "Fold"),
		method: "POST",
		url: `${origin}/tasks`,
		body: `{"title":"Fold","parentId":"${parentId}"}`,
		answer: { status: 201, body: subtask },
		value: subtask,
	},
	{
		name: "labels",
		call: (port) => port.labels(),
		method: "GET",
		url: `${origin}/labels`,
		body: undefined,
		answer: { status: 200, body: { labels: [{ ...label, openTasks: 2 }] } },
		value: [{ ...label, openTasks: 2, tasks: 2 }],
	},
	{
		name: "createLabel",
		call: (port) => port.createLabel("money"),
		method: "POST",
		url: `${origin}/labels`,
		body: '{"name":"money"}',
		answer: { status: 201, body: label },
		value: label,
	},
];

describe("createBrowserTaskDetailPort", () => {
	it.each(detailRows.map((row) => [row.name, row] as const))(
		"REQ-002 detail calls use same-origin credentials and no Authorization: %s",
		async (_name, row) => {
			const { calls, fetcher } = fakeFetcher(row.answer);

			const result = await row.call(
				createBrowserTaskDetailPort(origin, fetcher),
			);

			expect(calls.map((call) => call.url)).toEqual([row.url]);
			expectCookieRequest(calls[0]?.init, row.method);
			expect(calls[0]?.init.body).toBe(row.body);
			expect(result).toEqual({ ok: true, value: row.value });
		},
	);
});

const projectId = "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f61";
const sectionId = "0197b2c4-5a6e-7c31-9f0a-1b2c3d4e5f62";
const project = {
	id: projectId,
	name: "Home",
	color: "green",
	parentId: null,
	pinned: false,
	archivedAt: null,
	createdAt: "2026-11-01T08:00:00.000Z",
	openTasks: 0,
};
const pinnedProject = { ...project, pinned: true };
const section = {
	id: sectionId,
	projectId,
	name: "Errands",
	createdAt: "2026-11-01T08:00:00.000Z",
};
const noTasks = { tasks: [], count: 0 };
const projectTasks = {
	project,
	sections: [{ ...section, tasks: 0 }],
	...noTasks,
	completed: noTasks,
};
const movedBody = detailBody;

/** One row per projects call: the request it sends and what its reply decodes to. */
const projectRows: {
	name: string;
	call: (port: ProjectsBridge) => Promise<unknown>;
	method: string;
	url: string;
	body: string | undefined;
	answer: { status: number; body: unknown };
	value: unknown;
}[] = [
	{
		name: "list",
		call: (port) => port.list(FIXTURE_DATE),
		method: "GET",
		url: `${origin}/projects?date=2026-11-22`,
		body: undefined,
		answer: {
			status: 200,
			body: { projects: [project], counts: { inbox: 1, today: 2 } },
		},
		value: { projects: [project], counts: { inbox: 1, today: 2 } },
	},
	{
		name: "sections first page",
		call: (port) => port.sections(null),
		method: "GET",
		url: `${origin}/sections`,
		body: undefined,
		answer: { status: 200, body: { sections: [section], next: null } },
		value: { sections: [section], next: null },
	},
	{
		name: "sections after",
		call: (port) => port.sections(sectionId),
		method: "GET",
		url: `${origin}/sections?after=${sectionId}`,
		body: undefined,
		answer: { status: 200, body: { sections: [section], next: null } },
		value: { sections: [section], next: null },
	},
	{
		name: "tasks",
		call: (port) => port.tasks(projectId),
		method: "GET",
		url: `${origin}/projects/${projectId}/tasks`,
		body: undefined,
		answer: { status: 200, body: projectTasks },
		value: projectTasks,
	},
	{
		name: "cascade",
		call: (port) => port.cascade(projectId),
		method: "GET",
		url: `${origin}/projects/${projectId}/cascade`,
		body: undefined,
		answer: { status: 200, body: { tasks: 3, sections: 1, subProjects: 0 } },
		value: { tasks: 3, sections: 1, subProjects: 0 },
	},
	{
		name: "inbox",
		call: (port) => port.inbox(),
		method: "GET",
		url: `${origin}/inbox`,
		body: undefined,
		answer: { status: 200, body: noTasks },
		value: noTasks,
	},
	{
		name: "create",
		call: (port) => port.create({ name: "Home" }),
		method: "POST",
		url: `${origin}/projects`,
		body: '{"name":"Home"}',
		answer: { status: 201, body: project },
		value: project,
	},
	{
		name: "update",
		call: (port) => port.update(projectId, { pinned: true }),
		method: "PATCH",
		url: `${origin}/projects/${projectId}`,
		body: '{"pinned":true}',
		answer: { status: 200, body: pinnedProject },
		value: pinnedProject,
	},
	{
		name: "remove",
		call: (port) => port.remove(projectId),
		method: "DELETE",
		url: `${origin}/projects/${projectId}`,
		body: undefined,
		answer: { status: 204, body: undefined },
		value: null,
	},
	{
		name: "createSection",
		call: (port) => port.createSection(projectId, "Errands"),
		method: "POST",
		url: `${origin}/sections`,
		body: `{"projectId":"${projectId}","name":"Errands"}`,
		answer: { status: 201, body: section },
		value: section,
	},
	{
		name: "renameSection",
		call: (port) => port.renameSection(sectionId, "Errands"),
		method: "PATCH",
		url: `${origin}/sections/${sectionId}`,
		body: '{"name":"Errands"}',
		answer: { status: 200, body: section },
		value: section,
	},
	{
		name: "removeSection",
		call: (port) => port.removeSection(sectionId),
		method: "DELETE",
		url: `${origin}/sections/${sectionId}`,
		body: undefined,
		answer: { status: 204, body: undefined },
		value: null,
	},
	{
		name: "move",
		call: (port) => port.move(id, { projectId, sectionId: null }, FIXTURE_DATE),
		method: "PATCH",
		url: `${origin}/tasks/${id}?date=2026-11-22`,
		body: `{"projectId":"${projectId}","sectionId":null}`,
		answer: { status: 200, body: movedBody },
		value: movedBody,
	},
	{
		name: "updateLabel",
		call: (port) => port.updateLabel(label.id, { name: "money" }),
		method: "PATCH",
		url: `${origin}/labels/${label.id}`,
		body: '{"name":"money"}',
		answer: { status: 200, body: label },
		value: label,
	},
	{
		name: "removeLabel",
		call: (port) => port.removeLabel(label.id),
		method: "DELETE",
		url: `${origin}/labels/${label.id}`,
		body: undefined,
		answer: { status: 204, body: undefined },
		value: null,
	},
];

describe("createBrowserProjectsPort", () => {
	it.each(projectRows.map((row) => [row.name, row] as const))(
		"REQ-010 uses the cookie and the own origin, never a token: %s",
		async (_name, row) => {
			const { calls, fetcher } = fakeFetcher(row.answer);

			const result = await row.call(createBrowserProjectsPort(origin, fetcher));

			expect(calls.map((call) => call.url)).toEqual([row.url]);
			expect(calls[0]?.url.startsWith(`${origin}/`)).toBe(true);
			expect(calls[0]?.url).not.toContain("token");
			expectCookieRequest(calls[0]?.init, row.method);
			expect(calls[0]?.init.body).toBe(row.body);
			expect(result).toEqual({ ok: true, value: row.value });
		},
	);

	const invalid = { ok: false, error: "invalid-response" };
	const decodeRows: {
		name: string;
		call: (port: ProjectsBridge) => Promise<unknown>;
		method: string;
		answer: { status: number; body: unknown };
		result: unknown;
	}[] = [
		{
			name: "list drops a key the project does not own",
			call: (port) => port.list(FIXTURE_DATE),
			method: "GET",
			answer: {
				status: 200,
				body: {
					projects: [{ ...project, secret: "x" }],
					counts: { inbox: 1, today: 2 },
				},
			},
			result: {
				ok: true,
				value: { projects: [project], counts: { inbox: 1, today: 2 } },
			},
		},
		{
			name: "create refuses a colour outside the six",
			call: (port) => port.create({ name: "Home" }),
			method: "POST",
			answer: { status: 201, body: { ...project, color: "pink" } },
			result: invalid,
		},
		{
			name: "sections refuses a page whose sections is not a list",
			call: (port) => port.sections(null),
			method: "GET",
			answer: { status: 200, body: { sections: "x", next: null } },
			result: invalid,
		},
		{
			name: "cascade refuses a negative count",
			call: (port) => port.cascade(projectId),
			method: "GET",
			answer: {
				status: 200,
				body: { tasks: -1, sections: 0, subProjects: 0 },
			},
			result: invalid,
		},
	];

	it.each(decodeRows.map((row) => [row.name, row] as const))(
		"REQ-010 the projects port decodes replies: %s",
		async (_name, row) => {
			const { calls, fetcher } = fakeFetcher(row.answer);

			const result = await row.call(createBrowserProjectsPort(origin, fetcher));

			expectCookieRequest(calls[0]?.init, row.method);
			expect(result).toStrictEqual(row.result);
		},
	);
});

describe("createBrowserFiltersPort", () => {
	it("REQ-004 the browser port sends POST /search and GET /filters?date= with credentials same-origin", async () => {
		const { calls, fetcher } = fakeFetcher(
			{
				status: 200,
				body: {
					open: { tasks: [], count: 0 },
					completed: { tasks: [], count: 0 },
				},
			},
			{ status: 200, body: { filters: [] } },
		);
		const port = createBrowserFiltersPort(fetcher, origin);

		const searched = await port.search({
			conditions: { text: "rent" },
			date: "2026-12-06",
		});

		expect(calls[0]?.url).toBe("https://tasks.example.com/search");
		expectCookieRequest(calls[0]?.init, "POST");
		expect(JSON.parse(String(calls[0]?.init.body))).toStrictEqual({
			conditions: { text: "rent" },
			date: "2026-12-06",
		});
		expect(searched).toStrictEqual({
			ok: true,
			value: {
				open: { tasks: [], count: 0 },
				completed: { tasks: [], count: 0 },
			},
		});

		const listed = await port.list("2026-12-06");

		expect(calls[1]?.url).toBe(
			"https://tasks.example.com/filters?date=2026-12-06",
		);
		expectCookieRequest(calls[1]?.init, "GET");
		expect(listed).toStrictEqual({ ok: true, value: [] });
	});

	it("REQ-004 the browser filters port refuses a non-uuid id without a request and encodes the date", async () => {
		const { calls, fetcher } = fakeFetcher({
			status: 200,
			body: { filters: [] },
		});
		const port = createBrowserFiltersPort(fetcher, origin);

		const refused = await port.tasks("../x", "2026-12-06");

		expect(refused).toStrictEqual({ ok: false, error: "invalid-input" });
		expect(calls).toHaveLength(0);

		await port.list("2026-12-06&x=1");

		expect(calls[0]?.url.endsWith("filters?date=2026-12-06%26x%3D1")).toBe(
			true,
		);
	});
});

describe("createBrowserUpcomingPort", () => {
	it("REQ-004 the browser port sends GET /upcoming with credentials same-origin", async () => {
		const days = [
			{ date: "2026-11-23", tasks: [], count: 0 },
			{ date: "2026-11-24", tasks: [], count: 0 },
			{ date: "2026-11-25", tasks: [], count: 0 },
			{ date: "2026-11-26", tasks: [], count: 0 },
			{ date: "2026-11-27", tasks: [], count: 0 },
			{ date: "2026-11-28", tasks: [], count: 0 },
			{ date: "2026-11-29", tasks: [], count: 0 },
		];
		const { calls, fetcher } = fakeFetcher({
			status: 200,
			body: {
				from: "2026-11-23",
				extra: "x",
				days: [{ ...days[0], extra: "y" }, ...days.slice(1)],
			},
		});

		const result = await createBrowserUpcomingPort(fetcher, origin).week({
			from: "2026-11-23",
			days: 7,
		});

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/upcoming?from=2026-11-23&days=7",
		]);
		expectCookieRequest(calls[0]?.init, "GET");
		expect(result).toStrictEqual({
			ok: true,
			value: { from: "2026-11-23", days },
		});
	});

	it("REQ-004 the browser port answers invalid-response for a week that is not the one asked", async () => {
		const { fetcher } = fakeFetcher({
			status: 200,
			body: {
				from: "2026-11-24",
				days: [
					{ date: "2026-11-24", tasks: [], count: 0 },
					{ date: "2026-11-25", tasks: [], count: 0 },
					{ date: "2026-11-26", tasks: [], count: 0 },
					{ date: "2026-11-27", tasks: [], count: 0 },
					{ date: "2026-11-28", tasks: [], count: 0 },
					{ date: "2026-11-29", tasks: [], count: 0 },
					{ date: "2026-11-30", tasks: [], count: 0 },
				],
			},
		});

		const result = await createBrowserUpcomingPort(fetcher, origin).week({
			from: "2026-11-23",
			days: 7,
		});

		expect(result).toStrictEqual({ ok: false, error: "invalid-response" });
	});
});

const parseBody = { text: "Buy milk tomorrow", date: "2026-11-22" };
const unreachable = { ok: false, error: "unreachable" };

function echoView(text: string) {
	return {
		text,
		title: text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
	};
}

type Step = Answer | "hold" | "never";

/**
 * Plays the calls in order: an answer replies at once, "hold" settles on
 * release(), "never" ignores its signal and never settles.
 */
function scriptedFetcher(...steps: Step[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const releases = new Map<number, (response: Response) => void>();
	/** For each call: whether every earlier call's signal was aborted when it started. */
	const earlierAborted: boolean[][] = [];
	const fetcher = async (url: string, init: RequestInit) => {
		const index = calls.length;
		earlierAborted.push(
			calls.map((call) => call.init.signal?.aborted === true),
		);
		calls.push({ url, init });
		const step = steps.shift();
		if (step === undefined) throw new Error("unexpected request");
		if (step === "never") return new Promise<Response>(() => {});
		if (step === "hold") {
			return new Promise<Response>((resolve) => {
				releases.set(index, resolve);
			});
		}
		if (step instanceof Error) throw step;
		return new Response(JSON.stringify(step.body), { status: step.status });
	};
	return {
		calls,
		earlierAborted,
		fetcher,
		release: (index: number, response: Response) =>
			releases.get(index)?.(response),
	};
}

/**
 * A response that counts every way its body is consumed: text(), json(),
 * arrayBuffer(), blob(), formData() and a reader's read(). Cancelling or
 * releasing a reader does not count.
 */
function countedResponse(status: number, body: unknown) {
	const counter = { reads: 0 };
	const response = new Response(JSON.stringify(body), { status });
	const real = response.body;
	if (real === null) throw new Error("no body");
	for (const name of [
		"text",
		"json",
		"arrayBuffer",
		"blob",
		"formData",
	] as const) {
		const original = response[name].bind(response);
		Object.defineProperty(response, name, {
			value: () => {
				counter.reads += 1;
				return original();
			},
		});
	}
	Object.defineProperty(response, "body", {
		value: {
			getReader: () => {
				const reader = real.getReader();
				return {
					read: () => {
						counter.reads += 1;
						return reader.read();
					},
					cancel: (reason?: unknown) => reader.cancel(reason),
					releaseLock: () => reader.releaseLock(),
				};
			},
		},
	});
	return { response, counter };
}

async function flush(): Promise<void> {
	for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
}

describe("createBrowserTodayPort quick add", () => {
	it("REQ-005 a second parse aborts the first fetch's signal", async () => {
		vi.useFakeTimers();
		const { calls, earlierAborted, fetcher } = scriptedFetcher("never", "hold");
		const port = createBrowserTodayPort(origin, fetcher);

		const first = port.parse(parseBody);
		await flush();
		const second = port.parse(parseBody);
		await flush();

		// Already aborted when the second fetch started.
		expect(earlierAborted[1]).toEqual([true]);
		expect(calls[0]?.init.signal?.aborted).toBe(true);
		await expect(first).resolves.toEqual(unreachable);
		expect(calls[1]?.init.signal?.aborted).toBe(false);

		await port.cancelParse();

		expect(calls[1]?.init.signal?.aborted).toBe(true);
		await expect(second).resolves.toEqual(unreachable);
	});

	it("REQ-005 cancelParse aborts the in-flight parse; with nothing in flight it resolves", async () => {
		vi.useFakeTimers();
		const { calls, fetcher } = scriptedFetcher("hold", {
			status: 200,
			body: echoView(parseBody.text),
		});
		const port = createBrowserTodayPort(origin, fetcher);

		const held = port.parse(parseBody);
		await flush();
		await expect(port.cancelParse()).resolves.toBeUndefined();

		await expect(held).resolves.toEqual(unreachable);
		expect(calls[0]?.init.signal?.aborted).toBe(true);

		await expect(port.cancelParse()).resolves.toBeUndefined();
		await expect(port.parse(parseBody)).resolves.toEqual({
			ok: true,
			value: echoView(parseBody.text),
		});
		expect(calls).toHaveLength(2);
	});

	it("REQ-005 a late response of an aborted parse is discarded without its body being read", async () => {
		vi.useFakeTimers();
		const { fetcher, release } = scriptedFetcher("hold");
		const port = createBrowserTodayPort(origin, fetcher);
		const late = countedResponse(200, echoView(parseBody.text));

		const parse = port.parse(parseBody);
		await flush();
		await port.cancelParse();
		release(0, late.response);
		await flush();

		await expect(parse).resolves.toEqual(unreachable);
		expect(late.counter.reads).toBe(0);
	});

	it("REQ-005 parse posts {text,date} to <origin>/parse with the cookie and no Authorization", async () => {
		const { calls, fetcher } = fakeFetcher({
			status: 200,
			body: echoView(parseBody.text),
		});

		const result = await createBrowserTodayPort(origin, fetcher).parse(
			parseBody,
		);

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/parse",
		]);
		expectCookieRequest(calls[0]?.init, "POST");
		expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe(
			"application/json",
		);
		expect(calls[0]?.init.body).toBe(
			'{"text":"Buy milk tomorrow","date":"2026-11-22"}',
		);
		expect(result).toEqual({ ok: true, value: echoView(parseBody.text) });
	});

	it("REQ-005 create sends same-origin credentials, no Authorization, and only the set keys", async () => {
		const created = fixtureTask({
			id,
			title: "Buy milk",
			dueDate: "2026-11-22",
		});
		const { calls, fetcher } = fakeFetcher({ status: 201, body: created });

		const result = await createBrowserTodayPort(origin, fetcher).create({
			title: "Buy milk",
			dueDate: "2026-11-22",
		});

		expect(calls.map((call) => call.url)).toEqual([
			"https://tasks.example.com/tasks",
		]);
		expectCookieRequest(calls[0]?.init, "POST");
		expect(calls[0]?.init.body).toBe(
			'{"title":"Buy milk","dueDate":"2026-11-22"}',
		);
		expect(result).toEqual({
			ok: true,
			value: {
				id,
				title: "Buy milk",
				priority: 4,
				dueDate: "2026-11-22",
				dueTime: null,
				recurrence: null,
				completedAt: null,
				createdAt: "2026-11-01T08:00:00.000Z",
				...M7_DEFAULTS,
			},
		});
	});

	it("REQ-005 a parse or cancelParse does not abort a create in flight", async () => {
		vi.useFakeTimers();
		const { calls, fetcher, release } = scriptedFetcher("hold", "hold", {
			status: 200,
			body: echoView(parseBody.text),
		});
		const port = createBrowserTodayPort(origin, fetcher);
		const task = fixtureTask({ id, title: "Buy milk" });

		const created = port.create({ title: "Buy milk" });
		await flush();
		const first = port.parse(parseBody);
		await flush();
		// A second parse supersedes the held one while the create is held.
		await port.parse(parseBody);
		await port.cancelParse();

		await expect(first).resolves.toEqual(unreachable);
		expect(calls[1]?.init.signal?.aborted).toBe(true);
		expect(calls[0]?.init.signal?.aborted).toBe(false);
		release(0, new Response(JSON.stringify(task), { status: 201 }));
		await expect(created).resolves.toEqual({
			ok: true,
			value: { ...task, ...M7_DEFAULTS },
		});
	});

	it("REQ-005 cancelParse while a create and a parse are both in flight aborts only the parse", async () => {
		vi.useFakeTimers();
		const { calls, fetcher, release } = scriptedFetcher("hold", "hold");
		const port = createBrowserTodayPort(origin, fetcher);
		const task = fixtureTask({ id, title: "Buy milk" });

		const created = port.create({ title: "Buy milk" });
		await flush();
		const parse = port.parse(parseBody);
		await flush();
		await port.cancelParse();

		await expect(parse).resolves.toEqual(unreachable);
		expect(calls[1]?.init.signal?.aborted).toBe(true);
		expect(calls[0]?.init.signal?.aborted).toBe(false);
		release(0, new Response(JSON.stringify(task), { status: 201 }));
		await expect(created).resolves.toEqual({
			ok: true,
			value: { ...task, ...M7_DEFAULTS },
		});
	});
});
