// The only way out of a desktop app under test: a loopback proxy that reaches
// the allowed loopback ports and refuses everything else.
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

/** An authority "localhost:<port>" or "127.0.0.1:<port>" and its loopback port. */
export type Route = { authority: string; port: number };
export type Guard = {
	url: string;
	refused(): string[];
	close(): Promise<void>;
};

const TARGET = /^[A-Za-z0-9.\-:[\]]{1,262}$/;
const FORBIDDEN = "HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n";
const ESTABLISHED = "HTTP/1.1 200 Connection Established\r\n\r\n";

export function sanitizeTarget(raw: string): string {
	return TARGET.test(raw) ? raw : "<invalid>";
}

export function routeFor(
	authority: string,
	routes: readonly Route[],
): number | null {
	return routes.find((route) => route.authority === authority)?.port ?? null;
}

const ABSOLUTE_FORM = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)(.*)$/i;

/**
 * The parts of an absolute-form request target, each as sent: a URL parser would
 * turn another spelling into an allowed authority. A target in any other form
 * names no destination; no header is read for one.
 */
function parseTarget(raw: string) {
	const match = ABSOLUTE_FORM.exec(raw);
	if (match === null) return null;
	const [, scheme = "", authority = "", rest = ""] = match;
	const protocol = `${scheme.toLowerCase()}:`;
	return {
		protocol,
		authority,
		/** host:port for the record, with the scheme's port if none was sent. */
		destination: /:\d+$/.test(authority)
			? authority
			: `${authority}:${protocol === "https:" ? 443 : 80}`,
		path: rest.startsWith("/") ? rest : `/${rest}`,
	};
}

export async function startGuard(routes: readonly Route[]): Promise<Guard> {
	const refused: string[] = [];
	const sockets = new Set<Duplex>();
	const track = (socket: Duplex) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		// A reset ends the connection; there is nothing else to do.
		socket.on("error", () => socket.destroy());
	};
	const refuse = (target: string) => {
		refused.push(sanitizeTarget(target));
	};

	const server = http.createServer((req, res) => {
		const target = parseTarget(req.url ?? "");
		const port =
			target?.protocol === "http:" ? routeFor(target.authority, routes) : null;
		if (target === null || port === null) {
			refuse(target?.destination ?? "");
			res.writeHead(403, { connection: "close" }).end();
			return;
		}
		const upstream = http.request({
			host: "127.0.0.1",
			port,
			method: req.method,
			path: target.path,
			headers: req.headers,
			agent: false,
		});
		upstream.on("socket", track);
		upstream.on("response", (reply) => {
			res.writeHead(reply.statusCode ?? 502, reply.headers);
			reply.on("error", () => res.destroy());
			reply.pipe(res);
		});
		upstream.on("error", () => {
			if (res.headersSent) res.destroy();
			else res.writeHead(502, { connection: "close" }).end();
		});
		res.on("close", () => upstream.destroy());
		req.pipe(upstream);
	});
	server.on("connection", track);

	server.on("connect", (req, client, head) => {
		const authority = req.url ?? "";
		const port = routeFor(authority, routes);
		if (port === null) {
			// Without a port it is no host:port. The parser also ends a target at a
			// bare newline, so what is left of such a target has none.
			refuse(/:\d+$/.test(authority) ? authority : "");
			client.end(FORBIDDEN);
			return;
		}
		// Whatever the host of the authority says, only loopback is dialled.
		const upstream = net.connect(port, "127.0.0.1", () => {
			client.write(ESTABLISHED);
			upstream.write(head);
			client.pipe(upstream);
			upstream.pipe(client);
		});
		track(upstream);
		upstream.on("close", () => client.destroy());
		client.on("close", () => upstream.destroy());
	});

	server.on("upgrade", (req, socket) => {
		refuse(parseTarget(req.url ?? "")?.destination ?? "");
		socket.end(FORBIDDEN);
	});

	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as net.AddressInfo;

	return {
		url: `http://127.0.0.1:${port}`,
		refused: () => [...refused],
		async close() {
			if (!server.listening) return;
			const closed = once(server, "close");
			server.close();
			for (const socket of sockets) socket.destroy();
			await closed;
		},
	};
}
