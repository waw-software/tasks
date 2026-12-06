// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react-native";
import {
	AccessibilityInfo,
	Animated,
	AppState,
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	Text,
	View,
} from "react-native";
import { browseFilters } from "../search/search-fixtures";
import {
	archivedTasksFixture,
	homeRef,
	homeTasksFixture,
	moveList,
	payRentDetail,
	SECTION_IDS,
	sectionPages,
} from "../task-detail/task-detail-fixtures";
import {
	readWithTheFile,
	recordReads,
} from "../test-support/react-native-reads";
import {
	allDoneData,
	fixtureTask,
	inboxData,
	mixedData,
	navList,
	projectsData,
} from "../today/today-fixtures";
import { UPCOMING_NOW, upcomingWeek } from "../upcoming/upcoming-fixtures";
import { ConnectFlow, type FlowControl } from "./ConnectFlow";
import type { CameraPort } from "./camera-port";
import {
	connectErrorText,
	KEYCHAIN_UNREADABLE,
	NOT_A_PAIRING_CODE,
} from "./connect-text";
import { type ExpoFetchLike, mobileFetch } from "./reply-fetch";
import { createStartup, type Startup } from "./startup";
import type { SecureStoreApi } from "./types";

// What the first screen reads from react-native, loaded with the file rather than in the
// first test (seconds on a cold, loaded runner). The first test lists any export missing
// here. Animated is first read by the top-level beforeEach below.
void [
	AccessibilityInfo,
	Animated,
	AppState,
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	Text,
	View,
];

// Every case passes its own fetch: the native module is never reached.
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

const KEY = "waw.connection.v1";
const SERVER = "https://tasks.example";
// Synthetic credentials: shaped like real ones, accepted by no server.
const SAVED_TOKEN = `waw_dev_${"S".repeat(43)}`;
const TYPED_TOKEN = `waw_dev_${"T".repeat(43)}`;
const NEW_TOKEN = `waw_dev_${"N".repeat(43)}`;
const PAIRING_TOKEN = `waw_pair_${"P".repeat(43)}`;
const PAIRING_LINK = `${SERVER}/pair#token=${PAIRING_TOKEN}`;
const TOKENS = [SAVED_TOKEN, TYPED_TOKEN, NEW_TOKEN, PAIRING_TOKEN];
const ID = "11111111-1111-4111-8111-111111111111";
const PAY_RENT_ID = "00000000-0000-4000-8000-000000000002";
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
const OLD_HEALTH = { apiVersion: 1, capabilities: [] };
const SAVED_ITEM = JSON.stringify({
	v: 1,
	serverUrl: SERVER,
	token: SAVED_TOKEN,
	limitedAck: null,
});

const FAILED = "Something went wrong. Try again.";
const SIGN_OUT_FAILED = "Sign-out failed. Try again.";
const UNREACHABLE = "Can't reach the server";
const CONNECT_TITLE = "Connect to your server";
const SCAN_TITLE = "Scan the QR code";
const UPDATE_TITLE = "Your server needs an update";
const NOT_SAVED = "This phone could not save the connection";
const CONNECTING = "Connecting to tasks.example…";
/** An error text that must never be shown: it names a credential. */
const SECRET_ERROR = `refused ${SERVER} Bearer ${SAVED_TOKEN}`;

/** The Keychain boundary; a case says which operations it refuses. */
function fakeSecureStore(item?: string) {
	const items = new Map<string, string>();
	if (item !== undefined) items.set(KEY, item);
	const refused = { get: false, set: false };
	const api: SecureStoreApi = {
		async getItemAsync(key) {
			if (refused.get) throw new Error("get refused");
			return items.get(key) ?? null;
		},
		async setItemAsync(key, value) {
			if (refused.set) throw new Error("set refused");
			items.set(key, value);
		},
		async deleteItemAsync(key) {
			items.delete(key);
		},
	};
	return { items, refused, api };
}

type Route = (url: string, body?: string) => Response | Promise<Response>;

const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";
const SAMPLE_REPLY = {
	text: SAMPLE,
	title: "Pay rent #Home @money",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: {
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		text: "Every month on the 1st",
	},
	priority: 1,
	project: "Home",
	labels: ["money"],
	tokens: [
		{ kind: "recurrence", start: 9, end: 18 },
		{ kind: "time", start: 19, end: 26 },
		{ kind: "priority", start: 27, end: 29 },
		{ kind: "project", start: 30, end: 35 },
		{ kind: "label", start: 36, end: 42 },
	],
};

/** The server's parse answer: the AC-21 reply for the sample, an echo for any other text. */
function parseReply(body = "{}"): Response {
	const { text } = JSON.parse(body) as { text: string };
	if (text === SAMPLE) return json(200, SAMPLE_REPLY)();
	return json(200, {
		text,
		title: text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
	})();
}

/** The server's answer to a create: the task of the body. */
function createReply(body = "{}"): Response {
	const sent = JSON.parse(body) as { labels?: string[] };
	const labels = (sent.labels ?? []).map((name, index) => ({
		id: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
		name,
		color: "green",
	}));
	return json(201, {
		id: "00000000-0000-4000-8000-000000000099",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-12-02T10:00:00.000Z",
		...JSON.parse(body),
		labels,
	})();
}

const json = (status: number, body: unknown) => () =>
	new Response(JSON.stringify(body), { status });
const noContent: Route = () => new Response(null, { status: 204 });
const down: Route = () => {
	throw new Error("network down");
};

/** The query of a `/today` request. */
function todayQuery(url: string): { date: string; tz: string } {
	const values = new Map(
		url
			.slice(url.indexOf("?") + 1)
			.split("&")
			.map((pair) => {
				const [name = "", value = ""] = pair.split("=");
				return [name, decodeURIComponent(value)] as const;
			}),
	);
	return { date: values.get("date") ?? "", tz: values.get("tz") ?? "" };
}

/** The query of a `/upcoming` request. */
function upcomingQuery(url: string): { from: string; days: number } {
	const values = new Map(
		url
			.slice(url.indexOf("?") + 1)
			.split("&")
			.map((pair) => {
				const [name = "", value = ""] = pair.split("=");
				return [name, decodeURIComponent(value)] as const;
			}),
	);
	return {
		from: values.get("from") ?? "",
		days: Number(values.get("days") ?? "0"),
	};
}

/** The server boundary: raw replies by request line; a case replaces some. */
function fakeServer() {
	/** Request lines, without their query. */
	const requests: string[] = [];
	const todayQueries: { date: string; tz: string }[] = [];
	const upcomingQueries: { from: string; days: number }[] = [];
	/** The raw request bodies by request line. */
	const bodies: Record<string, string[]> = {};
	const routes: Record<string, Route> = {
		"POST /parse": (_url, body) => parseReply(body),
		"POST /tasks": (_url, body) => createReply(body),
		// The reply is for the day that was asked for.
		"GET /today": (url) =>
			json(200, { ...mixedData, date: todayQuery(url).date })(),
		// The pinned week of upcomingWeek; a query for any other first day does not decode.
		"GET /upcoming": (url) => {
			const { from, days } = upcomingQuery(url);
			return json(200, { from, days: upcomingWeek.days.slice(0, days) })();
		},
		[`GET /tasks/${PAY_RENT_ID}`]: json(200, payRentDetail),
		[`PATCH /tasks/${PAY_RENT_ID}`]: (_url, body) =>
			json(200, { ...payRentDetail, ...JSON.parse(body ?? "{}") })(),
		[`DELETE /tasks/${PAY_RENT_ID}`]: noContent,
		[`POST /tasks/${PAY_RENT_ID}/complete`]: json(200, {
			...payRentDetail,
			completedAt: "2026-12-02T10:00:00.000Z",
			nextOccurrence: null,
		}),
		"GET /labels": json(200, {
			labels: [
				{
					id: "00000000-0000-4000-8000-0000000000a1",
					name: "money",
					color: "green",
					openTasks: 1,
				},
			],
		}),
		"POST /labels": (_url, body) =>
			json(201, {
				id: "00000000-0000-4000-8000-0000000000a9",
				color: "green",
				...JSON.parse(body ?? "{}"),
			})(),
		"GET /projects": json(200, navList),
		"GET /filters": json(200, { filters: [] }),
		"POST /search": json(200, {
			open: { tasks: [], count: 0 },
			completed: { tasks: [], count: 0 },
		}),
		"GET /inbox": json(200, inboxData),
		"GET /health": json(200, HEALTH),
		"GET /tokens/current": json(200, { id: ID }),
		"POST /tokens": json(201, { id: ID, token: NEW_TOKEN }),
		"POST /tokens/pairing/redeem": json(201, { id: ID, token: NEW_TOKEN }),
		[`DELETE /tokens/${ID}`]: noContent,
	};
	const reply: ExpoFetchLike = async (url, init) => {
		const [path] = url.slice(SERVER.length).split("?");
		const line = `${init.method} ${path}`;
		requests.push(line);
		if (line === "GET /today") todayQueries.push(todayQuery(url));
		if (line === "GET /upcoming") upcomingQueries.push(upcomingQuery(url));
		const body = typeof init.body === "string" ? init.body : undefined;
		if (body !== undefined) bodies[line] = [...(bodies[line] ?? []), body];
		const route = routes[line];
		if (!route) throw new Error("no such route");
		return route(url, body);
	};
	/** Every raw request body, of any line. */
	const allBodies = () => Object.values(bodies).flat();
	/** The raw body of the last request of a line. */
	const lastBody = (line: string) => bodies[line]?.at(-1);
	/** The raw bodies of a request line, in the order they were sent. */
	const allBodiesOf = (line: string) => bodies[line] ?? [];
	/** How often a request line was sent. */
	const sent = (line: string) => requests.filter((r) => r === line).length;
	/** Holds one route until the test answers it. */
	function hold(line: string) {
		let answer: (route: Route) => void = () => {};
		const held = new Promise<Route>((resolve) => {
			answer = resolve;
		});
		routes[line] = async (url, body) => (await held)(url, body);
		return (route: Route) =>
			act(async () => {
				answer(route);
				await settle();
			});
	}
	return {
		requests,
		routes,
		sent,
		lastBody,
		allBodies,
		allBodiesOf,
		hold,
		todayQueries,
		upcomingQueries,
		fetch: mobileFetch(reply, "stream"),
	};
}

