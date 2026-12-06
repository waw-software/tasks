import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { DesktopBridge } from "@waw/api-contract/connect";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import App from "./App.tsx";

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

const realLocation = window.location;

// jsdom serves the tests over http, where App signs in to its server. This is the
// same location as the Electron file build reads it; all but the protocol is real.
function openAsFileBuild() {
	vi.stubGlobal(
		"location",
		new Proxy({} as Location, {
			get: (_, key) =>
				key === "protocol" ? "file:" : Reflect.get(realLocation, key),
			set: (_, key, value) => Reflect.set(realLocation, key, value),
		}),
	);
}

beforeEach(openAsFileBuild);

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	window.location.hash = "";
	cleanup();
});

test("REQ-001 AC-03: shows the WAW Tasks heading", () => {
	render(<App />);

	const heading = screen.getByRole("heading", { level: 1, name: "WAW Tasks" });

	expect(heading.textContent).toBe("WAW Tasks");
});

function changeHash(hash: string) {
	act(() => {
		window.location.hash = hash;
		window.dispatchEvent(new HashChangeEvent("hashchange"));
	});
}

function levelOneHeading() {
	return screen.getByRole("heading", { level: 1 }).textContent;
}

test("REQ-001 AC-03: only a gallery build opens #/gallery; a normal build keeps the shell", () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	expect(import.meta.env.VITE_WAW_GALLERY).toBeUndefined();
	window.location.hash = "#/gallery";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	expect(screen.queryByText("Component gallery")).toBeNull();
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");
	window.location.hash = "";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	expect(levelOneHeading()).toBe("Component gallery");

	changeHash("");
	expect(levelOneHeading()).toBe("WAW Tasks");
});

async function followLink(name: string, heading: string) {
	// jsdom navigates to the fragment and fires hashchange asynchronously.
	fireEvent.click(screen.getByRole("link", { name }));
	await screen.findByRole("heading", { level: 1, name: heading });
}

test("REQ-001 AC-03: only a gallery build opens #/gallery/rows", async () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/rows";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");
	window.location.hash = "";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	expect(levelOneHeading()).toBe("Component gallery");

	await followLink("Task rows", "Task row gallery");
	await followLink("Back", "Component gallery");

	changeHash("#/gallery/rowsx");
	expect(levelOneHeading()).toBe("WAW Tasks");
});

test("REQ-001 AC-03: Controls opens only in a gallery build and Back returns", async () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/controls";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");

	render(<App />);
	expect(levelOneHeading()).toBe("Controls");
	cleanup();

	window.location.hash = "";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	expect(levelOneHeading()).toBe("Component gallery");

	await followLink("Controls", "Controls");
	await followLink("Back", "Component gallery");

	changeHash("#/gallery/controlsx");
	expect(levelOneHeading()).toBe("WAW Tasks");
});

test("REQ-001 AC-03: Pickers opens only in a gallery build and Back returns", async () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/pickers";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");

	render(<App />);
	expect(levelOneHeading()).toBe("Pickers");
	cleanup();

	window.location.hash = "";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	expect(levelOneHeading()).toBe("Component gallery");

	await followLink("Pickers", "Pickers");
	await followLink("Back", "Component gallery");

	changeHash("#/gallery/pickersx");
	expect(levelOneHeading()).toBe("WAW Tasks");
});

test("REQ-001 AC-03: Navigation opens only in a gallery build and Back returns", async () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/navigation";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");

	render(<App />);
	expect(levelOneHeading()).toBe("Navigation");
	cleanup();

	window.location.hash = "";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	expect(levelOneHeading()).toBe("Component gallery");

	await followLink("Navigation", "Navigation");
	await followLink("Back", "Component gallery");

	changeHash("#/gallery/navigationx");
	expect(levelOneHeading()).toBe("WAW Tasks");
});

test("REQ-001 AC-03: a dev build opens #/gallery/controls directly", () => {
	vi.stubEnv("DEV", true);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/controls";

	render(<App />);

	expect(levelOneHeading()).toBe("Controls");
});

