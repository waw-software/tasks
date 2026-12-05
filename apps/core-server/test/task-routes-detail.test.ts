import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const taskId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const firstSubtaskId = "0b8a5c1e-3f2d-4e6a-8b7c-9d1e2f3a4b5c";
const secondSubtaskId = "1c9b6d2f-4a3e-4f7b-9c8d-0e2f3a4b5c6d";
const deletedId = "2d0c7e3a-5b4f-4a8c-8d9e-1f3a4b5c6d7e";
const unknownId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
// Ascending, as the store locks them: projectHome < projectWork < projectArchived.
const projectHome = "1a2b3c4d-1111-4111-8111-aaaaaaaaaaaa";
const projectWork = "2a2b3c4d-2222-4222-8222-bbbbbbbbbbbb";
const projectArchived = "3a2b3c4d-3333-4333-8333-cccccccccccc";
const sectionBacklog = "4a2b3c4d-4444-4444-8444-dddddddddddd";
const sectionHome = "5a2b3c4d-5555-4555-8555-eeeeeeeeeeee";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const host = "127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };
const NOW = "2026-11-29T11:00:00.000Z";
const CREATED = "2026-11-29T10:00:00.000Z";
const DATE = "2026-11-22";

type Row = Record<string, unknown>;
type Statement = { text: string; params: unknown[] };
type Link = { taskId: string; id: string; name: string; color: string };
type Update = { ids: string[]; values: Record<string, unknown> };

/** A task row in the schema column order, with driver values. */
function taskRow(overrides: Row = {}): Row {
	return {
		id: taskId,
		title: "Buy milk",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: CREATED,
		updatedAt: CREATED,
		description: null,
		parentId: null,
		position: 0,
		deletedAt: null,
		nextOccurrenceId: null,
		recurrenceAnchor: null,
		projectId: null,
		sectionId: null,
		...overrides,
	};
}

/** A project row in the schema column order, with driver values. */
function projectRow(overrides: Row = {}): Row {
	return {
		id: projectHome,
		name: "Home",
		color: "green",
		parentId: null,
		position: 0,
		pinned: false,
		archivedAt: null,
		deletedAt: null,
		createdAt: CREATED,
		updatedAt: CREATED,
		...overrides,
	};
}

/** The TaskDetail of a plain seeded row. */
const plainDetail = {
	id: taskId,
	title: "Buy milk",
	priority: 4,
	dueDate: null,
	dueTime: null,
	recurrence: null,
	completedAt: null,
	createdAt: CREATED,
	description: null,
	parentId: null,
	labels: [],
	subtasks: { done: 0, total: 0 },
	subtaskItems: [],
	nextDueDate: null,
	project: null,
	sectionId: null,
	section: null,
};

const camel = (column: string) =>
	column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** The value a `set` clause gives a column: a parameter, `null`, or SQL text such as `now()`. */
function applied(text: string, params: unknown[]): unknown {
	const param = /^\$(\d+)$/.exec(text);
	if (param) {
		return params[Number(param[1]) - 1];
	}
	return text === "null" ? null : NOW;
}

/** The columns an update of `tasks` sets, by property name. */
function setOf({ text, params }: Statement): Record<string, unknown> {
	const clause = /^update "tasks" set (.*?)(?: where .*)?$/s.exec(text)?.[1];
	const values: Record<string, unknown> = {};
	for (const [, column, value] of (clause ?? "").matchAll(
		/"(\w+)" = ([^,]+?)(?:,|$)/g,
	)) {
		values[camel(column ?? "")] = applied((value ?? "").trim(), params);
	}
	return values;
}

/** Statements that write: none may be sent when a call is refused. */
function writes(statements: Statement[]) {
	return statements
		.map((s) => s.text)
		.filter((text) => /^(insert|update|delete)\b/.test(text));
}

const badRequest = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

/**
 * A real drizzle database over a fake pg client that knows one device token and a world of
 * task rows and label links: it answers the selects of getTaskDetail, updateTask and deleteTask
 * by their text, applies updates and deletes, and records every statement.
 */
