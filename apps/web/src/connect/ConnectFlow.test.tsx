import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type {
	ConnectInput,
	ConnectionView,
	ConnectResult,
	DesktopBridge,
	PairingBridge,
	PairingResult,
	TaskDetailBridge,
	TasksBridge,
	WebConnectAdapter,
} from "@waw/api-contract/connect";
import type { NewTaskInput, TaskView } from "@waw/api-contract/today";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { samplePairingLink, samplePairingView } from "../pair/pair-fixtures.ts";
import { PAIRING_ERROR_TEXT } from "../pair/usePairing.ts";
import { galleryFilters } from "../search/search-fixtures.ts";
import { payRentDetail } from "../task-detail/task-detail-fixtures.ts";
import {
	fixtureTask,
	galleryProjectList,
	mixedData,
} from "../today/today-fixtures.ts";
import { ConnectFlow } from "./ConnectFlow.tsx";
import { createDesktopConnectAdapter, findDesktopTasks } from "./desktop.ts";

// jsdom has no AnimationEvent, and without it React DOM listens only for the
// webkit-prefixed name. Defined before React DOM loads, as in a browser.
vi.hoisted(() => {
	Object.assign(window, { AnimationEvent: class extends Event {} });
});

// jsdom has no modal dialog methods.
beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function showModal() {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function close() {
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
	vi.unstubAllGlobals();
});

const origin = "https://tasks.example.com";
const token = `waw_dev_${"c".repeat(43)}`;

function connection(
	capabilities: string[] = [
		"connect",
		"today",
		"quick-add",
		"task-detail",
		"projects",
		"upcoming",
		"filters",
	],
	limitedAccepted = false,
): ConnectionView {
	return {
		serverUrl: origin,
		health: { apiVersion: 1, capabilities },
		persisted: true,
		limitedAccepted,
	};
}

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

type Method = keyof WebConnectAdapter;

/**
 * Each method answers with its next scripted result; an unscripted call fails
 * the test. `calls` records what the flow asked of the session, in order.
 */
function fakeAdapter(
	script: {
		[M in Method]?: (
			| Awaited<ReturnType<WebConnectAdapter[M]>>
			| ReturnType<WebConnectAdapter[M]>
		)[];
	},
) {
	const calls: Method[] = [];
	const inputs: ConnectInput[] = [];
	function next<T>(method: Method): Promise<T> {
		calls.push(method);
		const queue = script[method] as unknown[] | undefined;
		const result = queue?.shift();
		if (result === undefined) throw new Error(`unscripted ${method}`);
		return Promise.resolve(result as T);
	}
	const adapter: WebConnectAdapter = {
		load: () => next("load"),
		submit: (input) => {
			inputs.push(input);
			return next("submit");
		},
		recheck: () => next("recheck"),
		acknowledgeLimited: () => next("acknowledgeLimited"),
		signOut: () => next("signOut"),
	};
	return { adapter, calls, inputs };
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function open(adapter: WebConnectAdapter) {
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={null}
				projects={null}
			/>,
		);
	});
}

type TodayReply = Awaited<ReturnType<TasksBridge["today"]>>;
type ToggleReply = Awaited<ReturnType<TasksBridge["setCompleted"]>>;

/**
 * A `today` call with nothing scripted reads the fixture for the asked date; an
 * unscripted `setCompleted` fails the test.
 */
function fakeTasks(
	script: { today?: TodayReply[]; setCompleted?: ToggleReply[] } = {},
) {
	const calls: (keyof TasksBridge)[] = [];
	const tasks: TasksBridge = {
		today: async (query) => {
			calls.push("today");
			return script.today?.shift() ?? ok({ ...mixedData, date: query.date });
		},
		setCompleted: async () => {
			calls.push("setCompleted");
			const result = script.setCompleted?.shift();
			if (result === undefined) throw new Error("unscripted setCompleted");
			return result;
		},
		parse: () => new Promise(() => {}),
		cancelParse: async () => {},
		create: async () => {
			throw new Error("unscripted create");
		},
	};
	return { tasks, calls };
}

async function openWith(adapter: WebConnectAdapter, tasks: TasksBridge) {
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={tasks}
				projects={null}
			/>,
		);
	});
}

function todayHeading() {
	return screen.queryByRole("heading", { level: 2, name: "Today" });
}

async function press(name: string) {
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name }));
	});
}

function tokenField() {
	return screen.getByLabelText<HTMLInputElement>("Access token");
}

function enterToken(value: string) {
	fireEvent.change(tokenField(), { target: { value } });
}

function heading() {
	return screen.getByRole("heading", { level: 1 }).textContent;
}

function button(name: string) {
	return screen.queryByRole<HTMLButtonElement>("button", { name });
}

const limitedMessage = "Newer features stay off until the server is updated.";

test("REQ-007 AC-28 restores the session or shows the token-only Connect form", async () => {
	const loading = deferred<ConnectResult<ConnectionView | null>>();
	await open(fakeAdapter({ load: [loading.promise] }).adapter);
	expect(screen.getByText("Connecting…")).toBeDefined();
	expect(screen.queryByRole("heading")).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();

	await act(async () => loading.resolve(ok(connection())));
	expect(heading()).toBe("WAW Tasks");
	expect(button("Sign out")).not.toBeNull();
	expect(screen.queryByText(limitedMessage)).toBeNull();
	cleanup();

	await open(fakeAdapter({ load: [ok(null)] }).adapter);
	expect(heading()).toBe("Connect to your server");
	expect(screen.getByText(origin)).toBeDefined();
	expect(document.querySelectorAll("input, textarea")).toHaveLength(1);
	expect(tokenField().value).toBe("");
});

test("REQ-007 AC-28 signs in and reaches the shell; a refused token stays on Connect with its message", async () => {
	const refused = deferred<ConnectResult<ConnectionView>>();
	const { adapter, calls, inputs } = fakeAdapter({
		load: [ok(null)],
		submit: [refused.promise, ok(connection())],
	});
	await open(adapter);
	enterToken(token);

	await press("Connect");
	expect(button("Connect")?.disabled).toBe(true);
	const { form } = tokenField();
	if (!form) throw new Error("the token field is in no form");
	await act(async () => {
		fireEvent.submit(form);
	});
	expect(calls).toEqual(["load", "submit"]);

	await act(async () => refused.resolve({ ok: false, error: "unauthorized" }));
	expect(heading()).toBe("Connect to your server");
	expect(
		screen.getByText(
			"This token is not valid on this server. It may have been revoked.",
		),
	).toBeDefined();
	expect(button("Connect")?.disabled).toBe(false);

	await press("Connect");
	expect(heading()).toBe("WAW Tasks");
	expect(inputs).toEqual([
		{ kind: "manual", serverUrl: origin, token },
		{ kind: "manual", serverUrl: origin, token },
	]);
});