test("REQ-001 AC-03: Overlays and its quick-add route open only in a gallery build", async () => {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: 1440 < Number(/\d+/.exec(query)?.[0]),
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	for (const hash of ["#/gallery/overlays", "#/gallery/overlays/quick-add"]) {
		window.location.hash = hash;
		render(<App />);
		expect(levelOneHeading()).toBe("WAW Tasks");
		expect(screen.queryByRole("dialog")).toBeNull();
		cleanup();
	}

	vi.stubEnv("VITE_WAW_GALLERY", "1");
	window.location.hash = "#/gallery/overlays";
	render(<App />);
	expect(levelOneHeading()).toBe("Overlays");
	expect(screen.queryByRole("dialog")).toBeNull();
	cleanup();

	window.location.hash = "#/gallery/overlays/quick-add";
	render(<App />);
	expect(screen.getByRole("dialog", { name: "New task" })).toBeDefined();
	cleanup();

	window.location.hash = "";
	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");

	changeHash("#/gallery");
	await followLink("Overlays", "Overlays");
	await followLink("Back", "Component gallery");

	// A change of route between the two pages opens and drops the overlay.
	changeHash("#/gallery/overlays");
	changeHash("#/gallery/overlays/quick-add");
	expect(screen.getByRole("dialog", { name: "New task" })).toBeDefined();
	changeHash("#/gallery/overlays");
	expect(screen.queryByRole("dialog")).toBeNull();

	for (const hash of ["#/gallery/overlaysx", "#/gallery/overlays/quick-addx"]) {
		changeHash(hash);
		expect(levelOneHeading()).toBe("WAW Tasks");
	}
});

test("REQ-011 AC-39: App: /setup opens the setup page", () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.history.pushState(null, "", "/setup");

	render(<App />);

	expect(levelOneHeading()).toBe("Set up WAW Tasks");
	window.history.pushState(null, "", "/");
});

test("REQ-011 AC-39: App: #/gallery/setup shows the revealed sample only in a gallery build", () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", undefined);
	window.location.hash = "#/gallery/setup";

	render(<App />);
	expect(levelOneHeading()).toBe("WAW Tasks");
	expect(screen.queryByLabelText("Access token")).toBeNull();
	cleanup();

	vi.stubEnv("VITE_WAW_GALLERY", "1");

	render(<App />);
	expect(levelOneHeading()).toBe("Connect your devices");
	expect(
		screen.getByLabelText<HTMLTextAreaElement>("Server address").value,
	).toBe("https://tasks.example.com");
	expect(screen.getByLabelText<HTMLTextAreaElement>("Access token").value).toBe(
		`waw_dev_${"A".repeat(43)}`,
	);
	expect(screen.getByLabelText<HTMLTextAreaElement>("Pairing link").value).toBe(
		`https://tasks.example.com/pair#token=waw_pair_${"B".repeat(43)}`,
	);
	expect(
		screen.getByRole("img", { name: "QR code for the pairing link" }),
	).toBeDefined();
});

test("REQ-007 AC-28 App: /setup wins over the web sign-in", () => {
	vi.unstubAllGlobals();
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	window.history.pushState(null, "", "/setup");

	render(<App />);

	expect(levelOneHeading()).toBe("Set up WAW Tasks");
	expect(screen.queryByText("Connecting…")).toBeNull();
	expect(fetch).not.toHaveBeenCalled();
	window.history.pushState(null, "", "/");
});

test.each([
	["#/gallery/connect", "Connect to your server"],
	["#/gallery/update-server", "Your server needs an update"],
	["#/gallery/shell", "WAW Tasks"],
])(
	"REQ-007 AC-28 REQ-010 AC-35 App: %s renders only in a gallery build",
	(hash, heading) => {
		vi.stubEnv("DEV", false);
		vi.stubEnv("VITE_WAW_GALLERY", undefined);
		window.location.hash = hash;

		render(<App />);
		expect(levelOneHeading()).toBe("WAW Tasks");
		expect(screen.queryByRole("button")).toBeNull();
		cleanup();

		vi.stubEnv("VITE_WAW_GALLERY", "1");

		render(<App />);
		expect(levelOneHeading()).toBe(heading);
	},
);

