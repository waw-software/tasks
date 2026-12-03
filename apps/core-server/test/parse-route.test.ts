import { CreateTaskBodySchema } from "@waw/api-contract";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { RECURRENCE_RULE_PATTERN } from "../src/quick-add/recurrence.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const deviceId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";
const sessionToken = `waw_ses_${"A".repeat(43)}`;
const cookie = `waw_session=${sessionToken}`;
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const host = "127.0.0.1:3000";
const serverOrigin = "http://127.0.0.1:3000";
const bearer = { authorization: `Bearer ${deviceToken}` };
const json = { "content-type": "application/json" };
const valid = { text: "Buy milk", date: "2026-11-22" };

/** A database that knows one device token and records every write. */
function fakeDb() {
	const counts = { lookups: 0 };
	const writes: string[] = [];
	const query = {
		from: () => query,
		where: () => query,
		limit: () => {
			counts.lookups += 1;
			// findDeviceToken calls .catch() on what limit() returns.
			return Promise.resolve([{ id: deviceId }]);
		},
	};
	const write = (kind: string) => () => {
		writes.push(kind);
		const chain = {
			values: () => chain,
			set: () => chain,
			where: () => chain,
			returning: () => Promise.resolve([]),
		};
		return chain;
	};
	const db = {
		select: () => query,
		insert: write("insert"),
		update: write("update"),
		delete: write("delete"),
	};
	return { db: db as unknown as AppDb, counts, writes };
}

/** The 400 body of the schema and of the route's own checks. */
function validationError(message: string) {
	return {
		statusCode: 400,
		code: "FST_ERR_VALIDATION",
		error: "Bad Request",
		message,
	};
}

/** A valid JSON body of this many bytes: JSON allows trailing whitespace. */
function paddedBody(bytes: number): string {
	return JSON.stringify(valid).padEnd(bytes, " ");
}

