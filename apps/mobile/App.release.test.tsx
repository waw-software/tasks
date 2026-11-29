// The app as a release loads it: __DEV__ is false before App is first required,
// so what App decides at load time is decided for a release too.

const mockDevLoaded = jest.fn();

// The real module, so that an app that loads it would also follow its links.
jest.mock("./src/dev/dev-routes", () => {
	mockDevLoaded();
	return jest.requireActual("./src/dev/dev-routes");
});

jest.mock("./src/connect/startup", () => ({
	createStartup: () => ({
		connection: {
			load: async () => ({ ok: true, value: null }),
			probe: async () => ({ ok: false, error: "unreachable" }),
			tasks: {
				today: async () => ({ ok: false, error: "unreachable" }),
				setCompleted: async () => ({ ok: false, error: "unreachable" }),
			},
		},
		storeUnreadable: () => false,
		endStartup: () => {},
	}),
}));

jest.mock("expo-camera", () => ({
	CameraView: () => null,
	useCameraPermissions: () => [null, async () => {}, async () => {}],
}));

jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

jest.mock("./src/fonts", () => ({
	...jest.requireActual("./src/fonts"),
	useAppFonts: () => [true, null],
}));

const globals = globalThis as unknown as { __DEV__: boolean };
const wasDev = globals.__DEV__;
const flag = process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS;

async function openReleaseApp(url: string): Promise<void> {
	// The whole case runs isolated: react-native requires its components
	// when they are first used, and they must get the same React as App.
	await jest.isolateModulesAsync(async () => {
		const App: typeof import("./App").default = require("./App").default;
		const { createElement }: typeof import("react") = require("react");
		const { Linking }: typeof import("react-native") = require("react-native");
		// "pure": the default entry adds hooks, which a running test cannot.
		const testing: typeof import("@testing-library/react-native") = require("@testing-library/react-native/pure");
		jest.mocked(Linking.getInitialURL).mockResolvedValue(url);
		const listen = jest.spyOn(Linking, "addEventListener");
		const expectConnect = () =>
			expect(
				// Read at each use: render replaces the library's screen.
				testing.screen.queryByRole("header", {
					name: "Connect to your server",
				}),
				// "pure" adds no matchers either.
			).not.toBeNull();

		await testing.render(createElement(App));
		expectConnect();

		// Whatever listens for links gets this one while the app is open.
		for (const [type, onUrl] of listen.mock.calls) {
			if (type === "url") await testing.act(async () => onUrl({ url }));
		}

		expectConnect();
		await testing.cleanup();
		listen.mockRestore();
	});
}

function restoreEnvironment() {
	globals.__DEV__ = wasDev;
	if (flag === undefined) delete process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS;
	else process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS = flag;
}

// The first isolated load transforms App, React Native and the testing library: with a
// cold cache it took 16.9 s under CPU load (later loads about 50 ms). jest cannot cancel a
// timed-out isolateModulesAsync body, so a first case over 5 s left the isolation open and
// every later case failed with "cannot be nested". Loaded once here instead, so the cases
// keep jest's 5 s; this hook's 60 s covers the measured cold load.
beforeAll(async () => {
	globals.__DEV__ = false;
	process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS = "1";
	try {
		await openReleaseApp("exp://127.0.0.1:8081/--/gallery");
	} finally {
		restoreEnvironment();
	}
}, 60_000);

beforeEach(() => {
	mockDevLoaded.mockClear();
	// Even with the harness flag set, a release takes no dev link.
	process.env.EXPO_PUBLIC_WAW_DEV_ACTIONS = "1";
});

afterEach(restoreEnvironment);

it.each([
	"exp://127.0.0.1:8081/--/gallery/scan-qr",
	"exp://127.0.0.1:8081/--/gallery/update-server",
	"exp://127.0.0.1:8081/--/dev/do/open-scan",
	"exp://127.0.0.1:8081/--/gallery",
	"exp://127.0.0.1:8081/--/dev/runtime-check",
])(
	"REQ-007 AC-28: a release never loads the dev module and ignores %s",
	async (url) => {
		globals.__DEV__ = false;

		await openReleaseApp(url);

		expect(mockDevLoaded).not.toHaveBeenCalled();
	},
);

// The control of the check above: this load can see the dev module being loaded.
it("REQ-007 AC-28: the same load in a dev build does load the dev module", () => {
	globals.__DEV__ = true;

	jest.isolateModules(() => require("./App"));

	expect(mockDevLoaded).toHaveBeenCalledTimes(1);
});