/** Lets every queued step of the connection finish. */
async function settle() {
	for (let turn = 0; turn < 5; turn += 1) {
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
}

const REDEEM = "POST /tokens/pairing/redeem";
const REVOKE = `DELETE /tokens/${ID}`;

type PreviewProps = React.ComponentProps<CameraPort["Preview"]>;

// The props of the preview rendered last, through which a test plays the camera.
let preview: PreviewProps | undefined;

function FakePreview(props: PreviewProps) {
	preview = props;
	return <Text>fake preview</Text>;
}

const camera: CameraPort = {
	usePermission: () => [
		{ status: "granted", canAskAgain: true },
		async () => undefined,
		async () => undefined,
	],
	Preview: FakePreview,
};

type Rejecting =
	| "load"
	| "submit"
	| "recheck"
	| "acknowledgeLimited"
	| "signOut";

type Options = {
	item?: string;
	appApiVersion?: number;
	onOpenGallery?: () => void;
};

function world({ item }: Options = {}) {
	const keychain = fakeSecureStore(item);
	const server = fakeServer();
	/** The operations of the connection that reject while named here. */
	const rejecting = new Set<Rejecting>();
	/** Every operation of the connection, in the order it was called. */
	const called: Rejecting[] = [];
	/** How often the connection's cancelParse was called. */
	const cancelled = { parses: 0 };
	const start = jest.fn((): Startup => {
		const startup = createStartup({
			secureStore: keychain.api,
			fetch: server.fetch,
		});
		const real = startup.connection;
		const broken = <A extends unknown[], T>(
			name: Rejecting,
			operation: (...args: A) => Promise<T>,
		) => {
			return async (...args: A): Promise<T> => {
				called.push(name);
				if (rejecting.has(name)) throw new Error(SECRET_ERROR);
				return operation(...args);
			};
		};
		return {
			...startup,
			connection: {
				...real,
				tasks: {
					...real.tasks,
					cancelParse: async () => {
						cancelled.parses += 1;
						return real.tasks.cancelParse();
					},
				},
				load: broken("load", real.load),
				submit: broken("submit", real.submit),
				recheck: broken("recheck", real.recheck),
				acknowledgeLimited: broken(
					"acknowledgeLimited",
					real.acknowledgeLimited,
				),
				signOut: broken("signOut", real.signOut),
			},
		};
	});
	return { keychain, server, rejecting, called, cancelled, start };
}

async function open(options: Options = {}, given = world(options)) {
	const control: { current?: FlowControl } = {};
	const { appApiVersion, onOpenGallery } = options;
	const view = await render(
		<ConnectFlow
			start={given.start}
			camera={camera}
			onControl={(c) => {
				control.current = c;
			}}
			{...(appApiVersion === undefined ? {} : { appApiVersion })}
			{...(onOpenGallery === undefined ? {} : { onOpenGallery })}
		/>,
	);
	await flush();
	/** Calls handlers of the newest control, in one tick. */
	async function drive(use: (c: FlowControl) => void) {
		await act(async () => {
			if (control.current) use(control.current);
			await settle();
		});
	}
	return { ...given, view, control, drive };
}

function flush() {
	return act(settle);
}

function button(name: string | RegExp) {
	return screen.getByRole("button", { name });
}

async function press(name: string | RegExp) {
	await fireEvent.press(button(name));
	await flush();
}

async function type(label: string, value: string) {
	await fireEvent.changeText(screen.getByTestId(`input-${label}`), value);
}

async function scanCode(...codes: string[]) {
	await act(async () => {
		for (const code of codes) preview?.onScanned(code);
		await settle();
	});
}

async function fillManual() {
	await type("Server URL", SERVER);
	await type("Access token", TYPED_TOKEN);
}

function expectConnect() {
	expect(screen.getByRole("header", { name: CONNECT_TITLE })).toBeOnTheScreen();
}

function expectShell() {
	expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
}

/** Signs out through the status menu of Browse; there is no other way in the projects shell. */
async function signOutViaMenu() {
	// The menu stays open after a press of Sign out: a second try needs no pill.
	if (!screen.queryByRole("menuitem", { name: "Sign out" })) {
		await press("Browse");
		await press(PILL);
	}
	await fireEvent.press(screen.getByRole("menuitem", { name: "Sign out" }));
	await flush();
}

const PILL = /^tasks\.example( · (connected|not reachable))?$/;

/** Every string that is drawn or read out. A field's value is not part of it. */
function exposedStrings(node: unknown): string[] {
	if (typeof node === "string") return [node];
	if (Array.isArray(node)) return node.flatMap(exposedStrings);
	if (node === null || typeof node !== "object") return [];
	const { props: own = {}, children } = node as {
		props?: Record<string, unknown>;
		children?: unknown;
	};
	const read = [
		own.accessibilityLabel,
		own.accessibilityHint,
		own.accessibilityValue,
		own.placeholder,
	].flatMap((value) => (value === undefined ? [] : [JSON.stringify(value)]));
	// Neighbouring strings are one line on screen.
	const joined =
		Array.isArray(children) &&
		children.every((child) => typeof child === "string")
			? [children.join("")]
			: exposedStrings(children);
	return [...read, ...joined];
}

const CONSOLE = ["log", "info", "warn", "error", "debug"] as const;
let consoles: jest.SpyInstance[] = [];

const FIRST_SCREEN_READS =
	"REQ-007 AC-28: the first screen reads no react-native export that the file did not load";

// The first-screen test records from its first hook on: the hook below reads Animated.
let readInFirstTest = new Set<string>();
beforeEach(() => {
	if (!expect.getState().currentTestName?.endsWith(FIRST_SCREEN_READS)) return;
	readInFirstTest = new Set<string>();
	recordReads(readInFirstTest);
});

beforeEach(() => {
	preview = undefined;
	consoles = CONSOLE.map((name) => jest.spyOn(console, name));
	// The leaving row's animation never runs: nothing updates outside act.
	jest.spyOn(Animated, "timing").mockImplementation(
		() =>
			({
				start() {},
				stop() {},
				reset() {},
			}) as unknown as Animated.CompositeAnimation,
	);
});

afterEach(() => {
	for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
	jest.restoreAllMocks();
});

describe("ConnectFlow at start", () => {
	// This must stay the first test of the file: it records the file's first test from its first hook on.
	it(FIRST_SCREEN_READS, async () => {
		try {
			await open({ item: SAVED_ITEM });
			expectShell();
		} finally {
			recordReads(null);
		}

		// The probe sees the render's reads at all (it would pass vacuously otherwise).
		expect(readInFirstTest).toContain("View");
		expect(
			[...readInFirstTest].filter((name) => !readWithTheFile.has(name)),
		).toEqual([]);
	});

	it("REQ-007 AC-28 restores a saved connection and opens the app", async () => {
		const { server } = await open({ item: SAVED_ITEM });

		expectShell();
		// With projects the nav reads its lists at start; their order is not part of the contract.
		expect(server.requests.slice(0, 2)).toEqual([
			"GET /tokens/current",
			"GET /health",
		]);
		expect([...server.requests.slice(2)].sort()).toEqual([
			"GET /filters",
			"GET /labels",
			"GET /projects",
			"GET /today",
		]);
		expect(screen.queryByText(NOT_SAVED)).toBeNull();
		expect(screen.queryByText(UPDATE_TITLE)).toBeNull();
		expect(
			screen.queryByRole("button", { name: "Component gallery" }),
		).toBeNull();
	});

	it("REQ-007 AC-28 passes the gallery button to the app only when given", async () => {
		const onOpenGallery = jest.fn();
		await open({ item: SAVED_ITEM, onOpenGallery });

		await press("Component gallery");

		expect(onOpenGallery).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 AC-28 shows Connect when nothing is saved", async () => {
		const { server } = await open();

		expectConnect();
		expect(server.requests).toEqual([]);
	});

	it("REQ-007 AC-28 an unreadable Keychain shows its message, and Try again starts a fresh adapter", async () => {
		const given = world({ item: SAVED_ITEM });
		given.keychain.refused.get = true;
		const { keychain, start, control } = await open({}, given);

		expect(screen.getByText(KEYCHAIN_UNREADABLE)).toBeOnTheScreen();
		expect(control.current?.screen).toBe("keychain");
		expect(screen.queryByRole("header", { name: CONNECT_TITLE })).toBeNull();
		expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);
		expect(start).toHaveBeenCalledTimes(1);

		keychain.refused.get = false;
		await press("Try again");

		expect(start).toHaveBeenCalledTimes(2);
		expectShell();
	});

	it("REQ-007 AC-28 the server's own 401 at start forgets the connection and shows Connect", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /tokens/current"] = json(401, {
			error: "unauthorized",
		});
		const { keychain } = await open({}, given);

		expectConnect();
		expect([...keychain.items]).toEqual([]);
	});

	it.each<[string, Route, string]>([
		["an unreachable server", down, UNREACHABLE],
		["a proxy 401", () => new Response("<html>", { status: 401 }), FAILED],
	])(
		"REQ-007 AC-28 %s at start offers Try again, which keeps and restores the connection",
		async (_name, route, message) => {
			const given = world({ item: SAVED_ITEM });
			given.server.routes["GET /tokens/current"] = route;
			const { keychain, server, start, control } = await open({}, given);

			expect(screen.getByText(message)).toBeOnTheScreen();
			expect(control.current?.screen).toBe("retry");
			expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);

			server.routes["GET /tokens/current"] = json(200, { id: ID });
			await press("Try again");

			expectShell();
			expect(start).toHaveBeenCalledTimes(1);
		},
	);

	it("REQ-007 AC-28 the retry screen offers Connect to another server", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /tokens/current"] = down;
		await open({}, given);

		await press("Connect to another server");

		expectConnect();
		expect(screen.queryByText(UNREACHABLE)).toBeNull();
	});
});

describe("ConnectFlow connect and scan", () => {
	it("REQ-007 AC-28 a manual submit connects and saves the phone's own token", async () => {
		const { keychain, server } = await open();
		await fillManual();

		await press("Connect");

		expectShell();
		expect(server.sent("POST /tokens")).toBe(1);
		expect(keychain.items.get(KEY)).toContain(NEW_TOKEN);
	});

	it("REQ-007 AC-28 a failed manual submit shows its error on Connect and keeps the typed values", async () => {
		const { server } = await open();
		server.routes["GET /tokens/current"] = json(401, {
			error: "unauthorized",
		});
		await fillManual();

		await press("Connect");

		expectConnect();
		expect(
			screen.getByText(connectErrorText("unauthorized")),
		).toBeOnTheScreen();
		expect(screen.getByTestId("input-Access token").props.value).toBe(
			TYPED_TOKEN,
		);
		expect(button("Connect")).toBeEnabled();
	});

	it("REQ-007 AC-28 Connect is disabled while the submit is pending", async () => {
		const { server } = await open();
		const answer = server.hold("POST /tokens");
		await fillManual();

		await press("Connect");

		expect(button("Connect")).toBeDisabled();
		expect(button("Scan QR code")).toBeDisabled();
		await answer(json(201, { id: ID, token: NEW_TOKEN }));
		expectShell();
	});

	it("REQ-007 AC-28 a scan submits the pairing at once and shows the host", async () => {
		const { server } = await open();
		const answer = server.hold(REDEEM);
		await press("Scan QR code");
		expect(server.requests).toEqual([]);

		await scanCode(PAIRING_LINK);

		expect(screen.getByText(CONNECTING)).toBeOnTheScreen();
		expect(server.sent(REDEEM)).toBe(1);
		await answer(json(201, { id: ID, token: NEW_TOKEN }));
		expectShell();
	});

	it("REQ-007 AC-28 a QR that is no pairing code shows the message and submits nothing", async () => {
		const { server } = await open();
		await press("Scan QR code");

		await scanCode("https://example.com/hello");

		expect(screen.getByText(NOT_A_PAIRING_CODE)).toBeOnTheScreen();
		expect(screen.getByRole("header", { name: SCAN_TITLE })).toBeOnTheScreen();
		expect(server.requests).toEqual([]);
	});

	it("REQ-007 AC-28 a failed pairing stays on Scan with its message, and a retry clears it", async () => {
		const { server } = await open();
		server.routes[REDEEM] = json(401, { error: "unauthorized" });
		await press("Scan QR code");

		await scanCode(PAIRING_LINK);

		const message = connectErrorText("pairing-rejected");
		expect(screen.getByText(message)).toBeOnTheScreen();
		expect(screen.queryByText(CONNECTING)).toBeNull();
		expect(screen.getByRole("header", { name: SCAN_TITLE })).toBeOnTheScreen();

		const answer = server.hold(REDEEM);
		await press("Scan again");
		await scanCode(PAIRING_LINK);

		expect(screen.queryByText(message)).toBeNull();
		expect(screen.getByText(CONNECTING)).toBeOnTheScreen();
		expect(server.sent(REDEEM)).toBe(2);
		await answer(down);
	});

	it.each(["Back", "Enter URL manually"])(
		"REQ-007 AC-28 %s with nothing pending returns to Connect",
		async (name) => {
			await open();
			await press("Scan QR code");

			await press(name);

			expectConnect();
			expect(button("Scan QR code")).toBeEnabled();
		},
	);
});

