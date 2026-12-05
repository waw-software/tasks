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
const moneyId = "4a2d3b0f-6c8e-4d2b-8f30-9b7c5e1d8f26";
const homeId = "5b3e4c10-7d9f-4e3c-9041-ac8d6f2e9037";
const unknownId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const sessionCookie = `waw_session=waw_ses_${"S".repeat(43)}`;
const host = "127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };
const NAME_MESSAGE = "body/name must be 1 to 64 letters, digits, _ or -";

type Row = Record<string, unknown>;
type Statement = { text: string; params: unknown[] };
type Stored = { id: string; name: string; color: string };

const badRequest = (message: string) => ({
	statusCode: 400,
	code: "FST_ERR_VALIDATION",
	error: "Bad Request",
	message,
});

/**
 * A real drizzle database over a fake pg client that knows one device token and a table of
 * labels: it answers the lookup, the name select, the count, the insert (one row per inserted
 * label) and the list by their text, and records every statement.
 */
function labelsDb(
	seed: Stored[] = [],
	options: { count?: number; uniqueViolation?: boolean } = {},
) {
	const statements: Statement[] = [];
	const stored: Stored[] = [...seed];
	let listRows: Row[] = [];
	const counts = { lookups: 0 };
	const respond = ({ text, params }: Statement): Row[] => {
		if (/^select .*from "device_tokens"/s.test(text)) {
			counts.lookups += 1;
			return [{ id: deviceId }];
		}
		if (/from "labels" left join/.test(text)) {
			return listRows;
		}
		if (/^select count\(\*\)/.test(text)) {
			return [{ count: options.count ?? stored.length }];
		}
		// The edit's other-label check: the same name under another id.
		if (/^select .* from "labels" where .*<> \$2/s.test(text)) {
			return stored
				.filter(
					(row) =>
						row.name.toLowerCase() === String(params[0]).toLowerCase() &&
						row.id !== params[1],
				)
				.map(({ id }) => ({ id }));
		}
		// The edit's read of one label by id.
		if (/^select .* from "labels" where "labels"\."id" = \$1/s.test(text)) {
			return stored
				.filter((row) => row.id === params[0])
				.map(({ id, name, color }) => ({ id, name, color }));
		}
		if (/^update "labels"/.test(text)) {
			if (options.uniqueViolation) {
				throw Object.assign(new Error("duplicate key"), {
					code: "23505",
					constraint: "labels_name_key",
				});
			}
			const target = stored.find((row) => row.id === params.at(-1));
			if (!target) return [];
			const clause = /^update "labels" set (.*?) where /s.exec(text)?.[1] ?? "";
			for (const [, column, value] of clause.matchAll(/"(\w+)" = \$(\d+)/g)) {
				Object.assign(target, {
					[String(column)]: params[Number(value) - 1],
				});
			}
			return [{ ...target }];
		}
		if (/^delete from "labels"/.test(text)) {
			const at = stored.findIndex((row) => row.id === params[0]);
			if (at < 0) return [];
			stored.splice(at, 1);
			return [{ id: params[0] }];
		}
		if (/^select .* from "labels" where/s.test(text)) {
			const wanted = params.map((p) => String(p).toLowerCase());
			return stored
				.filter((row) => wanted.includes(row.name.toLowerCase()))
				.map(({ id, name, color }) => ({ id, name, color }));
		}
		if (/^insert into "labels"/.test(text)) {
			const inserted: Stored[] = [];
			for (let i = 0; i + 2 < params.length + 1; i += 3) {
				inserted.push({
					id: String(params[i]),
					name: String(params[i + 1]),
					color: String(params[i + 2]),
				});
			}
			stored.push(...inserted);
			return inserted.map((row) => ({ ...row }));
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
	return {
		db,
		statements,
		stored,
		counts,
		setList: (rows: Row[]) => {
			listRows = rows;
		},
	};
}

const inserts = (statements: Statement[]) =>
	statements.filter((s) => /^insert into "labels"/.test(s.text));
const labelStatements = (statements: Statement[]) =>
	statements.filter((s) => /"labels"|pg_advisory_xact_lock/.test(s.text));
const labelWrites = (statements: Statement[]) =>
	statements.filter((s) =>
		/^(insert into|update|delete from) "labels"/.test(s.text),
	);

/** A JSON body of exactly `bytes` bytes: the name, then trailing spaces. */
function paddedBody(bytes: number): string {
	const base = JSON.stringify({ name: "money" });
	return base + " ".repeat(bytes - Buffer.byteLength(base));
}

describe("labels routes", () => {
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

	function sendTo(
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

	function send(
		target: FastifyInstance,
		method: "GET" | "POST",
		headers: Record<string, string> = bearer,
		payload?: string,
	) {
		return sendTo(target, method, "/labels", headers, payload);
	}

	const patch = (target: FastifyInstance, id: string, body: object) =>
		sendTo(
			target,
			"PATCH",
			`/labels/${id}`,
			{ ...bearer, ...json },
			JSON.stringify(body),
		);

	const post = (target: FastifyInstance, name: string) =>
		send(target, "POST", { ...bearer, ...json }, JSON.stringify({ name }));

	it("REQ-002 POST /labels creates green then blue", async () => {
		const { db, statements } = labelsDb();
		const target = await start(db);

		const money = await post(target, "money");
		const home = await post(target, "Home");

		expect(money.statusCode).toBe(201);
		expect(money.headers["cache-control"]).toBe("no-store");
		expect(money.json()).toStrictEqual({
			id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			name: "money",
			color: "green",
		});
		expect(home.statusCode).toBe(201);
		expect(home.headers["cache-control"]).toBe("no-store");
		expect(home.json()).toStrictEqual({
			id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			name: "Home",
			color: "blue",
		});
		const texts = statements.map((s) => s.text);
		const lock = texts.indexOf("select pg_advisory_xact_lock($1)");
		const insert = texts.findIndex((t) => t.startsWith('insert into "labels"'));
		expect(lock).toBeGreaterThanOrEqual(0);
		expect(statements[lock]?.params).toStrictEqual([72026207]);
		expect(insert).toBeGreaterThan(lock);
	});

	it("REQ-002 POST 'Money' after 'money' is 200 with the first spelling", async () => {
		const { db, statements } = labelsDb([
			{ id: moneyId, name: "money", color: "green" },
		]);

		const res = await post(await start(db), "Money");

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			id: moneyId,
			name: "money",
			color: "green",
		});
		expect(inserts(statements)).toStrictEqual([]);
	});

	describe("REQ-002 a name with a space is 400", () => {
		const refusals: [string, string, string][] = [
			["a space", JSON.stringify({ name: "a b" }), NAME_MESSAGE],
			["65 letters", JSON.stringify({ name: "a".repeat(65) }), NAME_MESSAGE],
			["a tab", JSON.stringify({ name: "tab\t" }), NAME_MESSAGE],
			["an empty name", JSON.stringify({ name: "" }), NAME_MESSAGE],
			["a dot", JSON.stringify({ name: "a.b" }), NAME_MESSAGE],
			["a number", JSON.stringify({ name: 1 }), "body/name must be string"],
			[
				"an extra key",
				JSON.stringify({ name: "x", extra: 1 }),
				"body must NOT have additional properties",
			],
			[
				"no name",
				JSON.stringify({}),
				"body must have required property 'name'",
			],
		];

		it.each(refusals)("%s", async (_title, payload, message) => {
			const { db, statements } = labelsDb();
			const target = await start(db);

			const withCredential = await send(
				target,
				"POST",
				{ ...bearer, ...json },
				payload,
			);
			const withoutCredential = await send(target, "POST", json, payload);

			expect(withCredential.statusCode).toBe(400);
			expect(withCredential.json()).toStrictEqual(badRequest(message));
			expect(withoutCredential.statusCode).toBe(400);
			expect(withoutCredential.json()).toStrictEqual(badRequest(message));
			expect(labelStatements(statements)).toStrictEqual([]);
		});

		it("accepts 64 letters and a name with a non-ASCII letter", async () => {
			const { db } = labelsDb();
			const target = await start(db);

			const long = await post(target, "a".repeat(64));
			const german = await post(target, "Überweisung");

			expect(long.statusCode).toBe(201);
			expect(long.json()).toMatchObject({ name: "a".repeat(64) });
			expect(german.statusCode).toBe(201);
			expect(german.json()).toMatchObject({ name: "Überweisung" });
		});
	});

	it("REQ-002 the 501st label is 409", async () => {
		const { db, statements } = labelsDb(
			[{ id: moneyId, name: "money", color: "green" }],
			{ count: 500 },
		);
		const target = await start(db);

		const created = await post(target, "Home");
		const existing = await post(target, "money");

		expect(created.statusCode).toBe(409);
		expect(created.json()).toStrictEqual({ error: "too_many_labels" });
		expect(inserts(statements)).toStrictEqual([]);
		expect(existing.statusCode).toBe(200);
		expect(existing.json()).toStrictEqual({
			id: moneyId,
			name: "money",
			color: "green",
		});
	});

	it("REQ-002 GET /labels sorted with openTasks", async () => {
		const { db, statements, setList } = labelsDb();
		const rows = [
			{ id: homeId, name: "home", color: "blue", openTasks: 0, tasks: 0 },
			{ id: moneyId, name: "Money", color: "green", openTasks: 3, tasks: 3 },
		];
		setList(rows);

		const res = await send(await start(db), "GET");

		expect(res.statusCode).toBe(200);
		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.json()).toStrictEqual({ labels: rows });
		for (const label of res.json().labels) {
			expect(typeof label.tasks).toBe("number");
		}
		const list = statements.find((s) => /from "labels" left join/.test(s.text));
		expect(list?.text).toContain('lower("labels"."name")');
		expect(list?.text).toContain('completed_at" is null');
		expect(list?.text).toContain('deleted_at" is null');
		expect(list?.text).toContain('parent_id" is null');
	});

	it("REQ-002 GET and POST /labels without a credential are 401", async () => {
		const { db, statements } = labelsDb();
		const target = await start(db);
		const wrong = { authorization: "Bearer waw_dev_wrong" };

		const replies = [
			await send(target, "GET", {}),
			await send(target, "GET", wrong),
			await send(target, "POST", json, JSON.stringify({ name: "money" })),
			await send(
				target,
				"POST",
				{ ...wrong, ...json },
				JSON.stringify({ name: "money" }),
			),
		];

		for (const res of replies) {
			expect(res.statusCode).toBe(401);
			expect(res.json()).toStrictEqual({ error: "unauthorized" });
		}
		expect(labelStatements(statements)).toStrictEqual([]);
	});

	it("REQ-002 a cookie POST /labels without the server Origin is 403", async () => {
		const { db, counts, statements, setList } = labelsDb();
		setList([
			{ id: moneyId, name: "money", color: "green", openTasks: 1, tasks: 1 },
		]);
		const target = await start(db);
		const cookiePost = (extra: Record<string, string>) =>
			send(
				target,
				"POST",
				{ cookie: sessionCookie, ...json, ...extra },
				JSON.stringify({ name: "money" }),
			);

		const foreign = await cookiePost({ origin: "http://evil.example" });
		const none = await cookiePost({});

		expect(foreign.statusCode).toBe(403);
		expect(none.statusCode).toBe(403);
		expect(counts.lookups).toBe(0);
		expect(inserts(statements)).toStrictEqual([]);

		const read = await send(target, "GET", { cookie: sessionCookie });
		expect(read.statusCode).toBe(200);
		expect(read.json()).toStrictEqual({
			labels: [
				{ id: moneyId, name: "money", color: "green", openTasks: 1, tasks: 1 },
			],
		});
	});

	it("REQ-002 POST /labels with text/plain is 415", async () => {
		const { db, statements } = labelsDb();

		const res = await send(
			await start(db),
			"POST",
			{ ...bearer, "content-type": "text/plain" },
			"money",
		);

		expect(res.statusCode).toBe(415);
		expect(labelStatements(statements)).toStrictEqual([]);
	});

	it("REQ-002 POST /labels: 1024 bytes pass the limit, 1025 are 413 before authentication", async () => {
		const { db, counts } = labelsDb();
		const target = await start(db);

		const atLimit = await send(
			target,
			"POST",
			{ ...bearer, ...json },
			paddedBody(1024),
		);
		const lookupsAfterLimit = counts.lookups;
		const over = await send(target, "POST", json, paddedBody(1025));

		expect(atLimit.statusCode).toBe(201);
		expect(atLimit.json()).toMatchObject({ name: "money", color: "green" });
		expect(over.statusCode).toBe(413);
		expect(counts.lookups).toBe(lookupsAfterLimit);
	});

	describe("REQ-002 PATCH /labels/:id", () => {
		const seeded = (): Stored[] => [
			{ id: moneyId, name: "money", color: "green" },
			{ id: homeId, name: "home", color: "blue" },
		];

		it.each<[string, object, Stored]>([
			[
				"a new name",
				{ name: "cash" },
				{ id: moneyId, name: "cash", color: "green" },
			],
			[
				"a new colour",
				{ color: "violet" },
				{ id: moneyId, name: "money", color: "violet" },
			],
			[
				"a name and a colour",
				{ name: "cash", color: "amber" },
				{ id: moneyId, name: "cash", color: "amber" },
			],
			[
				"a case-only rename",
				{ name: "Money" },
				{ id: moneyId, name: "Money", color: "green" },
			],
		])("is 200 with %s", async (_title, body, expected) => {
			const { db, statements, stored } = labelsDb(seeded());

			const res = await patch(await start(db), moneyId, body);

			expect(res.statusCode).toBe(200);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual(expected);
			expect(stored.find((row) => row.id === moneyId)).toStrictEqual(expected);
			expect(stored.find((row) => row.id === homeId)).toStrictEqual({
				id: homeId,
				name: "home",
				color: "blue",
			});
			const texts = statements.map((s) => s.text);
			const lock = texts.indexOf("select pg_advisory_xact_lock($1)");
			const update = texts.findIndex((t) => t.startsWith('update "labels"'));
			expect(lock).toBeGreaterThanOrEqual(0);
			expect(statements[lock]?.params).toStrictEqual([72026207]);
			expect(update).toBeGreaterThan(lock);
		});

		it("is 409 name_taken for a name another label has, whatever its case", async () => {
			const { db, statements, stored } = labelsDb(seeded());
			const target = await start(db);

			const same = await patch(target, moneyId, { name: "home" });
			const upper = await patch(target, moneyId, { name: "HOME" });

			for (const res of [same, upper]) {
				expect(res.statusCode).toBe(409);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({ error: "name_taken" });
			}
			expect(labelWrites(statements)).toStrictEqual([]);
			expect(stored).toStrictEqual(seeded());
		});

		it("is 409 name_taken when the unique index refuses the rename", async () => {
			const { db } = labelsDb(seeded(), { uniqueViolation: true });

			const res = await patch(await start(db), moneyId, { name: "cash" });

			expect(res.statusCode).toBe(409);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "name_taken" });
		});

		describe("is 400 for", () => {
			const refusals: [string, object, string][] = [
				["a name with a space", { name: "a b" }, NAME_MESSAGE],
				["a name of 65 letters", { name: "a".repeat(65) }, NAME_MESSAGE],
				["an empty name", { name: "" }, NAME_MESSAGE],
				[
					"a colour outside the four",
					{ color: "red" },
					"body/color must be one of green, blue, amber, violet",
				],
				[
					"an empty colour",
					{ color: "" },
					"body/color must be one of green, blue, amber, violet",
				],
			];

			it.each(refusals)("%s", async (_title, body, message) => {
				const { db, statements } = labelsDb(seeded());
				const target = await start(db);

				const res = await patch(target, moneyId, body);

				expect(res.statusCode).toBe(400);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual(badRequest(message));
				expect(labelStatements(statements)).toStrictEqual([]);
			});
		});

		it("is 404 for an unknown id and writes nothing", async () => {
			const { db, statements } = labelsDb(seeded());

			const res = await patch(await start(db), unknownId, { name: "cash" });

			expect(res.statusCode).toBe(404);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(res.json()).toStrictEqual({ error: "not_found" });
			expect(labelWrites(statements)).toStrictEqual([]);
		});
	});

	describe("REQ-002 DELETE /labels/:id", () => {
		it("is 204 and removes the label, then 404", async () => {
			const { db, statements, stored } = labelsDb([
				{ id: moneyId, name: "money", color: "green" },
				{ id: homeId, name: "home", color: "blue" },
			]);
			const target = await start(db);

			const deleted = await sendTo(target, "DELETE", `/labels/${moneyId}`);

			expect(deleted.statusCode).toBe(204);
			expect(deleted.headers["cache-control"]).toBe("no-store");
			expect(deleted.body).toBe("");
			expect(stored).toStrictEqual([
				{ id: homeId, name: "home", color: "blue" },
			]);
			const texts = statements.map((s) => s.text);
			const lock = texts.indexOf("select pg_advisory_xact_lock($1)");
			const removal = texts.findIndex((t) =>
				t.startsWith('delete from "labels"'),
			);
			expect(lock).toBeGreaterThanOrEqual(0);
			expect(removal).toBeGreaterThan(lock);

			const again = await sendTo(target, "DELETE", `/labels/${moneyId}`);
			const unknown = await sendTo(target, "DELETE", `/labels/${unknownId}`);

			for (const res of [again, unknown]) {
				expect(res.statusCode).toBe(404);
				expect(res.headers["cache-control"]).toBe("no-store");
				expect(res.json()).toStrictEqual({ error: "not_found" });
			}
			expect(stored).toStrictEqual([
				{ id: homeId, name: "home", color: "blue" },
			]);
		});
	});

	describe("REQ-010 PATCH and DELETE /labels/:id", () => {
		const labelUrl = `/labels/${moneyId}`;
		const seeded = (): Stored[] => [
			{ id: moneyId, name: "money", color: "green" },
		];
		const body = JSON.stringify({ name: "cash" });

		it("without a credential is 401 and writes nothing", async () => {
			const { db, statements } = labelsDb(seeded());
			const target = await start(db);
			const wrong = { authorization: "Bearer waw_dev_wrong" };

			const replies = [
				await sendTo(target, "PATCH", labelUrl, json, body),
				await sendTo(target, "PATCH", labelUrl, { ...wrong, ...json }, body),
				await sendTo(target, "DELETE", labelUrl, {}),
				await sendTo(target, "DELETE", labelUrl, wrong),
			];

			for (const res of replies) {
				expect(res.statusCode).toBe(401);
				expect(res.json()).toStrictEqual({ error: "unauthorized" });
			}
			expect(labelStatements(statements)).toStrictEqual([]);
		});

		it("with a cookie and no server Origin is 403 and writes nothing", async () => {
			const { db, counts, statements } = labelsDb(seeded());
			const target = await start(db);

			const replies = [
				await sendTo(
					target,
					"PATCH",
					labelUrl,
					{ cookie: sessionCookie, ...json },
					body,
				),
				await sendTo(
					target,
					"PATCH",
					labelUrl,
					{ cookie: sessionCookie, origin: "http://evil.example", ...json },
					body,
				),
				await sendTo(target, "DELETE", labelUrl, { cookie: sessionCookie }),
				await sendTo(target, "DELETE", labelUrl, {
					cookie: sessionCookie,
					origin: "http://evil.example",
				}),
			];

			for (const res of replies) {
				expect(res.statusCode).toBe(403);
			}
			expect(counts.lookups).toBe(0);
			expect(labelStatements(statements)).toStrictEqual([]);
		});

		it("PATCH with text/plain is 415", async () => {
			const { db, statements } = labelsDb(seeded());

			const res = await sendTo(
				await start(db),
				"PATCH",
				labelUrl,
				{ ...bearer, "content-type": "text/plain" },
				"cash",
			);

			expect(res.statusCode).toBe(415);
			expect(labelStatements(statements)).toStrictEqual([]);
		});

		it("DELETE with text/plain is 415", async () => {
			const { db, statements } = labelsDb(seeded());

			const res = await sendTo(
				await start(db),
				"DELETE",
				labelUrl,
				{ ...bearer, "content-type": "text/plain" },
				"cash",
			);

			expect(res.statusCode).toBe(415);
			expect(labelStatements(statements)).toStrictEqual([]);
		});

		it("a body of 1024 bytes passes, 1025 is 413 before authentication", async () => {
			const { db, counts, stored } = labelsDb(seeded());
			const target = await start(db);
			const padded = (bytes: number) =>
				body + " ".repeat(bytes - Buffer.byteLength(body));

			const atLimit = await sendTo(
				target,
				"PATCH",
				labelUrl,
				{ ...bearer, ...json },
				padded(1024),
			);
			const lookups = counts.lookups;
			const over = await sendTo(target, "PATCH", labelUrl, json, padded(1025));
			const overDelete = await sendTo(
				target,
				"DELETE",
				labelUrl,
				json,
				padded(1025),
			);

			expect(atLimit.statusCode).toBe(200);
			expect(atLimit.json()).toStrictEqual({
				id: moneyId,
				name: "cash",
				color: "green",
			});
			expect(over.statusCode).toBe(413);
			expect(overDelete.statusCode).toBe(413);
			expect(counts.lookups).toBe(lookups);
			expect(stored).toStrictEqual([
				{ id: moneyId, name: "cash", color: "green" },
			]);
		});

		describe("PATCH body refusals are 400, with or without a credential", () => {
			const refusals: [string, string, string][] = [
				[
					"an extra key",
					JSON.stringify({ name: "cash", extra: 1 }),
					"body must NOT have additional properties",
				],
				[
					"{}",
					JSON.stringify({}),
					"body must NOT have fewer than 1 properties",
				],
				[
					"a name of the wrong type",
					JSON.stringify({ name: 1 }),
					"body/name must be string",
				],
				[
					"a colour of the wrong type",
					JSON.stringify({ color: 1 }),
					"body/color must be string",
				],
			];

			it.each(refusals)("%s", async (_title, payload, message) => {
				const { db, statements } = labelsDb(seeded());
				const target = await start(db);

				const withCredential = await sendTo(
					target,
					"PATCH",
					labelUrl,
					{ ...bearer, ...json },
					payload,
				);
				const withoutCredential = await sendTo(
					target,
					"PATCH",
					labelUrl,
					json,
					payload,
				);

				for (const res of [withCredential, withoutCredential]) {
					expect(res.statusCode).toBe(400);
					expect(res.json()).toStrictEqual(badRequest(message));
				}
				expect(labelStatements(statements)).toStrictEqual([]);
			});
		});

		it("a bad id is 400 for PATCH and DELETE and writes nothing", async () => {
			const { db, statements } = labelsDb(seeded());
			const target = await start(db);

			const replies = [
				await sendTo(
					target,
					"PATCH",
					"/labels/abc",
					{ ...bearer, ...json },
					body,
				),
				await sendTo(target, "DELETE", "/labels/abc"),
			];

			for (const res of replies) {
				expect(res.statusCode).toBe(400);
				expect(res.json()).toStrictEqual({
					...badRequest(""),
					message: expect.stringMatching(/^params\/id /),
				});
			}
			expect(labelStatements(statements)).toStrictEqual([]);
		});
	});
});