test("REQ-010 AC-35 shows the update screen, then Check again or Continue with limited features", async () => {
	const continued = fakeAdapter({
		load: [ok(null)],
		submit: [ok(connection([]))],
		acknowledgeLimited: [ok(connection([], true))],
	});
	await open(continued.adapter);
	enterToken(token);
	await press("Connect");
	expect(heading()).toBe("Your server needs an update");

	await press("Continue with limited features");
	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(limitedMessage)).toBeDefined();
	expect(button("Check again")).not.toBeNull();
	expect(continued.calls).toEqual(["load", "submit", "acknowledgeLimited"]);
	cleanup();

	const updated = fakeAdapter({
		load: [ok(connection([]))],
		recheck: [
			{ ok: false, error: "unreachable" },
			ok(connection([])),
			ok(connection()),
		],
	});
	await open(updated.adapter);
	await press("Check again");
	expect(heading()).toBe("Your server needs an update");
	await press("Check again");
	expect(heading()).toBe("Your server needs an update");
	await press("Check again");
	expect(heading()).toBe("WAW Tasks");
	expect(screen.queryByText(limitedMessage)).toBeNull();
	expect(button("Check again")).toBeNull();
});

test("REQ-010 AC-35 Continue enters the limited shell when the choice cannot be saved, and a late check changes nothing", async () => {
	const check = deferred<ConnectResult<ConnectionView>>();
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection([]))],
		recheck: [check.promise],
		acknowledgeLimited: [{ ok: false, error: "storage" }],
	});
	await open(adapter);
	await press("Check again");
	expect(button("Check again")?.disabled).toBe(true);

	await press("Continue with limited features");
	expect(heading()).toBe("WAW Tasks");

	await act(async () => check.resolve({ ok: false, error: "unauthorized" }));
	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(limitedMessage)).toBeDefined();
	expect(calls).toEqual(["load", "recheck", "acknowledgeLimited"]);
});

test("REQ-010 AC-35 a remembered limited choice opens the shell directly", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(connection([], true))],
		recheck: [ok(connection([], true)), ok(connection())],
	});
	await open(adapter);
	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(limitedMessage)).toBeDefined();

	await press("Check again");
	expect(screen.getByText(limitedMessage)).toBeDefined();
	await press("Check again");
	expect(heading()).toBe("WAW Tasks");
	expect(screen.queryByText(limitedMessage)).toBeNull();
});

test.each([
	["the update screen", connection([])],
	["the limited shell", connection([], true)],
])(
	"REQ-007 AC-28 a revoked session found by Check again on %s returns to Connect",
	async (_, view) => {
		const { adapter } = fakeAdapter({
			load: [ok(view)],
			recheck: [{ ok: false, error: "unauthorized" }],
		});
		await open(adapter);

		await press("Check again");

		expect(heading()).toBe("Connect to your server");
	},
);

test("REQ-007 AC-28 sign-out returns to Connect; a failed sign-out stays in the shell", async () => {
	const first = deferred<ConnectResult<null>>();
	const { adapter, calls } = fakeAdapter({
		load: [ok(null)],
		submit: [ok(connection())],
		signOut: [first.promise, ok(null)],
	});
	await open(adapter);
	enterToken(token);
	await press("Connect");

	await press("Sign out");
	expect(button("Sign out")?.disabled).toBe(true);
	await act(async () => first.resolve({ ok: false, error: "unreachable" }));
	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByRole("alert").textContent).toBe(
		"Sign-out failed. Try again.",
	);
	expect(button("Sign out")?.disabled).toBe(false);

	await press("Sign out");
	expect(heading()).toBe("Connect to your server");
	expect(tokenField().value).toBe("");
	expect(calls).toEqual(["load", "submit", "signOut", "signOut"]);
});

test("REQ-007 AC-28 a check that answers after Sign out does not bring the shell back", async () => {
	const check = deferred<ConnectResult<ConnectionView>>();
	const { adapter } = fakeAdapter({
		load: [ok(connection([], true))],
		recheck: [check.promise],
		signOut: [ok(null)],
	});
	await open(adapter);
	await press("Check again");
	await press("Sign out");

	await act(async () => check.resolve(ok(connection())));

	expect(heading()).toBe("Connect to your server");
});

test.each([
	["unreachable", "Can't reach the server"],
	["https-required", "Open this page over HTTPS to sign in."],
	["csrf-forbidden", "Sign-in was refused. Reload the page and try again."],
	["invalid-response", "Something went wrong. Try again."],
] as const)(
	"a failed load offers Try again and does not sign out (%s)",
	async (error, title) => {
		const { adapter, calls } = fakeAdapter({
			load: [{ ok: false, error }, ok(connection())],
		});
		await open(adapter);
		expect(screen.getByRole("status").textContent).toBe(title);
		expect(screen.queryByLabelText("Access token")).toBeNull();

		await press("Try again");

		expect(heading()).toBe("WAW Tasks");
		expect(calls).toEqual(["load", "load"]);
	},
);

test("the token never appears in the rendered output after sign-in", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(null)],
		submit: [ok(connection())],
	});
	await open(adapter);
	enterToken(token);

	await press("Connect");

	expect(heading()).toBe("WAW Tasks");
	expect(document.body.innerHTML).not.toContain(token);
});

const OWNER = `waw_dev_${"o".repeat(43)}`;
const PAIR = `waw_pair_${"p".repeat(43)}`;
const pairingLink = `${origin}/pair#token=${PAIR}`;
const addressLabel = "Server URL or pairing link";
const another = "Connect to another server";

/** The desktop probe never answers here: these tests are about the flow. */
const probe = () => new Promise<never>(() => {});

async function openDesktop(adapter: WebConnectAdapter) {
	await act(async () => {
		render(<ConnectFlow adapter={adapter} probe={probe} />);
	});
}

function addressField() {
	return screen.getByLabelText<HTMLInputElement>(addressLabel);
}

function enterAddress(value: string) {
	fireEvent.change(addressField(), { target: { value } });
}

function inputValues() {
	return [...document.querySelectorAll("input")].map((input) => input.value);
}

function expectRetry(title: string) {
	expect(screen.getByRole("status").textContent).toBe(title);
	expect(button("Try again")).not.toBeNull();
	expect(button(another)).not.toBeNull();
}

test("REQ-007 AC-28 desktop: URL and token reach the shell", async () => {
	const { adapter, calls, inputs } = fakeAdapter({
		load: [ok(null)],
		submit: [ok(connection())],
	});
	await openDesktop(adapter);
	expect(heading()).toBe("Connect to your server");
	enterAddress(origin);
	enterToken(OWNER);

	await press("Connect");

	expect(heading()).toBe("WAW Tasks");
	expect(button("Sign out")).not.toBeNull();
	expect(inputs).toEqual([{ kind: "manual", serverUrl: origin, token: OWNER }]);
	expect(calls).toEqual(["load", "submit"]);
});

test("REQ-007 AC-28 typed values are gone when Connect closes", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(null)],
		submit: [ok(connection()), ok(connection())],
		signOut: [ok(null), ok(null)],
	});
	await openDesktop(adapter);
	const expectGone = () => {
		expect(heading()).toBe("WAW Tasks");
		for (const secret of [OWNER, PAIR]) {
			expect(document.body.innerHTML).not.toContain(secret);
			expect(inputValues().join()).not.toContain(secret);
		}
	};

	enterAddress(origin);
	enterToken(OWNER);
	await press("Connect");
	expectGone();
	await press("Sign out");
	expect(inputValues()).toEqual(["", ""]);

	enterAddress(pairingLink);
	await press("Connect");
	expectGone();
	await press("Sign out");
	expect(inputValues()).toEqual(["", ""]);
});