describe("ConnectFlow leaving Scan during a pending pairing", () => {
	/** A scan whose redemption is held, left with `leave`. */
	async function abandoned(leave = "Back") {
		const flow = await open();
		const answer = flow.server.hold(REDEEM);
		await press("Scan QR code");
		await scanCode(PAIRING_LINK);
		await press(leave);
		return { ...flow, answer };
	}
	const success = json(201, { id: ID, token: NEW_TOKEN });

	it.each(["Back", "Enter URL manually"])(
		"REQ-007 AC-28 %s during a pending scan shows Connect at once; Connect is disabled until it settles",
		async (leave) => {
			const { answer } = await abandoned(leave);

			expectConnect();
			await fillManual();
			expect(button("Connect")).toBeDisabled();
			expect(button("Scan QR code")).toBeDisabled();

			await answer(json(401, { error: "unauthorized" }));

			expect(button("Connect")).toBeEnabled();
			expect(button("Scan QR code")).toBeEnabled();
		},
	);

	it("REQ-007 AC-28 a deferred success after Back is signed out and Connect stays", async () => {
		const { answer, server, keychain } = await abandoned();

		await answer(success);

		expectConnect();
		expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
		expect(screen.queryByText(SIGN_OUT_FAILED)).toBeNull();
		expect(server.sent(REVOKE)).toBe(1);
		expect([...keychain.items]).toEqual([]);
		await fillManual();
		expect(button("Connect")).toBeEnabled();
	});

	it("REQ-007 AC-28 Connect stays disabled while the late sign-out runs", async () => {
		const { answer, server } = await abandoned();
		const revoke = server.hold(REVOKE);

		await answer(success);

		expectConnect();
		await fillManual();
		expect(button("Connect")).toBeDisabled();
		expect(button("Scan QR code")).toBeDisabled();
		await revoke(noContent);
		expect(button("Connect")).toBeEnabled();
	});

	it("REQ-007 AC-28 a deferred success with a failing sign-out shows the shell with its message", async () => {
		const { answer, server, keychain } = await abandoned();
		server.routes[REVOKE] = json(500, {});

		await answer(success);

		expectShell();
		expect(screen.getByText(SIGN_OUT_FAILED)).toBeOnTheScreen();
		expect(keychain.items.get(KEY)).toContain(NEW_TOKEN);

		server.routes[REVOKE] = noContent;
		await signOutViaMenu();
		expectConnect();
	});

	it("REQ-007 AC-28 a deferred failure after Back leaves Connect without an error", async () => {
		const { answer, server } = await abandoned();

		await answer(json(401, { error: "unauthorized" }));

		expectConnect();
		expect(screen.queryByText(connectErrorText("pairing-rejected"))).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.getByTestId("input-Server URL").props.accessibilityHint,
		).toBeUndefined();
		expect(server.sent(REVOKE)).toBe(0);
	});
});

describe("ConnectFlow in the app", () => {
	it("REQ-007 AC-28 a connection that cannot be saved shows the not-saved warning", async () => {
		const given = world();
		given.keychain.refused.set = true;
		await open({}, given);
		await fillManual();

		await press("Connect");

		expectShell();
		expect(screen.getByText(NOT_SAVED)).toBeOnTheScreen();
	});

	it("REQ-010 AC-35 a server missing a capability shows the update screen", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);

		await open({}, given);

		expect(
			screen.getByRole("header", { name: UPDATE_TITLE }),
		).toBeOnTheScreen();
		expect(screen.getByText("Connecting new devices")).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
	});

	it("REQ-010 AC-35 app version 2 with a version-1 server shows the update screen", async () => {
		await open({ item: SAVED_ITEM, appApiVersion: 2 });

		expect(
			screen.getByRole("header", { name: UPDATE_TITLE }),
		).toBeOnTheScreen();
		expect(screen.getByLabelText("Your server: API v1")).toBeOnTheScreen();
		expect(
			screen.getByLabelText("This app supports: API v2"),
		).toBeOnTheScreen();

		await press("Continue with limited features");
		expectShell();
		expect(button("Check again")).toBeOnTheScreen();
	});

	it("REQ-010 AC-35 Continue with limited features is remembered at the next start, and Check again on an updated server gives the full app", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const first = await open({}, given);

		await press("Continue with limited features");
		expectShell();
		expect(button("Check again")).toBeOnTheScreen();
		await first.view.unmount();

		await open({}, given);
		expectShell();
		expect(
			screen.queryByRole("button", {
				name: "Continue with limited features",
			}),
		).toBeNull();

		await press("Check again");
		expect(button("Check again")).toBeOnTheScreen();

		given.server.routes["GET /health"] = json(200, HEALTH);
		await press("Check again");
		expectShell();
		expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
		expect(screen.queryByText(UPDATE_TITLE)).toBeNull();
	});

	it("REQ-010 AC-35 Check again on the update screen is disabled while pending and opens the full app once updated", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { server } = await open({}, given);
		const answer = server.hold("GET /health");

		await press("Check again");
		expect(button("Check again")).toBeDisabled();
		await answer(json(200, HEALTH));

		expectShell();
		expect(screen.queryByText(UPDATE_TITLE)).toBeNull();
	});

	it.each<[string, Route, string]>([
		["the server's own 401", json(401, { error: "unauthorized" }), "connect"],
		["an unreachable server", down, "update"],
	])(
		"REQ-010 AC-35 Check again answered by %s shows the %s screen",
		async (_name, route, shown) => {
			const given = world({ item: SAVED_ITEM });
			given.server.routes["GET /health"] = json(200, OLD_HEALTH);
			const { server, control } = await open({}, given);
			server.routes["GET /tokens/current"] = route;

			await press("Check again");

			expect(control.current?.screen).toBe(shown);
		},
	);

	it("REQ-010 AC-35 Continue is disabled and ignored while Check again is pending; a delayed 401 ends on Connect", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { server, keychain, called, control, drive } = await open({}, given);
		const answer = server.hold("GET /tokens/current");
		const proceed = "Continue with limited features";

		await press("Check again");

		expect(button(proceed)).toBeDisabled();
		await press(proceed);
		await drive((c) => c.continueLimited());
		expect(control.current?.screen).toBe("update");
		expect(called).toEqual(["load", "recheck"]);

		await answer(json(401, { error: "unauthorized" }));

		expectConnect();
		expect(called).toEqual(["load", "recheck"]);
		expect([...keychain.items]).toEqual([]);
	});

	it("REQ-010 AC-35 Continue in the same tick as Check again is ignored", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { server, called, control, drive } = await open({}, given);
		server.routes["GET /tokens/current"] = json(401, {
			error: "unauthorized",
		});

		await drive((c) => {
			c.checkAgain();
			c.continueLimited();
		});

		expect(control.current?.screen).toBe("connect");
		expect(called).toEqual(["load", "recheck"]);
	});

	it("REQ-007 AC-28 Sign out revokes the token and shows Connect", async () => {
		const { server, keychain } = await open({ item: SAVED_ITEM });

		await signOutViaMenu();

		expectConnect();
		expect(server.sent(REVOKE)).toBe(1);
		expect([...keychain.items]).toEqual([]);
	});

	it("REQ-007 AC-28 a failed sign-out keeps the app with its message, which the next try clears", async () => {
		const { server, keychain } = await open({ item: SAVED_ITEM });
		server.routes[REVOKE] = json(500, {});

		await signOutViaMenu();

		expectShell();
		expect(screen.getByText(SIGN_OUT_FAILED)).toBeOnTheScreen();
		expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);

		const revoke = server.hold(REVOKE);
		await signOutViaMenu();
		expect(screen.queryByText(SIGN_OUT_FAILED)).toBeNull();
		expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeDisabled();
		await revoke(noContent);
		expectConnect();
	});
});

describe("ConnectFlow when a call rejects", () => {
	/** The screen shows no part of the error that was thrown. */
	function expectNoErrorText(view: { toJSON(): unknown }) {
		const shown = exposedStrings(view.toJSON()).join("\n");
		expect(shown).not.toContain("refused");
		expect(shown).not.toContain(SAVED_TOKEN);
	}

	it("REQ-007 AC-28 a rejected load shows the generic failure with a working Try again", async () => {
		const given = world({ item: SAVED_ITEM });
		given.rejecting.add("load");
		const { view, rejecting } = await open({}, given);

		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expectNoErrorText(view);

		rejecting.clear();
		await press("Try again");
		expectShell();
	});

	it("REQ-007 AC-28 a rejected manual submit shows the generic failure and Connect works again", async () => {
		const { view, rejecting } = await open();
		rejecting.add("submit");
		await fillManual();

		await press("Connect");

		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expectNoErrorText(view);
		rejecting.clear();
		await press("Connect");
		expectShell();
	});

	it("REQ-007 AC-28 a rejected scan submit stays on Scan with the generic failure", async () => {
		const { view, rejecting } = await open();
		rejecting.add("submit");
		await press("Scan QR code");

		await scanCode(PAIRING_LINK);

		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expect(screen.queryByText(CONNECTING)).toBeNull();
		expectNoErrorText(view);
		rejecting.clear();
		await press("Scan again");
		await scanCode(PAIRING_LINK);
		expectShell();
	});

	it("REQ-007 AC-28 a rejected abandoned submit leaves a usable Connect without an error", async () => {
		const { server } = await open();
		const answer = server.hold(REDEEM);
		await press("Scan QR code");
		await scanCode(PAIRING_LINK);
		await press("Back");

		await answer(down);

		expectConnect();
		await fillManual();
		expect(button("Connect")).toBeEnabled();
		expect(screen.queryByText(FAILED)).toBeNull();
	});

	it("REQ-010 AC-35 a rejected Check again shows the generic failure with a working Try again", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { view, rejecting } = await open({}, given);
		rejecting.add("recheck");

		await press("Check again");

		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expectNoErrorText(view);
		await press("Try again");
		expect(
			screen.getByRole("header", { name: UPDATE_TITLE }),
		).toBeOnTheScreen();
	});

	it("REQ-010 AC-35 a rejected Continue shows the generic failure, never the app", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { view, rejecting, control } = await open({}, given);
		rejecting.add("acknowledgeLimited");

		await press("Continue with limited features");

		expect(control.current?.screen).toBe("retry");
		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
		expectNoErrorText(view);

		await press("Try again");
		expect(
			screen.getByRole("header", { name: UPDATE_TITLE }),
		).toBeOnTheScreen();
	});

	it("REQ-007 AC-28 a rejected sign-out keeps a usable app with the sign-out message", async () => {
		const { view, rejecting } = await open({ item: SAVED_ITEM });
		rejecting.add("signOut");

		await signOutViaMenu();

		expect(screen.getByText(SIGN_OUT_FAILED)).toBeOnTheScreen();
		expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeEnabled();
		expectNoErrorText(view);
	});
});

