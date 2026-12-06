import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import type { SetupService } from "../src/auth/setup.js";
import { publicAddressTrustProxy } from "../src/public-url.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const taskId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const host = "127.0.0.1:3000";
const deviceToken = `waw_dev_${"C".repeat(43)}`;
const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// A new body route must be added to the next test.
const BODY_ROUTES = [
	"DELETE /labels/:id",
	"DELETE /projects/:id",
	"DELETE /sections/:id",
	"DELETE /session",
	"DELETE /tasks/:id",
	"DELETE /tokens/:id",
	"PATCH /filters/:id",
	"PATCH /labels/:id",
	"PATCH /projects/:id",
	"PATCH /sections/:id",
	"PATCH /tasks/:id",
	"POST /filters",
	"POST /labels",
	"POST /parse",
	"POST /projects",
	"POST /search",
	"POST /sections",
	"POST /session",
	"POST /setup/claim",
	"POST /tasks",
	"POST /tasks/:id/complete",
	"POST /tasks/:id/uncomplete",
	"POST /tokens",
	"POST /tokens/pairing",
	"POST /tokens/pairing/redeem",
];

// No handler may run here: the parser refuses the body first.
const db = {} as unknown as AppDb;
const setup: SetupService = {
	isClaimed: async () => true,
	claim: async () => {
		throw new Error("claim must not run");
	},
};

describe("REQ-004 #84 every route with a JSON body", () => {
	let server: FastifyInstance;
	const found: string[] = [];

	beforeAll(async () => {
		await warmApp();
		server = Fastify({ trustProxy: publicAddressTrustProxy });
		server.addHook("onRoute", (route) => {
			const methods = Array.isArray(route.method)
				? route.method
				: [route.method];
			for (const method of methods) {
				if (BODY_METHODS.has(method)) found.push(`${method} ${route.url}`);
			}
		});
		await server.register(app, { db, setup });
		await server.ready();
	}, WARM_APP_TIMEOUT);

	afterAll(async () => {
		await server?.close();
	});

	it("REQ-004 #84 every route with a body refuses invalid UTF-8", async () => {
		const results: string[] = [];
		const bodies: unknown[] = [];

		for (const route of [...found].sort()) {
			const [method, url] = route.split(" ") as ["POST" | "DELETE", string];

			const res = await server.inject({
				method,
				url: url.replace(":id", taskId),
				remoteAddress: "127.0.0.1",
				headers: {
					host,
					"content-type": "application/json",
					authorization: `Bearer ${deviceToken}`,
					// The same-origin checks of the session and pairing routes.
					origin: `http://${host}`,
					"sec-fetch-site": "same-origin",
				},
				payload: Buffer.concat([
					Buffer.from('{"x":"'),
					Buffer.from([0xff]),
					Buffer.from('"}'),
				]),
			});

			// A route that answers without a body (204) has no code.
			const code = res.body === "" ? "-" : res.json().code;
			results.push(`${route} ${res.statusCode} ${code}`);
			bodies.push(res.body === "" ? null : res.json());
		}

		// A new body route must be added to BODY_ROUTES: it changes `found` and this list.
		expect(results).toEqual(
			BODY_ROUTES.map((route) => `${route} 400 FST_ERR_CTP_INVALID_JSON_BODY`),
		);
		expect(bodies[0]).toStrictEqual({
			statusCode: 400,
			code: "FST_ERR_CTP_INVALID_JSON_BODY",
			error: "Bad Request",
			message:
				"Body is not valid JSON but content-type is set to 'application/json'",
		});
	});
});
