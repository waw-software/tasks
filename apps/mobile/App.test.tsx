// First, so the probe wraps react-native before anything below loads it.
import "./src/test-support/react-native-reads";

import { act, fireEvent, render, screen } from "@testing-library/react-native";
import {
	AccessibilityInfo,
	AppState,
	KeyboardAvoidingView,
	Linking,
	Modal,
	Pressable,
	ScrollView,
	StatusBar,
	Text,
	useColorScheme,
	View,
} from "react-native";
import App, { galleryRoute, runtimeCheckRoute } from "./App";
import { URL_CASES } from "./src/connect/runtime-check";
import { payRentDetail } from "./src/task-detail/task-detail-fixtures";
import {
	readWithTheFile,
	recordReads,
} from "./src/test-support/react-native-reads";
import { mixedData } from "./src/today/today-fixtures";

// What the first screen reads from react-native, loaded with the file rather than in the
// first test (about 1 s cold on a laptop, about 5 s on a loaded CI runner). The first test
// lists any export missing here.
void [
	AccessibilityInfo,
	AppState,
	KeyboardAvoidingView,
	Linking,
	Modal,
	Pressable,
	ScrollView,
	StatusBar,
	Text,
	useColorScheme,
	View,
];

const mockUseAppFonts = jest.fn<[boolean, Error | null], []>();

jest.mock("expo-secure-store", () => {
	const items = new Map<string, string>();
	return {
		AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
		getItemAsync: async (key: string) => items.get(key) ?? null,
		setItemAsync: async (key: string, value: string) => {
			items.set(key, value);
		},
		deleteItemAsync: async (key: string) => {
			items.delete(key);
		},
	};
});

// Metro's status reply: 200 with a body that has bytes.
jest.mock("expo/fetch", () => ({
	fetch: async () => ({
		status: 200,
		headers: { get: () => null },
		body: {
			getReader: () => ({
				read: async () => ({ done: false, value: new Uint8Array([1]) }),
				cancel: async () => {},
				releaseLock: () => {},
			}),
		},
		text: async () => "",
	}),
}));

// The connection of a start of the app: a saved one, unless a case says otherwise.
const mockLoad = jest.fn<Promise<unknown>, []>();
const mockSignOut = jest.fn<Promise<unknown>, []>();
const mockParse = jest.fn<Promise<unknown>, [unknown]>();
const mockCancelParse = jest.fn<Promise<unknown>, []>();
const mockCreate = jest.fn<Promise<unknown>, [unknown]>();
const mockToday = jest.fn<Promise<unknown>, [unknown]>();
const mockDetailGet = jest.fn<Promise<unknown>, [string, string]>();

jest.mock("./src/connect/startup", () => ({
	createStartup: () => ({
		connection: {
			load: () => mockLoad(),
			signOut: () => mockSignOut(),
			probe: async () => ({ ok: false, error: "unreachable" }),
			tasks: {
				today: (query: unknown) => mockToday(query),
				setCompleted: async () => ({ ok: false, error: "unreachable" }),
				parse: (body: unknown) => mockParse(body),
				cancelParse: () => mockCancelParse(),
				create: (input: unknown) => mockCreate(input),
			},
			projects: {
				list: async () => ({ ok: false, error: "unreachable" }),
				inbox: async () => ({ ok: false, error: "unreachable" }),
			},
			filters: {
				search: async () => ({ ok: false, error: "unreachable" }),
				list: async () => ({ ok: false, error: "unreachable" }),
				tasks: async () => ({ ok: false, error: "unreachable" }),
				create: async () => ({ ok: false, error: "unreachable" }),
				update: async () => ({ ok: false, error: "unreachable" }),
			},
			taskDetail: {
				get: (id: string, date: string) => mockDetailGet(id, date),
				update: async () => ({ ok: false, error: "unreachable" }),
				remove: async () => ({ ok: false, error: "unreachable" }),
				complete: async () => ({ ok: false, error: "unreachable" }),
				addSubtask: async () => ({ ok: false, error: "unreachable" }),
				labels: async () => ({ ok: false, error: "unreachable" }),
				createLabel: async () => ({ ok: false, error: "unreachable" }),
			},
		},
		storeUnreadable: () => false,
		endStartup: () => {},
	}),
}));

jest.mock("expo-camera", () => {
	const permission = [
		{ status: "granted", canAskAgain: true },
		async () => {},
		async () => {},
	];
	return { CameraView: () => null, useCameraPermissions: () => permission };
});

const restored = {
	ok: true,
	value: {
		serverUrl: "https://tasks.example",
		health: {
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
		},
		persisted: true,
		limitedAccepted: false,
	},
};
const signedOut = { ok: true, value: null };