describe("ConnectFlow control", () => {
	it("REQ-007 AC-28 the onControl handlers act like the buttons", async () => {
		const { control, drive, server, keychain } = await open();
		expect(control.current?.screen).toBe("connect");

		await drive((c) => c.openScan());
		expect(control.current?.screen).toBe("scan");

		await drive((c) => c.back());
		expect(control.current?.screen).toBe("connect");

		await drive((c) => c.openScan());
		await drive((c) => c.scan("https://example.com/hello"));
		expect(screen.getByText(NOT_A_PAIRING_CODE)).toBeOnTheScreen();

		server.routes["GET /health"] = json(200, OLD_HEALTH);
		await drive((c) => c.scan(PAIRING_LINK));
		expect(control.current?.screen).toBe("update");

		await drive((c) => c.continueLimited());
		expect(control.current?.screen).toBe("shell");

		server.routes["GET /health"] = json(200, HEALTH);
		await drive((c) => c.checkAgain());
		expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();

		await drive((c) => c.signOut());
		expect(control.current?.screen).toBe("connect");
		expect([...keychain.items]).toEqual([]);

		await drive((c) =>
			c.submit({ kind: "manual", serverUrl: SERVER, token: TYPED_TOKEN }),
		);
		expect(control.current?.screen).toBe("shell");
	});

	it("REQ-007 AC-28 the tryAgain handler acts like Try again", async () => {
		const given = world({ item: SAVED_ITEM });
		given.keychain.refused.get = true;
		const { control, drive, keychain } = await open({}, given);
		keychain.refused.get = false;

		await drive((c) => c.tryAgain());

		expect(control.current?.screen).toBe("shell");
	});

	it("REQ-007 AC-28 back during a pending scan abandons it, as the Back button does", async () => {
		const { control, drive, server, keychain } = await open();
		const answer = server.hold(REDEEM);
		await drive((c) => c.openScan());
		await drive((c) => c.scan(PAIRING_LINK));

		await drive((c) => c.back());

		expect(control.current?.screen).toBe("connect");
		// A button that is disabled does nothing through its handler either.
		await drive((c) => c.openScan());
		await drive((c) =>
			c.submit({ kind: "manual", serverUrl: SERVER, token: TYPED_TOKEN }),
		);
		expect(control.current?.screen).toBe("connect");
		await answer(json(201, { id: ID, token: NEW_TOKEN }));
		expect(control.current?.screen).toBe("connect");
		expect(server.sent("POST /tokens")).toBe(0);
		expect(server.sent(REVOKE)).toBe(1);
		expect([...keychain.items]).toEqual([]);
	});

	it("REQ-007 AC-28 a handler for another screen does nothing", async () => {
		const { control, drive, server, start } = await open({
			item: SAVED_ITEM,
		});
		const before = [...server.requests];

		for (const use of [
			(c: FlowControl) => c.back(),
			(c: FlowControl) => c.openScan(),
			(c: FlowControl) => c.scan(PAIRING_LINK),
			(c: FlowControl) => c.submit({ kind: "pairing", link: PAIRING_LINK }),
			(c: FlowControl) => c.continueLimited(),
			(c: FlowControl) => c.checkAgain(),
			(c: FlowControl) => c.tryAgain(),
		]) {
			await drive(use);
			expect(control.current?.screen).toBe("shell");
		}

		expect(server.requests).toEqual(before);
		expect(start).toHaveBeenCalledTimes(1);

		await drive((c) => c.signOut());
		const after = server.requests.length;
		await drive((c) => c.signOut());
		expect(control.current?.screen).toBe("connect");
		expect(server.requests).toHaveLength(after);
	});

	it("REQ-007 AC-28 a second submit or scan in the same tick sends nothing more", async () => {
		const { drive, server } = await open();
		const answer = server.hold(REDEEM);
		await drive((c) => c.openScan());

		await drive((c) => {
			c.scan(PAIRING_LINK);
			c.scan(PAIRING_LINK);
		});

		expect(server.sent(REDEEM)).toBe(1);
		expect(server.sent("GET /health")).toBe(1);
		await answer(down);
	});
});

describe("ConnectFlow Today", () => {
	const TODAY = "GET /today";
	const NO_ANSWER = "The server did not answer. Try again.";
	const unauthorized = json(401, { error: "unauthorized" });
	const todayHeader = () => screen.queryByRole("header", { name: "Today" });

	it("REQ-004 AC-15 the flow shows Today from the fake server", async () => {
		const { view, server } = await open({ item: SAVED_ITEM });

		expect(todayHeader()).toBeOnTheScreen();
		expect(screen.getByText("2 of 7 done")).toBeOnTheScreen();
		const shown = exposedStrings(view.toJSON());
		const overdue = shown.indexOf("Send the invoice to the client");
		expect(overdue).toBeGreaterThan(-1);
		expect(shown.indexOf("Pay rent")).toBeGreaterThan(overdue);
		expect(server.todayQueries[0]?.tz).toBe(
			Intl.DateTimeFormat().resolvedOptions().timeZone,
		);
	});

	it("REQ-004 AC-16 completing the last task shows all done", async () => {
		const given = world({ item: SAVED_ITEM });
		const task = fixtureTask({
			id: "00000000-0000-4000-8000-000000000021",
			title: "Pay rent",
		});
		const done = { ...task, completedAt: "2026-11-22T09:00:00.000Z" };
		const complete = `POST /tasks/${task.id}/complete`;
		let completed = false;
		const group = (tasks: (typeof task)[]) => ({ tasks, count: tasks.length });
		given.server.routes[TODAY] = (url) => {
			const { date } = todayQuery(url);
			return json(200, {
				date,
				overdue: group([]),
				today: group(completed ? [] : [{ ...task, dueDate: date }]),
				completed: group(completed ? [{ ...done, dueDate: date }] : []),
				tomorrow: group([]),
				progress: completed
					? { done: 1, total: 1, left: 0 }
					: { done: 0, total: 1, left: 1 },
			})();
		};
		given.server.routes[complete] = () => {
			completed = true;
			return json(200, done)();
		};
		const { server } = await open({}, given);
		expect(screen.queryByText("Nothing left for today")).toBeNull();

		await fireEvent.press(screen.getByRole("checkbox", { name: "Pay rent" }));
		await flush();

		expect(server.sent(complete)).toBe(1);
		expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
	});

	it("REQ-010 AC-34 mobile without today: the connected shell, no Today, no error, no /today request", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, {
			apiVersion: 1,
			capabilities: ["connect"],
		});
		const { server } = await open({}, given);

		await press("Continue with limited features");

		expectShell();
		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		expect(todayHeader()).toBeNull();
		expect(screen.queryByText(FAILED)).toBeNull();
		expect(screen.queryByText(NO_ANSWER)).toBeNull();
		expect(server.sent(TODAY)).toBe(0);
	});

	it("REQ-010 AC-34 Check again from the limited shell to a server with today shows Today", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, OLD_HEALTH);
		const { server } = await open({}, given);
		await press("Continue with limited features");
		expect(todayHeader()).toBeNull();

		server.routes["GET /health"] = json(200, HEALTH);
		await press("Check again");

		expect(todayHeader()).toBeOnTheScreen();
		expect(screen.getByText("2 of 7 done")).toBeOnTheScreen();
	});

	it("REQ-004 unauthorized on /today returns to Connect", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes[TODAY] = unauthorized;
		let checks = 0;
		given.server.routes["GET /tokens/current"] = () => {
			checks += 1;
			return checks === 1 ? json(200, { id: ID })() : unauthorized();
		};

		const { keychain, called } = await open({}, given);
		await flush();

		expectConnect();
		expect(called).toEqual(["load", "recheck"]);
		expect([...keychain.items]).toEqual([]);
	});

	it("REQ-004 a /today 401 with a recheck that keeps the token shows Something went wrong. Try again.", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes[TODAY] = unauthorized;

		const { keychain, called } = await open({}, given);
		await flush();

		expectShell();
		expect(screen.getByText(FAILED)).toBeOnTheScreen();
		expect(button("Retry")).toBeEnabled();
		expect(called).toEqual(["load", "recheck"]);
		expect([...keychain.items]).toEqual([[KEY, SAVED_ITEM]]);
	});

	it("REQ-004 a Today 401 during a pending sign-out starts no recheck and Sign out reaches Connect", async () => {
		const { server, called, control, drive } = await open({ item: SAVED_ITEM });
		const answer = server.hold(REVOKE);

		// No render between the two: the bound call answers unauthorized unsent.
		await drive((c) => {
			c.signOut();
			c.today?.refresh();
		});
		await flush();
		const checks = server.sent("GET /tokens/current");

		expect(called).toEqual(["load", "signOut"]);
		expect(server.sent(TODAY)).toBe(1);
		await answer(noContent);

		expectConnect();
		expect(control.current?.screen).toBe("connect");
		expect(called).toEqual(["load", "signOut"]);
		expect(server.sent("GET /tokens/current")).toBe(checks);
	});

	it("REQ-004 FlowControl.today is there only while the shell shows Today", async () => {
		const first = mixedData.overdue.tasks[0];
		if (!first) throw new Error("the fixture has no overdue task");
		const complete = `POST /tasks/${first.id}/complete`;
		const { server, control, drive } = await open();
		server.routes[complete] = json(200, {
			...first,
			completedAt: "2026-11-22T10:00:00.000Z",
		});
		expect(control.current?.screen).toBe("connect");
		expect(control.current?.today).toBeUndefined();

		server.routes["GET /health"] = json(200, OLD_HEALTH);
		await drive((c) =>
			c.submit({ kind: "manual", serverUrl: SERVER, token: TYPED_TOKEN }),
		);
		expect(control.current?.screen).toBe("update");
		expect(control.current?.today).toBeUndefined();

		await drive((c) => c.continueLimited());
		expect(control.current?.screen).toBe("shell");
		expect(control.current?.today).toBeUndefined();

		server.routes["GET /health"] = json(200, HEALTH);
		await drive((c) => c.checkAgain());
		await flush();
		expect(control.current?.today).toBeDefined();

		await drive((c) => c.today?.completeFirst());
		expect(server.sent(complete)).toBe(1);
	});
});