test("REQ-007 AC-28 a rejected pairing link stays on Connect with its message", async () => {
	const { adapter, inputs } = fakeAdapter({
		load: [ok(null)],
		submit: [{ ok: false, error: "pairing-rejected" }],
	});
	await openDesktop(adapter);
	enterAddress(pairingLink);

	await press("Connect");

	expect(heading()).toBe("Connect to your server");
	expect(screen.getByRole("alert").textContent).toBe(
		"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.",
	);
	expect(addressField().value).toBe(pairingLink);
	expect(inputs).toEqual([{ kind: "pairing", link: pairingLink }]);
});

test("REQ-007 AC-28 desktop: an unreachable server at load offers Connect to another server", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [{ ok: false, error: "unreachable" }],
	});
	await openDesktop(adapter);
	expectRetry("Can't reach the server");

	await press(another);

	expect(heading()).toBe("Connect to your server");
	expect(addressField().value).toBe("");
	expect(calls).toEqual(["load"]);
	cleanup();

	await open(
		fakeAdapter({ load: [{ ok: false, error: "unreachable" }] }).adapter,
	);
	expect(button("Try again")).not.toBeNull();
	expect(button(another)).toBeNull();
});

test.each(["https-required", "csrf-forbidden", "storage"] as const)(
	"REQ-007 AC-28 desktop: a load that fails with %s shows no web sign-in copy",
	async (error) => {
		const { adapter, calls } = fakeAdapter({
			load: [{ ok: false, error }, ok(connection())],
		});
		await openDesktop(adapter);
		expectRetry("Something went wrong. Try again.");

		await press("Try again");

		expect(heading()).toBe("WAW Tasks");
		expect(calls).toEqual(["load", "load"]);
	},
);

test("REQ-010 AC-35 desktop: an old server shows the update screen and continue opens the limited shell", async () => {
	const old = fakeAdapter({
		load: [ok(connection(["x"]))],
		acknowledgeLimited: [ok(connection(["x"], true))],
	});
	await openDesktop(old.adapter);
	expect(heading()).toBe("Your server needs an update");

	await press("Continue with limited features");

	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(limitedMessage)).toBeDefined();
	expect(old.calls).toEqual(["load", "acknowledgeLimited"]);
	cleanup();

	await openDesktop(
		fakeAdapter({
			load: [
				ok(
					connection([
						"connect",
						"today",
						"quick-add",
						"task-detail",
						"projects",
						"upcoming",
						"filters",
					]),
				),
			],
		}).adapter,
	);
	expect(heading()).toBe("WAW Tasks");
	expect(screen.queryByText(limitedMessage)).toBeNull();
});

test("REQ-010 AC-35 desktop: Continue while Check again is pending does not supersede it", async () => {
	const check = deferred<ConnectResult<ConnectionView>>();
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection(["x"]))],
		recheck: [check.promise],
	});
	await openDesktop(adapter);
	await press("Check again");

	await press("Continue with limited features");
	expect(heading()).toBe("Your server needs an update");

	await act(async () =>
		check.resolve(
			ok(
				connection([
					"connect",
					"today",
					"quick-add",
					"task-detail",
					"projects",
					"upcoming",
					"filters",
				]),
			),
		),
	);
	expect(heading()).toBe("WAW Tasks");
	expect(screen.queryByText(limitedMessage)).toBeNull();
	expect(calls).toEqual(["load", "recheck"]);
});

test.each<[string, ConnectionView, boolean]>([
	[
		"compatible",
		connection(
			[
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			],
			true,
		),
		false,
	],
	["still old", connection([], true), true],
])(
	"REQ-010 AC-35 desktop: Continue follows the acknowledgement reply (%s)",
	async (_, reply, banner) => {
		const { adapter } = fakeAdapter({
			load: [ok(connection([]))],
			acknowledgeLimited: [ok(reply)],
		});
		await openDesktop(adapter);

		await press("Continue with limited features");

		expect(heading()).toBe("WAW Tasks");
		expect(screen.queryByText(limitedMessage) !== null).toBe(banner);
	},
);

test.each<
	[
		"load" | "submit" | "recheck" | "acknowledgeLimited" | "signOut",
		ConnectionView | null,
		() => Promise<void>,
		() => void,
	]
>([
	[
		"load",
		null,
		async () => {},
		() => expectRetry("Something went wrong. Try again."),
	],
	[
		"submit",
		null,
		async () => {
			enterAddress(origin);
			enterToken(OWNER);
			await press("Connect");
		},
		() => {
			expect(heading()).toBe("Connect to your server");
			expect(
				screen.getByText("Something went wrong. Try again."),
			).toBeDefined();
		},
	],
	[
		"recheck",
		connection([]),
		() => press("Check again"),
		() => expectRetry("Something went wrong. Try again."),
	],
	[
		"acknowledgeLimited",
		connection([]),
		() => press("Continue with limited features"),
		() => expectRetry("Something went wrong. Try again."),
	],
	[
		"signOut",
		connection(),
		() => press("Sign out"),
		() => {
			expect(heading()).toBe("WAW Tasks");
			expect(screen.getByRole("alert").textContent).toBe(
				"Sign-out failed. Try again.",
			);
		},
	],
])(
	"REQ-007 AC-28 desktop: each refused call shows its outcome: %s",
	async (method, loaded, trigger, expectOutcome) => {
		const bridge: DesktopBridge["connect"] = {
			...fakeAdapter({ load: [ok(loaded)] }).adapter,
			probe,
			[method]: () =>
				Promise.reject(new Error("Error invoking remote method: refused")),
		};
		await openDesktop(createDesktopConnectAdapter(bridge));

		await trigger();

		expectOutcome();
		expect(document.body.textContent).not.toContain("refused");
	},
);

test.each<[string, ConnectionView]>([
	["the update screen", connection([])],
	["the limited shell", connection([], true)],
])(
	"REQ-007 AC-28 desktop: Check again that cannot reach the server shows the retry screen, from %s",
	async (_, view) => {
		const { adapter, calls } = fakeAdapter({
			load: [ok(view), ok(connection())],
			recheck: [{ ok: false, error: "unreachable" }],
		});
		await openDesktop(adapter);

		await press("Check again");
		expectRetry("Can't reach the server");

		await press("Try again");
		expect(heading()).toBe("WAW Tasks");
		expect(calls).toEqual(["load", "recheck", "load"]);
	},
);

test("REQ-007 AC-28 desktop: a revoked token found by Check again returns to Connect", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(connection([]))],
		recheck: [{ ok: false, error: "unauthorized" }],
	});
	await openDesktop(adapter);

	await press("Check again");

	expect(heading()).toBe("Connect to your server");
	expect(addressField().value).toBe("");
});

const todayFailed = "Something went wrong. Try again.";
const todayUnanswered = "The server did not answer. Try again.";
const unauthorized = { ok: false, error: "unauthorized" } as const;

test("REQ-010 AC-34 the shell renders Today only when health lists today", async () => {
	const current = fakeTasks();
	await openWith(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		current.tasks,
	);
	expect(todayHeading()).not.toBeNull();
	expect(current.calls).toContain("today");
	cleanup();

	const old = fakeTasks();
	await openWith(
		fakeAdapter({ load: [ok(connection(["connect"], true))] }).adapter,
		old.tasks,
	);
	expect(heading()).toBe("WAW Tasks");
	expect(todayHeading()).toBeNull();
	expect(old.calls).toEqual([]);
});