function detailDb() {
	const counts = { lookups: 0 };
	const statements: Statement[] = [];
	const updates: Update[] = [];
	const rows: Record<string, Row> = {};
	let links: Link[] = [];
	const projectRows: Record<string, Row> = {};
	const sectionRows: Record<
		string,
		{ id: string; projectId: string; name: string }
	> = {};
	// When set, the locked read of a task (`for update`) answers this project instead of the stored one.
	let lockedProject: string | null | undefined;
	const respond = ({ text, params }: Statement): Row[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (/^select .*from "projects" inner join "tasks"/s.test(text)) {
			return Object.values(rows)
				.filter((row) => params.includes(row.id))
				.flatMap((row) => {
					const project = projectRows[String(row.projectId)];
					return project && !project.deletedAt
						? [
								{
									taskId: row.id,
									id: project.id,
									name: project.name,
									color: project.color,
								},
							]
						: [];
				});
		}
		// A task select holds a `from "projects"` subquery of its own: it is not a project read.
		if (/^select .*from "projects"/s.test(text) && !/from "tasks"/.test(text)) {
			return Object.values(projectRows)
				.filter((project) => params.includes(project.id) && !project.deletedAt)
				.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
		}
		if (/^select .*from "sections"/s.test(text) && !/from "tasks"/.test(text)) {
			const section = sectionRows[String(params[0])];
			if (/"project_id"/.test(text)) {
				return section && section.projectId === params[1]
					? [{ id: section.id }]
					: [];
			}
			return section ? [{ id: section.id, name: section.name }] : [];
		}
		if (/^select .*from "task_labels"/s.test(text)) {
			return links
				.filter((link) => params.includes(link.taskId))
				.sort((a, b) =>
					a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
				)
				.map(({ taskId: linked, id, name, color }) => ({
					taskId: linked,
					id,
					name,
					color,
				}));
		}
		if (/^select .*from "tasks"/s.test(text)) {
			const live = (row: Row) =>
				!text.includes('"deleted_at" is null') || !row.deletedAt;
			if (/group by/.test(text)) {
				return params.flatMap((parent) => {
					const children = Object.values(rows).filter(
						(row) => row.parentId === parent && !row.deletedAt,
					);
					return children.length === 0
						? []
						: [
								{
									parentId: parent,
									done: children.filter((row) => row.completedAt).length,
									total: children.length,
								},
							];
				});
			}
			if (/count\(\*\) filter/.test(text)) {
				return [{ overdue: 0, today: 0, completed: 0, tomorrow: 0 }];
			}
			if (/"parent_id" = \$2/.test(text)) {
				return Object.values(rows).filter(
					(row) =>
						row.id === params[0] && row.parentId === params[1] && live(row),
				);
			}
			if (/"parent_id" = \$1/.test(text)) {
				const children = Object.values(rows).filter(
					(row) => row.parentId === params[0] && live(row),
				);
				const key = /order by .*position/s.test(text) ? "position" : "id";
				return children.sort((a, b) =>
					(a[key] as number) < (b[key] as number) ? -1 : 1,
				);
			}
			const found = rows[String(params[0])];
			if (!found || !live(found)) {
				return [];
			}
			return lockedProject !== undefined && /for update$/.test(text)
				? [{ ...found, projectId: lockedProject }]
				: [found];
		}
		if (/^update "tasks"/.test(text)) {
			const where = text.slice(text.indexOf(" where "));
			const bulk = /"parent_id" = \$/.test(where);
			const single = rows[String(params.at(-1))];
			// A move rewrites the live subtasks of the task named by the last parameter.
			const moved = bulk && /"project_id" = /.test(text);
			const targets = moved
				? Object.values(rows).filter(
						(row) => row.parentId === params.at(-1) && !row.deletedAt,
					)
				: bulk
					? Object.values(rows).filter(
							(row) =>
								(row.id === params[0] || row.parentId === params[1]) &&
								!row.deletedAt,
						)
					: single
						? [single]
						: [];
			const values = setOf({ text, params });
			updates.push({ ids: targets.map((row) => String(row.id)), values });
			for (const row of targets) {
				Object.assign(row, values);
			}
			return targets.map((row) => ({ ...row }));
		}
		if (/^delete from "task_labels"/.test(text)) {
			links = links.filter((link) => link.taskId !== params[0]);
			return [];
		}
		return [];
	};
	const client = {
		query: async (
			config: { text: string; rowMode?: string },
			params: unknown[] = [],
		) => {
			const statement = { text: config.text, params };
			statements.push(statement);
			const result = respond(statement);
			return {
				rows:
					config.rowMode === "array"
						? result.map((r) => Object.values(r))
						: result,
				rowCount: result.length,
			};
		},
	};
	const db: AppDb = drizzle({ client: client as unknown as Pool, schema });
	const seed = (id: string, overrides: Row = {}) => {
		rows[id] = taskRow({ id, ...overrides });
	};
	const link = (task: string, label: Omit<Link, "taskId">) => {
		links.push({ taskId: task, ...label });
	};
	const seedProject = (id: string, overrides: Row = {}) => {
		projectRows[id] = projectRow({ id, ...overrides });
	};
	const seedSection = (id: string, projectId: string, name: string) => {
		sectionRows[id] = { id, projectId, name };
	};
	return {
		db,
		counts,
		statements,
		updates,
		rows,
		seed,
		link,
		seedProject,
		seedSection,
		lockProject: (id: string | null) => {
			lockedProject = id;
		},
		labelsLeft: () => links.length,
	};
}

