import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
	type Guard,
	type Route,
	routeFor,
	sanitizeTarget,
	startGuard,
} from "./electron-guard.ts";

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Listens on a free loopback port; closed, with its sockets, after the test. */
async function listen(server: net.Server): Promise<number> {
	const sockets = new Set<net.Socket>();
	server.on("connection", (socket) => sockets.add(socket));
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	cleanups.push(() => {
		const closed = once(server, "close");
		server.close();
		for (const socket of sockets) socket.destroy();
		return closed;
	});
	return (server.address() as net.AddressInfo).port;
}

async function guarded(routes: readonly Route[]): Promise<Guard> {
	const guard = await startGuard(routes);
	cleanups.push(() => guard.close());
	return guard;
}

function dial(guard: Guard): net.Socket {
	const socket = net.connect(Number(new URL(guard.url).port), "127.0.0.1");
	cleanups.push(async () => socket.destroy());
	return socket;
}

/** Reads from the socket until what arrived ends with `end`. */
function readUntil(socket: net.Socket, end: string): Promise<string> {
	return new Promise((resolve, reject) => {
		let received = "";
		const onData = (chunk: Buffer) => {
			received += chunk.toString("latin1");
			if (received.endsWith(end)) {
				socket.off("data", onData);
				resolve(received);
			}
		};
		socket.on("data", onData);
		socket.once("error", reject);
		socket.once("close", () => reject(new Error(`closed after: ${received}`)));
	});
}

/** Sends raw request text and returns the status line of the reply. */
async function statusOf(guard: Guard, request: string): Promise<string> {
	const socket = dial(guard);
	socket.write(request);
	const reply = await readUntil(socket, "\r\n\r\n");
	return reply.slice(0, reply.indexOf("\r\n"));
}

const FORBIDDEN = "HTTP/1.1 403 Forbidden";

describe("routeFor", () => {
	const routes: Route[] = [{ authority: "localhost:4100", port: 4100 }];

	it.each([
		["localhost:4100", 4100],
		["127.0.0.1:4101", null],
		["127.0.0.1:4100", null],
		["example.com:443", null],
		["127.0.0.1", null],
		["[::1]:4100", null],
	])("E8 maps %s to %s", (authority, port) => {
		expect(routeFor(authority, routes)).toBe(port);
	});

	it("E8 returns the port of the matching route", () => {
		expect(
			routeFor("127.0.0.1:2", [
				{ authority: "localhost:1", port: 1 },
				{ authority: "127.0.0.1:2", port: 2 },
			]),
		).toBe(2);
	});
});

describe("sanitizeTarget", () => {
	it.each(["localhost:1", "[::1]:443", "a.b-c:8", "a".repeat(262)])(
		"E8 passes %s unchanged",
		(target) => {
			expect(sanitizeTarget(target)).toBe(target);
		},
	);

	it.each([
		["a space", "a b:1"],
		["a slash", "host:1/path"],
		["an at sign", "user@host:1"],
		["a newline", "host:1\nforged"],
		["a trailing newline", "host:1\n"],
		["263 characters", "a".repeat(263)],
		["nothing", ""],
	])("E8 turns a target with %s into <invalid>", (_, target) => {
		expect(sanitizeTarget(target)).toBe("<invalid>");
	});
});