test("REQ-010 AC-34 without today: no Today, no error, no request to /today", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(connection(["connect"]))],
		acknowledgeLimited: [ok(connection(["connect"], true))],
	});
	const { tasks, calls } = fakeTasks();
	await openWith(adapter, tasks);
	expect(heading()).toBe("Your server needs an update");

	await press("Continue with limited features");

	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(limitedMessage)).toBeDefined();
	expect(todayHeading()).toBeNull();
	expect(screen.queryByText(todayUnanswered)).toBeNull();
	expect(screen.queryByText(todayFailed)).toBeNull();
	expect(calls).toEqual([]);
});

test("tasks={null}: no Today with today in health", async () => {
	await open(fakeAdapter({ load: [ok(connection())] }).adapter);

	expect(heading()).toBe("WAW Tasks");
	expect(todayHeading()).toBeNull();
});

test("the desktop flow without a tasks prop shows no Today", async () => {
	await openDesktop(fakeAdapter({ load: [ok(connection())] }).adapter);

	expect(heading()).toBe("WAW Tasks");
	expect(todayHeading()).toBeNull();
});

test("REQ-010 AC-34 the web flow reads Today from its own origin with the session cookie", async () => {
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		const date = new URL(url).searchParams.get("date");
		return new Response(JSON.stringify({ ...mixedData, date }), {
			status: 200,
		});
	});
	const { adapter } = fakeAdapter({ load: [ok(connection())] });

	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} projects={null} />);
	});

	expect(todayHeading()).not.toBeNull();
	expect(
		await screen.findByRole("checkbox", { name: "Pay rent" }),
	).toBeDefined();
	const [request] = requests;
	expect(request?.url.startsWith(`${origin}/today?date=`)).toBe(true);
	expect(request?.init.credentials).toBe("same-origin");
	expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
});

test("REQ-004 unauthorized → recheck → Connect", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection())],
		recheck: [unauthorized],
	});

	await openWith(adapter, fakeTasks({ today: [unauthorized] }).tasks);

	expect(heading()).toBe("Connect to your server");
	expect(calls).toEqual(["load", "recheck"]);
});

test("REQ-004 a 401 on completing a task → recheck → Connect", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection())],
		recheck: [unauthorized],
	});
	const today = fakeTasks({ setCompleted: [unauthorized] });
	await openWith(adapter, today.tasks);
	expect(calls).toEqual(["load"]);

	await act(async () => {
		fireEvent.click(screen.getByRole("checkbox", { name: "Pay rent" }));
	});

	expect(today.calls).toContain("setCompleted");
	expect(heading()).toBe("Connect to your server");
	expect(calls).toEqual(["load", "recheck"]);
});

test("REQ-004 a read 401 with a recheck that succeeds keeps the shell and shows Something went wrong. Try again.", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection())],
		recheck: [ok(connection())],
	});

	await openWith(adapter, fakeTasks({ today: [unauthorized] }).tasks);

	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(todayFailed)).toBeDefined();
	expect(button("Retry")).not.toBeNull();
	expect(calls).toEqual(["load", "recheck"]);
});

test("REQ-004 a web recheck that fails unreachable after a read 401 shows Something went wrong. Try again.", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection())],
		recheck: [{ ok: false, error: "unreachable" }],
	});

	await openWith(adapter, fakeTasks({ today: [unauthorized] }).tasks);

	expect(heading()).toBe("WAW Tasks");
	expect(screen.getByText(todayFailed)).toBeDefined();
	expect(button("Retry")).not.toBeNull();
	expect(calls).toEqual(["load", "recheck"]);
});

test("REQ-010 AC-34 Check again from the limited shell to a server with today shows Today", async () => {
	const { adapter } = fakeAdapter({
		load: [ok(connection(["connect"], true))],
		recheck: [ok(connection())],
	});
	await openWith(adapter, fakeTasks().tasks);
	expect(screen.getByText(limitedMessage)).toBeDefined();
	expect(todayHeading()).toBeNull();

	await press("Check again");

	expect(todayHeading()).not.toBeNull();
});

type CreateReply = ConnectResult<TaskView>;

/**
 * A `TasksBridge` with the quick-add calls. `log` records every call by name,
 * in order; a test may push the adapter's calls into it too. `create` answers
 * with its next scripted reply, a `parse` never answers.
 */
function fakeQuickAddTasks(
	script: { today?: TodayReply[]; create?: CreateReply[] } = {},
	log: string[] = [],
) {
	const created: NewTaskInput[] = [];
	const base = fakeTasks({ today: script.today ?? [] });
	const tasks: TasksBridge = {
		...base.tasks,
		today: (query) => {
			log.push("today");
			return base.tasks.today(query);
		},
		parse: () => {
			log.push("parse");
			return new Promise(() => {});
		},
		cancelParse: async () => {
			log.push("cancelParse");
		},
		create: async (input) => {
			log.push("create");
			created.push(input);
			const result = script.create?.shift();
			if (result === undefined) throw new Error("unscripted create");
			return result;
		},
	};
	return { tasks, log, created };
}

/** The listener side of `quickAddRequests`, with a way to send a request. */
function fakeRequests() {
	const listeners = new Set<() => void>();
	return {
		requests: {
			subscribe(listener: () => void) {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
		},
		send: () =>
			act(async () => {
				for (const listener of [...listeners]) listener();
			}),
	};
}

async function openQuick(
	adapter: WebConnectAdapter,
	tasks: TasksBridge | null,
	quickAddRequests?: ReturnType<typeof fakeRequests>["requests"],
) {
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={tasks}
				projects={null}
				{...(quickAddRequests === undefined ? {} : { quickAddRequests })}
			/>,
		);
	});
}

const newTaskDialog = () => screen.getByRole("dialog", { name: "New task" });
const dialogBox = () =>
	within(newTaskDialog()).getByRole<HTMLTextAreaElement>("textbox", {
		name: "New task",
	});

async function pressInDialog(name: string) {
	await act(async () => {
		fireEvent.click(within(newTaskDialog()).getByRole("button", { name }));
	});
}

async function typeInDialog(value: string) {
	await act(async () => {
		fireEvent.change(dialogBox(), { target: { value } });
	});
}

const withToday = ["connect", "today"];
const milk = fixtureTask({
	id: "00000000-0000-4000-8000-0000000000a1",
	title: "Buy milk",
	dueDate: null,
});

test("REQ-005 the shell offers Add task before Sign out when the server lists today", async () => {
	await openQuick(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		fakeQuickAddTasks().tasks,
	);

	const add = button("Add task");
	const signOut = button("Sign out");
	if (add === null || signOut === null)
		throw new Error("a shell button is missing");
	expect(
		(add.compareDocumentPosition(signOut) &
			Node.DOCUMENT_POSITION_FOLLOWING) !==
			0,
	).toBe(true);
	expect(add.getAttribute("data-variant")).toBe("primary");
	expect(signOut.previousElementSibling).toBe(add);
});

test("REQ-005 closing the dialog cancels the parse", async () => {
	const log: string[] = [];
	await openQuick(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		fakeQuickAddTasks({}, log).tasks,
	);
	await press("Add task");
	await typeInDialog("Pay rent p1");

	await pressInDialog("Close dialog");

	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
	expect(log.indexOf("parse")).toBeGreaterThanOrEqual(0);
	expect(log.indexOf("cancelParse")).toBeGreaterThan(log.indexOf("parse"));
});