describe("ConnectFlow task detail", () => {
	const TODAY = "GET /today";
	const DESCRIPTION =
		"Transfer to the landlord's account and keep the confirmation.";
	const unauthorized = json(401, { error: "unauthorized" });
	const todayHeader = () => screen.queryByRole("header", { name: "Today" });
	const backButton = () => screen.queryByRole("button", { name: "Back" });

	/** A Today whose Pay rent row has a label and subtasks, and can be gone. */
	function withRent(given: ReturnType<typeof world>) {
		const state = { deleted: false };
		given.server.routes[TODAY] = (url) => {
			const tasks = mixedData.today.tasks
				.filter((task) => !(state.deleted && task.id === PAY_RENT_ID))
				.map((task) =>
					task.id === PAY_RENT_ID
						? {
								...task,
								labels: [
									{
										id: "00000000-0000-4000-8000-0000000000a1",
										name: "money",
										color: "green",
									},
								],
								subtasks: { done: 1, total: 3 },
							}
						: task,
				);
			return json(200, {
				...mixedData,
				date: todayQuery(url).date,
				today: { tasks, count: tasks.length },
			})();
		};
		return state;
	}

	it("REQ-002 Pay rent opens from Today, Back returns", async () => {
		const given = world({ item: SAVED_ITEM });
		withRent(given);
		const { server } = await open({}, given);
		expect(screen.getByText(/1 of 3 subtasks/)).toBeOnTheScreen();
		const reads = server.sent(TODAY);

		await press("Pay rent");

		expect(server.sent(`GET /tasks/${PAY_RENT_ID}`)).toBe(1);
		expect(screen.getByRole("button", { name: DESCRIPTION })).toBeOnTheScreen();
		expect(backButton()).toBeOnTheScreen();
		expect(todayHeader()).toBeNull();

		await press("Back");

		expect(todayHeader()).toBeOnTheScreen();
		expect(backButton()).toBeNull();
		expect(server.sent(TODAY)).toBe(reads);
	});

	it("REQ-002 a write in the detail re-reads Today", async () => {
		const given = world({ item: SAVED_ITEM });
		withRent(given);
		const { server } = await open({}, given);
		await press("Pay rent");
		const reads = server.sent(TODAY);

		await press("Pay rent");
		await fireEvent.changeText(screen.getByLabelText("Title"), "Pay rent now");
		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		await flush();

		expect(server.lastBody(`PATCH /tasks/${PAY_RENT_ID}`)).toBe(
			'{"title":"Pay rent now"}',
		);
		expect(server.sent(TODAY)).toBe(reads + 1);
	});

	it("REQ-002 deleting from the detail closes it and Today no longer lists the task", async () => {
		const given = world({ item: SAVED_ITEM });
		const state = withRent(given);
		given.server.routes[`DELETE /tasks/${PAY_RENT_ID}`] = () => {
			state.deleted = true;
			return noContent("");
		};
		const { server } = await open({}, given);
		await press("Pay rent");

		await press("More actions");
		await fireEvent.press(
			screen.getByRole("menuitem", { name: "Delete task" }),
		);
		await press("Delete");

		expect(server.sent(`DELETE /tasks/${PAY_RENT_ID}`)).toBe(1);
		expect(backButton()).toBeNull();
		expect(todayHeader()).toBeOnTheScreen();
		expect(screen.queryByRole("checkbox", { name: "Pay rent" })).toBeNull();
		expect(
			screen.getByRole("checkbox", { name: "Buy milk" }),
		).toBeOnTheScreen();
	});

	it("REQ-004 a 401 in the detail runs the recheck and ends on Connect", async () => {
		const given = world({ item: SAVED_ITEM });
		withRent(given);
		given.server.routes[`GET /tasks/${PAY_RENT_ID}`] = unauthorized;
		let checks = 0;
		given.server.routes["GET /tokens/current"] = () => {
			checks += 1;
			return checks === 1 ? json(200, { id: ID })() : unauthorized();
		};
		const { called } = await open({}, given);

		await press("Pay rent");
		await flush();

		expectConnect();
		expect(called).toEqual(["load", "recheck"]);
	});

	it.each([
		["with task-detail", true],
		["without task-detail", false],
	])(
		"REQ-010 AC-34 %s: GET /labels only with task-detail when quick add opens; no /tasks/<id> request without it",
		async (_name, withDetail) => {
			jest.useFakeTimers({
				doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
			});
			try {
				jest.setSystemTime(new Date("2026-12-02T12:00:00Z"));
				const given = world({ item: SAVED_ITEM });
				const complete = `POST /tasks/${PAY_RENT_ID}/complete`;
				if (!withDetail) {
					given.server.routes["GET /health"] = json(200, {
						apiVersion: 1,
						capabilities: ["connect", "today", "quick-add"],
					});
				}
				const { server } = await open({}, given);
				if (!withDetail) await press("Continue with limited features");

				await fireEvent.press(
					screen.getByRole("checkbox", { name: "Pay rent" }),
				);
				await flush();
				// With projects the nav reads /labels at start and after a write.
				if (!withDetail) expect(server.sent("GET /labels")).toBe(0);
				await flush();
				const labelsBefore = server.sent("GET /labels");
				await press("Add task");

				expect(server.sent("GET /labels") - labelsBefore).toBe(
					withDetail ? 1 : 0,
				);
				expect(server.sent(complete)).toBe(1);
				expect(server.lastBody(complete)).toBe(
					withDetail ? '{"date":"2026-12-02"}' : undefined,
				);
				expect(
					server.requests.filter((line) =>
						/^(GET|PATCH|DELETE) \/tasks\/[^/]+$/.test(line),
					),
				).toEqual([]);

				await fireEvent.changeText(screen.getByLabelText("New task"), SAMPLE);
				await waitFor(() =>
					expect(JSON.parse(server.lastBody("POST /parse") ?? "{}").text).toBe(
						SAMPLE,
					),
				);
				await flush();
				expect(await screen.findByTestId("chip-recurrence")).toBeOnTheScreen();
				expect(screen.queryAllByTestId("chip-label")).toHaveLength(
					withDetail ? 1 : 0,
				);
				if (withDetail) {
					expect(
						within(screen.getByTestId("chip-label")).getByText("@money"),
					).toBeOnTheScreen();
				} else {
					expect(
						within(screen.getByTestId("sheet-surface")).queryByText("@money"),
					).toBeNull();
				}
				await fireEvent.press(
					within(screen.getByTestId("sheet-surface")).getByRole("button", {
						name: "Add task",
					}),
				);
				await flush();

				const created = JSON.parse(server.lastBody("POST /tasks") ?? "null");
				if (withDetail) {
					expect(created.title).toBe("Pay rent");
					expect(created.projectId).toBe(homeRef.id);
					expect(created.labels).toEqual(["money"]);
				} else {
					expect(created.title).toContain("@money");
					expect(created).not.toHaveProperty("labels");
					expect(created).not.toHaveProperty("description");
					expect(created).not.toHaveProperty("parentId");
				}
			} finally {
				jest.useRealTimers();
			}
		},
	);

	it("REQ-005 FlowControl.detail is there only while a detail is open", async () => {
		const { server, control, drive } = await open();
		expect(control.current?.detail).toBeUndefined();

		server.routes["GET /health"] = json(200, OLD_HEALTH);
		await drive((c) =>
			c.submit({ kind: "manual", serverUrl: SERVER, token: TYPED_TOKEN }),
		);
		expect(control.current?.detail).toBeUndefined();

		await drive((c) => c.continueLimited());
		expect(control.current?.detail).toBeUndefined();

		server.routes["GET /health"] = json(200, HEALTH);
		await drive((c) => c.checkAgain());
		await flush();
		expect(control.current?.detail).toBeUndefined();

		const overdueId = mixedData.overdue.tasks[0]?.id;
		server.routes[`GET /tasks/${overdueId}`] = json(200, {
			...payRentDetail,
			id: overdueId,
		});
		await drive((c) => c.today?.openFirst?.());
		expect(control.current?.detail).toBeDefined();
		expect(server.sent(`GET /tasks/${overdueId}`)).toBe(1);

		await drive((c) => c.detail?.back());
		expect(control.current?.detail).toBeUndefined();
		expect(todayHeader()).toBeOnTheScreen();
	});
});

describe("ConnectFlow quick add", () => {
	const sheetHeader = () => screen.queryByRole("header", { name: "New task" });
	const NEW_TASK = "POST /tasks";

	/** The sheet's own submit button: the shell has one with the same name. */
	async function submitSheet() {
		const surface = screen.getByTestId("sheet-surface");
		await fireEvent.press(
			within(surface).getByRole("button", { name: "Add task" }),
		);
		await flush();
	}

	async function typeInSheet(text: string) {
		await fireEvent.changeText(screen.getByLabelText("New task"), text);
		await waitFor(() =>
			expect(JSON.parse(lastParseBody() ?? "{}").text).toBe(text),
		);
		await flush();
	}

	let lastParseBody: () => string | undefined = () => undefined;

	async function openSheet(given = world({ item: SAVED_ITEM })) {
		const opened = await open({}, given);
		lastParseBody = () => opened.server.lastBody("POST /parse");
		await press("Add task");
		return opened;
	}

	it("REQ-005 AC-24 Add task sits beside Sign out and opens the New task sheet", async () => {
		await open({ item: SAVED_ITEM });
		expect(sheetHeader()).toBeNull();
		expect(button("Add task")).toBeOnTheScreen();
		expectShell();

		await press("Add task");

		expect(sheetHeader()).toBeOnTheScreen();
	});

	it("REQ-010 AC-34 without today the shell has no Add task", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, {
			apiVersion: 1,
			capabilities: ["connect"],
		});
		await open({}, given);
		await press("Continue with limited features");

		expectShell();
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	});

	it("REQ-005 AC-21 AC-23 adding the sample posts the parsed task and refreshes Today", async () => {
		const { server } = await openSheet();
		const before = server.sent("GET /today");

		await typeInSheet(SAMPLE);
		expect(await screen.findByTestId("chip-recurrence")).toBeOnTheScreen();
		await submitSheet();

		expect(JSON.parse(server.lastBody(NEW_TASK) ?? "null")).toEqual({
			title: "Pay rent",
			projectId: homeRef.id,
			dueDate: "2026-12-01",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 1,
			labels: ["money"],
		});
		expect(server.sent("GET /today")).toBe(before + 1);
		expect(sheetHeader()).toBeNull();
	});

	it("REQ-010 AC-34 a server without quick-add gets no /parse and a body of exactly {title}", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, {
			apiVersion: 1,
			capabilities: ["connect", "today"],
		});
		const { server } = await open({}, given);
		await press("Continue with limited features");
		await press("Add task");

		await fireEvent.changeText(screen.getByLabelText("New task"), "Buy milk");
		await flush();
		await submitSheet();

		expect(server.sent("POST /parse")).toBe(0);
		expect(server.lastBody(NEW_TASK)).toBe('{"title":"Buy milk"}');
	});

	it("REQ-004 a create 401 runs the recheck and ends on Connect", async () => {
		const { server } = await openSheet();
		await typeInSheet("Buy milk");
		server.routes[NEW_TASK] = json(401, { error: "unauthorized" });
		server.routes["GET /tokens/current"] = json(401, { error: "unauthorized" });

		await submitSheet();
		await flush();

		expectConnect();
	});

	it("REQ-005 sign-out cancels the parse", async () => {
		const { server, cancelled, drive } = await openSheet();
		const answerParse = server.hold("POST /parse");
		const answerRevoke = server.hold(REVOKE);
		await fireEvent.changeText(screen.getByLabelText("New task"), "Buy milk");
		await waitFor(() =>
			expect(JSON.parse(lastParseBody() ?? "{}").text).toBe("Buy milk"),
		);
		expect(cancelled.parses).toBe(0);

		await drive((c) => c.signOut());

		expect(cancelled.parses).toBeGreaterThanOrEqual(1);
		await answerParse((_url, body) => parseReply(body));
		await answerRevoke(noContent);
		expectConnect();
		expect(sheetHeader()).toBeNull();
		expect(screen.queryByTestId(/^chip-/)).toBeNull();
	});

	it("REQ-005 AC-24 Tomorrow and P2 reach the POST body and the shell shows the Added line for 4 s", async () => {
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
		try {
			jest.setSystemTime(new Date("2026-12-02T12:00:00Z"));
			const { server } = await openSheet();
			await typeInSheet(SAMPLE);
			expect(await screen.findByTestId("chip-recurrence")).toBeOnTheScreen();
			const surface = () => within(screen.getByTestId("sheet-surface"));
			await fireEvent.press(
				surface().getByRole("button", { name: "Set date" }),
			);
			await fireEvent.press(surface().getByRole("radio", { name: "Tomorrow" }));
			await fireEvent.press(
				surface().getByRole("button", { name: "Set priority" }),
			);
			await fireEvent.press(surface().getByRole("radio", { name: "P2" }));

			await submitSheet();

			expect(JSON.parse(server.lastBody(NEW_TASK) ?? "null")).toEqual({
				title: "Pay rent",
				projectId: homeRef.id,
				dueDate: "2026-12-03",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 2,
				labels: ["money"],
			});
			expect(screen.getByTestId("quick-add-notice")).toHaveTextContent(
				"Added “Pay rent”.",
			);
			await act(async () => {
				jest.advanceTimersByTime(3999);
			});
			expect(screen.getByTestId("quick-add-notice")).toBeOnTheScreen();
			await act(async () => {
				jest.advanceTimersByTime(1);
			});
			expect(screen.queryByTestId("quick-add-notice")).toBeNull();
		} finally {
			jest.useRealTimers();
		}
	});

	it("REQ-005 FlowControl.quickAdd is there only while the shell shows Today, and drives the sheet", async () => {
		const { server, control, drive } = await open();
		expect(control.current?.screen).toBe("connect");
		expect(control.current?.quickAdd).toBeUndefined();

		server.routes["GET /health"] = json(200, OLD_HEALTH);
		await drive((c) =>
			c.submit({ kind: "manual", serverUrl: SERVER, token: TYPED_TOKEN }),
		);
		expect(control.current?.screen).toBe("update");
		expect(control.current?.quickAdd).toBeUndefined();

		await drive((c) => c.continueLimited());
		expect(control.current?.screen).toBe("shell");
		expect(control.current?.quickAdd).toBeUndefined();

		server.routes["GET /health"] = json(200, HEALTH);
		await drive((c) => c.checkAgain());
		await flush();
		expect(control.current?.quickAdd).toBeDefined();

		lastParseBody = () => server.lastBody("POST /parse");
		await drive((c) => c.quickAdd?.open());
		expect(sheetHeader()).toBeOnTheScreen();
		await drive((c) => c.quickAdd?.setText("Buy milk"));
		await waitFor(() =>
			expect(JSON.parse(lastParseBody() ?? "{}").text).toBe("Buy milk"),
		);
		await flush();
		await drive((c) => c.quickAdd?.choosePriority(2));
		await drive((c) => c.quickAdd?.submit());

		expect(JSON.parse(server.lastBody(NEW_TASK) ?? "null")).toEqual({
			title: "Buy milk",
			priority: 2,
		});
	});
});