describe("startGuard", () => {
	it("E8 listens on loopback", async () => {
		const guard = await guarded([]);
		expect(guard.url).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
		expect(guard.refused()).toEqual([]);
	});

	it("E8 forwards an allowed absolute-form request to the loopback port", async () => {
		const seen: Record<string, unknown>[] = [];
		const echo = http.createServer((req, res) => {
			let body = "";
			req.on("data", (chunk) => {
				body += chunk;
			});
			req.on("end", () => {
				seen.push({
					method: req.method,
					url: req.url,
					host: req.headers.host,
					marker: req.headers["x-marker"],
					body,
				});
				res.writeHead(201, { "x-reply": "yes" }).end(`echo:${body}`);
			});
		});
		const port = await listen(echo);
		const authority = `localhost:${port}`;
		const guard = await guarded([{ authority, port }]);

		const request = http.request({
			host: "127.0.0.1",
			port: Number(new URL(guard.url).port),
			method: "PUT",
			path: `http://${authority}/health?x=1`,
			headers: { host: authority, "x-marker": "m1", "content-length": "4" },
			agent: false,
		});
		request.end("ping");
		const [reply] = (await once(request, "response")) as [http.IncomingMessage];
		let text = "";
		for await (const chunk of reply) text += chunk;

		expect(reply.statusCode).toBe(201);
		expect(reply.headers["x-reply"]).toBe("yes");
		expect(text).toBe("echo:ping");
		expect(seen).toEqual([
			{
				method: "PUT",
				url: "/health?x=1",
				host: authority,
				marker: "m1",
				body: "ping",
			},
		]);
		expect(guard.refused()).toEqual([]);
	});

	it("E8 tunnels an allowed CONNECT to the literal 127.0.0.1", async () => {
		const peers: (string | undefined)[] = [];
		const echo = net.createServer((socket) => {
			peers.push(socket.remoteAddress);
			socket.pipe(socket);
		});
		const port = await listen(echo);
		// A name that resolves nowhere: only the literal address can be dialled.
		const authority = `waw-e2e.invalid:${port}`;
		const guard = await guarded([{ authority, port }]);

		const socket = dial(guard);
		socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
		expect(await readUntil(socket, "\r\n\r\n")).toBe(
			"HTTP/1.1 200 Connection Established\r\n\r\n",
		);
		socket.write("ping");
		expect(await readUntil(socket, "ping")).toBe("ping");
		expect(peers).toEqual(["127.0.0.1"]);
		expect(guard.refused()).toEqual([]);
	});

	it("E8 refuses everything else with 403 and records only host:port", async () => {
		let reached = 0;
		const echo = net.createServer((socket) => {
			reached += 1;
			socket.destroy();
		});
		const port = await listen(echo);
		const guard = await guarded([{ authority: `localhost:${port}`, port }]);

		const requests = [
			"GET http://example.com/private?q=1 HTTP/1.1\r\nHost: example.com\r\n\r\n",
			"CONNECT 127.0.0.1:1 HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n",
			// The allowed port under another name is another authority.
			`CONNECT 127.0.0.1:${port} HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`,
			`GET / HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`,
			`GET /socket HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
			// An upgrade is refused for an allowed authority too.
			`GET http://localhost:${port}/socket HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
			`GET https://localhost:${port}/ HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`,
		];
		for (const request of requests) {
			expect(await statusOf(guard, request)).toBe(FORBIDDEN);
		}

		expect(guard.refused()).toEqual([
			"example.com:80",
			"127.0.0.1:1",
			`127.0.0.1:${port}`,
			"<invalid>",
			"<invalid>",
			`localhost:${port}`,
			`localhost:${port}`,
		]);
		expect(reached).toBe(0);
	});

	it("E8 refuses another spelling of an allowed authority, as it was sent", async () => {
		let reached = 0;
		const echo = net.createServer((socket) => {
			reached += 1;
			socket.destroy();
		});
		const port = await listen(echo);
		const guard = await guarded([
			{ authority: `localhost:${port}`, port },
			{ authority: `127.0.0.1:${port}`, port },
		]);

		// A URL parser reads most of these as one of the allowed two.
		const spellings = [
			`LOCALHOST:${port}`,
			`localhost.:${port}`,
			`localhost:0${port}`,
			`0x7f.0.0.1:${port}`,
			`someone@localhost:${port}`,
		];
		for (const authority of spellings) {
			expect(
				await statusOf(
					guard,
					`GET http://${authority}/ HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`,
				),
				authority,
			).toBe(FORBIDDEN);
		}

		expect(guard.refused()).toEqual([
			`LOCALHOST:${port}`,
			`localhost.:${port}`,
			`localhost:0${port}`,
			`0x7f.0.0.1:${port}`,
			"<invalid>",
		]);
		expect(reached).toBe(0);
	});

	it("E8 records a CONNECT authority with a newline as <invalid>", async () => {
		const guard = await guarded([]);
		expect(
			await statusOf(guard, "CONNECT forged\nline:443 HTTP/1.1\r\n\r\n"),
		).toBe(FORBIDDEN);
		expect(guard.refused()).toEqual(["<invalid>"]);
	});

	it("E8 close() destroys an open tunnel and stops listening", async () => {
		const echo = net.createServer((socket) => socket.pipe(socket));
		const port = await listen(echo);
		const authority = `localhost:${port}`;
		const guard = await startGuard([{ authority, port }]);
		const socket = dial(guard);
		socket.write(`CONNECT ${authority} HTTP/1.1\r\n\r\n`);
		await readUntil(socket, "\r\n\r\n");

		const closed = once(socket, "close");
		await guard.close();
		await closed;

		const late = dial(guard);
		const [error] = (await once(late, "error")) as [NodeJS.ErrnoException];
		expect(error.code).toBe("ECONNREFUSED");
	});
});