test("REQ-010 AC-34 no Add task without today or without the quick-add calls", async () => {
	// A preload without the quick-add calls is not a tasks bridge at all.
	const partial = findDesktopTasks({
		wawDesktop: {
			tasks: {
				today: fakeTasks().tasks.today,
				setCompleted: fakeTasks().tasks.setCompleted,
			},
		},
	});
	expect(partial).toBeNull();
	const cases: [ConnectionView, TasksBridge | null][] = [
		[connection(["connect"], true), fakeQuickAddTasks().tasks],
		[connection(), partial],
	];
	for (const [view, tasks] of cases) {
		await openQuick(fakeAdapter({ load: [ok(view)] }).adapter, tasks);

		expect(heading()).toBe("WAW Tasks");
		expect(button("Sign out")).not.toBeNull();
		expect(button("Add task")).toBeNull();
		cleanup();
	}
});

test("REQ-005 Add task opens New task with the field focused", async () => {
	await openQuick(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		fakeQuickAddTasks().tasks,
	);

	await press("Add task");

	expect(newTaskDialog().hasAttribute("open")).toBe(true);
	expect(document.activeElement).toBe(dialogBox());
});

test("REQ-005 a quick-add request opens the dialog", async () => {
	const requests = fakeRequests();
	await openQuick(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		fakeQuickAddTasks().tasks,
		requests.requests,
	);
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();

	await requests.send();

	expect(newTaskDialog().hasAttribute("open")).toBe(true);
	cleanup();

	const limited = fakeRequests();
	await openQuick(
		fakeAdapter({ load: [ok(connection(["connect"], true))] }).adapter,
		fakeQuickAddTasks().tasks,
		limited.requests,
	);

	await limited.send();

	expect(heading()).toBe("WAW Tasks");
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
});

const noDialog = () =>
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();

test("REQ-005 AC-25 a request while the flow is loading opens the dialog once the shell shows", async () => {
	const loading = deferred<ConnectResult<ConnectionView | null>>();
	const requests = fakeRequests();
	await openQuick(
		fakeAdapter({ load: [loading.promise] }).adapter,
		fakeQuickAddTasks().tasks,
		requests.requests,
	);
	expect(screen.getByText("Connecting…")).toBeDefined();

	await requests.send();
	await act(async () => loading.resolve(ok(connection())));

	expect(newTaskDialog().hasAttribute("open")).toBe(true);
	expect(document.activeElement).toBe(dialogBox());
});

test.each<[string, ConnectResult<ConnectionView | null>]>([
	["Connect", ok(null)],
	["a shell without today", ok(connection(["connect"], true))],
	["the update screen", ok(connection(["x"]))],
])(
	"REQ-005 AC-25 a request while loading is dropped when the flow ends on %s",
	async (screen_, reply) => {
		const loading = deferred<ConnectResult<ConnectionView | null>>();
		const requests = fakeRequests();
		const { adapter } = fakeAdapter({
			load: [loading.promise],
			submit: [ok(connection())],
			recheck: [ok(connection())],
		});
		await openQuick(adapter, fakeQuickAddTasks().tasks, requests.requests);

		await requests.send();
		await act(async () => loading.resolve(reply));

		noDialog();
		if (screen_ === "Connect") {
			enterToken(token);
			await press("Connect");
			expect(heading()).toBe("WAW Tasks");
			noDialog();
		}
		if (screen_ === "a shell without today") {
			expect(todayHeading()).toBeNull();
			await press("Check again");
			expect(todayHeading()).not.toBeNull();
			noDialog();
		}
	},
);

test("REQ-005 AC-25 a request while the dialog is open keeps the draft and focuses the field", async () => {
	const requests = fakeRequests();
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeQuickAddTasks().tasks}
				quickAddRequests={requests.requests}
			/>,
		);
	});
	await requests.send();
	await typeInDialog("Buy milk");
	await act(async () => {
		(document.activeElement as HTMLElement).blur();
	});
	expect(document.activeElement).not.toBe(dialogBox());

	await requests.send();

	expect(dialogBox().value).toBe("Buy milk");
	expect(document.activeElement).toBe(dialogBox());
});

test("REQ-005 AC-25 two requests while loading open one dialog", async () => {
	const loading = deferred<ConnectResult<ConnectionView | null>>();
	const requests = fakeRequests();
	await openQuick(
		fakeAdapter({ load: [loading.promise] }).adapter,
		fakeQuickAddTasks().tasks,
		requests.requests,
	);

	await requests.send();
	await requests.send();
	await act(async () => loading.resolve(ok(connection())));
	expect(newTaskDialog().hasAttribute("open")).toBe(true);

	await pressInDialog("Close dialog");
	await act(async () => {});

	noDialog();
});

test("REQ-005 AC-25 the desktop flow's dialog shows the shortcut badge; the web flow's does not", async () => {
	const badge = "Ctrl or Cmd + Shift + A";
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeQuickAddTasks().tasks}
			/>,
		);
	});
	await press("Add task");
	expect(within(newTaskDialog()).getByText(badge)).not.toBeNull();
	expect(
		within(newTaskDialog()).getByText(/The shortcut works from any app/),
	).not.toBeNull();
	cleanup();

	await openQuick(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		fakeQuickAddTasks().tasks,
	);
	await press("Add task");
	expect(within(newTaskDialog()).queryByText(badge)).toBeNull();
	expect(
		within(newTaskDialog()).getByText(
			"Type it the way you say it: dates, p1 to p4, @label.",
		),
	).not.toBeNull();
});

test("REQ-010 AC-34 without quick-add the dialog has no time field and makes no parse call", async () => {
	const { tasks, log } = fakeQuickAddTasks();
	await openQuick(
		fakeAdapter({ load: [ok(connection(withToday, true))] }).adapter,
		tasks,
	);
	await press("Add task");

	await typeInDialog("Buy milk tomorrow p1");
	await pressInDialog("Set date");

	expect(dialogBox().value).toBe("Buy milk tomorrow p1");
	const surface = within(newTaskDialog());
	expect(surface.getByRole("group", { name: "Due date" })).not.toBeNull();
	expect(surface.queryByLabelText("Time")).toBeNull();
	expect(log).not.toContain("parse");
});

test("REQ-005 a plain add posts the title, closes the dialog and reads Today again", async () => {
	const { tasks, log, created } = fakeQuickAddTasks({ create: [ok(milk)] });
	await openQuick(
		fakeAdapter({ load: [ok(connection(withToday, true))] }).adapter,
		tasks,
	);
	const readsBefore = log.filter((call) => call === "today").length;
	await press("Add task");
	await typeInDialog("Buy milk");

	await pressInDialog("Add task");

	expect(created).toEqual([{ title: "Buy milk" }]);
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
	expect(log.filter((call) => call === "today")).toHaveLength(readsBefore + 1);
	// The limited shell's banner is a status too, so the line is found by its text.
	expect(screen.getByText("Added “Buy milk”.").getAttribute("role")).toBe(
		"status",
	);
});

test("REQ-005 a failed create keeps the text and shows the server line", async () => {
	const { tasks } = fakeQuickAddTasks({
		create: [{ ok: false, error: "unreachable" }],
	});
	await openQuick(
		fakeAdapter({ load: [ok(connection(withToday, true))] }).adapter,
		tasks,
	);
	await press("Add task");
	await typeInDialog("Buy milk");

	await pressInDialog("Add task");

	expect(newTaskDialog().hasAttribute("open")).toBe(true);
	expect(dialogBox().value).toBe("Buy milk");
	expect(within(newTaskDialog()).getByText(todayUnanswered)).not.toBeNull();
});