describe("ConnectFlow navigation", () => {
	const PROJECTS = "GET /projects";
	const INBOX = "GET /inbox";

	/** Types a task into the open sheet and submits the sheet's own button. */
	async function addFromSheet(
		server: ReturnType<typeof world>["server"],
		text: string,
	) {
		await fireEvent.changeText(screen.getByLabelText("New task"), text);
		await waitFor(() =>
			expect(JSON.parse(server.lastBody("POST /parse") ?? "{}").text).toBe(
				text,
			),
		);
		await flush();
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Add task",
			}),
		);
		await flush();
	}

	it("REQ-010 AC-34 without projects there is no tab bar and the M7 header stays", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, {
			apiVersion: 1,
			capabilities: ["connect", "today", "quick-add", "task-detail"],
		});
		// The server's rows carry a project, but this phone does not list `projects`.
		given.server.routes["GET /today"] = (url) =>
			json(200, { ...projectsData, date: todayQuery(url).date })();
		const { server, control } = await open({}, given);

		await press("Continue with limited features");

		expectShell();
		expect(
			screen.getByRole("checkbox", { name: "Pay rent" }),
		).toBeOnTheScreen();
		expect(screen.queryByTestId("task-project")).toBeNull();
		expect(screen.queryByRole("button", { name: "Browse" })).toBeNull();
		expect(button("Add task")).toBeOnTheScreen();
		expect(button("Sign out")).toBeOnTheScreen();
		expect(server.sent(PROJECTS)).toBe(0);
		expect(server.sent(INBOX)).toBe(0);
		expect(control.current?.nav).toBeUndefined();

		await press("Add task");
		await fireEvent.changeText(screen.getByLabelText("New task"), SAMPLE);
		await waitFor(() =>
			expect(JSON.parse(server.lastBody("POST /parse") ?? "{}").text).toBe(
				SAMPLE,
			),
		);
		await flush();
		expect(await screen.findByTestId("chip-recurrence")).toBeOnTheScreen();
		expect(screen.queryByTestId("segment-project")).toBeNull();
		expect(screen.queryByText(/#project/)).toBeNull();
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Add task",
			}),
		);
		await flush();

		expect(
			JSON.parse(server.lastBody("POST /tasks") ?? "null").title,
		).toContain("#Home");
		expect(server.sent(PROJECTS)).toBe(0);
		expect(server.sent(INBOX)).toBe(0);
		expect(control.current?.nav).toBeUndefined();
		expect(
			server.requests.filter(
				(line) =>
					/^\S+ \/(projects|sections|inbox)/.test(line) ||
					/^(PATCH|DELETE) \/labels\//.test(line),
			),
		).toEqual([]);
		for (const body of server.allBodies()) {
			expect(body).not.toContain("projectId");
			expect(body).not.toContain("sectionId");
		}
	});

	it("REQ-010 AC-34 without projects the detail has no breadcrumb and nothing reads /sections", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes["GET /health"] = json(200, {
			apiVersion: 1,
			capabilities: ["connect", "today", "quick-add", "task-detail"],
		});
		const { server } = await open({}, given);
		await press("Continue with limited features");

		await press("Pay rent");

		expect(server.sent(`GET /tasks/${PAY_RENT_ID}`)).toBe(1);
		expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
		await press("More actions");
		expect(
			screen
				.getAllByRole("menuitem")
				.map((item) => item.props.accessibilityLabel),
		).toEqual(["Delete task"]);
		expect(server.sent("GET /sections")).toBe(0);
		expect(server.sent(PROJECTS)).toBe(0);
	});

	// `navList` has a sub-project named "Bills", which would clash with the section of the
	// Move sheet: the move cases serve `moveList` for GET /projects instead.
	const PARCEL = inboxData.tasks[1];
	const SECTIONS = "GET /sections";

	/** The server of the move cases: lists, sections, Home's tasks and the parcel's detail. */
	function serveMoves(given: ReturnType<typeof world>) {
		if (!PARCEL) throw new Error("the fixture has no second Inbox task");
		const parcelDetail = {
			...payRentDetail,
			id: PARCEL.id,
			title: "Return the parcel",
			project: null,
			sectionId: null,
			section: null,
		};
		given.server.routes[PROJECTS] = json(200, moveList);
		given.server.routes[SECTIONS] = json(200, {
			sections: sectionPages[0]?.sections ?? [],
			next: null,
		});
		given.server.routes[`GET /projects/${homeRef.id}/tasks`] = json(
			200,
			homeTasksFixture,
		);
		given.server.routes[`GET /tasks/${PARCEL.id}`] = json(200, parcelDetail);
		// The Inbox lists the parcel until the PATCH has been received.
		let moved = false;
		given.server.routes[INBOX] = () => {
			const tasks = moved
				? inboxData.tasks.filter((task) => task.id !== PARCEL.id)
				: inboxData.tasks;
			return json(200, { tasks, count: tasks.length })();
		};
		given.server.routes[`PATCH /tasks/${PARCEL.id}`] = (_url, body) => {
			moved = true;
			const sent = JSON.parse(body ?? "{}") as {
				projectId: string | null;
				sectionId: string | null;
			};
			return json(200, {
				...parcelDetail,
				project: sent.projectId === homeRef.id ? homeRef : null,
				sectionId: sent.sectionId,
				section:
					sent.sectionId === SECTION_IDS.bills
						? { id: SECTION_IDS.bills, name: "Bills" }
						: null,
			})();
		};
		return PARCEL;
	}

	it("REQ-002 AC-07 Browse opens Home: GET /projects/:id/tasks shows its sections and No section", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes[`GET /projects/${homeRef.id}/tasks`] = json(
			200,
			homeTasksFixture,
		);
		const { server } = await open({}, given);
		await press("Browse");

		await press("Home");

		expect(server.sent(`GET /projects/${homeRef.id}/tasks`)).toBe(1);
		expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
		// Section headers and open task titles in the order they are drawn: each task sits
		// under its own section, not in one flat list below the headings.
		const titles = [
			"Pay rent",
			"Electricity bill",
			"Fix the kitchen tap",
			"Order a new lamp",
			"Buy milk",
		];
		// The queries leave out the hidden Today under the project screen; the tree gives the order.
		const tree = screen.container.queryAll(() => true);
		const drawn = [
			...screen.getAllByRole("header", {
				name: /^(Bills|Repairs|No section) \d+$/,
			}),
			...screen.getAllByRole("checkbox", {
				name: new RegExp(`^(${titles.join("|")})$`),
			}),
		]
			.sort((a, b) => tree.indexOf(a as never) - tree.indexOf(b as never))
			.map((node) => node.props.accessibilityLabel);
		expect(drawn).toEqual([
			"Bills 2",
			"Pay rent",
			"Electricity bill",
			"Repairs 2",
			"Fix the kitchen tap",
			"Order a new lamp",
			"No section 1",
			"Buy milk",
		]);
	});

	it("REQ-002 AC-12 Move on an Inbox row PATCHes /tasks/:id with projectId and sectionId and re-reads /inbox and /projects", async () => {
		const given = world({ item: SAVED_ITEM });
		const parcel = serveMoves(given);
		const { server } = await open({}, given);
		await press("Browse");
		await press("Inbox");
		const inboxReads = server.sent(INBOX);
		const projectReads = server.sent(PROJECTS);
		// The rows are in the order of inboxData: the parcel is the second.
		const moves = screen.getAllByRole("button", { name: "Move" });
		expect(moves).toHaveLength(3);

		await fireEvent.press(moves[1] as (typeof moves)[number]);
		await flush();
		expect(screen.getByText("Move to")).toBeOnTheScreen();
		await press("Bills");

		expect(server.sent(`PATCH /tasks/${parcel.id}`)).toBe(1);
		expect(
			JSON.parse(server.lastBody(`PATCH /tasks/${parcel.id}`) ?? "null"),
		).toEqual({ projectId: homeRef.id, sectionId: SECTION_IDS.bills });
		expect(screen.queryByText("Move to")).toBeNull();
		expect(server.sent(INBOX)).toBeGreaterThan(inboxReads);
		expect(server.sent(PROJECTS)).toBeGreaterThan(projectReads);
		// The re-read Inbox no longer lists the moved task.
		expect(screen.getByText("2 to sort")).toBeOnTheScreen();
		expect(
			screen.queryByRole("checkbox", { name: "Return the parcel" }),
		).toBeNull();
		expect(
			screen.getByRole("checkbox", { name: "Ask about the gym membership" }),
		).toBeOnTheScreen();
	});

	it("REQ-002 AC-12 the detail breadcrumb Inbox opens Move to; a move shows Home and re-reads /projects", async () => {
		const given = world({ item: SAVED_ITEM });
		const parcel = serveMoves(given);
		const { server } = await open({}, given);
		await press("Browse");
		await press("Inbox");
		await press("Return the parcel");
		expect(server.sent(`GET /tasks/${parcel.id}`)).toBe(1);
		const projectReads = server.sent(PROJECTS);

		await press("Inbox");

		expect(screen.getByText("Move to")).toBeOnTheScreen();
		await press("Home");

		expect(
			JSON.parse(server.lastBody(`PATCH /tasks/${parcel.id}`) ?? "null"),
		).toEqual({ projectId: homeRef.id, sectionId: null });
		expect(screen.queryByText("Move to")).toBeNull();
		expect(button("Home")).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
		expect(server.sent(PROJECTS)).toBeGreaterThan(projectReads);
	});

	it("REQ-002 AC-12 the detail breadcrumb shows the last move sent when an earlier move answers last", async () => {
		const given = world({ item: SAVED_ITEM });
		const parcel = serveMoves(given);
		const patch = `PATCH /tasks/${parcel.id}`;
		const answerFor = given.server.routes[patch];
		if (!answerFor) throw new Error("serveMoves has no PATCH route");
		// The first PATCH waits to be released; the second is answered at once.
		let release: () => void = () => {};
		const released = new Promise<void>((resolve) => {
			release = resolve;
		});
		let patches = 0;
		given.server.routes[patch] = async (url, body) => {
			patches += 1;
			if (patches === 1) await released;
			return answerFor(url, body);
		};
		const { server } = await open({}, given);
		await press("Browse");
		await press("Inbox");
		await press("Return the parcel");

		await press("Inbox");
		await press("Home");
		expect(server.sent(patch)).toBe(1);
		await press("Close sheet");
		expect(screen.queryByText("Move to")).toBeNull();
		await press("Inbox");
		await press("Bills");

		expect(server.sent(patch)).toBe(2);
		expect(JSON.parse(server.allBodiesOf(patch)[0] ?? "null")).toEqual({
			projectId: homeRef.id,
			sectionId: null,
		});
		expect(JSON.parse(server.allBodiesOf(patch)[1] ?? "null")).toEqual({
			projectId: homeRef.id,
			sectionId: SECTION_IDS.bills,
		});
		expect(button("Home / Bills")).toBeOnTheScreen();

		await act(async () => {
			release();
			await settle();
		});

		expect(button("Home / Bills")).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
	});

	it("REQ-004 AC-20 with projects the shell shows Today and Browse tabs and no header Sign out", async () => {
		const { server } = await open({ item: SAVED_ITEM });

		expectShell();
		expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
		expect(button("Today")).toBeOnTheScreen();
		expect(button("Browse")).toBeOnTheScreen();
		// The nav is read at start, before Browse is pressed.
		expect(server.sent(PROJECTS)).toBe(1);
		expect(server.sent("GET /labels")).toBe(1);

		await press("Browse");

		expect(server.sent(PROJECTS)).toBe(2);
		expect(button("Inbox")).toHaveTextContent(/^Inbox\s*3$/);
	});

	it("REQ-004 AC-20 completing a task on Today re-reads /projects", async () => {
		const { server } = await open({ item: SAVED_ITEM });
		const complete = `POST /tasks/${PAY_RENT_ID}/complete`;
		const before = server.sent(PROJECTS);

		await fireEvent.press(screen.getByRole("checkbox", { name: "Pay rent" }));
		await flush();

		expect(server.sent(complete)).toBe(1);
		expect(server.sent(PROJECTS)).toBe(before + 1);
	});

	it("REQ-004 AC-20 an unreachable Today load shows the pill not reachable", async () => {
		const given = world({ item: SAVED_ITEM });
		const { server, drive } = await open({}, given);
		expect(server.sent(PROJECTS)).toBe(1);
		server.routes["GET /today"] = down;

		await drive((c) => c.today?.refresh());
		// The lists answer nothing while Browse opens: only the failed Today read can set the pill.
		const answer = server.hold(PROJECTS);
		await press("Browse");

		expect(button(/^tasks\.example · not reachable$/)).toBeOnTheScreen();
		await answer(down);
	});

	it("REQ-004 AC-20 a failed detail save re-reads /projects", async () => {
		const given = world({ item: SAVED_ITEM });
		given.server.routes[`PATCH /tasks/${PAY_RENT_ID}`] = json(503, {});
		const { server } = await open({}, given);
		await press("Pay rent");
		await press("Pay rent");
		await fireEvent.changeText(screen.getByLabelText("Title"), "Pay rent now");
		const before = server.sent(PROJECTS);

		await fireEvent(screen.getByLabelText("Title"), "submitEditing");
		await flush();

		expect(server.sent(`PATCH /tasks/${PAY_RENT_ID}`)).toBe(1);
		expect(server.sent(PROJECTS)).toBe(before + 1);
	});

	it("REQ-004 AC-20 a label created in the detail re-reads /labels for Browse", async () => {
		const { server } = await open({ item: SAVED_ITEM });
		await press("Pay rent");
		await press("Priority Priority 1");
		await screen.findByRole("checkbox", { name: /@money/ });
		await flush();
		const before = server.sent("GET /labels");

		await fireEvent.changeText(
			screen.getByLabelText("Find or create a label"),
			"bills",
		);
		await fireEvent.press(button("New label"));
		await flush();

		expect(server.sent("POST /labels")).toBe(1);
		expect(server.sent("GET /labels")).toBe(before + 1);
	});

	it("REQ-002 AC-06 completing an Inbox row re-reads /inbox and /projects", async () => {
		const parcel = inboxData.tasks[1];
		if (!parcel) throw new Error("the fixture has no second Inbox task");
		const complete = `POST /tasks/${parcel.id}/complete`;
		const given = world({ item: SAVED_ITEM });
		given.server.routes[complete] = json(200, {
			...parcel,
			completedAt: "2026-12-02T10:00:00.000Z",
		});
		const { server } = await open({}, given);
		await press("Browse");
		await press("Inbox");
		const inboxReads = server.sent(INBOX);
		const projectReads = server.sent(PROJECTS);

		await fireEvent.press(
			screen.getByRole("checkbox", { name: "Return the parcel" }),
		);
		await flush();

		expect(server.sent(complete)).toBe(1);
		expect(server.sent(INBOX)).toBeGreaterThan(inboxReads);
		expect(server.sent(PROJECTS)).toBeGreaterThan(projectReads);
	});

	it("REQ-002 AC-06 REQ-004 AC-20 a quick add from Inbox re-reads /inbox and /projects", async () => {
		const { server } = await open({ item: SAVED_ITEM });
		await press("Browse");
		await press("Inbox");
		const inboxReads = server.sent(INBOX);
		const projectReads = server.sent(PROJECTS);
		expect(inboxReads).toBeGreaterThan(0);

		await press("Add task");
		await addFromSheet(server, "Buy milk");

		expect(server.sent(INBOX)).toBe(inboxReads + 1);
		expect(server.sent(PROJECTS)).toBe(projectReads + 1);
		expect(server.lastBody("POST /tasks")).not.toContain("projectId");
	});
});

