import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";

export type RecordedRequest = {
	method: string;
	path: string;
	bodyKeys: string[] | null;
	titleHasAt: boolean | null;
};

export type RequestRecorder = {
	url: string;
	requests(): RecordedRequest[];
	clear(): void;
	close(): Promise<void>;
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const RECORDED_PATH =
	/^\/(tasks|labels|projects|sections|inbox|upcoming|search|filters)(\/|$)/u;
const AT_MENTION = /@[\p{L}\p{N}_-]/u;

function parseTarget(target: string): URL {
	let url: URL;
	try {
		url = new URL(target);
	} catch {
		throw new Error("request recorder: the target must be a loopback http URL");
	}
	if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
		throw new Error("request recorder: the target must be a loopback http URL");
	}
	return url;
}

function isRecorded(path: string): boolean {
	return path === "/parse" || RECORDED_PATH.test(path);
}

function describeBody(
	body: Buffer,
): Pick<RecordedRequest, "bodyKeys" | "titleHasAt"> {
	if (body.length === 0) return { bodyKeys: null, titleHasAt: null };
	let parsed: unknown;
	try {
		parsed = JSON.parse(body.toString("utf8"));
	} catch {
		return { bodyKeys: [], titleHasAt: null };
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { bodyKeys: [], titleHasAt: null };
	}
	const title = (parsed as Record<string, unknown>).title;
	return {
		bodyKeys: Object.keys(parsed),
		titleHasAt: typeof title === "string" ? AT_MENTION.test(title) : null,
	};
}

/**
 * A loopback proxy in front of a test server. It forwards every request
 * unchanged and records only the method, the path, the top-level body keys and
 * whether a title carries an @mention: never a header, a cookie or a value.
 */
export async function startRequestRecorder(
	target: string,
	options?: { port?: number },
): Promise<RequestRecorder> {
	const upstreamUrl = parseTarget(target);
	const upstreamPort = upstreamUrl.port === "" ? 80 : Number(upstreamUrl.port);
	// URL keeps the brackets of an IPv6 host; http.request wants it without.
	const upstreamHost = upstreamUrl.hostname.replace(/^\[|\]$/gu, "");
	const recorded: RecordedRequest[] = [];

	const server = http.createServer((req, res) => {
		const rawUrl = req.url ?? "/";
		const path = rawUrl.split("?")[0] ?? "/";
		const keep = isRecorded(path);
		const chunks: Buffer[] = [];

		const up = http.request({
			host: upstreamHost,
			port: upstreamPort,
			method: req.method,
			path: rawUrl,
			headers: req.headers,
		});
		up.on("response", (upRes) => {
			res.writeHead(
				upRes.statusCode ?? 502,
				upRes.statusMessage,
				upRes.rawHeaders,
			);
			upRes.on("error", () => res.destroy());
			upRes.pipe(res);
		});
		up.on("error", () => {
			if (res.headersSent) {
				res.destroy();
				return;
			}
			res.writeHead(502);
			res.end();
		});
		req.on("data", (chunk: Buffer) => {
			if (keep) chunks.push(chunk);
			up.write(chunk);
		});
		req.on("end", () => {
			up.end();
			if (keep) {
				recorded.push({
					method: req.method ?? "GET",
					path,
					...describeBody(Buffer.concat(chunks)),
				});
				chunks.length = 0;
			}
		});
		req.on("aborted", () => up.destroy());
		req.on("error", () => up.destroy());
	});

	server.listen(options?.port ?? 0, "127.0.0.1");
	await once(server, "listening");
	const port = (server.address() as AddressInfo).port;

	return {
		url: `http://127.0.0.1:${port}`,
		requests: () => recorded.map((entry) => ({ ...entry })),
		clear: () => {
			recorded.length = 0;
		},
		close: () => {
			const closed = once(server, "close").then(() => undefined);
			server.close();
			server.closeAllConnections();
			return closed;
		},
	};
}
