import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import type { AppDb } from "../src/auth/device-store.js";
import type { SetupService } from "../src/auth/setup.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const CSP = "frame-ancestors 'none'";

beforeAll(warmApp, WARM_APP_TIMEOUT);

describe("#50 the app refuses to be framed", () => {
	let webRoot: string;
	let server: FastifyInstance;
	let claimed: boolean;

	const setup: SetupService = {
		isClaimed: async () => claimed,
		claim: async () => ({ kind: "invalid" }),
	};

	// A device lookup that finds nothing.
	const deviceQuery = {
		where: () => deviceQuery,
		limit: async () => [],
	};
	const db = {
		select: () => ({ from: () => deviceQuery }),
	} as unknown as AppDb;

	beforeAll(async () => {
		webRoot = await mkdtemp(join(tmpdir(), "waw-frame-"));
		await mkdir(join(webRoot, "assets"));
		await mkdir(join(webRoot, "fonts"));
		await writeFile(
			join(webRoot, "index.html"),
			"<!doctype html><title>shell</title>",
		);
		await writeFile(join(webRoot, "assets", "a.js"), "export {};");
		await writeFile(join(webRoot, "fonts", "f.woff2"), "wOF2");
		server = Fastify();
		await server.register(app, { webRoot, setup, db });
	});

	afterAll(async () => {
		await server?.close();
		await rm(webRoot, { recursive: true, force: true });
	});

	const get = (url: string) =>
		server.inject({
			method: "GET",
			url,
			remoteAddress: "127.0.0.1",
			headers: { host: "127.0.0.1:3000" },
		});

	it("#50 every HTML response carries frame-ancestors 'none'", async () => {
		for (const [isClaimed, url] of [
			[true, "/"],
			[false, "/setup"],
		] as const) {
			claimed = isClaimed;

			const res = await get(url);

			expect({ url, status: res.statusCode }).toEqual({ url, status: 200 });
			expect(res.headers["content-type"]).toMatch(/^text\/html/);
			expect({ url, csp: res.headers["content-security-policy"] }).toEqual({
				url,
				csp: CSP,
			});
		}
	});

	it("#50 redirects, files, 404s and API replies carry it too", async () => {
		for (const [isClaimed, url, status] of [
			[false, "/", 302],
			[true, "/setup", 302],
			[true, "/assets/a.js", 200],
			[true, "/fonts/f.woff2", 200],
			[true, "/assets/nope.js", 404],
			[true, "/health", 200],
			[true, "/today?date=2026-11-29&tz=Europe%2FKyiv", 401],
		] as const) {
			claimed = isClaimed;

			const res = await get(url);

			expect({
				url,
				status: res.statusCode,
				csp: res.headers["content-security-policy"],
			}).toEqual({ url, status, csp: CSP });
		}
	});
});