test.each([
	[
		"#/gallery/main",
		1440,
		() => screen.getByRole("navigation", { name: "Sidebar" }),
	],
	[
		"#/gallery/today-tabs",
		390,
		() => screen.getByRole("navigation", { name: "Main" }),
	],
	[
		"#/gallery/browse",
		390,
		() => screen.getByRole("heading", { level: 2, name: "Browse" }),
	],
	[
		"#/gallery/status-menu",
		1440,
		() => screen.getByRole("button", { name: "Pair a phone" }),
	],
])(
	"REQ-004 the main, today-tabs, browse and status-menu gallery routes open only in a gallery build: %s",
	(hash, width, expected) => {
		const fetchStub = vi.fn();
		vi.stubGlobal("fetch", fetchStub);
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: width < Number(/\d+/.exec(query)?.[0]),
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		vi.stubEnv("DEV", false);
		vi.stubEnv("VITE_WAW_GALLERY", undefined);
		window.location.hash = hash;

		render(<App />);
		expect(levelOneHeading()).toBe("WAW Tasks");
		expect(screen.queryByRole("button")).toBeNull();
		expect(screen.queryByRole("navigation")).toBeNull();
		cleanup();

		vi.stubEnv("VITE_WAW_GALLERY", "1");

		render(<App />);
		expect(expected()).toBeDefined();
		expect(fetchStub).not.toHaveBeenCalled();
	},
);

test("REQ-007 AC-28 the shell gallery shows the signed-in top bar with Pair a phone, Add task and Sign out", async () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", "1");
	window.location.hash = "#/gallery/shell";

	render(<App />);

	const pair = screen.queryByRole<HTMLButtonElement>("button", {
		name: "Pair a phone",
	});
	const add = screen.queryByRole<HTMLButtonElement>("button", {
		name: "Add task",
	});
	const signOut = screen.queryByRole<HTMLButtonElement>("button", {
		name: "Sign out",
	});
	if (!pair || !add || !signOut) throw new Error("a top bar button is missing");
	expect(pair.compareDocumentPosition(add)).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
	expect(add.compareDocumentPosition(signOut)).toBe(
		Node.DOCUMENT_POSITION_FOLLOWING,
	);
	expect(pair.dataset.variant).toBe("secondary");
	expect(add.dataset.variant).toBe("primary");

	await act(async () => {
		fireEvent.click(pair);
	});

	expect(screen.queryByRole("dialog")).toBeNull();
	expect(document.querySelector("dialog[open]")).toBeNull();
	expect(fetch).not.toHaveBeenCalled();
});

test.each([
	["#/gallery/today", "Sun 22 Nov · 5 tasks left"],
	["#/gallery/today-done", "Nothing left for today"],
	["#/gallery/today-empty", "Nothing planned for today"],
])(
	"REQ-004 AC-15 AC-16 App: %s renders Today only in a gallery build",
	(hash, text) => {
		const today = () =>
			screen.queryByRole("heading", { level: 2, name: "Today" });
		vi.stubEnv("DEV", false);
		vi.stubEnv("VITE_WAW_GALLERY", undefined);
		window.location.hash = hash;

		render(<App />);
		expect(levelOneHeading()).toBe("WAW Tasks");
		expect(today()).toBeNull();
		cleanup();

		vi.stubEnv("VITE_WAW_GALLERY", "1");

		render(<App />);
		expect(levelOneHeading()).toBe("WAW Tasks");
		expect(today()).not.toBeNull();
		expect(screen.getByText(text)).toBeDefined();
	},
);

test("REQ-004 App: the today gallery's Show and Hide toggle the completed rows", () => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", "1");
	window.location.hash = "#/gallery/today";
	render(<App />);

	fireEvent.click(
		screen.getByRole("button", { name: "2 completed today · Show" }),
	);

	expect(
		screen.getByRole("button", { name: "2 completed today · Hide" }),
	).toBeDefined();
	expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);

	fireEvent.click(
		screen.getByRole("button", { name: "2 completed today · Hide" }),
	);

	expect(
		screen.getByRole("button", { name: "2 completed today · Show" }),
	).toBeDefined();
	expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
});

test("REQ-001 AC-03 App: a file: location renders the shell without calling fetch", () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);

	render(<App />);

	expect(levelOneHeading()).toBe("WAW Tasks");
	expect(screen.queryByRole("button")).toBeNull();
	expect(fetch).not.toHaveBeenCalled();
});

const desktopOrigin = "https://tasks.example.com";