test("REQ-007 AC-28 unauthorized from create runs the recheck", async () => {
	const { adapter, calls } = fakeAdapter({
		load: [ok(connection(withToday, true))],
		recheck: [unauthorized],
	});
	const { tasks } = fakeQuickAddTasks({ create: [unauthorized] });
	await openQuick(adapter, tasks);
	await press("Add task");
	await typeInDialog("Buy milk");

	await pressInDialog("Add task");

	expect(heading()).toBe("Connect to your server");
	expect(calls).toEqual(["load", "recheck"]);
});

test("REQ-005 sign-out cancels a pending parse first", async () => {
	const log: string[] = [];
	const { adapter } = fakeAdapter({ load: [ok(connection())] });
	const signingOut: WebConnectAdapter = {
		...adapter,
		signOut: async () => {
			log.push("signOut");
			return ok(null);
		},
	};
	await openQuick(signingOut, fakeQuickAddTasks({}, log).tasks);

	await press("Sign out");

	expect(log.indexOf("cancelParse")).toBeGreaterThanOrEqual(0);
	expect(log.indexOf("cancelParse")).toBeLessThan(log.indexOf("signOut"));
});

test("REQ-005 under 700 px the dialog is a sheet", async () => {
	// The surface names its close button after the variant that carries it.
	const widths: [number, string, string][] = [
		[699, "Close sheet", "Close dialog"],
		[700, "Close dialog", "Close sheet"],
	];
	for (const [width, present, absent] of widths) {
		vi.stubGlobal("matchMedia", (query: string) => {
			const match = /^\(width < (\d+)px\)$/.exec(query);
			return {
				matches: match !== null && width < Number(match[1]),
				media: query,
				addEventListener() {},
				removeEventListener() {},
			};
		});
		await openQuick(
			fakeAdapter({ load: [ok(connection())] }).adapter,
			fakeQuickAddTasks().tasks,
		);

		await press("Add task");

		const surface = within(newTaskDialog());
		expect(surface.queryByRole("button", { name: present })).not.toBeNull();
		expect(surface.queryByRole("button", { name: absent })).toBeNull();
		cleanup();
	}
});

/** Each call answers with its next scripted result; an unscripted call fails the test. */
function fakePairing(results: PairingResult[]): {
	bridge: PairingBridge;
	calls: () => number;
} {
	let count = 0;
	const bridge: PairingBridge = {
		issue: async () => {
			count += 1;
			const result = results.shift();
			if (result === undefined) throw new Error("unscripted issue");
			return result;
		},
	};
	return { bridge, calls: () => count };
}

const pairingShown: PairingResult = { ok: true, value: samplePairingView };

// The fixture's code expires at 2026-12-02T14:05Z.
function pinClock() {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-12-02T13:05:00Z"));
}

async function openPairing(
	adapter: WebConnectAdapter,
	pairing: PairingBridge | null,
) {
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={null}
				projects={null}
				pairing={pairing}
			/>,
		);
	});
}

async function openDesktopPairing(
	adapter: WebConnectAdapter,
	pairing?: PairingBridge,
) {
	await act(async () => {
		render(
			<ConnectFlow
				adapter={adapter}
				probe={probe}
				{...(pairing ? { pairing } : {})}
			/>,
		);
	});
}

function pairDialog() {
	return screen.getByRole("dialog", { name: "Pair a phone" });
}

test("REQ-007 AC-28 the shell offers Pair a phone before Add task and Sign out when the server lists quick-add", async () => {
	const { bridge } = fakePairing([]);
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				tasks={fakeQuickAddTasks().tasks}
				projects={null}
				pairing={bridge}
			/>,
		);
	});

	const pair = button("Pair a phone");
	const add = button("Add task");
	if (!pair || !add) throw new Error("a top bar button is missing");
	expect(pair.compareDocumentPosition(add)).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
	expect(pair.dataset.variant).toBe("secondary");
	expect(button("Sign out")?.previousElementSibling).toBe(add);
	cleanup();

	await openDesktopPairing(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		bridge,
	);
	expect(button("Pair a phone")).not.toBeNull();
});

test.each([
	["the server lists no quick-add", connection(withToday, true), true],
	["the shell is the limited one", connection([], true), true],
	["the pairing port is null", connection(), false],
])(
	"REQ-010 AC-34 web: no Pair a phone without quick-add, in the limited shell, or with pairing null (%s)",
	async (_, view, withBridge) => {
		await openPairing(
			fakeAdapter({ load: [ok(view)] }).adapter,
			withBridge ? fakePairing([]).bridge : null,
		);

		expect(heading()).toBe("WAW Tasks");
		expect(button("Pair a phone")).toBeNull();
		expect(button("Sign out")).not.toBeNull();
	},
);

test("REQ-010 AC-34 desktop: Pair a phone only with the pairing bridge and quick-add", async () => {
	const { bridge } = fakePairing([]);

	await openDesktopPairing(fakeAdapter({ load: [ok(connection())] }).adapter);
	expect(heading()).toBe("WAW Tasks");
	expect(button("Pair a phone")).toBeNull();
	cleanup();

	await openDesktopPairing(
		fakeAdapter({ load: [ok(connection(withToday, true))] }).adapter,
		bridge,
	);
	expect(heading()).toBe("WAW Tasks");
	expect(button("Pair a phone")).toBeNull();
	cleanup();

	await openDesktopPairing(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		bridge,
	);
	expect(button("Pair a phone")).not.toBeNull();
	cleanup();

	// Today is not needed: quick-add alone, in the limited shell, is enough.
	await openDesktopPairing(
		fakeAdapter({ load: [ok(connection(["connect", "quick-add"], true))] })
			.adapter,
		bridge,
	);
	expect(heading()).toBe("WAW Tasks");
	expect(button("Pair a phone")).not.toBeNull();
});

test("REQ-010 AC-34 web: Pair a phone shows with quick-add even without today", async () => {
	await openPairing(
		fakeAdapter({ load: [ok(connection(["connect", "quick-add"], true))] })
			.adapter,
		fakePairing([]).bridge,
	);

	expect(heading()).toBe("WAW Tasks");
	expect(button("Pair a phone")).not.toBeNull();
});

test("REQ-007 AC-28 Pair a phone opens the dialog titled Pair a phone with the issued code", async () => {
	pinClock();
	const { bridge, calls } = fakePairing([pairingShown]);
	await openPairing(fakeAdapter({ load: [ok(connection())] }).adapter, bridge);

	await press("Pair a phone");

	const dialog = pairDialog();
	expect(dialog.hasAttribute("open")).toBe(true);
	expect(
		within(dialog).getByRole("img", { name: "QR code for the pairing link" }),
	).not.toBeNull();
	expect(
		within(dialog).getByText(`For ${samplePairingView.linkHost}`),
	).not.toBeNull();
	expect(calls()).toBe(1);
});