describe("POST /parse", () => {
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

	/** A string payload is sent as it is, so the caller names its content type. */
	function send(
		target: FastifyInstance,
		headers: Record<string, string>,
		payload: string | object | Buffer,
	) {
		return target.inject({
			method: "POST",
			url: "/parse",
			remoteAddress: "127.0.0.1",
			headers: { host, ...headers },
			payload,
		});
	}

	it("REQ-005 AC-21 parses the mockup sentence", async () => {
		const res = await send(await start(fakeDb().db), bearer, {
			text: "Pay rent every 1st at 9:00 p1 #Home @money",
			date: "2026-11-22",
		});

		expect(res.statusCode).toBe(200);
		expect(res.json()).toStrictEqual({
			text: "Pay rent every 1st at 9:00 p1 #Home @money",
			title: "Pay rent #Home @money",
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: {
				rule: "FREQ=MONTHLY;BYMONTHDAY=1",
				text: "Every month on the 1st",
			},
			priority: 1,
			project: "Home",
			labels: ["money"],
			tokens: [
				{ kind: "recurrence", start: 9, end: 18 },
				{ kind: "time", start: 19, end: 26 },
				{ kind: "priority", start: 27, end: 29 },
				{ kind: "project", start: 30, end: 35 },
				{ kind: "label", start: 36, end: 42 },
			],
		});
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	it('REQ-005 400 FST_ERR_CTP_INVALID_JSON_BODY for {"text":', async () => {
		const res = await send(
			await start(fakeDb().db),
			{ ...bearer, ...json },
			'{"text":',
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_CTP_INVALID_JSON_BODY",
			error: "Bad Request",
			message: expect.any(String),
		});
		// Fastify parses the body of an unknown route too: the header shows /parse answered.
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	/** A /parse body with raw bytes inside `text`: a JS string cannot carry them. */
	function textWithBytes(bytes: number[]): Buffer {
		return Buffer.concat([
			Buffer.from('{"text":"a'),
			Buffer.from(bytes),
			Buffer.from('","date":"2026-11-22"}'),
		]);
	}

	const invalidJsonBody = {
		statusCode: 400,
		code: "FST_ERR_CTP_INVALID_JSON_BODY",
		error: "Bad Request",
		message:
			"Body is not valid JSON but content-type is set to 'application/json'",
	};

	it.each<[string, number[], string]>([
		["a lone 0xFF", [0xff], "application/json"],
		["an overlong C0 80", [0xc0, 0x80], "application/json"],
		["a CESU-8 surrogate ED A0 80", [0xed, 0xa0, 0x80], "application/json"],
		["a truncated E2 82", [0xe2, 0x82], "application/json"],
		["0xE9 declared latin1", [0xe9], "application/json; charset=latin1"],
	])(
		"REQ-005 #84 POST /parse 400 FST_ERR_CTP_INVALID_JSON_BODY for invalid UTF-8: %s",
		async (_name, bytes, contentType) => {
			const res = await send(
				await start(fakeDb().db),
				{ ...bearer, "content-type": contentType },
				textWithBytes(bytes),
			);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toStrictEqual(invalidJsonBody);
			expect(res.headers["cache-control"]).toBe("no-store");
		},
	);

	it("REQ-005 #84 POST /parse refuses only invalid UTF-8: valid text and the BOM rules stay", async () => {
		const target = await start(fakeDb().db);
		const headers = { ...bearer, ...json };
		const bom = Buffer.from([0xef, 0xbb, 0xbf]);

		const refused = await send(target, headers, textWithBytes([0xff]));

		expect(refused.statusCode).toBe(400);
		expect(refused.json()).toStrictEqual(invalidJsonBody);

		for (const text of ["Купити молоко 😀", "a\u{FFFD}b"]) {
			const res = await send(
				target,
				headers,
				Buffer.from(JSON.stringify({ text, date: "2026-11-22" })),
			);

			expect(res.statusCode, text).toBe(200);
			expect(res.json().text, text).toBe(text);
		}

		const oneBom = await send(
			target,
			headers,
			Buffer.concat([bom, Buffer.from(JSON.stringify(valid))]),
		);

		expect(oneBom.statusCode).toBe(200);

		// Only one BOM is stripped, as before.
		const twoBoms = await send(
			target,
			headers,
			Buffer.concat([bom, bom, Buffer.from(JSON.stringify(valid))]),
		);

		expect(twoBoms.statusCode).toBe(400);
		expect(twoBoms.json().code).toBe("FST_ERR_CTP_INVALID_JSON_BODY");
	});

	it("REQ-005 400 FST_ERR_CTP_EMPTY_JSON_BODY for an empty body", async () => {
		const res = await send(
			await start(fakeDb().db),
			{ ...bearer, ...json },
			"",
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({
			statusCode: 400,
			code: "FST_ERR_CTP_EMPTY_JSON_BODY",
			error: "Bad Request",
			message: expect.any(String),
		});
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	it("REQ-005 415 for text/plain", async () => {
		const res = await send(
			await start(fakeDb().db),
			{ ...bearer, "content-type": "text/plain" },
			"Pay rent",
		);

		expect(res.statusCode).toBe(415);
		expect(res.json().code).toBe("FST_ERR_CTP_INVALID_MEDIA_TYPE");
	});

	it.each(["a\u0007b", "a\tb", "a\u0085b"])(
		"REQ-005 400 for a control character: %j",
		async (text) => {
			const res = await send(await start(fakeDb().db), bearer, {
				...valid,
				text,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(
				validationError("body/text must not contain control characters"),
			);
		},
	);

	it("REQ-005 400 for a lone surrogate", async () => {
		// The surrogate is a JSON escape in the payload, as a client would send it.
		const res = await send(
			await start(fakeDb().db),
			{ ...bearer, ...json },
			'{"text":"\\ud800","date":"2026-11-22"}',
		);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			validationError("body/text must be well-formed text"),
		);
	});

	it("REQ-005 400 for 1001 code points", async () => {
		const target = await start(fakeDb().db);

		const tooLong = await send(target, bearer, {
			...valid,
			text: "😀".repeat(1001),
		});

		expect(tooLong.statusCode).toBe(400);
		expect(tooLong.json()).toEqual(
			validationError("body/text must NOT have more than 1000 characters"),
		);

		// 2000 UTF-16 units: the limit counts code points.
		const longest = await send(target, bearer, {
			...valid,
			text: "😀".repeat(1000),
		});

		expect(longest.statusCode).toBe(200);
	});

	it.each(["2026-02-30", "0000-01-01"])(
		"REQ-005 400 for 2026-02-30: %s",
		async (date) => {
			const res = await send(await start(fakeDb().db), bearer, {
				...valid,
				date,
			});

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(
				validationError("body/date must be a real calendar date"),
			);
		},
	);

	it.each(["0001-01-01", "9999-12-31"])(
		"REQ-005 200 for the first and the last calendar date: %s",
		async (date) => {
			const res = await send(await start(fakeDb().db), bearer, {
				...valid,
				date,
			});

			expect(res.statusCode).toBe(200);
		},
	);

	it("REQ-005 400 for an extra key", async () => {
		const res = await send(await start(fakeDb().db), bearer, {
			...valid,
			extra: 1,
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(
			validationError("body must NOT have additional properties"),
		);
	});

	it.each([
		["text", { text: 123, date: "2026-11-22" }],
		["date", { text: "Buy milk", date: 20261122 }],
	])("REQ-005 400 for a non-string text or date: %s", async (key, body) => {
		const res = await send(await start(fakeDb().db), bearer, body);

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual(validationError(`body/${key} must be string`));
	});

	it.each<[string, object, string]>([
		[
			"no text",
			{ date: "2026-11-22" },
			"body must have required property 'text'",
		],
		[
			"no date",
			{ text: "Buy milk" },
			"body must have required property 'date'",
		],
		[
			"an empty text",
			{ text: "", date: "2026-11-22" },
			"body/text must NOT have fewer than 1 characters",
		],
		[
			"a date that is not YYYY-MM-DD",
			{ text: "Buy milk", date: "2026-1-1" },
			'body/date must match pattern "^\\d{4}-\\d{2}-\\d{2}$"',
		],
	])(
		"REQ-005 400 for a body the schema refuses: %s",
		async (_name, body, message) => {
			const res = await send(await start(fakeDb().db), bearer, body);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(validationError(message));
		},
	);

	// The raw payloads carry the control character and the surrogate as JSON escapes.
	it.each<[string, string, string]>([
		[
			"a control character before a lone surrogate",
			'{"text":"a\\u0007\\ud800","date":"2026-11-22"}',
			"body/text must not contain control characters",
		],
		[
			"a lone surrogate before 1001 code points",
			`{"text":"\\ud800${"😀".repeat(1001)}","date":"2026-11-22"}`,
			"body/text must be well-formed text",
		],
		[
			"1001 code points before an impossible date",
			JSON.stringify({ text: "😀".repeat(1001), date: "2026-02-30" }),
			"body/text must NOT have more than 1000 characters",
		],
	])(
		"REQ-005 the first failing check answers: %s",
		async (_name, payload, message) => {
			const res = await send(
				await start(fakeDb().db),
				{ ...bearer, ...json },
				payload,
			);

			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual(validationError(message));
		},
	);

	it("REQ-005 401 without credential", async () => {
		const res = await send(await start(fakeDb().db), {}, valid);

		expect(res.statusCode).toBe(401);
		expect(res.json()).toEqual({ error: "unauthorized" });
		expect(res.headers["www-authenticate"]).toBe("Bearer");
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	it("REQ-005 403 cookie with a foreign Origin", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);

		const refused: Record<string, string>[] = [
			{ cookie },
			{ cookie, origin: "http://127.0.0.1:3001" },
		];
		for (const headers of refused) {
			const res = await send(target, headers, valid);

			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({ error: "csrf_forbidden" });
		}
		expect(counts.lookups).toBe(0);

		const own = await send(target, { cookie, origin: serverOrigin }, valid);

		expect(own.statusCode).toBe(200);
	});

	it("REQ-005 413 over 8192 bytes, 200 at 8192", async () => {
		const { db, counts } = fakeDb();
		const target = await start(db);
		const headers = { ...bearer, ...json };

		const over = paddedBody(8193);
		expect(Buffer.byteLength(over)).toBe(8193);
		const refused = await send(target, headers, over);

		expect(refused.statusCode).toBe(413);
		expect(refused.json().code).toBe("FST_ERR_CTP_BODY_TOO_LARGE");
		expect(counts.lookups).toBe(0);

		const largest = paddedBody(8192);
		expect(Buffer.byteLength(largest)).toBe(8192);
		const accepted = await send(target, headers, largest);

		expect(accepted.statusCode).toBe(200);
	});

	it.each<[string, Record<string, string>, string | object, number]>([
		["200", bearer, valid, 200],
		["400 for an extra key", bearer, { ...valid, extra: 1 }, 400],
		["400 for malformed JSON", { ...bearer, ...json }, '{"text":', 400],
		["401", {}, valid, 401],
		["403", { cookie, origin: "http://127.0.0.1:3001" }, valid, 403],
		["413", { ...bearer, ...json }, paddedBody(8193), 413],
		["415", { ...bearer, "content-type": "text/plain" }, "Pay rent", 415],
	])(
		"REQ-005 no-store and no writes on every answer: %s",
		async (_name, headers, payload, status) => {
			const { db, writes } = fakeDb();

			const res = await send(await start(db), headers, payload);

			expect(res.statusCode).toBe(status);
			expect(res.headers["cache-control"]).toBe("no-store");
			expect(writes).toEqual([]);
		},
	);

	it("REQ-005 writes no row", async () => {
		const { db, writes } = fakeDb();

		const res = await send(await start(db), bearer, valid);

		expect(res.statusCode).toBe(200);
		expect(writes).toEqual([]);
	});

	// A drift guard between two copies of one pattern: it passes before the route exists.
	it("REQ-005 CreateTaskBodySchema recurrence pattern equals RECURRENCE_RULE_PATTERN", () => {
		// Type.Optional hides the string options from the type; the object keeps them.
		const { pattern } = CreateTaskBodySchema.properties.recurrence as {
			pattern?: string;
		};

		expect(pattern).toBe(RECURRENCE_RULE_PATTERN);
	});
});