describe("ConnectFlow projects editing", () => {
	const PROJECTS = "GET /projects";
	const HOME_TASKS = `GET /projects/${homeRef.id}/tasks`;
	const OLD_ID = "00000000-0000-4000-8000-0000000000b5";
	const MONEY_ID = "00000000-0000-4000-8000-0000000000a1";
	const homeView = navList.projects.find((p) => p.id === homeRef.id);
	const withoutHome = {
		...navList,
		projects: navList.projects.filter((p) => p.id !== homeRef.id),
	};

	/** The world with Home's and the archived project's task lists served. */
	function editingWorld() {
		const given = world({ item: SAVED_ITEM });
		given.server.routes[HOME_TASKS] = json(200, homeTasksFixture);
		given.server.routes[`GET /projects/${OLD_ID}/tasks`] = json(
			200,
			archivedTasksFixture,
		);
		return given;
	}

	async function openHome(given = editingWorld()) {
		const opened = await open({}, given);
		await press("Browse");
		await press("Home");
		return opened;
	}

	async function typeName(value: string) {
		await fireEvent.changeText(screen.getByLabelText("Name"), value);
	}

	async function addFromSheet(
		server: ReturnType<typeof world>["server"],
		text: string,
	) {
		await press("Add task");
		await fireEvent.changeText(screen.getByLabelText("New task"), text);
		await waitFor(() =>
			expect(JSON.parse(server.lastBody("POST /parse") ?? "{}").text).toBe(
				text,
			),
		);
		await flush();
		await fireEvent.press(
			within(screen.getByTestId("sheet-surface")).getByRole("button", {
				name: "Add task",
			}),
		);
		await flush();
	}

	it("REQ-004 AC-15 the projects shell shows the project marker on Today rows", async () => {
		const given = editingWorld();
		given.server.routes["GET /today"] = (url) =>
			json(200, { ...projectsData, date: todayQuery(url).date })();
		await open({}, given);

		expect(screen.getAllByTestId("task-project").length).toBeGreaterThan(0);
		expect(screen.getAllByText("Home").length).toBeGreaterThan(0);
	});

	it("REQ-002 Browse New project opens New project; Add project posts and Browse re-reads", async () => {
		const given = editingWorld();
		given.server.routes["POST /projects"] = (_url, body) =>
			json(201, {
				id: "00000000-0000-4000-8000-0000000000d1",
				parentId: null,
				pinned: false,
				archivedAt: null,
				createdAt: "2026-12-02T10:00:00.000Z",
				openTasks: 0,
				...JSON.parse(body ?? "{}"),
			})();
		const { server, control } = await open({}, given);
		expect(control.current?.nav).toBeDefined();
		await press("Browse");

		await press("New project");
		expect(
			screen.getByRole("header", { name: "New project" }),
		).toBeOnTheScreen();
		await typeName("Garden");
		const reads = server.sent(PROJECTS);
		// After the create the server lists Garden.
		server.routes[PROJECTS] = json(200, {
			...navList,
			projects: [
				...navList.projects,
				{
					id: "00000000-0000-4000-8000-0000000000d1",
					name: "Garden",
					color: "black",
					parentId: null,
					pinned: false,
					archivedAt: null,
					createdAt: "2026-12-02T10:00:00.000Z",
					openTasks: 0,
				},
			],
		});
		await press("Add project");

		expect(server.sent("POST /projects")).toBe(1);
		// navList has five projects: the sixth colour of the cycle is black.
		expect(JSON.parse(server.lastBody("POST /projects") ?? "null")).toEqual({
			name: "Garden",
			color: "black",
		});
		expect(server.sent(PROJECTS)).toBeGreaterThan(reads);
		expect(screen.queryByRole("header", { name: "New project" })).toBeNull();
		expect(button("Inbox")).toBeOnTheScreen();
		expect(button("Garden")).toBeOnTheScreen();
	});

	it("REQ-002 the project's Edit project pencil opens Edit project with no tab bar; Save sends PATCH /projects/:id and the project screen re-reads", async () => {
		const given = editingWorld();
		given.server.routes[`PATCH /projects/${homeRef.id}`] = (_url, body) =>
			json(200, { ...homeView, ...JSON.parse(body ?? "{}") })();
		const { server } = await openHome(given);

		await press("Edit project");

		expect(
			screen.getByRole("header", { name: "Edit project" }),
		).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Browse" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
		const listReads = server.sent(PROJECTS);
		const taskReads = server.sent(HOME_TASKS);

		await typeName("House");
		await press("Save");

		expect(server.sent(`PATCH /projects/${homeRef.id}`)).toBe(1);
		expect(
			JSON.parse(server.lastBody(`PATCH /projects/${homeRef.id}`) ?? "null"),
		).toEqual({ name: "House" });
		expect(screen.queryByRole("header", { name: "Edit project" })).toBeNull();
		expect(server.sent(PROJECTS)).toBeGreaterThan(listReads);
		expect(server.sent(HOME_TASKS)).toBeGreaterThan(taskReads);
		expect(button("Browse")).toBeOnTheScreen();
	});

	it("REQ-002 Delete project fetches GET /projects/:id/cascade, shows the copy, deletes and returns to Browse", async () => {
		const given = editingWorld();
		given.server.routes[`GET /projects/${homeRef.id}/cascade`] = json(200, {
			tasks: 5,
			sections: 2,
			subProjects: 1,
		});
		given.server.routes[`DELETE /projects/${homeRef.id}`] = noContent;
		const { server } = await openHome(given);
		await press("Edit project");
		expect(server.sent(`GET /projects/${homeRef.id}/cascade`)).toBe(0);

		await press("Delete project");

		expect(server.sent(`GET /projects/${homeRef.id}/cascade`)).toBe(1);
		expect(
			await screen.findByText(
				/Its 5 tasks, 2 sections and 1 sub-project will be deleted\./,
			),
		).toBeOnTheScreen();
		expect(screen.getByText("Delete “Home”?")).toBeOnTheScreen();
		expect(server.sent(`DELETE /projects/${homeRef.id}`)).toBe(0);
		server.routes[PROJECTS] = json(200, withoutHome);

		await press("Delete");

		expect(server.sent(`DELETE /projects/${homeRef.id}`)).toBe(1);
		expect(screen.queryByRole("header", { name: "Edit project" })).toBeNull();
		expect(screen.queryByRole("header", { name: "Home" })).toBeNull();
		expect(button("Inbox")).toBeOnTheScreen();
		expect(button("Browse")).toBeOnTheScreen();
	});

	it("REQ-002 a label chip opens Edit label; Save sends PATCH /labels/:id {name:'Money'}; Delete label re-reads GET /labels and shows the tasks count", async () => {
		const given = editingWorld();
		given.server.routes[`PATCH /labels/${MONEY_ID}`] = (_url, body) =>
			json(200, {
				id: MONEY_ID,
				color: "green",
				...JSON.parse(body ?? "{}"),
			})();
		given.server.routes[`DELETE /labels/${MONEY_ID}`] = noContent;
		const { server } = await open({}, given);
		await press("Browse");

		await press("@money");
		expect(screen.getByText("Edit label")).toBeOnTheScreen();
		await typeName("Money");
		await press("Save");

		expect(server.sent(`PATCH /labels/${MONEY_ID}`)).toBe(1);
		expect(
			JSON.parse(server.lastBody(`PATCH /labels/${MONEY_ID}`) ?? "null"),
		).toEqual({ name: "Money" });
		expect(screen.queryByText("Edit label")).toBeNull();

		server.routes["GET /labels"] = json(200, {
			labels: [
				{ id: MONEY_ID, name: "money", color: "green", openTasks: 1, tasks: 6 },
			],
		});
		await press("@money");
		const labelReads = server.sent("GET /labels");
		await press("Delete label");

		expect(server.sent("GET /labels")).toBe(labelReads + 1);
		expect(
			await screen.findByText(
				"Delete @money? It is removed from 6 tasks; the tasks stay.",
			),
		).toBeOnTheScreen();
		expect(server.sent(`DELETE /labels/${MONEY_ID}`)).toBe(0);

		await press("Delete");

		expect(server.sent(`DELETE /labels/${MONEY_ID}`)).toBe(1);
		expect(screen.queryByText("Edit label")).toBeNull();
	});

	it("REQ-005 AC-21 quick add on Home's screen saves into Home; from Today into Inbox", async () => {
		const { server } = await openHome();

		await addFromSheet(server, "Buy milk");

		expect(JSON.parse(server.lastBody("POST /tasks") ?? "null")).toEqual({
			title: "Buy milk",
			projectId: homeRef.id,
		});

		await press("Back");
		await press("Today");
		await addFromSheet(server, "Call mum");

		expect(server.allBodiesOf("POST /tasks")).toHaveLength(2);
		expect(server.lastBody("POST /tasks")).toBe('{"title":"Call mum"}');
	});

	it("REQ-005 a quick add into a project deleted meanwhile shows the project text", async () => {
		const given = editingWorld();
		const { server } = await openHome(given);
		server.routes["POST /tasks"] = json(400, { error: "invalid" });
		server.routes[PROJECTS] = json(200, withoutHome);
		const reads = server.sent(PROJECTS);

		await addFromSheet(server, "Buy milk");

		expect(server.sent("POST /tasks")).toBe(1);
		expect(server.sent(PROJECTS)).toBeGreaterThan(reads);
		expect(
			screen.getByText(
				"Couldn't add the task. The project is no longer available.",
			),
		).toBeOnTheScreen();
		expect(screen.getByLabelText("New task")).toHaveTextContent("Buy milk", {
			exact: true,
		});
	});

	it("REQ-004 the add button shows on a live project's screen and not on an archived one", async () => {
		const { server } = await openHome();
		expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
		expect(button("Add task")).toBeOnTheScreen();

		await press("Back");
		await press("Archived (1)");
		await press("Old");

		expect(server.sent(`GET /projects/${OLD_ID}/tasks`)).toBe(1);
		expect(screen.getByRole("header", { name: "Old" })).toBeOnTheScreen();
		expect(screen.getByText("This project is archived.")).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	});
});

