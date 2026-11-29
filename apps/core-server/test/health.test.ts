import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { type AppOptions, app } from "../src/app.js";

describe("GET /health", () => {
	let server: FastifyInstance;

	// The first register(app) in a worker imports every plugin and route module
	// (@fastify/autoload in src/app.ts): about 0.6 s idle, 13 s measured under machine load,
	// where it timed out the first case. Done once here, so the cases keep vitest's 5 s;
	// this hook's 60 s covers the measured load.
	beforeAll(async () => {
		const warm = Fastify();
		await warm.register(app);
		await warm.close();
	}, 60_000);

	afterEach(async () => {
		await server.close();
	});

	async function getHealth(options: AppOptions = {}) {
		server = Fastify();
		await server.register(app, options);
		return server.inject({ method: "GET", url: "/health" });
	}

	it("REQ-001 AC-01: GET /health answers 200 with apiVersion 1 and the capabilities", async () => {
		const res = await getHealth();

		expect(res.statusCode).toBe(200);
		expect(res.headers["content-type"]).toMatch(/^application\/json/);
		expect(res.json()).toEqual({
			apiVersion: 1,
			capabilities: ["connect", "today"],
		});
	});

	it("REQ-001 AC-01: GET /health answers only the contract fields", async () => {
		const res = await getHealth();

		expect(Object.keys(res.json()).sort()).toEqual([
			"apiVersion",
			"capabilities",
		]);
	});

	it.each([
		{ name: "an empty list", capabilities: [] },
		{ name: "a selected list", capabilities: ["connect", "x"] },
	])(
		"REQ-010 AC-34 serves the capability list it was given: $name",
		async ({ capabilities }) => {
			const res = await getHealth({ capabilities });

			expect(res.json()).toEqual({ apiVersion: 1, capabilities });
			expect(res.headers["cache-control"]).toBe("no-store");
		},
	);

	it("REQ-010 AC-34 serves the capability list it was given: none means the default", async () => {
		const res = await getHealth();

		expect(res.json()).toEqual({
			apiVersion: 1,
			capabilities: ["connect", "today"],
		});
		expect(res.headers["cache-control"]).toBe("no-store");
	});

	it("REQ-010 AC-34 serves the capability list it was given: a copy of it", async () => {
		const capabilities = ["connect"];
		await getHealth({ capabilities });

		capabilities.push("later");
		const res = await server.inject({ method: "GET", url: "/health" });

		expect(res.json()).toEqual({ apiVersion: 1, capabilities: ["connect"] });
	});
});