jest.mock("./src/fonts", () => ({
	...jest.requireActual("./src/fonts"),
	useAppFonts: () => mockUseAppFonts(),
}));

const galleryUrl = "exp://127.0.0.1:8081/--/gallery";
const rowsUrl = "exp://127.0.0.1:8081/--/gallery/rows";
const controlsUrl = "exp://127.0.0.1:8081/--/gallery/controls";
const pickersUrl = "exp://127.0.0.1:8081/--/gallery/pickers";
const navigationUrl = "exp://127.0.0.1:8081/--/gallery/navigation";
const overlaysUrl = "exp://127.0.0.1:8081/--/gallery/overlays";
const quickAddUrl = "exp://127.0.0.1:8081/--/gallery/overlays/quick-add";
const runtimeCheckUrl = "exp://127.0.0.1:8081/--/dev/runtime-check";

describe("App", () => {
	beforeEach(() => {
		mockUseAppFonts.mockReturnValue([true, null]);
		mockLoad.mockReset().mockResolvedValue(restored);
		mockSignOut.mockReset().mockResolvedValue(signedOut);
		mockParse
			.mockReset()
			.mockResolvedValue({ ok: false, error: "unreachable" });
		mockCancelParse.mockReset().mockResolvedValue(undefined);
		mockToday
			.mockReset()
			.mockResolvedValue({ ok: false, error: "unreachable" });
		mockDetailGet
			.mockReset()
			.mockResolvedValue({ ok: false, error: "unreachable" });
		mockCreate.mockReset().mockResolvedValue({
			ok: true,
			value: {
				id: "t1",
				title: "Buy milk",
				priority: 2,
				dueDate: null,
				dueTime: null,
				recurrence: null,
				completedAt: null,
				createdAt: "2026-11-22T10:00:00.000Z",
			},
		});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		// The preset's Linking methods are already mocks, which restoring leaves as they are.
		jest.mocked(Linking.getInitialURL).mockResolvedValue(null);
	});

	// This must stay the first test of the file: it records the file's first render of <App />.
	it("REQ-001 AC-04: the first screen reads no react-native export that the file did not load", async () => {
		const readInRender = new Set<string>();
		recordReads(readInRender);
		try {
			await render(<App />);
		} finally {
			recordReads(null);
		}

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		// The probe sees the render's reads at all (it would pass vacuously otherwise).
		expect(readInRender).toContain("View");
		expect(
			[...readInRender].filter((name) => !readWithTheFile.has(name)),
		).toEqual([]);
	});

	it("REQ-001 AC-04: shows the WAW Tasks header", async () => {
		await render(<App />);

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
	});

	/** Renders the app and returns how a link reaches it while it is open. */
	async function openApp() {
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		// The latest one: the app's own, whatever its screens listen for.
		const onUrl = listen.mock.calls.findLast(([type]) => type === "url")?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}
		return (url: string) => act(async () => onUrl({ url }));
	}

	const heading = (name: string) => screen.queryByRole("header", { name });

	it("REQ-007 AC-28: starts on Connect when nothing is saved", async () => {
		mockLoad.mockResolvedValue(signedOut);

		await render(<App />);

		expect(heading("Connect to your server")).toBeOnTheScreen();
		expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
	});

	it("REQ-007 AC-28: starts on the app when a connection is restored", async () => {
		await render(<App />);

		expect(screen.getByRole("button", { name: "Browse" })).toBeOnTheScreen();
		expect(heading("Connect to your server")).toBeNull();
		expect(mockLoad).toHaveBeenCalledTimes(1);
	});

	it.each([
		["connect", "Connect to your server", "Scan QR code"],
		["scan-qr", "Scan the QR code", "Back"],
		["scan-qr-denied", "Scan the QR code", "Enter URL manually"],
		["update-server", "Your server needs an update", "Check again"],
	])(
		"REQ-007 AC-28: the %s dev link opens its fixture screen, which leads back to the app",
		async (name, title, leave) => {
			const send = await openApp();

			await send(`exp://127.0.0.1:8081/--/gallery/${name}`);

			expect(heading(title)).toBeOnTheScreen();
			expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();

			await fireEvent.press(screen.getByRole("button", { name: leave }));

			expect(screen.getByRole("button", { name: "Browse" })).toBeOnTheScreen();
		},
	);

	it("REQ-004 galleryRoute maps today-tabs, browse and inbox", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";

		expect(galleryRoute(`${base}/today-tabs`)).toBe("today-tabs");
		expect(galleryRoute(`${base}/browse`)).toBe("browse");
		expect(galleryRoute(`${base}/inbox`)).toBe("inbox");
		expect(galleryRoute(`${base}/today`)).toBe("today");
	});

	it("REQ-004 galleryRoute maps search and search-picker", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";

		expect(galleryRoute(`${base}/search`)).toBe("search");
		expect(galleryRoute(`${base}/search-picker`)).toBe("search-picker");
		for (const url of [
			`${base}/searchx`,
			`${base}/search/more`,
			`${base}/search-pickers`,
			"exp://127.0.0.1:8081/?next=/--/gallery/search",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-004 the gallery link /--/gallery/upcoming opens the Upcoming gallery", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";

		expect(galleryRoute(`${base}/upcoming`)).toBe("upcoming");
		expect(galleryRoute(`${base}/upcoming?from=test#top`)).toBe("upcoming");
		for (const url of [
			`${base}/upcomingx`,
			`${base}/upcoming/more`,
			"exp://127.0.0.1:8081/?next=/--/gallery/upcoming",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-004 galleryRoute maps project, archived and move-picker", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";

		expect(galleryRoute(`${base}/project`)).toBe("project");
		expect(galleryRoute(`${base}/archived`)).toBe("archived");
		expect(galleryRoute(`${base}/move-picker`)).toBe("move-picker");
		expect(galleryRoute(`${base}/project?from=test#top`)).toBe("project");
		for (const url of [
			`${base}/projects`,
			`${base}/projectx`,
			`${base}/project/more`,
			`${base}/archivedx`,
			`${base}/archived/more`,
			`${base}/move-pickerx`,
			`${base}/move-picker/more`,
			"exp://127.0.0.1:8081/?next=/--/gallery/project",
			"exp://127.0.0.1:8081/?next=/--/gallery/archived",
			"exp://127.0.0.1:8081/?next=/--/gallery/move-picker",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-004 the gallery routes edit-project, delete-project, edit-label and quick-add-project open their gallery sections", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";

		for (const name of [
			"edit-project",
			"delete-project",
			"edit-label",
			"quick-add-project",
			"quick-add-day",
		]) {
			expect(galleryRoute(`${base}/${name}`)).toBe(name);
			expect(galleryRoute(`${base}/${name}?from=test#top`)).toBe(name);
			for (const url of [
				`${base}/${name}x`,
				`${base}/${name}/more`,
				`exp://127.0.0.1:8081/?next=/--/gallery/${name}`,
				`exp://127.0.0.1:8081/#/--/gallery/${name}`,
			]) {
				expect(galleryRoute(url)).toBeNull();
			}
		}
	});

	it("REQ-007 AC-28: a dev screen link at start opens its fixture", async () => {
		jest
			.spyOn(Linking, "getInitialURL")
			.mockResolvedValue("exp://127.0.0.1:8081/--/gallery/scan-qr-denied");

		await render(<App />);

		expect(await screen.findByText("Camera access is off")).toBeOnTheScreen();
	});

	describe("dev actions", () => {
		const flag = process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS;
		const action = (name: string) => `exp://127.0.0.1:8081/--/dev/do/${name}`;

		beforeEach(() => {
			process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS = "1";
		});

		afterEach(() => {
			if (flag === undefined) delete process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS;
			else process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS = flag;
		});

		it("REQ-007 AC-28: a dev action acts through the flow on the screen it shows", async () => {
			mockLoad.mockResolvedValue(signedOut);
			const send = await openApp();

			await send(action("open-scan"));
			expect(heading("Scan the QR code")).toBeOnTheScreen();

			await send(action("back"));
			expect(heading("Connect to your server")).toBeOnTheScreen();
		});

		it("REQ-007 AC-28: the sign-out action signs out; from another host it does nothing", async () => {
			const send = await openApp();

			await send("exp://192.168.1.5:8081/--/dev/do/sign-out");
			expect(mockSignOut).not.toHaveBeenCalled();

			await send(action("sign-out"));

			expect(mockSignOut).toHaveBeenCalledTimes(1);
			expect(heading("Connect to your server")).toBeOnTheScreen();
		});

		it("REQ-005 the quick-add dev links open the sheet and add in the connected app", async () => {
			const send = await openApp();

			await send("exp://192.168.1.5:8081/--/dev/do/quick-add-open");
			expect(heading("New task")).toBeNull();

			await send(action("quick-add-open"));
			expect(heading("New task")).toBeOnTheScreen();

			await fireEvent.changeText(screen.getByLabelText("New task"), "Buy milk");
			await send(action("quick-add-p2"));
			await send(action("quick-add-submit"));

			expect(mockCreate).toHaveBeenCalledWith({
				title: "Buy milk",
				priority: 2,
			});
		});

		const todayWithRent = async (query: unknown) => {
			const { date } = query as { date: string };
			return {
				ok: true,
				value: {
					...mixedData,
					date,
					overdue: { tasks: [], count: 0 },
					today: {
						tasks: mixedData.today.tasks.filter((t) => t.title === "Pay rent"),
						count: 1,
					},
				},
			};
		};

		it("REQ-002 the detail dev links open and close the detail in the connected app", async () => {
			mockToday.mockImplementation(todayWithRent);
			mockDetailGet.mockResolvedValue({ ok: true, value: payRentDetail });
			const send = await openApp();
			const back = () => screen.queryByRole("button", { name: "Back" });

			await send("exp://192.168.1.5:8081/--/dev/do/detail-open-first");
			expect(mockDetailGet).not.toHaveBeenCalled();
			expect(back()).toBeNull();

			await send(action("detail-open-first"));
			expect(mockDetailGet.mock.calls.map(([id]) => id)).toEqual([
				"00000000-0000-4000-8000-000000000002",
			]);
			expect(back()).toBeOnTheScreen();

			await send(action("detail-back"));
			expect(back()).toBeNull();
			expect(heading("Today")).toBeOnTheScreen();
		});

		it.each([
			["with task-detail", ["connect", "today", "quick-add", "task-detail"], 1],
			["without task-detail", ["connect", "today", "quick-add"], 0],
		])(
			"REQ-010 AC-34 %s: detail-open-first opens the detail only with task-detail",
			async (_name, capabilities, opened) => {
				mockLoad.mockResolvedValue({
					ok: true,
					value: {
						...restored.value,
						health: { apiVersion: 1, capabilities },
						limitedAccepted: true,
					},
				});
				mockToday.mockImplementation(todayWithRent);
				mockDetailGet.mockResolvedValue({ ok: true, value: payRentDetail });
				const send = await openApp();

				await send(action("detail-open-first"));

				expect(mockDetailGet).toHaveBeenCalledTimes(opened);
				expect(screen.queryAllByRole("button", { name: "Back" })).toHaveLength(
					opened,
				);
			},
		);

		it("REQ-007 AC-28: a dev action does nothing while the flow is not shown", async () => {
			const send = await openApp();
			await send(galleryUrl);

			await send(action("sign-out"));

			expect(mockSignOut).not.toHaveBeenCalled();
			expect(heading("Component gallery")).toBeOnTheScreen();
		});
	});

	it("REQ-001 AC-04: the dev shell opens the gallery and Back returns", async () => {
		await render(<App />);

		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();
		expect(screen.getByText("Work")).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
	});

	it("REQ-001 AC-04: a dev build opens the gallery from the gallery link; without __DEV__ the button and the link are ignored", async () => {
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(galleryUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(
				screen.queryByRole("button", { name: "Component gallery" }),
			).toBeNull();
			expect(
				screen.queryByRole("header", { name: "Component gallery" }),
			).toBeNull();
		} finally {
			globals.__DEV__ = wasDev;
		}
	});

	it("REQ-001 AC-04: a gallery link while the app is open opens the gallery", async () => {
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() => onUrl({ url: "exp://127.0.0.1:8081" }));

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();

		await act(() => onUrl({ url: galleryUrl }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();
	});

	it("REQ-001 AC-04: the gallery opens Task rows and Back returns to the gallery", async () => {
		await render(<App />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		await fireEvent.press(screen.getByRole("button", { name: "Task rows" }));

		expect(
			screen.getByRole("header", { name: "Task row gallery" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
	});

	it("REQ-001 AC-04: the rows link opens Task rows in development only", async () => {
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(rowsUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Task row gallery" }),
		).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			const release = await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(
				screen.queryByRole("header", { name: "Task row gallery" }),
			).toBeNull();
			await release.unmount();
		} finally {
			globals.__DEV__ = wasDev;
		}

		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() =>
			onUrl({ url: "exp://127.0.0.1:8081/?next=/--/gallery/rows" }),
		);

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();

		await act(() => onUrl({ url: rowsUrl }));

		expect(
			screen.getByRole("header", { name: "Task row gallery" }),
		).toBeOnTheScreen();
	});

	it("REQ-001 AC-04: Controls opens from the gallery or a dev link and Back returns", async () => {
		const shell = await render(<App />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		await fireEvent.press(screen.getByRole("button", { name: "Controls" }));

		expect(screen.getByRole("header", { name: "Controls" })).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await shell.unmount();
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(controlsUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Controls" }),
		).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			const release = await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(screen.queryByRole("header", { name: "Controls" })).toBeNull();
			await release.unmount();
		} finally {
			globals.__DEV__ = wasDev;
		}

		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() => onUrl({ url: controlsUrl }));

		expect(screen.getByRole("header", { name: "Controls" })).toBeOnTheScreen();

		expect(galleryRoute(controlsUrl)).toBe("controls");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/controlsx",
			"exp://127.0.0.1:8081/--/gallery/controls/more",
			"exp://127.0.0.1:8081/?next=/--/gallery/controls",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-001 AC-04: Pickers opens from the gallery or a dev link and Back returns", async () => {
		const shell = await render(<App />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		await fireEvent.press(screen.getByRole("button", { name: "Pickers" }));

		expect(screen.getByRole("header", { name: "Pickers" })).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await shell.unmount();
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(pickersUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Pickers" }),
		).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			const release = await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(screen.queryByRole("header", { name: "Pickers" })).toBeNull();
			await release.unmount();
		} finally {
			globals.__DEV__ = wasDev;
		}

		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() => onUrl({ url: pickersUrl }));

		expect(screen.getByRole("header", { name: "Pickers" })).toBeOnTheScreen();

		expect(galleryRoute(pickersUrl)).toBe("pickers");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/pickersx",
			"exp://127.0.0.1:8081/--/gallery/pickers/more",
			"exp://127.0.0.1:8081/?next=/--/gallery/pickers",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-001 AC-04: Navigation opens from the gallery or a dev link and Back returns", async () => {
		const shell = await render(<App />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		await fireEvent.press(screen.getByRole("button", { name: "Navigation" }));

		expect(
			screen.getByRole("header", { name: "Navigation" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await shell.unmount();
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(navigationUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Navigation" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			screen.getByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			const release = await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(screen.queryByRole("header", { name: "Navigation" })).toBeNull();
			await release.unmount();
		} finally {
			globals.__DEV__ = wasDev;
		}

		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() => onUrl({ url: navigationUrl }));

		expect(
			screen.getByRole("header", { name: "Navigation" }),
		).toBeOnTheScreen();

		expect(galleryRoute(navigationUrl)).toBe("navigation");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/navigationx",
			"exp://127.0.0.1:8081/--/gallery/navigation/more",
			"exp://127.0.0.1:8081/?next=/--/gallery/navigation",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-001 AC-04: Overlays opens from the gallery or a dev link and Back returns", async () => {
		const overlays = () => screen.queryByRole("header", { name: "Overlays" });
		const sheet = () => screen.queryByRole("header", { name: "New task" });
		const back = () =>
			fireEvent.press(screen.getByRole("button", { name: "Back" }));
		const cancel = () =>
			fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
		const expectGallery = () =>
			expect(
				screen.getByRole("header", { name: "Component gallery" }),
			).toBeOnTheScreen();
		const shell = await render(<App />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		await fireEvent.press(screen.getByRole("button", { name: "Overlays" }));

		expect(overlays()).toBeOnTheScreen();
		expect(sheet()).toBeNull();

		await back();

		expectGallery();

		await shell.unmount();
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(overlaysUrl);
		const hub = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Overlays" }),
		).toBeOnTheScreen();
		expect(sheet()).toBeNull();

		await back();

		expectGallery();

		await hub.unmount();
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(quickAddUrl);
		const direct = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "New task" }),
		).toBeOnTheScreen();

		await cancel();

		expect(sheet()).toBeNull();
		expect(overlays()).toBeOnTheScreen();

		await back();

		expectGallery();

		await direct.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			const release = await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(overlays()).toBeNull();
			expect(sheet()).toBeNull();
			await release.unmount();
		} finally {
			globals.__DEV__ = wasDev;
		}

		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
		const listen = jest.spyOn(Linking, "addEventListener");
		await render(<App />);
		const onUrl = listen.mock.lastCall?.[1];
		if (!onUrl) {
			throw new Error("the app does not listen for links");
		}

		await act(() => onUrl({ url: overlaysUrl }));

		expect(overlays()).toBeOnTheScreen();
		expect(sheet()).toBeNull();

		await act(() => onUrl({ url: quickAddUrl }));

		expect(sheet()).toBeOnTheScreen();

		await cancel();
		await act(() => onUrl({ url: quickAddUrl }));

		expect(sheet()).toBeOnTheScreen();

		await act(() => onUrl({ url: overlaysUrl }));

		expect(sheet()).toBeNull();
		expect(overlays()).toBeOnTheScreen();

		expect(galleryRoute(overlaysUrl)).toBe("overlays");
		expect(galleryRoute(quickAddUrl)).toBe("overlays-quick-add");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/overlaysx",
			"exp://127.0.0.1:8081/--/gallery/overlays/more",
			"exp://127.0.0.1:8081/--/gallery/overlays/quick-addx",
			"exp://127.0.0.1:8081/--/gallery/overlays/quick-add/more",
			"exp://127.0.0.1:8081/?next=/--/gallery/overlays",
			"exp://127.0.0.1:8081/?next=/--/gallery/overlays/quick-add",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-007 AC-28: runtimeCheckRoute matches only the dev runtime-check link", () => {
		expect(runtimeCheckRoute(runtimeCheckUrl)).toBe(true);
		for (const url of [
			galleryUrl,
			`${runtimeCheckUrl}x`,
			`${runtimeCheckUrl}/more`,
			"exp://127.0.0.1:8081/?next=/--/dev/runtime-check",
			"not a url",
			null,
		]) {
			expect(runtimeCheckRoute(url)).toBe(false);
		}
	});

	it("REQ-007 AC-28: a dev build opens the runtime check from its link; without __DEV__ it is ignored", async () => {
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(runtimeCheckUrl);
		const dev = await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Runtime check" }),
		).toBeOnTheScreen();
		expect(
			screen.getByText(
				`URL check: ${URL_CASES.length}/${URL_CASES.length} passed`,
			),
		).toBeOnTheScreen();
		expect(
			await screen.findByText("Secure store round trip: passed"),
		).toBeOnTheScreen();
		expect(
			await screen.findByText("Reply limit check: passed (stream)"),
		).toBeOnTheScreen();
		expect(await screen.findByText("Fetch check: passed")).toBeOnTheScreen();
		expect(screen.getByText("Engine: other")).toBeOnTheScreen();

		await dev.unmount();
		const globals = globalThis as unknown as { __DEV__: boolean };
		const wasDev = globals.__DEV__;
		globals.__DEV__ = false;
		try {
			await render(<App />);

			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(
				screen.queryByRole("header", { name: "Runtime check" }),
			).toBeNull();
		} finally {
			globals.__DEV__ = wasDev;
		}
	});

	it("REQ-001 AC-04: only the exact gallery paths are gallery routes", () => {
		expect(galleryRoute(galleryUrl)).toBe("components");
		expect(galleryRoute(rowsUrl)).toBe("rows");
		expect(galleryRoute(`${rowsUrl}?from=test#top`)).toBe("rows");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/rowsx",
			"exp://127.0.0.1:8081/--/gallery/rows/more",
			"exp://127.0.0.1:8081/?next=/--/gallery/rows",
			"exp://127.0.0.1:8081/#/--/gallery",
			"not a url",
			null,
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-005 the quick-add gallery links are gallery routes", () => {
		expect(galleryRoute("exp://127.0.0.1:8081/--/gallery/quick-add")).toBe(
			"quick-add",
		);
		expect(
			galleryRoute("exp://127.0.0.1:8081/--/gallery/quick-add-plain"),
		).toBe("quick-add-plain");
		expect(
			galleryRoute("exp://127.0.0.1:8081/--/gallery/overlays/quick-add"),
		).toBe("overlays-quick-add");
		for (const url of [
			"exp://127.0.0.1:8081/--/gallery/quick-addx",
			"exp://127.0.0.1:8081/--/gallery/quick-add/more",
			"exp://127.0.0.1:8081/--/gallery/quick-add-plainx",
			"exp://127.0.0.1:8081/?next=/--/gallery/quick-add",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it("REQ-001 AC-04 gallery routes task-detail and delete-task, and their near-misses are refused", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";
		expect(galleryRoute(`${base}/task-detail`)).toBe("task-detail");
		expect(galleryRoute(`${base}/delete-task`)).toBe("delete-task");
		expect(galleryRoute(`${base}/task-detail?from=test#top`)).toBe(
			"task-detail",
		);
		for (const url of [
			`${base}/task-detailx`,
			`${base}/task-detail/more`,
			`${base}/delete-taskx`,
			`${base}/delete-task/more`,
			"exp://127.0.0.1:8081/?next=/--/gallery/task-detail",
			"exp://127.0.0.1:8081/#/--/gallery/delete-task",
			"exp://127.0.0.1:8081/?next=/--/gallery/delete-task",
			"exp://127.0.0.1:8081/#/--/gallery/task-detail",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it.each([
		["task-detail", "Pay rent"],
		["delete-task", "Delete “Pay rent”?"],
	])(
		"REQ-002 AC-08 the %s gallery link opens in development only",
		async (name, text) => {
			jest
				.spyOn(Linking, "getInitialURL")
				.mockResolvedValue(`exp://127.0.0.1:8081/--/gallery/${name}`);
			const dev = await render(<App />);

			expect(
				await screen.findByRole("header", { name: text }),
			).toBeOnTheScreen();

			await dev.unmount();
			mockLoad.mockResolvedValue({
				ok: true,
				value: {
					...restored.value,
					health: { apiVersion: 1, capabilities: ["connect"] },
					limitedAccepted: true,
				},
			});
			const globals = globalThis as unknown as { __DEV__: boolean };
			const wasDev = globals.__DEV__;
			globals.__DEV__ = false;
			try {
				await render(<App />);

				expect(
					screen.getByRole("header", { name: "WAW Tasks" }),
				).toBeOnTheScreen();
				expect(screen.queryByRole("header", { name: text })).toBeNull();
			} finally {
				globals.__DEV__ = wasDev;
			}
		},
	);

	it("REQ-001 AC-04 Back on the task-detail gallery returns to the component gallery", async () => {
		jest
			.spyOn(Linking, "getInitialURL")
			.mockResolvedValue("exp://127.0.0.1:8081/--/gallery/task-detail");
		await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Pay rent" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			await screen.findByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();
	});

	it("REQ-001 AC-04 gallery routes due-picker, repeat-picker and priority-labels, and their near-misses are refused", () => {
		const base = "exp://127.0.0.1:8081/--/gallery";
		expect(galleryRoute(`${base}/due-picker`)).toBe("due-picker");
		expect(galleryRoute(`${base}/repeat-picker`)).toBe("repeat-picker");
		expect(galleryRoute(`${base}/priority-labels`)).toBe("priority-labels");
		expect(galleryRoute(`${base}/pickers`)).toBe("pickers");
		for (const url of [
			`${base}/due-pickerx`,
			`${base}/due-picker/more`,
			`${base}/repeat-pickerx`,
			`${base}/repeat-picker/more`,
			`${base}/priority-labelsx`,
			`${base}/priority-labels/more`,
			"exp://127.0.0.1:8081/?next=/--/gallery/due-picker",
			"exp://127.0.0.1:8081/#/--/gallery/due-picker",
			"exp://127.0.0.1:8081/?next=/--/gallery/repeat-picker",
			"exp://127.0.0.1:8081/#/--/gallery/repeat-picker",
			"exp://127.0.0.1:8081/?next=/--/gallery/priority-labels",
			"exp://127.0.0.1:8081/#/--/gallery/priority-labels",
		]) {
			expect(galleryRoute(url)).toBeNull();
		}
	});

	it.each([
		["due-picker", "Due date"],
		["repeat-picker", "Repeat"],
		["priority-labels", "Priority and labels"],
	])(
		"REQ-001 AC-04 the %s gallery link opens in development only",
		async (name, text) => {
			jest
				.spyOn(Linking, "getInitialURL")
				.mockResolvedValue(`exp://127.0.0.1:8081/--/gallery/${name}`);
			const dev = await render(<App />);

			expect(
				await screen.findByRole("header", { name: text }),
			).toBeOnTheScreen();

			await dev.unmount();
			mockLoad.mockResolvedValue({
				ok: true,
				value: {
					...restored.value,
					health: { apiVersion: 1, capabilities: ["connect"] },
					limitedAccepted: true,
				},
			});
			const globals = globalThis as unknown as { __DEV__: boolean };
			const wasDev = globals.__DEV__;
			globals.__DEV__ = false;
			try {
				await render(<App />);

				expect(
					screen.getByRole("header", { name: "WAW Tasks" }),
				).toBeOnTheScreen();
				expect(screen.queryByRole("header", { name: text })).toBeNull();
			} finally {
				globals.__DEV__ = wasDev;
			}
		},
	);

	it("REQ-001 AC-04 Back on the repeat-picker gallery returns to the component gallery", async () => {
		jest
			.spyOn(Linking, "getInitialURL")
			.mockResolvedValue("exp://127.0.0.1:8081/--/gallery/repeat-picker");
		await render(<App />);

		expect(
			await screen.findByRole("header", { name: "Repeat" }),
		).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(
			await screen.findByRole("header", { name: "Component gallery" }),
		).toBeOnTheScreen();
	});

	it.each([
		["quick-add", 3],
		["quick-add-plain", 0],
	])(
		"REQ-005 a dev build opens the quick-add gallery sections from their links: %s",
		async (name, segments) => {
			jest
				.spyOn(Linking, "getInitialURL")
				.mockResolvedValue(`exp://127.0.0.1:8081/--/gallery/${name}`);
			await render(<App />);

			expect(
				await screen.findByRole("header", { name: "New task" }),
			).toBeOnTheScreen();
			expect(screen.getByLabelText("New task")).toHaveTextContent(
				"Pay rent every 1st at 9:00 p1 #Home @money",
			);
			expect(screen.queryAllByTestId(/^segment-/)).toHaveLength(segments);
		},
	);

	it("REQ-001 AC-04: the shell waits for the fonts and starts when they load or fail", async () => {
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		mockUseAppFonts.mockReturnValue([false, null]);
		const app = await render(<App />);

		expect(screen.queryByRole("header", { name: "WAW Tasks" })).toBeNull();

		mockUseAppFonts.mockReturnValue([true, null]);
		await app.rerender(<App />);

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		expect(warn).not.toHaveBeenCalled();

		await app.unmount();
		const error = new Error("font unavailable");
		mockUseAppFonts.mockReturnValue([false, error]);
		const failed = await render(<App />);
		await failed.rerender(<App />);

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.any(String), error);
	});

	const todayUrl = (name: string) => `exp://127.0.0.1:8081/--/gallery/${name}`;

	it.each([
		["today", "Sun 22 Nov · 5 tasks left"],
		["today-done", "Nothing left for today"],
		["today-empty", "Nothing planned for today"],
	])(
		"REQ-004 AC-15 AC-16 the %s gallery link opens Today in development only",
		async (name, text) => {
			const url = todayUrl(name);
			jest.spyOn(Linking, "getInitialURL").mockResolvedValue(url);
			const dev = await render(<App />);

			expect(
				await screen.findByRole("header", { name: "Today" }),
			).toBeOnTheScreen();
			expect(screen.getByText(text)).toBeOnTheScreen();

			await dev.unmount();
			// A limited shell: with `today` the real shell would show its own Today.
			mockLoad.mockResolvedValue({
				ok: true,
				value: {
					...restored.value,
					health: { apiVersion: 1, capabilities: ["connect"] },
					limitedAccepted: true,
				},
			});
			const globals = globalThis as unknown as { __DEV__: boolean };
			const wasDev = globals.__DEV__;
			globals.__DEV__ = false;
			try {
				await render(<App />);

				expect(
					screen.getByRole("header", { name: "WAW Tasks" }),
				).toBeOnTheScreen();
				expect(screen.queryByRole("header", { name: "Today" })).toBeNull();
			} finally {
				globals.__DEV__ = wasDev;
			}

			expect(galleryRoute(url)).toBe(name);
			for (const other of [
				`${url}x`,
				`${url}/more`,
				`exp://127.0.0.1:8081/?next=/--/gallery/${name}`,
			]) {
				expect(galleryRoute(other)).toBeNull();
			}
		},
	);

	/** Every string on the screen, in the order it is drawn. */
	function textOrder(): string[] {
		const strings: string[] = [];
		const walk = (node: unknown) => {
			if (typeof node === "string") {
				strings.push(node);
				return;
			}
			const { children } = node as { children: unknown[] | null };
			for (const child of children ?? []) walk(child);
		};
		walk(screen.toJSON());
		return strings;
	}

	it("REQ-001 AC-04 the WAW Tasks header stays", async () => {
		for (const name of ["today", "today-done", "today-empty"]) {
			jest.spyOn(Linking, "getInitialURL").mockResolvedValue(todayUrl(name));
			const app = await render(<App />);

			expect(
				await screen.findByRole("header", { name: "Today" }),
			).toBeOnTheScreen();
			expect(
				screen.getByRole("header", { name: "WAW Tasks" }),
			).toBeOnTheScreen();
			expect(
				screen.getByRole("button", { name: "Sign out" }),
			).toBeOnTheScreen();
			const strings = textOrder();
			expect(strings.indexOf("WAW Tasks")).toBeGreaterThanOrEqual(0);
			expect(strings.indexOf("WAW Tasks")).toBeLessThan(
				strings.indexOf("Today"),
			);

			await app.unmount();
		}
	});

	it("REQ-004 the today gallery's Show and Hide toggle the completed rows", async () => {
		jest.spyOn(Linking, "getInitialURL").mockResolvedValue(todayUrl("today"));
		await render(<App />);

		await fireEvent.press(
			await screen.findByRole("button", { name: "2 completed today · Show" }),
		);

		expect(
			screen.getByRole("button", { name: "2 completed today · Hide" }),
		).toBeOnTheScreen();
		expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(
			2,
		);

		await fireEvent.press(
			screen.getByRole("button", { name: "2 completed today · Hide" }),
		);

		expect(
			screen.getByRole("button", { name: "2 completed today · Show" }),
		).toBeOnTheScreen();
		expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(
			0,
		);
	});
});
