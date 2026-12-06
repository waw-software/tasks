import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
	type RequestRecorder,
	startRequestRecorder,
} from "./request-recorder.ts";

type Seen = {
	method: string | undefined;
	url: string | undefined;
	headers: http.IncomingHttpHeaders;
	body: Buffer;
};

type Reply = {
	status: number;
	headers: http.IncomingHttpHeaders;
	body: Buffer;
};

const ID = "0b9d2f4e-6a1c-4d57-8e3a-5f7c9a1b2d3e";
const TOKEN = `waw_dev_${"A".repeat(43)}`;
const SESSION = `waw_ses_${"B".repeat(43)}`;

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** An upstream server on a free loopback port; it keeps what it received. */
async function upstream(): Promise<{ url: string; seen: Seen[] }> {
	const seen: Seen[] = [];
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			seen.push({
				method: req.method,
				url: req.url,
				headers: req.headers,
				body: Buffer.concat(chunks),
			});
			if (req.url === "/tasks?x=1") {
				const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
				res.writeHead(418, {
					"x-reply": "a",
					"content-type": "application/octet-stream",
				});
				res.write(bytes.subarray(0, 100));
				res.end(bytes.subarray(100));
				return;
			}
			res.writeHead(200, { "content-type": "text/plain" });
			res.end("ok");
		});
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	cleanups.push(() => {
		const closed = once(server, "close");
		server.close();
		server.closeAllConnections();
		return closed;
	});
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		seen,
	};
}

async function recording(target: string): Promise<RequestRecorder> {
	const recorder = await startRequestRecorder(target);
	cleanups.push(() => recorder.close());
	return recorder;
}

function send(
	base: string,
	method: string,
	path: string,
	options: {
		headers?: http.OutgoingHttpHeaders;
		body?: Buffer | string;
		agent?: http.Agent;
	} = {},
): Promise<Reply> {
	return new Promise((resolve, reject) => {
		const req = http.request(
			`${base}${path}`,
			{ method, headers: options.headers, agent: options.agent },
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () =>
					resolve({
						status: res.statusCode ?? 0,
						headers: res.headers,
						body: Buffer.concat(chunks),
					}),
				);
				res.on("error", reject);
			},
		);
		req.on("error", reject);
		req.end(options.body);
	});
}

function json(
	base: string,
	method: string,
	path: string,
	body?: unknown,
): Promise<Reply> {
	return send(
		base,
		method,
		path,
		body === undefined
			? {}
			: {
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body),
				},
	);
}