describe("ConnectFlow credentials", () => {
	it("REQ-007 AC-28 the exact synthetic tokens are in no Text and no accessibility prop on any screen", async () => {
		const { view, server } = await open();
		const expectHidden = (mustShow: string) => {
			const strings = exposedStrings(view.toJSON());
			expect(strings).toContain(mustShow);
			for (const token of TOKENS) {
				expect(strings.filter((s) => s.includes(token))).toEqual([]);
			}
		};

		server.routes["GET /tokens/current"] = json(401, {
			error: "unauthorized",
		});
		await fillManual();
		await press("Connect");
		expectHidden(CONNECT_TITLE);
		await type("Server URL", PAIRING_LINK);
		expectHidden(CONNECT_TITLE);

		await press("Scan QR code");
		const answer = server.hold(REDEEM);
		await scanCode(PAIRING_LINK);
		expectHidden(CONNECTING);
		await answer(json(401, { error: "unauthorized" }));
		expectHidden(SCAN_TITLE);

		server.routes[REDEEM] = json(201, { id: ID, token: NEW_TOKEN });
		server.routes["GET /health"] = json(200, OLD_HEALTH);
		await press("Scan again");
		await scanCode(PAIRING_LINK);
		expectHidden(UPDATE_TITLE);
		await press("Continue with limited features");
		expectHidden("WAW Tasks");
		await press("Sign out");
		expectHidden(CONNECT_TITLE);
		// afterEach: no console method was called.
	});
});

describe("ConnectFlow Upcoming", () => {
	const allDoneToday = (url: string) =>
		json(200, { ...allDoneData, date: todayQuery(url).date })();

	/** Runs a case on Sunday 2026-11-22, so the first page is 23 to 29 November. */
	async function onSunday(run: () => Promise<void>) {
		jest.useFakeTimers({
			doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
		});
		try {
			jest.setSystemTime(new Date(UPCOMING_NOW));
			await run();
		} finally {
			jest.useRealTimers();
		}
	}

	it("REQ-004 AC-16 Plan the week on the all-done Today opens the first Upcoming week", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			given.server.routes["GET /today"] = allDoneToday;
			const { server } = await open({}, given);

			expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
			expect(
				screen
					.getAllByRole("button")
					.map((node) => node.props.accessibilityLabel)
					.filter((name) => ["Today", "Upcoming", "Browse"].includes(name)),
			).toEqual(["Today", "Upcoming", "Browse"]);
			// The tab mounts the screen: nothing is read before it opens.
			expect(server.sent("GET /upcoming")).toBe(0);

			await press("Plan the week");

			expect(server.upcomingQueries).toEqual([{ from: "2026-11-23", days: 7 }]);
			expect(button("Upcoming")).toBeSelected();
			expect(
				screen.getByRole("header", { name: "Mon 23 Nov · Tomorrow" }),
			).toBeOnTheScreen();
			expect(
				screen.getByRole("header", { name: "Tue 24 Nov" }),
			).toBeOnTheScreen();
			expect(
				screen.getByRole("header", { name: "Wed 25 Nov · Nothing planned" }),
			).toBeOnTheScreen();
			expect(
				screen.getByRole("checkbox", { name: "Send the weekly report" }),
			).toBeOnTheScreen();
			expect(screen.queryByText("Nothing left for today")).toBeNull();
		});
	});

	it("REQ-005 AC-23 the Upcoming add button opens quick add on the pressed day and saves it", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			const { server } = await open({}, given);

			await press("Upcoming");
			await press("Next week");
			await press("Wednesday 2 December");
			await press("Add task");

			const surface = () => screen.getByTestId("sheet-surface");
			expect(within(surface()).getByText("Wed 2 Dec")).toBeOnTheScreen();
			// The date controls start on that day: its month, and Repeat can open.
			await fireEvent.press(
				within(surface()).getByRole("button", { name: "Set date" }),
			);
			await flush();
			expect(screen.getByText("December 2026")).toBeOnTheScreen();
			await fireEvent.press(
				within(surface()).getByRole("button", { name: /^Repeat/ }),
			);
			await flush();
			expect(screen.queryByText("Pick a date first.")).toBeNull();
			await fireEvent.press(screen.getByRole("button", { name: "Back" }));
			await flush();

			await fireEvent.changeText(
				screen.getByLabelText("New task"),
				"Call Anna",
			);
			await waitFor(() =>
				expect(JSON.parse(server.lastBody("POST /parse") ?? "{}").text).toBe(
					"Call Anna",
				),
			);
			await flush();
			await fireEvent.press(
				within(surface()).getByRole("button", { name: "Add task" }),
			);
			await flush();

			expect(JSON.parse(server.lastBody("POST /tasks") ?? "{}")).toMatchObject({
				title: "Call Anna",
				dueDate: "2026-12-02",
			});
		});
	});

	it("REQ-010 AC-34 without upcoming there is no Upcoming tab, no Plan the week and no /upcoming request", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			given.server.routes["GET /health"] = json(200, {
				apiVersion: 1,
				capabilities: [
					"connect",
					"today",
					"quick-add",
					"task-detail",
					"projects",
				],
			});
			given.server.routes["GET /today"] = allDoneToday;
			const { server } = await open({}, given);
			await press("Continue with limited features");

			expect(screen.getByText("Nothing left for today")).toBeOnTheScreen();
			expect(screen.queryByText("Plan the week")).toBeNull();
			expect(screen.queryByRole("button", { name: "Upcoming" })).toBeNull();
			expect(button("Browse")).toBeOnTheScreen();
			await press("Browse");
			await press("Today");

			expect(server.sent("GET /upcoming")).toBe(0);
			expect(server.upcomingQueries).toEqual([]);
		});
	});

	/** Advances the debounce of the search field, then lets the request finish. */
	async function typeSearch(text: string) {
		await fireEvent.changeText(screen.getByLabelText("Search tasks"), text);
		await act(async () => {
			jest.advanceTimersByTime(250);
			await settle();
		});
	}

	/** Presses the checkbox of a task row. */
	async function toggle(name: RegExp) {
		await fireEvent.press(screen.getByRole("checkbox", { name }));
		await flush();
	}

	const WITHOUT_FILTERS = {
		apiVersion: 1,
		capabilities: [
			"connect",
			"today",
			"quick-add",
			"task-detail",
			"projects",
			"upcoming",
		],
	};

	it("REQ-004 AC-19 the Search tab searches the server with the local date and keeps the text across tabs", async () => {
		await onSunday(async () => {
			const { server } = await open({ item: SAVED_ITEM });

			await press("Search");
			const field = () => screen.getByLabelText("Search tasks");
			await fireEvent.changeText(field(), "r");
			await act(async () => {
				jest.advanceTimersByTime(100);
			});
			await fireEvent.changeText(field(), "re");
			await act(async () => {
				jest.advanceTimersByTime(100);
			});
			await fireEvent.changeText(field(), "rent");
			await act(async () => {
				jest.advanceTimersByTime(249);
				await settle();
			});

			expect(server.sent("POST /search")).toBe(0);

			await act(async () => {
				jest.advanceTimersByTime(1);
				await settle();
			});

			expect(server.sent("POST /search")).toBe(1);
			expect(JSON.parse(server.lastBody("POST /search") ?? "{}")).toMatchObject(
				{
					conditions: { text: "rent" },
					date: "2026-11-22",
				},
			);
			expect(screen.getByText("No tasks match.")).toBeOnTheScreen();

			await press("Today");
			await press("Search");

			expect(screen.getByLabelText("Search tasks").props.value).toBe("rent");
			expect(server.sent("POST /search")).toBe(1);
		});
	});

	it("REQ-010 AC-34 without filters there is no Search tab and no /search or /filters request", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			given.server.routes["GET /health"] = json(200, WITHOUT_FILTERS);
			const { server } = await open({}, given);
			await press("Continue with limited features");

			expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
			await press("Browse");

			expect(screen.queryByText("FILTERS")).toBeNull();
			expect(server.sent("GET /filters")).toBe(0);
			expect(server.sent("POST /search")).toBe(0);
		});
	});

	it("REQ-004 a write elsewhere re-reads Search; a Search toggle does not", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			const payRent = fixtureTask({
				id: PAY_RENT_ID,
				title: "Pay rent",
				dueDate: "2026-11-22",
			});
			given.server.routes["POST /search"] = json(200, {
				open: { tasks: [payRent], count: 1 },
				completed: { tasks: [], count: 0 },
			});
			const { server } = await open({}, given);
			const complete = `POST /tasks/${PAY_RENT_ID}/complete`;

			await press("Search");
			await typeSearch("rent");
			expect(server.sent("POST /search")).toBe(1);

			await toggle(/^Pay rent/);

			expect(server.sent(complete)).toBe(1);
			expect(screen.getByRole("checkbox", { name: /^Pay rent/ })).toBeChecked();
			expect(server.sent("POST /search")).toBe(1);

			await press("Today");
			expect(server.sent("POST /search")).toBe(1);
			await toggle(/^Pay rent/);

			expect(server.sent(complete)).toBe(2);
			expect(server.sent("POST /search")).toBe(2);
		});
	});

	it("REQ-004 AC-20 a server that gains filters on a recheck shows FILTERS in Browse without a restart", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			let gained = false;
			given.server.routes["GET /health"] = () =>
				json(200, gained ? HEALTH : WITHOUT_FILTERS)();
			let todayReads = 0;
			given.server.routes["GET /today"] = (url) => {
				todayReads += 1;
				if (todayReads === 1) {
					gained = true;
					return json(401, { error: "unauthorized" })();
				}
				return json(200, { ...mixedData, date: todayQuery(url).date })();
			};
			given.server.routes["GET /filters"] = json(200, {
				filters: browseFilters,
			});
			const { server } = await open({}, given);
			await press("Continue with limited features");
			await flush();

			expect(screen.getByRole("button", { name: "Search" })).toBeOnTheScreen();
			expect(server.sent("GET /filters")).toBeGreaterThan(0);

			await press("Browse");

			const first = screen.getByText("Priority 1");
			const second = screen.getByText("This week at work");
			expect(first.parent && within(first.parent).getByText("3")).toBeTruthy();
			expect(
				second.parent && within(second.parent).getByText("5"),
			).toBeTruthy();
		});
	});

	it("REQ-004 AC-19 detail-open-first on the Search tab opens the first search result", async () => {
		await onSunday(async () => {
			const given = world({ item: SAVED_ITEM });
			const payRent = fixtureTask({
				id: PAY_RENT_ID,
				title: "Pay rent",
				dueDate: "2026-11-22",
			});
			given.server.routes["POST /search"] = json(200, {
				open: { tasks: [payRent], count: 1 },
				completed: { tasks: [], count: 0 },
			});
			const { server, drive } = await open({}, given);
			const todayFirstId = mixedData.overdue.tasks[0]?.id;
			server.routes[`GET /tasks/${todayFirstId}`] = json(200, {
				...payRentDetail,
				id: todayFirstId,
			});

			await press("Search");
			await typeSearch("rent");
			await drive((c) => c.today?.openFirst?.());

			expect(server.sent(`GET /tasks/${PAY_RENT_ID}`)).toBe(1);
			expect(server.sent(`GET /tasks/${todayFirstId}`)).toBe(0);
		});
	});
});