test("REQ-007 AC-28 web: Pair a phone posts to its own origin with the session cookie and no Authorization header", async () => {
	pinClock();
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		if (url === `${origin}/tokens/pairing`) {
			return new Response(
				JSON.stringify({
					pairingLink: samplePairingLink,
					expiresAt: samplePairingView.expiresAt,
					qrDataUrl: samplePairingView.qrDataUrl,
				}),
				{ status: 201 },
			);
		}
		const date = new URL(url).searchParams.get("date");
		return new Response(JSON.stringify({ ...mixedData, date }), {
			status: 200,
		});
	});
	const { adapter } = fakeAdapter({ load: [ok(connection())] });
	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} projects={null} />);
	});

	await press("Pair a phone");

	const request = requests.find(({ url }) => url.includes("/tokens/pairing"));
	expect(request?.url).toBe(`${origin}/tokens/pairing`);
	expect(request?.init.method).toBe("POST");
	expect(request?.init.credentials).toBe("same-origin");
	expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
	expect(
		within(pairDialog()).getByText(`For ${samplePairingView.linkHost}`),
	).not.toBeNull();
});

test("REQ-007 AC-28 desktop: Pair a phone issues through the pairing bridge, not fetch", async () => {
	const urls: string[] = [];
	vi.stubGlobal("fetch", async (url: string) => {
		urls.push(String(url));
		return new Response("{}", { status: 500 });
	});
	const { bridge, calls } = fakePairing([pairingShown]);
	await openDesktopPairing(
		fakeAdapter({ load: [ok(connection())] }).adapter,
		bridge,
	);

	await press("Pair a phone");

	expect(calls()).toBe(1);
	expect(urls.some((url) => url.includes("/tokens/pairing"))).toBe(false);
});

test("REQ-007 a pairing 401 shows the dialog's error and keeps the shell without a recheck", async () => {
	const { bridge } = fakePairing([{ ok: false, error: "unauthorized" }]);
	const { adapter, calls } = fakeAdapter({ load: [ok(connection())] });
	await openPairing(adapter, bridge);

	await press("Pair a phone");

	expect(
		within(pairDialog()).getByText(PAIRING_ERROR_TEXT.unauthorized ?? ""),
	).not.toBeNull();
	// The open dialog has an h1 of its own, so the shell's is found by name.
	expect(
		screen.queryByRole("heading", { level: 1, name: "WAW Tasks" }),
	).not.toBeNull();
	expect(calls).not.toContain("recheck");
});

test("REQ-007 the pairing link leaves the page on close and on sign-out", async () => {
	pinClock();
	const linkInPage = () => document.body.innerHTML.includes("/pair#token=");
	const { bridge } = fakePairing([pairingShown, pairingShown]);
	await openPairing(
		fakeAdapter({
			load: [ok(connection())],
			signOut: [ok(null)],
		}).adapter,
		bridge,
	);

	await press("Pair a phone");
	expect(linkInPage()).toBe(true);
	await press("Close dialog");
	expect(linkInPage()).toBe(false);

	await press("Pair a phone");
	expect(linkInPage()).toBe(true);
	await press("Sign out");

	expect(heading()).toBe("Connect to your server");
	expect(linkInPage()).toBe(false);
});

const PAY_RENT_ID = "00000000-0000-4000-8000-000000000002";

/** A task detail bridge whose `get` answers with `payRentDetail`; its writes never end. */
function fakeDetailBridge(omit?: keyof TaskDetailBridge) {
	const never = () => new Promise<never>(() => {});
	const get = vi.fn<TaskDetailBridge["get"]>(async () => ok(payRentDetail));
	const bridge: Partial<TaskDetailBridge> = {
		get,
		update: never,
		remove: never,
		complete: never,
		addSubtask: never,
		labels: async () => ok([]),
		createLabel: never,
	};
	if (omit !== undefined) delete bridge[omit];
	return { bridge, get };
}

/** The own-origin server: Today, one task, labels. Every request is recorded. */
function stubOriginFetch() {
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		const { pathname, searchParams } = new URL(url);
		if (pathname === "/today") {
			return new Response(
				JSON.stringify({ ...mixedData, date: searchParams.get("date") }),
				{ status: 200 },
			);
		}
		if (pathname.startsWith("/tasks/")) {
			return new Response(JSON.stringify(payRentDetail), { status: 200 });
		}
		return new Response("[]", { status: 200 });
	});
	return requests;
}

const detailRequest = /\/tasks\/[^/?]+(\?|$)/;

test("REQ-010 AC-34 without task-detail rows have no open button and no detail request", async () => {
	const requests = stubOriginFetch();
	const { adapter } = fakeAdapter({
		load: [ok(connection(["connect", "today", "quick-add"], true))],
	});
	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} projects={null} />);
	});

	expect(
		await screen.findByRole("checkbox", { name: "Pay rent" }),
	).toBeDefined();
	expect(button("Pay rent")).toBeNull();
	expect(requests.length).toBeGreaterThan(0);
	for (const { url } of requests) {
		expect(url).not.toMatch(detailRequest);
		expect(url).not.toContain("/labels");
	}
	cleanup();

	// The same flow with the default capabilities, which list task-detail, opens a row.
	const { adapter: current } = fakeAdapter({ load: [ok(connection())] });
	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={current} projects={null} />);
	});

	expect(await screen.findByRole("button", { name: "Pay rent" })).toBeDefined();
});

test("REQ-003 with task-detail the web flow opens a row through its own origin", async () => {
	const requests = stubOriginFetch();
	const { adapter } = fakeAdapter({ load: [ok(connection())] });
	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} projects={null} />);
	});
	expect(requests.some(({ url }) => detailRequest.test(url))).toBe(false);

	await act(async () => {
		fireEvent.click(await screen.findByRole("button", { name: "Pay rent" }));
	});

	const request = requests.find(({ url }) =>
		url.startsWith(`${origin}/tasks/${PAY_RENT_ID}?date=`),
	);
	expect(request?.init.credentials).toBe("same-origin");
	expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
	expect(
		await screen.findByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeDefined();
});

test("REQ-003 desktop: a complete taskDetail preload opens the detail, an incomplete one does not", async () => {
	const complete = fakeDetailBridge();
	vi.stubGlobal("wawDesktop", { taskDetail: complete.bridge });
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeTasks().tasks}
			/>,
		);
	});

	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Pay rent" }));
	});

	expect(complete.get).toHaveBeenCalledWith(PAY_RENT_ID, expect.any(String));
	cleanup();

	const incomplete = fakeDetailBridge("createLabel");
	vi.stubGlobal("wawDesktop", { taskDetail: incomplete.bridge });
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeTasks().tasks}
			/>,
		);
	});

	expect(screen.getByRole("checkbox", { name: "Pay rent" })).toBeDefined();
	expect(button("Pay rent")).toBeNull();
	expect(incomplete.get).not.toHaveBeenCalled();
});

test("REQ-003 an explicit taskDetail null turns the detail off", async () => {
	const { adapter } = fakeAdapter({ load: [ok(connection())] });
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={adapter}
				tasks={fakeTasks().tasks}
				projects={null}
				taskDetail={null}
			/>,
		);
	});

	expect(screen.getByRole("checkbox", { name: "Pay rent" })).toBeDefined();
	expect(button("Pay rent")).toBeNull();
	cleanup();

	// Left out, the prop falls back to the default port and the row opens.
	await act(async () => {
		render(
			<ConnectFlow
				origin={origin}
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				tasks={fakeTasks().tasks}
				projects={null}
			/>,
		);
	});

	expect(button("Pay rent")).not.toBeNull();
});