describe("request recorder", () => {
	it("REQ-010 AC-34 the recorder forwards status and body unchanged", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);
		const body = Buffer.concat([
			Buffer.from('{"title":"a"}'),
			Buffer.from([0xff]),
		]);

		const reply = await send(recorder.url, "POST", "/tasks?x=1", {
			headers: {
				authorization: `Bearer ${TOKEN}`,
				cookie: `waw_session=${SESSION}`,
				"x-test": "1",
				"content-type": "application/json",
			},
			body,
		});

		expect(up.seen).toHaveLength(1);
		const got = up.seen[0] as Seen;
		expect(got.method).toBe("POST");
		expect(got.url).toBe("/tasks?x=1");
		expect(got.headers.authorization).toBe(`Bearer ${TOKEN}`);
		expect(got.headers.cookie).toBe(`waw_session=${SESSION}`);
		expect(got.headers["x-test"]).toBe("1");
		expect([...got.body]).toEqual([...body]);

		expect(reply.status).toBe(418);
		expect(reply.headers["x-reply"]).toBe("a");
		expect([...reply.body]).toEqual(Array.from({ length: 256 }, (_, i) => i));

		const agent = new http.Agent({ keepAlive: true });
		cleanups.push(async () => agent.destroy());
		const second = Buffer.from("second body");
		const again = await send(recorder.url, "POST", "/tasks", {
			headers: { "content-length": String(second.length) },
			body: second,
			agent,
		});
		expect(again.status).toBe(200);
		expect(again.body.toString()).toBe("ok");
		expect(up.seen).toHaveLength(2);
		expect((up.seen[1] as Seen).body.toString()).toBe("second body");
	});

	it("REQ-010 AC-34 records method, path and body keys of /tasks, /labels and /parse only", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await json(recorder.url, "GET", "/health");
		await json(recorder.url, "GET", "/today?date=2026-11-22&tz=UTC");
		await json(recorder.url, "POST", "/parse", {
			text: "x",
			date: "2026-11-22",
		});
		await json(recorder.url, "GET", `/tasks/${ID}?date=2026-11-22`);
		await json(recorder.url, "PATCH", `/tasks/${ID}`, {
			title: "Pay rent",
			labels: ["money"],
		});
		await json(recorder.url, "POST", "/labels", { name: "money" });
		await json(recorder.url, "GET", "/labels");
		await json(recorder.url, "GET", "/tasksx");
		await json(recorder.url, "GET", "/parse/x");

		expect(recorder.requests()).toStrictEqual([
			{
				method: "POST",
				path: "/parse",
				bodyKeys: ["text", "date"],
				titleHasAt: null,
			},
			{ method: "GET", path: `/tasks/${ID}`, bodyKeys: null, titleHasAt: null },
			{
				method: "PATCH",
				path: `/tasks/${ID}`,
				bodyKeys: ["title", "labels"],
				titleHasAt: false,
			},
			{ method: "POST", path: "/labels", bodyKeys: ["name"], titleHasAt: null },
			{ method: "GET", path: "/labels", bodyKeys: null, titleHasAt: null },
		]);

		recorder.clear();
		expect(recorder.requests()).toStrictEqual([]);
	});

	it("REQ-010 AC-34 records /projects, /sections/:id and /inbox with body keys, no headers", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await json(recorder.url, "GET", "/projects?date=2026-11-22");
		await send(recorder.url, "POST", "/projects", {
			headers: {
				authorization: "Bearer TOKEN",
				cookie: "waw_session=SESSION",
				"content-type": "application/json",
			},
			body: '{"name":"Home","color":"red"}',
		});
		await json(recorder.url, "PATCH", `/sections/${ID}`, { name: "Bills" });
		await json(recorder.url, "DELETE", `/sections/${ID}`);
		await json(recorder.url, "GET", `/sections?after=${ID}&limit=2`);
		await json(recorder.url, "GET", "/inbox");
		await json(recorder.url, "GET", "/projectsx");
		await json(recorder.url, "GET", "/inboxes");

		expect(recorder.requests()).toStrictEqual([
			{ method: "GET", path: "/projects", bodyKeys: null, titleHasAt: null },
			{
				method: "POST",
				path: "/projects",
				bodyKeys: ["name", "color"],
				titleHasAt: null,
			},
			{
				method: "PATCH",
				path: `/sections/${ID}`,
				bodyKeys: ["name"],
				titleHasAt: null,
			},
			{
				method: "DELETE",
				path: `/sections/${ID}`,
				bodyKeys: null,
				titleHasAt: null,
			},
			{ method: "GET", path: "/sections", bodyKeys: null, titleHasAt: null },
			{ method: "GET", path: "/inbox", bodyKeys: null, titleHasAt: null },
		]);
		const dump = JSON.stringify(recorder.requests());
		for (const secret of ["TOKEN", "SESSION", "Home", "Bills"]) {
			expect(dump).not.toContain(secret);
		}
	});

	it("records GET /upcoming without its query values or headers", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await send(recorder.url, "GET", "/upcoming?from=2026-11-23&days=7", {
			headers: { authorization: "Bearer TOKEN" },
		});
		await json(recorder.url, "GET", "/upcomingx");

		expect(recorder.requests()).toStrictEqual([
			{ method: "GET", path: "/upcoming", bodyKeys: null, titleHasAt: null },
		]);
		const dump = JSON.stringify(recorder.requests());
		for (const secret of ["TOKEN", "2026-11-23"]) {
			expect(dump).not.toContain(secret);
		}
	});

	it("records POST /search and GET /filters with their paths and no body or headers", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await send(recorder.url, "POST", "/search", {
			headers: {
				authorization: "Bearer TOKEN",
				cookie: "waw_session=SESSION",
				"content-type": "application/json",
			},
			body: JSON.stringify({
				conditions: { text: "secret-rent", project: ID },
				date: "2026-12-07",
				preview: true,
			}),
		});
		await json(recorder.url, "GET", "/filters?date=2026-12-07");
		await json(recorder.url, "GET", `/filters/${ID}/tasks?date=2026-12-07`);
		await json(recorder.url, "GET", "/searching");
		await json(recorder.url, "GET", "/search-x");
		await json(recorder.url, "GET", "/filtersX");
		await json(recorder.url, "GET", "/Search");

		expect(recorder.requests()).toStrictEqual([
			{
				method: "POST",
				path: "/search",
				bodyKeys: ["conditions", "date", "preview"],
				titleHasAt: null,
			},
			{ method: "GET", path: "/filters", bodyKeys: null, titleHasAt: null },
			{
				method: "GET",
				path: `/filters/${ID}/tasks`,
				bodyKeys: null,
				titleHasAt: null,
			},
		]);
		const dump = JSON.stringify(recorder.requests());
		for (const secret of ["TOKEN", "SESSION", "secret-rent", "2026-12-07"]) {
			expect(dump).not.toContain(secret);
		}
	});

	it("REQ-010 AC-34 records no header, cookie or body value", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await send(recorder.url, "POST", "/tasks", {
			headers: {
				authorization: `Bearer ${TOKEN}`,
				cookie: `waw_session=${SESSION}`,
				"content-type": "application/json",
			},
			body: '{"title":"Pay rent @money","description":"secret-note"}',
		});

		expect(recorder.requests()).toStrictEqual([
			{
				method: "POST",
				path: "/tasks",
				bodyKeys: ["title", "description"],
				titleHasAt: true,
			},
		]);
		const dump = JSON.stringify(recorder.requests());
		expect(dump).not.toContain(TOKEN);
		expect(dump).not.toContain(SESSION);
		expect(dump).not.toContain("Pay rent");
		expect(dump).not.toContain("secret-note");
	});

	it("REQ-010 AC-34 a POST without a body records bodyKeys null", async () => {
		const up = await upstream();
		const recorder = await recording(up.url);

		await json(recorder.url, "POST", `/tasks/${ID}/complete`);
		await json(recorder.url, "POST", `/tasks/${ID}/complete`, {});
		await json(recorder.url, "POST", "/tasks", { title: "Buy milk" });

		expect(recorder.requests()).toStrictEqual([
			{
				method: "POST",
				path: `/tasks/${ID}/complete`,
				bodyKeys: null,
				titleHasAt: null,
			},
			{
				method: "POST",
				path: `/tasks/${ID}/complete`,
				bodyKeys: [],
				titleHasAt: null,
			},
			{
				method: "POST",
				path: "/tasks",
				bodyKeys: ["title"],
				titleHasAt: false,
			},
		]);
	});

	it("REQ-010 AC-34 the recorder refuses a non-loopback target", async () => {
		const message = "request recorder: the target must be a loopback http URL";
		await expect(startRequestRecorder("http://example.com")).rejects.toThrow(
			message,
		);
		await expect(startRequestRecorder("https://127.0.0.1:1")).rejects.toThrow(
			message,
		);
	});
});