function desktopView(capabilities: string[], limitedAccepted = false) {
	return {
		ok: true,
		value: {
			serverUrl: desktopOrigin,
			health: { apiVersion: 1, capabilities },
			persisted: true,
			limitedAccepted,
		},
	} as const;
}

/** What the preload exposes, with no saved connection and an old server. */
function stubDesktopBridge() {
	const connect = {
		load: vi.fn(async () => ({ ok: true, value: null }) as const),
		submit: vi.fn(async () => desktopView([])),
		recheck: vi.fn(async () => desktopView([])),
		acknowledgeLimited: vi.fn(async () => desktopView([], true)),
		signOut: vi.fn(async () => ({ ok: true, value: null }) as const),
		probe: vi.fn(async () =>
			desktopView([
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]),
		),
	} satisfies DesktopBridge["connect"];
	vi.stubGlobal("wawDesktop", { connect });
	return connect;
}

test("REQ-007 AC-28 App: with the desktop bridge the window shows Connect and calls only the bridge", async () => {
	vi.useFakeTimers();
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const bridge = stubDesktopBridge();

	await act(async () => {
		render(<App />);
	});

	expect(levelOneHeading()).toBe("Connect to your server");
	fireEvent.change(screen.getByLabelText("Server URL or pairing link"), {
		target: { value: desktopOrigin },
	});
	await act(() => vi.advanceTimersByTimeAsync(400));
	expect(screen.getByRole("status").textContent).toBe(
		"Server reachable · API v1",
	);
	expect(bridge.load.mock.calls).toEqual([[]]);
	expect(bridge.probe.mock.calls).toEqual([[desktopOrigin]]);
	expect(fetch).not.toHaveBeenCalled();
});

test("REQ-010 AC-34 App: a desktop preload whose tasks lack the quick-add calls gets the shell without Add task", async () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const connect = {
		load: vi.fn(async () =>
			desktopView([
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]),
		),
		submit: vi.fn(async () => desktopView([])),
		recheck: vi.fn(async () => desktopView([])),
		acknowledgeLimited: vi.fn(async () => desktopView([], true)),
		signOut: vi.fn(async () => ({ ok: true, value: null }) as const),
		probe: vi.fn(async () =>
			desktopView([
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]),
		),
	} satisfies DesktopBridge["connect"];
	const tasks = {
		today: vi.fn(),
		setCompleted: vi.fn(),
	};
	vi.stubGlobal("wawDesktop", { connect, tasks });

	await act(async () => {
		render(<App />);
	});

	expect(levelOneHeading()).toBe("WAW Tasks");
	expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeNull();
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	expect(tasks.today).not.toHaveBeenCalled();
	expect(fetch).not.toHaveBeenCalled();
});

test("REQ-007 AC-28 desktop flow writes nothing to renderer storage", async () => {
	stubDesktopBridge();
	const expectNothingStored = () => {
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
		expect(document.cookie).toBe("");
	};
	const press = (name: string) =>
		act(async () => {
			fireEvent.click(screen.getByRole("button", { name }));
		});
	expectNothingStored();

	await act(async () => {
		render(<App />);
	});
	expectNothingStored();
	fireEvent.change(screen.getByLabelText("Server URL or pairing link"), {
		target: { value: desktopOrigin },
	});
	fireEvent.change(screen.getByLabelText("Access token"), {
		target: { value: `waw_dev_${"o".repeat(43)}` },
	});
	expectNothingStored();

	await press("Connect");
	expect(levelOneHeading()).toBe("Your server needs an update");
	expectNothingStored();

	await press("Continue with limited features");
	expect(levelOneHeading()).toBe("WAW Tasks");
	expectNothingStored();

	await press("Sign out");
	expect(levelOneHeading()).toBe("Connect to your server");
	expectNothingStored();
});

test("REQ-007 AC-28 App: a web location signs in against its own origin", async () => {
	vi.unstubAllGlobals();
	const requested: string[] = [];
	vi.stubGlobal("fetch", async (url: string) => {
		requested.push(url);
		return { status: 401, json: async () => ({}) };
	});

	render(<App />);

	await screen.findByRole("heading", {
		level: 1,
		name: "Connect to your server",
	});
	expect(screen.getByText(realLocation.origin)).toBeDefined();
	expect(requested).toEqual([`${realLocation.origin}/tokens/current`]);
});
