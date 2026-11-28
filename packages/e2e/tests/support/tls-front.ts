// An HTTPS address for a spawned server: the desktop app accepts a pairing link
// over HTTPS only. The caller pins the throwaway certificate.
import { execFile } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

/** What the front tells about a request: never a header's value or a query. */
export type FrontRequest = {
	method: string;
	path: string;
	authorization: boolean;
};
export type TlsFront = {
	origin: string;
	port: number;
	spki: string;
	/** The same value as `spki`, under the name pairing-electron.spec.ts reads. */
	fingerprint: string;
	requests(): FrontRequest[];
	target(origin: string): void;
	close(): Promise<void>;
};

async function createCertificate(certDir: string) {
	// Not *.pem or *.key: sandboxes refuse to read those names.
	const certFile = join(certDir, "front-cert.crt");
	const keyFile = join(certDir, "front-tls.secret");
	await promisify(execFile)(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-days",
			"1",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost",
			"-keyout",
			keyFile,
			"-out",
			certFile,
		],
		{ timeout: 30_000 },
	);
	const [cert, key] = await Promise.all([
		readFile(certFile),
		readFile(keyFile),
	]);
	return { cert, key };
}

/** The base64 SHA-256 of a certificate's SubjectPublicKeyInfo. */
export function spkiHash(certificate: string | Buffer): string {
	const publicKey = new X509Certificate(certificate).publicKey.export({
		type: "spki",
		format: "der",
	});
	return createHash("sha256").update(publicKey).digest("base64");
}

/** Writes the certificate into `certDir`, which the caller makes and removes. */
export async function startTlsFront(certDir: string): Promise<TlsFront> {
	const { cert, key } = await createCertificate(certDir);
	const spki = spkiHash(cert);
	const requests: FrontRequest[] = [];
	const sockets = new Set<Socket>();
	let target: URL | null = null;

	const server = https.createServer({ cert, key }, (req, res) => {
		const path = req.url ?? "/";
		requests.push({
			method: req.method ?? "",
			path: path.split("?", 1)[0] as string,
			authorization: req.headers.authorization !== undefined,
		});
		if (target === null) {
			res.writeHead(502).end();
			return;
		}
		// The Host header goes on as sent: the server sees the front's address.
		const upstream = http.request({
			host: target.hostname,
			port: target.port,
			method: req.method,
			path,
			headers: req.headers,
			agent: false,
		});
		upstream.on("response", (reply) => {
			res.writeHead(reply.statusCode ?? 502, reply.headers);
			reply.on("error", () => res.destroy());
			reply.pipe(res);
		});
		upstream.on("error", () => {
			if (res.headersSent) res.destroy();
			else res.writeHead(502).end();
		});
		res.on("close", () => upstream.destroy());
		req.pipe(upstream);
	});
	server.on("connection", (socket: Socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;

	return {
		origin: `https://localhost:${port}`,
		port,
		spki,
		fingerprint: spki,
		requests: () => [...requests],
		target(origin) {
			target = new URL(origin);
		},
		async close() {
			if (!server.listening) return;
			const closed = once(server, "close");
			server.close();
			for (const socket of sockets) socket.destroy();
			await closed;
		},
	};
}