test("REQ-004 AC-20 with projects the web flow renders the sidebar and reads /projects from its own origin", async () => {
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		const { pathname, searchParams } = new URL(url);
		if (pathname === "/today") {
			return new Response(
				JSON.stringify({ ...mixedData, date: searchParams.get("date") }),
				{ status: 200 },
			);
		}
		if (pathname === "/projects") {
			return new Response(JSON.stringify(galleryProjectList), { status: 200 });
		}
		return new Response("[]", { status: 200 });
	});
	const { adapter } = fakeAdapter({ load: [ok(connection())] });

	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} />);
	});

	expect(
		await screen.findByRole("navigation", { name: "Sidebar" }),
	).toBeDefined();
	expect(
		await screen.findByRole("link", { name: "Inbox, 3 tasks" }),
	).toBeDefined();
	const request = requests.find(({ url }) =>
		url.startsWith(`${origin}/projects?date=`),
	);
	expect(request?.init.credentials).toBe("same-origin");
	expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
});

test("REQ-004 AC-20 a connected client with upcoming opens Upcoming and shows a task from the week reply", async () => {
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		const { pathname, searchParams } = new URL(url);
		if (pathname === "/today") {
			return new Response(
				JSON.stringify({ ...mixedData, date: searchParams.get("date") }),
				{ status: 200 },
			);
		}
		if (pathname === "/projects") {
			return new Response(JSON.stringify(galleryProjectList), { status: 200 });
		}
		if (pathname === "/upcoming") {
			const from = searchParams.get("from") ?? "";
			const days = Number(searchParams.get("days"));
			const dates = Array.from({ length: days }, (_, offset) =>
				new Date(Date.parse(`${from}T00:00:00Z`) + offset * 86_400_000)
					.toISOString()
					.slice(0, 10),
			);
			return new Response(
				JSON.stringify({
					from,
					days: dates.map((date, index) => ({
						date,
						count: index === 0 ? 1 : 0,
						tasks:
							index === 0
								? [
										{
											...fixtureTask({
												id: "00000000-0000-4000-8000-0000000000f1",
												title: "Book the car service",
												dueDate: date,
											}),
											description: null,
											parentId: null,
											labels: [],
											subtasks: { done: 0, total: 0 },
											project: null,
											sectionId: null,
										},
									]
								: [],
					})),
				}),
				{ status: 200 },
			);
		}
		return new Response("[]", { status: 200 });
	});
	const { adapter } = fakeAdapter({ load: [ok(connection())] });

	try {
		await act(async () => {
			render(<ConnectFlow origin={origin} adapter={adapter} />);
		});
		const sidebar = await screen.findByRole("navigation", { name: "Sidebar" });
		await act(async () => {
			fireEvent.click(within(sidebar).getByRole("link", { name: "Upcoming" }));
		});

		expect(
			await screen.findByRole("heading", { level: 2, name: "Upcoming" }),
		).toBeDefined();
		expect(
			await screen.findByRole("checkbox", { name: "Book the car service" }),
		).toBeDefined();
		const request = requests.find(({ url }) =>
			url.startsWith(`${origin}/upcoming?`),
		);
		expect(request?.init.credentials).toBe("same-origin");
		expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
	} finally {
		window.location.hash = "";
	}
});

function fakeProjectsPreload(omit?: string) {
	const never = () => new Promise<never>(() => {});
	const preload: Record<string, unknown> = {
		list: async () => ok(galleryProjectList),
		sections: never,
		tasks: never,
		cascade: never,
		inbox: never,
		create: never,
		update: never,
		remove: never,
		createSection: never,
		renameSection: never,
		removeSection: never,
		move: never,
		updateLabel: never,
		removeLabel: never,
	};
	if (omit !== undefined) delete preload[omit];
	return preload;
}

test("REQ-004 desktop: a complete projects preload gives the sidebar, an incomplete one the M7 shell", async () => {
	vi.stubGlobal("wawDesktop", { projects: fakeProjectsPreload() });
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeTasks().tasks}
			/>,
		);
	});

	expect(
		await screen.findByRole("navigation", { name: "Sidebar" }),
	).toBeDefined();
	cleanup();

	vi.stubGlobal("wawDesktop", { projects: fakeProjectsPreload("removeLabel") });
	await act(async () => {
		render(
			<ConnectFlow
				adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
				probe={probe}
				tasks={fakeTasks().tasks}
			/>,
		);
	});

	expect(heading()).toBe("WAW Tasks");
	expect(button("Sign out")).not.toBeNull();
	expect(screen.queryByRole("navigation", { name: "Sidebar" })).toBeNull();
});

test("REQ-004 AC-20 a connected web client with filters lists them in the sidebar through GET /filters with cookie auth", async () => {
	const requests: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		const { pathname, searchParams } = new URL(url);
		if (pathname === "/today") {
			return new Response(
				JSON.stringify({ ...mixedData, date: searchParams.get("date") }),
				{ status: 200 },
			);
		}
		if (pathname === "/projects") {
			return new Response(JSON.stringify(galleryProjectList), { status: 200 });
		}
		if (pathname === "/filters") {
			return new Response(
				JSON.stringify({
					filters: galleryFilters.map(
						({ unknownKeys: _unknown, ...wire }) => wire,
					),
				}),
				{ status: 200 },
			);
		}
		return new Response("[]", { status: 200 });
	});
	const { adapter } = fakeAdapter({ load: [ok(connection())] });

	await act(async () => {
		render(<ConnectFlow origin={origin} adapter={adapter} />);
	});

	const sidebar = within(
		await screen.findByRole("navigation", { name: "Sidebar" }),
	);
	expect(sidebar.getByRole("link", { name: "Search" })).toBeDefined();
	expect(
		await sidebar.findByRole("link", { name: "Priority 1, 3 tasks" }),
	).toBeDefined();
	const request = requests.find(({ url }) =>
		url.startsWith(`${origin}/filters?date=`),
	);
	expect(request?.init.credentials).toBe("same-origin");
	expect(new Headers(request?.init.headers).has("authorization")).toBe(false);
});

function fakeFiltersPreload(omit?: string) {
	const never = () => new Promise<never>(() => {});
	const preload: Record<string, unknown> = {
		search: never,
		list: async () => ok(galleryFilters),
		tasks: never,
		create: never,
		update: never,
	};
	if (omit !== undefined) delete preload[omit];
	return preload;
}

test("REQ-004 desktop: a complete filters preload gives the Search row, an incomplete or missing one none", async () => {
	async function shellWith(preload: Record<string, unknown>) {
		vi.stubGlobal("wawDesktop", preload);
		await act(async () => {
			render(
				<ConnectFlow
					adapter={fakeAdapter({ load: [ok(connection())] }).adapter}
					probe={probe}
					tasks={fakeTasks().tasks}
				/>,
			);
		});
		return within(await screen.findByRole("navigation", { name: "Sidebar" }));
	}

	const complete = await shellWith({
		projects: fakeProjectsPreload(),
		filters: fakeFiltersPreload(),
	});
	expect(complete.getByRole("link", { name: "Search" })).toBeDefined();
	expect(
		await complete.findByRole("link", { name: "Priority 1, 3 tasks" }),
	).toBeDefined();
	cleanup();

	const incomplete = await shellWith({
		projects: fakeProjectsPreload(),
		filters: fakeFiltersPreload("update"),
	});
	expect(incomplete.queryByRole("link", { name: "Search" })).toBeNull();
	expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
	cleanup();

	const without = await shellWith({ projects: fakeProjectsPreload() });
	expect(without.queryByRole("link", { name: "Search" })).toBeNull();
	expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
});
