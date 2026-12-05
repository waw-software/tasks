import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import * as schema from "../src/db/schema.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const homeProject = "6c4f5d21-8eaf-4f4d-a152-bd9e7f3a0148";
const archivedProject = "7d506e32-9fb0-4a5e-b263-ce0f8a4b1259";
const missingProject = "8e617f43-a0c1-4b6f-8374-df109b5c236a";
const firstSection = "a1000000-0000-4000-8000-000000000001";
const secondSection = "a2000000-0000-4000-8000-000000000002";
const thirdSection = "a3000000-0000-4000-8000-000000000003";
const orphanSection = "a4000000-0000-4000-8000-000000000004";
const unknownSection = "a5000000-0000-4000-8000-000000000005";
const createdAt = "2026-03-01T10:00:00.000Z";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const sessionCookie = `waw_session=waw_ses_${"S".repeat(43)}`;
const host = "127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };

type Row = Record<string, unknown>;
type Statement = { text: string; params: unknown[] };
type Stored = {
	id: string;
	projectId: string;
	name: string;
	position: number;
};
type Options = {
	sections?: Stored[];
	// Live projects by id: archived or not. A project that is not here is missing.
	projects?: Record<string, { archived: boolean }>;
	// The count the fake answers for the section count, instead of the stored one.
	count?: number;
	// A section name the unique index refuses with 23505 sections_name_key.
	taken?: string;
	// The rows the list statement answers.
	list?: Row[];
};

const badRequest = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

const NAME_ERRORS: [string, string][] = [
	["a control character", "body/name must not contain control characters"],
	["a lone surrogate", "body/name must be well-formed text"],
	["a blank name", "body/name must not be blank"],
	["121 code points", "body/name must NOT have more than 120 characters"],
];
const NAME_VALUES: Record<string, string> = {
	"a control character": "a\u0001b",
	"a lone surrogate": "\ud800",
	"a blank name": "   ",
	"121 code points": "a".repeat(121),
};

const projectRow = (id: string, archived: boolean): Row => ({
	id,
	name: "Home",
	color: "red",
	parentId: null,
	position: 0,
	pinned: false,
	archivedAt: archived ? createdAt : null,
	deletedAt: null,
	createdAt,
	updatedAt: createdAt,
});

const sectionRow = (s: Stored): Row => ({
	id: s.id,
	projectId: s.projectId,
	name: s.name,
	position: s.position,
	deletedAt: null,
	createdAt,
	updatedAt: createdAt,
});

/**
 * A real drizzle database over a fake pg client that knows one device token, some projects and
 * a table of sections: it answers the lookup, the project lock, the section reads and writes
 * and the list by their text, and records every statement.
 */
