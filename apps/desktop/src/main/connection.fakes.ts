// Test support for the desktop connection tests: an in-memory credential store and
// a scripted server behind a Transport.
import type {
	FiltersBridge,
	HealthResponse,
	ProjectsBridge,
	UpcomingBridge,
} from "@waw/api-contract/connect";
import { createTransport } from "./transport";
import type {
	CredentialStore,
	DesktopFetch,
	StoredConnection,
	StoreRead,
	Transport,
} from "./types";

export const ORIGIN = "https://tasks.example.test";
export const OWNER_TOKEN = `waw_dev_${"O".repeat(43)}`;
export const MINTED = {
	id: "11111111-1111-4111-8111-111111111111",
	token: `waw_dev_${"M".repeat(43)}`,
};
export const PAIRING_LINK = `https://tasks.example.test/pair#token=waw_pair_${"P".repeat(43)}`;
export const QR_DATA_URL = "data:image/png;base64,iVBORw0KGgo=";
export const PAIRING_EXPIRES_AT = "2026-12-02T13:00:00.000Z";
/** The server's answer to POST /tokens/pairing. */
export const PAIRING_ISSUED: FakeRoute = {
	status: 201,
	body: {
		pairingLink: PAIRING_LINK,
		expiresAt: PAIRING_EXPIRES_AT,
		qrDataUrl: QR_DATA_URL,
	},
};
export const HEALTH_FULL: HealthResponse = {
	apiVersion: 1,
	capabilities: [
		"connect",
		"today",
		"quick-add",
		"task-detail",
		"projects",
		"upcoming",
		"filters",
	],
};
export const HEALTH_OLD: HealthResponse = { apiVersion: 1, capabilities: [] };

/** A projects bridge for tests that never call it: every call rejects. */
export function unusedProjects(): ProjectsBridge {
	const unused = () => Promise.reject(new Error("unused"));
	return {
		list: unused,
		sections: unused,
		tasks: unused,
		cascade: unused,
		inbox: unused,
		create: unused,
		update: unused,
		remove: unused,
		createSection: unused,
		renameSection: unused,
		removeSection: unused,
		move: unused,
		updateLabel: unused,
		removeLabel: unused,
	};
}

/** An upcoming bridge for tests that never call it: every call rejects. */
export function unusedUpcoming(): UpcomingBridge {
	return { week: () => Promise.reject(new Error("unused")) };
}

/** A filters bridge for tests that never call it: every call rejects. */
export function unusedFilters(): FiltersBridge {
	const unused = () => Promise.reject(new Error("unused"));
	return {
		search: unused,
		list: unused,
		tasks: unused,
		create: unused,
		update: unused,
	};
}

/** Only the stored fields, detached from the caller's object, as a file would be. */
function snapshot(connection: StoredConnection): StoredConnection {
	const { serverUrl, token, limitedAck } = connection;
	return {
		serverUrl,
		token,
		limitedAck: limitedAck === null ? null : { ...limitedAck },
	};
}

function copyRead(read: StoreRead): StoreRead {
	return read.kind === "found"
		? { kind: "found", connection: snapshot(read.connection) }
		: { kind: read.kind };
}

/** A write takes longer than a clear, so a write that is not awaited lands late. */
async function slowDisk(): Promise<void> {
	for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

export function memoryStore(
	initial: StoreRead = { kind: "none" },
): CredentialStore & {
	writes: StoredConnection[]; // successful writes, oldest first
	clears: number; // calls of clear(), failed ones included
	failWrites: boolean;
	failClears: boolean;
	file(): StoredConnection | null; // what is "on disk"
} {
	let disk = copyRead(initial);
	const store = {
		writes: [] as StoredConnection[],
		clears: 0,
		failWrites: false,
		failClears: false,
		file: () => (disk.kind === "found" ? snapshot(disk.connection) : null),
		read: async () => copyRead(disk),
		write: async (connection: StoredConnection) => {
			const record = snapshot(connection);
			await slowDisk();
			if (store.failWrites) throw new Error("write failed");
			store.writes.push(record);
			disk = { kind: "found", connection: snapshot(record) };
		},
		clear: async () => {
			store.clears += 1;
			if (store.failClears) throw new Error("clear failed");
			disk = { kind: "none" };
		},
	};
	return store;
}

type FakeRequest = {
	method: string;
	url: string;
	headers: Record<string, string>;
	body?: string;
};

/** "throw": the request fails at once. "hang": no answer until the abort. */
export type FakeRoute = { status: number; body?: unknown } | "throw" | "hang";

/** The WAW server's answer to a token it refuses. */
export const REFUSED: FakeRoute = {
	status: 401,
	body: { error: "unauthorized" },
};

function deferredSignal() {
	let resolve: (signal: AbortSignal) => void = () => undefined;
	const promise = new Promise<AbortSignal>((settle) => {
		resolve = settle;
	});
	return { promise, resolve };
}

/**
 * Routes are keyed "METHOD /path" and read on every request, so a test changes
 * the server by changing the object it passed. A missing route answers 404.
 */
export function fakeServer(routes: Record<string, FakeRoute>): {
	transport: Transport;
	requests: FakeRequest[];
	/**
	 * The signal of the nth request matching "METHOD /path", counted from the
	 * fake's creation, whatever is removed from `requests`.
	 */
	observed(route: string, nth?: number): Promise<AbortSignal>;
} {
	const requests: FakeRequest[] = [];
	const counts = new Map<string, number>();
	const arrivals = new Map<string, ReturnType<typeof deferredSignal>>();
	const arrival = (route: string, nth: number) => {
		const key = `${route} ${nth}`;
		const known = arrivals.get(key) ?? deferredSignal();
		arrivals.set(key, known);
		return known;
	};
	const fetch: DesktopFetch = async (url, init) => {
		const { method, body, signal } = init;
		requests.push({
			method,
			url,
			headers: { ...init.headers },
			...(body === undefined ? {} : { body }),
		});
		const key = `${method} ${new URL(url).pathname}`;
		const count = (counts.get(key) ?? 0) + 1;
		counts.set(key, count);
		arrival(key, count).resolve(signal);
		if (signal.aborted) throw new Error("aborted");
		const route = routes[key] ?? { status: 404 };
		if (route === "throw") throw new Error("network failure");
		if (route === "hang") {
			return new Promise<never>((_resolve, reject) => {
				signal.addEventListener("abort", () => reject(new Error("aborted")), {
					once: true,
				});
			});
		}
		return new Response(
			route.body === undefined ? null : JSON.stringify(route.body),
			{ status: route.status },
		);
	};
	return {
		transport: createTransport(fetch),
		requests,
		observed: (route, nth = 1) => arrival(route, nth).promise,
	};
}
