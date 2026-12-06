// The recheck after a 401 on Today, called as no real TodayScreen can time it:
// with the callback of an earlier render. So TodayScreen is a stub here.
import { act, render, screen } from "@testing-library/react-native";
import type { TodayScreenProps } from "../today/TodayScreen";
import { ConnectFlow, type FlowControl } from "./ConnectFlow";
import type { CameraPort } from "./camera-port";
import { type ExpoFetchLike, mobileFetch } from "./reply-fetch";
import { createStartup, type Startup } from "./startup";
import type { SecureStoreApi } from "./types";

// Every case passes its own fetch: the native module is never reached.
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

/** The props the stub was rendered with last. */
let mockTodayProps: TodayScreenProps | undefined;
jest.mock("../today/TodayScreen", () => ({
	TodayScreen: (props: TodayScreenProps) => {
		mockTodayProps = props;
		return null;
	},
}));

const KEY = "waw.connection.v1";
const SERVER = "https://tasks.example";
// A synthetic credential: shaped like a real one, accepted by no server.
const SAVED_TOKEN = `waw_dev_${"S".repeat(43)}`;
const ID = "11111111-1111-4111-8111-111111111111";
const HEALTH = {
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
const REVOKE = `DELETE /tokens/${ID}`;
const SAVED_ITEM = JSON.stringify({
	v: 1,
	serverUrl: SERVER,
	token: SAVED_TOKEN,
	limitedAck: null,
});

const camera: CameraPort = {
	usePermission: () => [
		{ status: "granted", canAskAgain: true },
		async () => undefined,
		async () => undefined,
	],
	Preview: () => null,
};

const CONSOLE = ["log", "info", "warn", "error", "debug"] as const;
let consoles: jest.SpyInstance[] = [];

beforeEach(() => {
	mockTodayProps = undefined;
	consoles = CONSOLE.map((name) => jest.spyOn(console, name));
});

afterEach(() => {
	for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
	jest.restoreAllMocks();
});

/** Lets every queued step of the connection finish. */
async function settle() {
	for (let turn = 0; turn < 5; turn += 1) {
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
}

/** The flow on a saved connection; the revoke waits for `answerRevoke`. */
async function open() {
	const items = new Map([[KEY, SAVED_ITEM]]);
	const secureStore: SecureStoreApi = {
		getItemAsync: async (key) => items.get(key) ?? null,
		setItemAsync: async (key, value) => {
			items.set(key, value);
		},
		deleteItemAsync: async (key) => {
			items.delete(key);
		},
	};
	let answerRevoke: (response: Response) => void = () => {};
	const revoked = new Promise<Response>((resolve) => {
		answerRevoke = resolve;
	});
	const json = (body: unknown) => new Response(JSON.stringify(body));
	const routes: Record<string, () => Response | Promise<Response>> = {
		"GET /tokens/current": () => json({ id: ID }),
		"GET /health": () => json(HEALTH),
		[REVOKE]: () => revoked,
	};
	const requests: string[] = [];
	const reply: ExpoFetchLike = async (url, init) => {
		const line = `${init.method} ${url.slice(SERVER.length)}`;
		requests.push(line);
		const route = routes[line];
		if (!route) throw new Error("no such route");
		return route();
	};
	const recheck = jest.fn();
	const start = (): Startup => {
		const startup = createStartup({
			secureStore,
			fetch: mobileFetch(reply, "stream"),
		});
		const real = startup.connection;
		recheck.mockImplementation(real.recheck);
		return { ...startup, connection: { ...real, recheck } };
	};
	const control: { current?: FlowControl } = {};
	await render(
		<ConnectFlow
			start={start}
			camera={camera}
			onControl={(c) => {
				control.current = c;
			}}
		/>,
	);
	await act(settle);
	return { items, requests, recheck, control, answerRevoke };
}

describe("ConnectFlow recheck from Today", () => {
	it("REQ-004 a Today recheck from a render before sign-out does not supersede the sign-out", async () => {
		const { items, requests, recheck, control, answerRevoke } = await open();
		const stale = mockTodayProps?.onUnauthorized;
		const flow = control.current;
		if (!stale || !flow) throw new Error("the shell does not show Today");

		await act(async () => {
			// No render between the two: `stale` still sees nothing pending.
			flow.signOut();
			void stale();
			await settle();
		});
		expect(requests).toContain(REVOKE);
		await act(async () => {
			answerRevoke(new Response(null, { status: 204 }));
			await settle();
		});

		expect(
			screen.getByRole("header", { name: "Connect to your server" }),
		).toBeOnTheScreen();
		expect(recheck).not.toHaveBeenCalled();
		expect([...items]).toEqual([]);
	});
});