function sectionsDb(options: Options = {}) {
	const statements: Statement[] = [];
	// Copies of the rows: a write of one test never reaches the seed of another.
	const stored: Stored[] = (options.sections ?? []).map((s) => ({ ...s }));
	const projects = options.projects ?? { [homeProject]: { archived: false } };
	const counts = { lookups: 0 };
	const respond = ({ text, params }: Statement): Row[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (/from "sections" inner join "projects"/.test(text)) {
			return options.list ?? [];
		}
		if (/^select .* from "projects" .*for update$/s.test(text)) {
			const found = projects[String(params[0])];
			return found ? [projectRow(String(params[0]), found.archived)] : [];
		}
		if (/^select count\(\*\)/.test(text)) {
			const own = stored.filter((s) => s.projectId === params[0]);
			return [
				{
					count: options.count ?? own.length,
					nextPosition: Math.max(-1, ...own.map((s) => s.position)) + 1,
				},
			];
		}
		if (/^select "project_id" from "sections"/.test(text)) {
			return stored
				.filter((s) => s.id === params[0])
				.map((s) => ({ projectId: s.projectId }));
		}
		if (/^insert into "sections"/.test(text)) {
			if (options.taken === params[2]) {
				throw Object.assign(new Error("duplicate key"), {
					code: "23505",
					constraint: "sections_name_key",
				});
			}
			const row = {
				id: String(params[0]),
				projectId: String(params[1]),
				name: String(params[2]),
				position: Number(params[3]),
			};
			stored.push(row);
			return [sectionRow(row)];
		}
		if (/^update "sections" set "name"/.test(text)) {
			if (options.taken === params[0]) {
				throw Object.assign(new Error("duplicate key"), {
					code: "23505",
					constraint: "sections_name_key",
				});
			}
			const row = stored.find((s) => s.id === params[1]);
			if (!row) return [];
			row.name = String(params[0]);
			return [sectionRow(row)];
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
	return { db, statements, stored, counts };
}

const writes = (statements: Statement[]) =>
	statements.filter((s) => /^(insert|update|delete) /.test(s.text));
const sectionStatements = (statements: Statement[]) =>
	statements.filter((s) => /"sections"|"projects"|"tasks"/.test(s.text));

/** A JSON body of exactly `bytes` bytes: the given text, then trailing spaces. */
function paddedBody(base: string, bytes: number): string {
	return base + " ".repeat(bytes - Buffer.byteLength(base));
}

const twoSections: Stored[] = [
	{ id: firstSection, projectId: homeProject, name: "Errands", position: 0 },
	{ id: secondSection, projectId: homeProject, name: "Garden", position: 1 },
];

describe("sections routes", () => {
	let server: FastifyInstance | undefined;

	beforeAll(warmApp, WARM_APP_TIMEOUT);

	afterEach(async () => {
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
		method: "GET" | "POST" | "PATCH" | "DELETE",
		url: string,
		headers: Record<string, string> = bearer,
		payload?: string,
	) {
		return target.inject({
			method,
			url,
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
			...(payload === undefined ? {} : { payload }),
		});
	}

	const post = (target: FastifyInstance, body: unknown) =>
		send(
			target,
			"POST",
			"/sections",
			{ ...bearer, ...json },
			JSON.stringify(body),
		);
	const patch = (target: FastifyInstance, id: string, body: unknown) =>
		send(
			target,
			"PATCH",
			`/sections/${id}`,
			{ ...bearer, ...json },
			JSON.stringify(body),
		);
	const remove = (target: FastifyInstance, id: string) =>
		send(target, "DELETE", `/sections/${id}`);

	describe("POST /sections", () => {
		it("REQ-002 POST /sections 201 creates a trimmed section after the last position", async () => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await post(await start(db), {
				projectId: homeProject,
				name: " Shopping ",
			});

			expect(res.statusCode).toBe(201);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				id: expect.stringMatching(/^[0-9a-f-]{36}$/),
				projectId: homeProject,
				name: "Shopping",
				createdAt,
			});
			const texts = statements.map((s) => s.text);
			const lock = texts.findIndex((t) =>
				/from "projects".*for update$/s.test(t),
			);
			const insert = texts.findIndex((t) =>
				t.startsWith('insert into "sections"'),
			);
			expect(lock).toBeGreaterThanOrEqual(0);
			expect(statements[lock]?.params).toStrictEqual([homeProject]);
			expect(insert).toBeGreaterThan(lock);
			expect(statements[insert]?.params).toStrictEqual([
				expect.stringMatching(/^[0-9a-f-]{36}$/),
				homeProject,
				"Shopping",
				2,
			]);
		});

		describe("REQ-002 a bad section name is 400", () => {
			it.each(NAME_ERRORS)("%s", async (title, message) => {
				const { db, statements } = sectionsDb();
				const target = await start(db);

				const res = await post(target, {
					projectId: homeProject,
					name: NAME_VALUES[title],
				});

				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(badRequest(message));
				expect(sectionStatements(statements)).toStrictEqual([]);
			});
		});

		it("REQ-002 POST /sections 400 for a missing, archived or malformed project", async () => {
			const { db, statements } = sectionsDb({
				projects: {
					[homeProject]: { archived: false },
					[archivedProject]: { archived: true },
				},
			});
			const target = await start(db);

			const unknown = await post(target, {
				projectId: missingProject,
				name: "Errands",
			});
			const archived = await post(target, {
				projectId: archivedProject,
				name: "Errands",
			});
			const malformed = await post(target, {
				projectId: "not-a-uuid",
				name: "Errands",
			});

			for (const res of [unknown, archived]) {
				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(
					badRequest("body/projectId must name a live project"),
				);
			}
			expect(malformed.statusCode).toBe(400);
			expect(malformed.json()).toMatchObject({
				statusCode: 400,
				code: "FST_ERR_VALIDATION",
				error: "Bad Request",
				message: expect.stringMatching(/^body\/projectId must match/),
			});
			expect(writes(statements)).toStrictEqual([]);
		});

		it("REQ-002 POST /sections 409 name_taken when the name is in use", async () => {
			const { db, stored } = sectionsDb({
				sections: twoSections,
				taken: "Errands",
			});

			const res = await post(await start(db), {
				projectId: homeProject,
				name: "Errands",
			});

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "name_taken" });
			expect(stored).toStrictEqual(twoSections);
		});

		it("REQ-002 POST /sections 409 too_many_sections at 200 live sections", async () => {
			const { db, statements } = sectionsDb({
				sections: twoSections,
				count: 200,
			});

			const res = await post(await start(db), {
				projectId: homeProject,
				name: "Errands",
			});

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "too_many_sections" });
			expect(writes(statements)).toStrictEqual([]);
		});

		it("REQ-002 POST /sections creates the 200th section at 199", async () => {
			const { db } = sectionsDb({ sections: twoSections, count: 199 });

			const res = await post(await start(db), {
				projectId: homeProject,
				name: "Last",
			});

			expect(res.statusCode).toBe(201);
			expect(res.json()).toMatchObject({ name: "Last" });
		});
	});

	describe("PATCH /sections/:id", () => {
		it("REQ-002 PATCH /sections/:id 200 renames under the project lock", async () => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await patch(await start(db), firstSection, {
				name: " Shopping ",
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				id: firstSection,
				projectId: homeProject,
				name: "Shopping",
				createdAt,
			});
			const texts = statements.map((s) => s.text);
			const read = texts.findIndex((t) => t.startsWith('select "project_id"'));
			const lock = texts.findIndex((t) =>
				/from "projects".*for update$/s.test(t),
			);
			const update = texts.findIndex((t) =>
				t.startsWith('update "sections" set "name"'),
			);
			expect(read).toBeGreaterThanOrEqual(0);
			expect(lock).toBeGreaterThan(read);
			expect(update).toBeGreaterThan(lock);
			expect(statements[lock]?.params).toStrictEqual([homeProject]);
			expect(statements[update]?.params).toStrictEqual([
				"Shopping",
				firstSection,
			]);
		});

		it("REQ-002 PATCH /sections/:id 404 for an unknown section or a deleted project", async () => {
			const { db, statements } = sectionsDb({
				sections: [
					...twoSections,
					{
						id: orphanSection,
						projectId: missingProject,
						name: "Orphan",
						position: 0,
					},
				],
			});
			const target = await start(db);

			const unknown = await patch(target, unknownSection, { name: "Shopping" });
			const orphan = await patch(target, orphanSection, { name: "Shopping" });

			for (const res of [unknown, orphan]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({ error: "not_found" });
			}
			expect(writes(statements)).toStrictEqual([]);
		});

		it("REQ-002 PATCH /sections/:id 409 name_taken", async () => {
			const { db, stored } = sectionsDb({
				sections: twoSections,
				taken: "Garden",
			});

			const res = await patch(await start(db), firstSection, {
				name: "Garden",
			});

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "name_taken" });
			expect(stored.map((s) => s.name)).toStrictEqual(["Errands", "Garden"]);
		});

		describe("REQ-002 a bad section name is 400", () => {
			it.each(NAME_ERRORS)("%s", async (title, message) => {
				const { db, statements } = sectionsDb({ sections: twoSections });

				const res = await patch(await start(db), firstSection, {
					name: NAME_VALUES[title],
				});

				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual(badRequest(message));
				expect(sectionStatements(statements)).toStrictEqual([]);
			});
		});
	});

	describe("DELETE /sections/:id", () => {
		it("REQ-002 DELETE /sections/:id 204 locks the project, then its tasks, then writes", async () => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await remove(await start(db), firstSection);

			expect(res.statusCode).toBe(204);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.body).toBe("");
			const texts = statements.map((s) => s.text);
			const lock = texts.findIndex((t) =>
				/from "projects".*for update$/s.test(t),
			);
			const tasks = texts.findIndex((t) =>
				/from "tasks".*for update$/s.test(t),
			);
			const section = texts.findIndex((t) =>
				t.startsWith('update "sections" set "deleted_at"'),
			);
			const cascade = texts.findIndex((t) => t.startsWith('update "tasks"'));
			expect(lock).toBeGreaterThanOrEqual(0);
			expect(tasks).toBeGreaterThan(lock);
			expect(section).toBeGreaterThan(tasks);
			expect(cascade).toBeGreaterThan(section);
			expect(statements[section]?.params).toStrictEqual([firstSection]);
		});

		it("REQ-002 DELETE /sections/:id 404 for an unknown section or a deleted project", async () => {
			const { db, statements } = sectionsDb({
				sections: [
					{
						id: orphanSection,
						projectId: missingProject,
						name: "Orphan",
						position: 0,
					},
				],
			});
			const target = await start(db);

			const unknown = await remove(target, unknownSection);
			const orphan = await remove(target, orphanSection);

			for (const res of [unknown, orphan]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({ error: "not_found" });
			}
			expect(writes(statements)).toStrictEqual([]);
		});
	});

	describe("GET /sections", () => {
		const listed = [
			{
				id: firstSection,
				projectId: homeProject,
				name: "Errands",
				createdAt,
			},
			{
				id: secondSection,
				projectId: homeProject,
				name: "Garden",
				createdAt,
			},
			{
				id: thirdSection,
				projectId: homeProject,
				name: "Shopping",
				createdAt,
			},
		];
		const listStatement = (statements: Statement[]) =>
			statements.find((s) => /from "sections" inner join/.test(s.text));

		it("REQ-002 GET /sections answers {sections, next} with limit defaulting to 500", async () => {
			const { db, statements } = sectionsDb({ list: listed.slice(0, 2) });

			const res = await send(await start(db), "GET", "/sections");

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({
				sections: listed.slice(0, 2),
				next: null,
			});
			const list = listStatement(statements);
			expect(list?.params).toStrictEqual([501]);
			expect(list?.text).toContain('order by "sections"."id"');
		});

		it("REQ-002 GET /sections?limit=2 sends 3 and answers 2 with next", async () => {
			const { db, statements } = sectionsDb({ list: listed });

			const res = await send(await start(db), "GET", "/sections?limit=2");

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual({
				sections: listed.slice(0, 2),
				next: secondSection,
			});
			expect(listStatement(statements)?.params).toStrictEqual([3]);
		});

		it("REQ-002 GET /sections?after= passes the id lower-cased", async () => {
			const { db, statements } = sectionsDb({ list: listed.slice(1) });

			const res = await send(
				await start(db),
				"GET",
				`/sections?after=${firstSection.toUpperCase()}&limit=500`,
			);

			expect(res.statusCode).toBe(200);
			expect(res.json()).toStrictEqual({
				sections: listed.slice(1),
				next: null,
			});
			expect(listStatement(statements)?.params).toStrictEqual([
				firstSection,
				501,
			]);
		});

		const badQueries: [string, RegExp][] = [
			["after=abc", /^querystring\/after must match/],
			["after=123", /^querystring\/after must match/],
			[`after=${firstSection}0`, /^querystring\/after must match/],
			["limit=0", /^querystring\/limit must be >= 1/],
			["limit=501", /^querystring\/limit must be <= 500/],
			["limit=1.5", /^querystring\/limit must be integer/],
			["limit=abc", /^querystring\/limit must be integer/],
		];

		it.each(badQueries)(
			"REQ-002 GET /sections?%s is 400",
			async (query, message) => {
				const { db, statements } = sectionsDb({ list: listed });

				const res = await send(await start(db), "GET", `/sections?${query}`);

				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toMatchObject({
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					error: "Bad Request",
					message: expect.stringMatching(message),
				});
				expect(listStatement(statements)).toBeUndefined();
			},
		);
	});

	describe("REQ-010 every section route", () => {
		type Route = {
			title: string;
			method: "GET" | "POST" | "PATCH" | "DELETE";
			url: string;
			body?: string;
		};
		const routes: Route[] = [
			{ title: "GET /sections", method: "GET", url: "/sections" },
			{
				title: "POST /sections",
				method: "POST",
				url: "/sections",
				body: JSON.stringify({ projectId: homeProject, name: "Shopping" }),
			},
			{
				title: "PATCH /sections/:id",
				method: "PATCH",
				url: `/sections/${firstSection}`,
				body: JSON.stringify({ name: "Shopping" }),
			},
			{
				title: "DELETE /sections/:id",
				method: "DELETE",
				url: `/sections/${firstSection}`,
			},
		];
		const writeRoutes = routes.filter((r) => r.method !== "GET");
		const bodyRoutes = routes.filter(
			(r) => r.method === "POST" || r.method === "PATCH",
		);
		const call = (
			target: FastifyInstance,
			route: Route,
			headers: Record<string, string>,
			payload: string | undefined = route.body,
		) => send(target, route.method, route.url, headers, payload);
		const bodyHeaders = (headers: Record<string, string>) => ({
			...headers,
			...json,
		});

		it.each(routes)("$title without a credential is 401", async (route) => {
			const { db, statements } = sectionsDb({ sections: twoSections });
			const target = await start(db);

			const none = await call(target, route, route.body ? json : {});
			const wrong = await call(
				target,
				route,
				route.body
					? bodyHeaders({ authorization: "Bearer waw_dev_wrong" })
					: { authorization: "Bearer waw_dev_wrong" },
			);

			for (const res of [none, wrong]) {
				expect(res.statusCode).toBe(401);
				expect(res.json()).toStrictEqual({ error: "unauthorized" });
			}
			expect(sectionStatements(statements)).toStrictEqual([]);
		});

		it.each(writeRoutes)(
			"$title with a cookie and no server Origin is 403",
			async (route) => {
				const { db, counts, statements } = sectionsDb({
					sections: twoSections,
				});
				const target = await start(db);
				const cookie = (extra: Record<string, string>) =>
					call(
						target,
						route,
						route.body
							? { cookie: sessionCookie, ...json, ...extra }
							: { cookie: sessionCookie, ...extra },
					);

				const foreign = await cookie({ origin: "http://evil.example" });
				const none = await cookie({});

				expect(foreign.statusCode).toBe(403);
				expect(none.statusCode).toBe(403);
				expect(counts.lookups).toBe(0);
				expect(writes(statements)).toStrictEqual([]);
			},
		);

		it.each(bodyRoutes)("$title with text/plain is 415", async (route) => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await call(
				await start(db),
				route,
				{ ...bearer, "content-type": "text/plain" },
				"Shopping",
			);

			expect(res.statusCode).toBe(415);
			expect(sectionStatements(statements)).toStrictEqual([]);
		});

		it("DELETE /sections/:id with text/plain is 415", async () => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await send(
				await start(db),
				"DELETE",
				`/sections/${firstSection}`,
				{ ...bearer, "content-type": "text/plain" },
				"Shopping",
			);

			expect(res.statusCode).toBe(415);
			expect(sectionStatements(statements)).toStrictEqual([]);
		});

		it("DELETE /sections/:id: 1025 bytes are 413 before authentication", async () => {
			const { db, counts, statements } = sectionsDb({ sections: twoSections });

			const res = await send(
				await start(db),
				"DELETE",
				`/sections/${firstSection}`,
				json,
				paddedBody("{}", 1025),
			);

			expect(res.statusCode).toBe(413);
			expect(counts.lookups).toBe(0);
			expect(sectionStatements(statements)).toStrictEqual([]);
		});

		it.each(bodyRoutes)(
			"$title: 4096 bytes pass the limit, 4097 are 413 before authentication",
			async (route) => {
				const { db, counts } = sectionsDb({ sections: twoSections });
				const target = await start(db);

				const atLimit = await call(
					target,
					route,
					bodyHeaders(bearer),
					paddedBody(route.body ?? "", 4096),
				);
				const lookupsAfterLimit = counts.lookups;
				const over = await call(
					target,
					route,
					json,
					paddedBody(route.body ?? "", 4097),
				);

				expect(atLimit.statusCode).toBe(route.method === "POST" ? 201 : 200);
				expect(atLimit.json()).toMatchObject({ name: "Shopping" });
				expect(over.statusCode).toBe(413);
				expect(counts.lookups).toBe(lookupsAfterLimit);
			},
		);

		const refusals: [string, Route, string, string][] = [
			[
				"POST a raw number for projectId",
				routes[1] as Route,
				JSON.stringify({ projectId: 1, name: "Shopping" }),
				"body/projectId must be string",
			],
			[
				"POST a raw number for name",
				routes[1] as Route,
				JSON.stringify({ projectId: homeProject, name: 1 }),
				"body/name must be string",
			],
			[
				"POST an extra key",
				routes[1] as Route,
				JSON.stringify({ projectId: homeProject, name: "Shopping", extra: 1 }),
				"body must NOT have additional properties",
			],
			[
				"POST without a name",
				routes[1] as Route,
				JSON.stringify({ projectId: homeProject }),
				"body must have required property 'name'",
			],
			[
				"POST without a projectId",
				routes[1] as Route,
				JSON.stringify({ name: "Shopping" }),
				"body must have required property 'projectId'",
			],
			[
				"PATCH a raw number for name",
				routes[2] as Route,
				JSON.stringify({ name: 1 }),
				"body/name must be string",
			],
			[
				"PATCH an extra key",
				routes[2] as Route,
				JSON.stringify({ name: "Shopping", extra: 1 }),
				"body must NOT have additional properties",
			],
			[
				"PATCH {}",
				routes[2] as Route,
				JSON.stringify({}),
				"body must have required property 'name'",
			],
		];

		it.each(refusals)("%s is 400", async (_title, route, payload, message) => {
			const { db, statements } = sectionsDb({ sections: twoSections });

			const res = await call(
				await start(db),
				route,
				bodyHeaders(bearer),
				payload,
			);

			expect(res.statusCode).toBe(400);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual(badRequest(message));
			expect(sectionStatements(statements)).toStrictEqual([]);
		});

		it.each(["PATCH", "DELETE"] as const)(
			"%s /sections/not-a-uuid is 400",
			async (method) => {
				const { db, statements } = sectionsDb({ sections: twoSections });

				const res = await send(
					await start(db),
					method,
					"/sections/not-a-uuid",
					method === "PATCH" ? { ...bearer, ...json } : bearer,
					method === "PATCH" ? JSON.stringify({ name: "Shopping" }) : undefined,
				);

				expect(res.statusCode).toBe(400);
				expect(res.json()).toMatchObject({
					statusCode: 400,
					code: "FST_ERR_VALIDATION",
					message: expect.stringMatching(/^params\/id must match/),
				});
				expect(sectionStatements(statements)).toStrictEqual([]);
			},
		);
	});
});