describe("task detail routes", () => {
	let server: FastifyInstance | undefined;

	beforeAll(warmApp, WARM_APP_TIMEOUT);

	afterEach(async () => {
		vi.useRealTimers();
		await server?.close();
		server = undefined;
	});

	async function start(db: AppDb): Promise<FastifyInstance> {
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		await server.register(app, { db });
		return server;
	}

	function send(
		target: FastifyInstance,
		method: "GET" | "PATCH" | "DELETE" | "POST",
		url: string,
		headers: Record<string, string> = bearer,
		payload?: string | object,
	) {
		return target.inject({
			method,
			url,
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
			...(payload === undefined ? {} : { payload }),
		});
	}

	it("REQ-002 GET /tasks/:id returns subtaskItems in order and nextDueDate for ?date=2026-11-22", async () => {
		const { db, seed } = detailDb();
		seed(taskId, {
			title: "Pay rent",
			dueDate: "2026-11-01",
			recurrence: "FREQ=MONTHLY",
			recurrenceAnchor: "2026-11-01",
		});
		seed(firstSubtaskId, {
			title: "Transfer money",
			parentId: taskId,
			position: 2,
			completedAt: "2026-11-29T12:00:00.000Z",
		});
		seed(secondSubtaskId, {
			title: "Check the invoice",
			parentId: taskId,
			position: 1,
		});

		const res = await send(
			await start(db),
			"GET",
			`/tasks/${taskId}?date=${DATE}`,
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			...plainDetail,
			title: "Pay rent",
			dueDate: "2026-11-01",
			recurrence: "FREQ=MONTHLY",
			subtasks: { done: 1, total: 2 },
			subtaskItems: [
				{
					id: secondSubtaskId,
					title: "Check the invoice",
					completedAt: null,
					createdAt: CREATED,
				},
				{
					id: firstSubtaskId,
					title: "Transfer money",
					completedAt: "2026-11-29T12:00:00.000Z",
					createdAt: CREATED,
				},
			],
			nextDueDate: "2026-12-01",
		});
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	it("GET /tasks/:id?date=2026-02-30 is 400 querystring/date must be a real calendar date", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"GET",
			`/tasks/${taskId}?date=2026-02-30`,
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("querystring/date must be a real calendar date"),
		);
		expect(statements.filter((s) => /from "tasks"/.test(s.text))).toEqual([]);
	});

	it("REQ-003 AC-13 GET /tasks/:id without ?date uses the server's UTC date", async () => {
		const { db, seed } = detailDb();
		seed(taskId, {
			dueDate: "2026-11-20",
			recurrence: "FREQ=DAILY",
			recurrenceAnchor: "2026-11-20",
		});
		const target = await start(db);
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-11-22T23:30:00.000Z"));

		const res = await send(target, "GET", `/tasks/${taskId}`);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			...plainDetail,
			dueDate: "2026-11-20",
			recurrence: "FREQ=DAILY",
			nextDueDate: "2026-11-23",
		});
	});

	it("GET ?date=9999-12-31 on a FREQ=WEEKLY;BYDAY=MO task is 200 with nextDueDate null", async () => {
		const { db, seed } = detailDb();
		seed(taskId, {
			dueDate: "2026-11-30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			recurrenceAnchor: "2026-11-30",
		});

		const res = await send(
			await start(db),
			"GET",
			`/tasks/${taskId}?date=9999-12-31`,
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			...plainDetail,
			dueDate: "2026-11-30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			nextDueDate: null,
		});
	});

	it.each([
		["unknown", unknownId],
		["deleted", deletedId],
	])(
		"GET of an unknown or deleted id is 404 not_found: %s",
		async (_name, id) => {
			const { db, seed } = detailDb();
			seed(deletedId, { deletedAt: "2026-11-29T10:30:00.000Z" });

			const res = await send(
				await start(db),
				"GET",
				`/tasks/${id}?date=${DATE}`,
			);

			expect(res.statusCode).toBe(404);
			expect(res.json()).toStrictEqual({ error: "not_found" });
		},
	);

	it("GET with an upper-case id answers the stored lower-case id", async () => {
		const { db, seed } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"GET",
			`/tasks/${taskId.toUpperCase()}?date=${DATE}`,
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual(plainDetail);
	});

	it("REQ-002 AC-11 PATCH dueTime null keeps the date", async () => {
		const { db, seed, updates } = detailDb();
		seed(taskId, { dueDate: "2026-12-01", dueTime: "09:30:00" });

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ dueTime: null },
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			...plainDetail,
			dueDate: "2026-12-01",
			dueTime: null,
		});
		expect(updates).toEqual([
			{
				ids: [taskId],
				values: {
					updatedAt: NOW,
					dueDate: "2026-12-01",
					dueTime: null,
					recurrence: null,
					recurrenceAnchor: null,
				},
			},
		]);
	});

	it("PATCH dueDate null clears time and recurrence", async () => {
		const { db, seed, updates } = detailDb();
		seed(taskId, {
			dueDate: "2026-12-01",
			dueTime: "09:30:00",
			recurrence: "FREQ=DAILY",
			recurrenceAnchor: "2026-12-01",
		});

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ dueDate: null },
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual(plainDetail);
		expect(updates).toEqual([
			{
				ids: [taskId],
				values: {
					updatedAt: NOW,
					dueDate: null,
					dueTime: null,
					recurrence: null,
					recurrenceAnchor: null,
				},
			},
		]);
	});

	it("PATCH {} is 400", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{},
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body must NOT have fewer than 1 properties"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH with an unknown key is 400 and writes nothing", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ foo: 1 },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body must NOT have additional properties"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH title null is 400", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ title: null },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(badRequest("body/title must be string"));
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH title '   ' is 400 after authentication", async () => {
		const { db, seed, counts, statements } = detailDb();
		seed(taskId);
		const target = await start(db);
		const url = `/tasks/${taskId}?date=${DATE}`;

		const anonymous = await send(target, "PATCH", url, json, { title: "   " });

		expect(anonymous.statusCode).toBe(401);
		expect(counts.lookups).toBe(0);

		const res = await send(target, "PATCH", url, bearer, { title: "   " });

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body/title must not be blank"),
		);
		expect(counts.lookups).toBe(1);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH description '' stores null", async () => {
		const { db, seed, updates } = detailDb();
		seed(taskId, { description: "old text" });

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ description: "" },
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual(plainDetail);
		expect(updates).toEqual([
			{ ids: [taskId], values: { updatedAt: NOW, description: null } },
		]);
	});

	it("PATCH description with a control character is 400", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ description: "a\u0007b" },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body/description must not contain control characters"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH labels [] clears the labels", async () => {
		const { db, seed, link, labelsLeft, statements } = detailDb();
		seed(taskId);
		link(taskId, { id: "a1", name: "money", color: "hue-1" });
		link(taskId, { id: "a2", name: "home", color: "hue-2" });

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ labels: [] },
		);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual(plainDetail);
		expect(
			statements
				.filter((s) => /^delete from "task_labels"/.test(s.text))
				.map((s) => s.params),
		).toEqual([[taskId]]);
		expect(labelsLeft()).toBe(0);
	});

	it("PATCH of a subtask's dueDate is 400", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);
		seed(firstSubtaskId, { title: "Part", parentId: taskId, position: 1 });

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${firstSubtaskId}?date=${DATE}`,
			bearer,
			{ dueDate: "2026-12-01" },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body/dueDate is not allowed on a subtask"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH of a deleted task is 404", async () => {
		const { db, seed, statements } = detailDb();
		seed(deletedId, { deletedAt: "2026-11-29T10:30:00.000Z" });

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${deletedId}?date=${DATE}`,
			bearer,
			{ title: "New" },
		);

		expect(res.statusCode).toBe(404);
		expect(res.json()).toStrictEqual({ error: "not_found" });
		expect(writes(statements)).toEqual([]);
	});

	it.each(["dueDate", "dueTime", "recurrence"])(
		"PATCH %s '' is 400 and writes nothing",
		async (key) => {
			const { db, seed, statements } = detailDb();
			seed(taskId);

			const res = await send(
				await start(db),
				"PATCH",
				`/tasks/${taskId}?date=${DATE}`,
				bearer,
				{ [key]: "" },
			);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual(
				badRequest(`body/${key} must not be empty`),
			);
			expect(writes(statements)).toEqual([]);
		},
	);

	it("PATCH raw type mismatch (priority '1') is 400", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId);

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ priority: "1" },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest("body/priority must be number"),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH dueDate 9999-12-31 on a FREQ=WEEKLY;BYDAY=MO task is 400 and writes nothing", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId, {
			dueDate: "2026-11-30",
			recurrence: "FREQ=WEEKLY;BYDAY=MO",
			recurrenceAnchor: "2026-11-30",
		});

		const res = await send(
			await start(db),
			"PATCH",
			`/tasks/${taskId}?date=${DATE}`,
			bearer,
			{ dueDate: "9999-12-31" },
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toStrictEqual(
			badRequest(
				"body/recurrence has no date between body/dueDate and 9999-12-31",
			),
		);
		expect(writes(statements)).toEqual([]);
	});

	it("PATCH: a 60 KB body is 200, 65 KB+ is 413 before authentication", async () => {
		const { db, seed, counts, updates } = detailDb();
		seed(taskId);
		const target = await start(db);
		const url = `/tasks/${taskId}?date=${DATE}`;
		// 10,000 é written as é escapes: 60,018 bytes that decode to 10,000 characters.
		const escaped = `{"description":"${"\\u00e9".repeat(10_000)}"}`;

		const accepted = await send(
			target,
			"PATCH",
			url,
			{ ...bearer, ...json },
			escaped,
		);

		expect(Buffer.byteLength(escaped)).toBe(60_018);
		expect(accepted.statusCode).toBe(200);
		expect(accepted.json()).toStrictEqual({
			...plainDetail,
			description: "é".repeat(10_000),
		});
		expect(updates).toEqual([
			{
				ids: [taskId],
				values: { updatedAt: NOW, description: "é".repeat(10_000) },
			},
		]);
		expect(counts.lookups).toBe(1);

		const tooLarge = `{"description":"${"a".repeat(65_600)}"}`;

		const refused = await send(
			target,
			"PATCH",
			url,
			{ ...bearer, ...json },
			tooLarge,
		);

		expect(Buffer.byteLength(tooLarge)).toBe(65_618);
		expect(refused.statusCode).toBe(413);
		expect(refused.json().code).toBe("FST_ERR_CTP_BODY_TOO_LARGE");
		// The parser answers before the preHandler that authenticates.
		expect(counts.lookups).toBe(1);
		expect(updates).toHaveLength(1);
	});

	it("DELETE is 204, then GET, PATCH, DELETE and complete are 404", async () => {
		const { db, seed, rows, updates } = detailDb();
		seed(taskId);
		seed(firstSubtaskId, { title: "Part 1", parentId: taskId, position: 1 });
		seed(secondSubtaskId, {
			title: "Part 2",
			parentId: taskId,
			position: 2,
			deletedAt: "2026-11-01T00:00:00.000Z",
		});
		const target = await start(db);

		const deleted = await send(target, "DELETE", `/tasks/${taskId}`);

		expect(deleted.statusCode).toBe(204);
		expect(deleted.body).toBe("");
		expect(updates).toEqual([
			{
				ids: [taskId, firstSubtaskId],
				values: { deletedAt: NOW },
			},
		]);
		expect(rows[taskId]?.deletedAt).toBe(NOW);
		expect(rows[firstSubtaskId]?.deletedAt).toBe(NOW);
		// A subtask deleted earlier keeps its own time.
		expect(rows[secondSubtaskId]?.deletedAt).toBe("2026-11-01T00:00:00.000Z");

		const url = `/tasks/${taskId}`;
		const results = {
			GET: await send(target, "GET", `${url}?date=${DATE}`),
			PATCH: await send(target, "PATCH", `${url}?date=${DATE}`, bearer, {
				title: "New",
			}),
			DELETE: await send(target, "DELETE", url),
			complete: await send(target, "POST", `${url}/complete`),
		};

		for (const [name, res] of Object.entries(results)) {
			expect(res.statusCode, name).toBe(404);
			expect(res.json(), name).toStrictEqual({ error: "not_found" });
		}
		expect(updates).toHaveLength(1);
	});

	describe("REQ-002 AC-12 PATCH /tasks/:id with projectId and sectionId", () => {
		const workRef = { id: projectWork, name: "Work", color: "blue" };
		const world = () => {
			const fake = detailDb();
			fake.seedProject(projectHome);
			fake.seedProject(projectWork, { name: "Work", color: "blue" });
			fake.seedProject(projectArchived, {
				name: "Old",
				archivedAt: "2026-11-01T00:00:00.000Z",
			});
			fake.seedSection(sectionBacklog, projectWork, "Backlog");
			fake.seedSection(sectionHome, projectHome, "Chores");
			return fake;
		};
		const url = `/tasks/${taskId}?date=${DATE}`;

		it("answers the detail with the project and section, and moves the subtasks", async () => {
			const { db, seed, statements, updates, rows } = world();
			seed(taskId, { projectId: projectHome, sectionId: sectionHome });
			seed(firstSubtaskId, {
				title: "Part",
				parentId: taskId,
				position: 1,
				projectId: projectHome,
				sectionId: sectionHome,
			});

			const res = await send(await start(db), "PATCH", url, bearer, {
				projectId: projectWork,
				sectionId: sectionBacklog,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				...plainDetail,
				project: workRef,
				sectionId: sectionBacklog,
				section: { id: sectionBacklog, name: "Backlog" },
				subtasks: { done: 0, total: 1 },
				subtaskItems: [
					{
						id: firstSubtaskId,
						title: "Part",
						completedAt: null,
						createdAt: CREATED,
					},
				],
			});
			expect(updates).toEqual([
				{
					ids: [taskId],
					values: {
						updatedAt: NOW,
						projectId: projectWork,
						sectionId: sectionBacklog,
					},
				},
				{
					ids: [firstSubtaskId],
					values: {
						updatedAt: NOW,
						projectId: projectWork,
						sectionId: sectionBacklog,
					},
				},
			]);
			expect(rows[firstSubtaskId]?.projectId).toBe(projectWork);
			expect(rows[firstSubtaskId]?.sectionId).toBe(sectionBacklog);
			// Both projects are locked for share in ascending id order, before the task row.
			const texts = statements.map((s) => s.text);
			const share = texts.findIndex((t) => /"projects".* for share$/s.test(t));
			const lock = texts.findIndex((t) => /"tasks".* for update$/s.test(t));
			expect(share).toBeGreaterThanOrEqual(0);
			expect(statements[share]?.params).toStrictEqual([
				projectHome,
				projectWork,
			]);
			expect(lock).toBeGreaterThan(share);
		});

		it("moves to the Inbox with projectId null and clears the section", async () => {
			const { db, seed } = world();
			seed(taskId, { projectId: projectWork, sectionId: sectionBacklog });

			const res = await send(await start(db), "PATCH", url, bearer, {
				projectId: null,
			});

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual(plainDetail);
		});

		describe("is 400 for", () => {
			const refusals: [string, Row, string, object, string][] = [
				[
					"a section of another project",
					{ projectId: projectHome },
					taskId,
					{ projectId: projectWork, sectionId: sectionHome },
					"body/sectionId must name a section of the project",
				],
				[
					"a section of another project than the unchanged one",
					{ projectId: projectHome },
					taskId,
					{ sectionId: sectionBacklog },
					"body/sectionId must name a section of the project",
				],
				[
					"an unknown section",
					{ projectId: projectHome },
					taskId,
					{ sectionId: unknownId },
					"body/sectionId must name a section of the project",
				],
				[
					"a section with projectId null",
					{ projectId: projectHome },
					taskId,
					{ projectId: null, sectionId: sectionBacklog },
					"body/sectionId must name a section of the project",
				],
				[
					"a section without any project",
					{},
					taskId,
					{ sectionId: sectionBacklog },
					"body/sectionId must not be set without body/projectId",
				],
				[
					"an archived project",
					{ projectId: projectHome },
					taskId,
					{ projectId: projectArchived },
					"body/projectId must name a live project",
				],
				[
					"an unknown project",
					{ projectId: projectHome },
					taskId,
					{ projectId: unknownId },
					"body/projectId must name a live project",
				],
				[
					"a projectId on a subtask",
					{ projectId: projectHome },
					firstSubtaskId,
					{ projectId: projectWork },
					"body/projectId is not allowed on a subtask",
				],
				[
					"a sectionId on a subtask",
					{ projectId: projectWork },
					firstSubtaskId,
					{ sectionId: sectionBacklog },
					"body/sectionId is not allowed on a subtask",
				],
			];

			it.each(refusals)("%s", async (_title, task, id, body, message) => {
				const { db, seed, statements, rows } = world();
				seed(taskId, task);
				seed(firstSubtaskId, {
					title: "Part",
					parentId: taskId,
					position: 1,
					...task,
				});
				const before = JSON.stringify(rows);

				const res = await send(
					await start(db),
					"PATCH",
					`/tasks/${id}?date=${DATE}`,
					bearer,
					body,
				);

				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(badRequest(message));
				expect(writes(statements)).toEqual([]);
				expect(JSON.stringify(rows)).toBe(before);
			});
		});

		it("is 409 conflict after a double project change, and writes nothing", async () => {
			const { db, seed, statements, lockProject } = world();
			seed(taskId, { projectId: projectHome });
			// The unlocked read sees Home; the locked row is in Work on both attempts.
			lockProject(projectWork);

			const res = await send(await start(db), "PATCH", url, bearer, {
				title: "New",
				projectId: projectArchived,
			});

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "conflict" });
			expect(writes(statements)).toEqual([]);
			expect(
				statements.filter((s) => /"projects".* for share$/s.test(s.text)),
			).toHaveLength(2);
		});

		it("PATCH {title, projectId} passes both to updateTask in one call", async () => {
			const { db, seed, statements, updates } = world();
			seed(taskId);

			const res = await send(await start(db), "PATCH", url, bearer, {
				title: "Plan the quarter",
				projectId: projectWork,
			});

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual({
				...plainDetail,
				title: "Plan the quarter",
				project: workRef,
			});
			const taskUpdates = statements.filter((s) =>
				/^update "tasks" set .* where "tasks"\."id" = \$/s.test(s.text),
			);
			expect(taskUpdates).toHaveLength(1);
			expect(updates[0]).toStrictEqual({
				ids: [taskId],
				values: {
					updatedAt: NOW,
					title: "Plan the quarter",
					projectId: projectWork,
					sectionId: null,
				},
			});
		});

		it("a refused {title, projectId} changes neither", async () => {
			const { db, seed, statements, rows } = world();
			seed(taskId);

			const res = await send(await start(db), "PATCH", url, bearer, {
				title: "Plan the quarter",
				projectId: projectArchived,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual(
				badRequest("body/projectId must name a live project"),
			);
			expect(writes(statements)).toEqual([]);
			expect(rows[taskId]?.title).toBe("Buy milk");
			expect(rows[taskId]?.projectId).toBeNull();
		});

		it("projectId of the wrong type is 400 and writes nothing", async () => {
			const { db, seed, statements } = world();
			seed(taskId);

			const res = await send(await start(db), "PATCH", url, bearer, {
				projectId: 7,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual(
				badRequest("body/projectId must be string or null"),
			);
			expect(writes(statements)).toEqual([]);
		});
	});

	it("DELETE of a parent hides its subtasks from GET and Today", async () => {
		const { db, seed, statements } = detailDb();
		seed(taskId, { dueDate: "2026-11-29" });
		seed(firstSubtaskId, { title: "Part 1", parentId: taskId, position: 1 });
		const target = await start(db);

		const deleted = await send(target, "DELETE", `/tasks/${taskId}`);

		expect(deleted.statusCode).toBe(204);

		const subtask = await send(
			target,
			"GET",
			`/tasks/${firstSubtaskId}?date=${DATE}`,
		);

		expect(subtask.statusCode).toBe(404);
		expect(subtask.json()).toStrictEqual({ error: "not_found" });

		const before = statements.length;
		const today = await send(target, "GET", "/today?date=2026-11-29&tz=UTC");
		expect(today.statusCode).toBe(200);
		const queries = statements
			.slice(before)
			.filter((s) => /^select .*from "tasks"/s.test(s.text));
		// The counts and the four groups.
		expect(queries).toHaveLength(5);
		for (const { text } of queries) {
			expect(text).toMatch(/"parent_id" is null/);
			expect(text).toMatch(/"deleted_at" is null/);
		}
	});
});
