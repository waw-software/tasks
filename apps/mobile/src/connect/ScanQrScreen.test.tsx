import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState, type AppStateStatus, Text } from "react-native";
import type { CameraPermission, CameraPort } from "./camera-port";
import { ScanQrScreen, type ScanQrScreenProps } from "./ScanQrScreen";

const GRANTED: CameraPermission = { status: "granted", canAskAgain: true };
const UNDETERMINED: CameraPermission = {
	status: "undetermined",
	canAskAgain: true,
};
const DENIED: CameraPermission = { status: "denied", canAskAgain: true };
const BLOCKED: CameraPermission = { status: "denied", canAskAgain: false };

const CODE_A = "https://a.example/pair#token=waw_pair_synthetic_a";
const CODE_B = "https://b.example/pair#token=waw_pair_synthetic_b";

const START_ERROR = "The camera could not start. Enter the URL manually.";

type PreviewProps = React.ComponentProps<CameraPort["Preview"]>;

// The props of the preview rendered last, through which a test plays the camera.
let preview: PreviewProps | undefined;

function FakePreview(props: PreviewProps) {
	preview = props;
	return <Text>fake preview</Text>;
}

function fakeCamera(initial: CameraPermission | null) {
	const request = jest.fn<Promise<unknown>, []>(async () => undefined);
	const refresh = jest.fn<Promise<unknown>, []>(async () => undefined);
	const state = { permission: initial };
	preview = undefined;
	const port: CameraPort = {
		usePermission: () => [state.permission, request, refresh],
		Preview: FakePreview,
	};
	return {
		port,
		state,
		request,
		refresh,
		async scan(...codes: string[]) {
			await act(async () => {
				for (const code of codes) {
					preview?.onScanned(code);
				}
			});
		},
	};
}

function props(
	camera: CameraPort,
	overrides: Partial<ScanQrScreenProps> = {},
): ScanQrScreenProps {
	return {
		camera,
		pending: false,
		onScanned: jest.fn(),
		onManual: jest.fn(),
		onBack: jest.fn(),
		openSettings: jest.fn(),
		...overrides,
	};
}

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
const removeAppStateListener = jest.fn();

beforeEach(() => {
	appStateListeners = [];
	removeAppStateListener.mockClear();
	jest.spyOn(AppState, "addEventListener").mockImplementation((_type, fn) => {
		appStateListeners.push(fn as (state: AppStateStatus) => void);
		return { remove: removeAppStateListener };
	});
});

afterEach(() => {
	jest.restoreAllMocks();
});

async function changeAppState(state: AppStateStatus) {
	await act(async () => {
		for (const listener of appStateListeners) {
			listener(state);
		}
	});
}

describe("ScanQrScreen", () => {
	it("REQ-007 AC-28 requests the camera once on entry, after the permission is read", async () => {
		const camera = fakeCamera(null);
		const given = props(camera.port);
		const view = await render(<ScanQrScreen {...given} />);
		expect(camera.request).not.toHaveBeenCalled();

		camera.state.permission = UNDETERMINED;
		await view.rerender(<ScanQrScreen {...given} />);
		expect(camera.request).toHaveBeenCalledTimes(1);

		camera.state.permission = DENIED;
		await view.rerender(<ScanQrScreen {...given} />);
		expect(camera.request).toHaveBeenCalledTimes(1);
	});

	it.each([
		["granted", GRANTED],
		["denied for good", BLOCKED],
	])(
		"REQ-007 AC-28 does not request on entry when %s, nor later",
		async (_name, permission) => {
			const camera = fakeCamera(permission);
			const given = props(camera.port);
			const view = await render(<ScanQrScreen {...given} />);
			expect(
				screen.getByRole("header", { name: "Scan the QR code" }),
			).toBeOnTheScreen();

			camera.state.permission = DENIED;
			await view.rerender(<ScanQrScreen {...given} />);

			expect(camera.request).not.toHaveBeenCalled();
		},
	);

	it("REQ-007 AC-28 shows the preview when granted and forwards one call for repeated callbacks of one code", async () => {
		const camera = fakeCamera(GRANTED);
		const onScanned = jest.fn();
		await render(<ScanQrScreen {...props(camera.port, { onScanned })} />);

		expect(screen.getByText("fake preview")).toBeOnTheScreen();
		expect(preview?.active).toBe(true);
		await camera.scan(CODE_A, CODE_A);
		await camera.scan(CODE_A);

		expect(onScanned.mock.calls).toEqual([[CODE_A]]);
	});

	it("REQ-007 AC-28 the same code after a failure is still ignored; a different code after a failure is forwarded; two different codes with the same error text are both forwarded", async () => {
		const camera = fakeCamera(GRANTED);
		const onScanned = jest.fn();
		const given = props(camera.port, { onScanned });
		const view = await render(<ScanQrScreen {...given} />);

		await camera.scan(CODE_A);
		await view.rerender(<ScanQrScreen {...given} pending />);
		await view.rerender(<ScanQrScreen {...given} error="Pairing failed" />);
		await camera.scan(CODE_A);
		expect(onScanned.mock.calls).toEqual([[CODE_A]]);

		await camera.scan(CODE_B);
		expect(onScanned.mock.calls).toEqual([[CODE_A], [CODE_B]]);

		await view.rerender(<ScanQrScreen {...given} error="Pairing failed" />);
		await camera.scan(CODE_A);
		expect(onScanned.mock.calls).toEqual([[CODE_A], [CODE_B], [CODE_A]]);
	});

	it("REQ-007 AC-28 Scan again forwards the same code once more", async () => {
		const camera = fakeCamera(GRANTED);
		const onScanned = jest.fn();
		const given = props(camera.port, { onScanned });
		const view = await render(<ScanQrScreen {...given} />);
		expect(screen.queryByRole("button", { name: "Scan again" })).toBeNull();
		await camera.scan(CODE_A);

		await view.rerender(<ScanQrScreen {...given} error="Pairing failed" />);
		expect(screen.getByText("Pairing failed")).toBeOnTheScreen();
		await fireEvent.press(screen.getByRole("button", { name: "Scan again" }));
		await camera.scan(CODE_A, CODE_A);

		expect(onScanned.mock.calls).toEqual([[CODE_A], [CODE_A]]);
	});

	it("REQ-007 AC-28 forwards nothing while pending and shows Connecting to the host", async () => {
		const camera = fakeCamera(GRANTED);
		const onScanned = jest.fn();
		const given = props(camera.port, { onScanned });
		const view = await render(
			<ScanQrScreen {...given} pending connectingHost="a.example" />,
		);

		expect(screen.getByText("Connecting to a.example…")).toBeOnTheScreen();
		expect(preview?.active).toBe(false);
		await camera.scan(CODE_A);
		expect(onScanned).not.toHaveBeenCalled();

		// A code seen only while pending is not latched.
		await view.rerender(<ScanQrScreen {...given} />);
		expect(screen.queryByText(/Connecting to/)).toBeNull();
		await camera.scan(CODE_A);
		expect(onScanned.mock.calls).toEqual([[CODE_A]]);
	});

	it("REQ-007 AC-28 denied with ask-again offers Allow camera, which requests again", async () => {
		const camera = fakeCamera(DENIED);
		await render(<ScanQrScreen {...props(camera.port)} />);
		expect(screen.getByText("Camera access is off")).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Allow camera access to scan the code, or enter the URL manually.",
			),
		).toBeOnTheScreen();
		expect(screen.queryByText("fake preview")).toBeNull();
		expect(screen.queryByRole("button", { name: "Open Settings" })).toBeNull();
		camera.request.mockClear();

		await fireEvent.press(screen.getByRole("button", { name: "Allow camera" }));

		expect(camera.request).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 AC-28 denied for good offers Open Settings", async () => {
		const camera = fakeCamera(BLOCKED);
		const openSettings = jest.fn();
		await render(<ScanQrScreen {...props(camera.port, { openSettings })} />);
		expect(screen.getByText("Camera access is off")).toBeOnTheScreen();
		expect(screen.queryByText("fake preview")).toBeNull();
		expect(screen.queryByRole("button", { name: "Allow camera" })).toBeNull();

		await fireEvent.press(
			screen.getByRole("button", { name: "Open Settings" }),
		);

		expect(openSettings).toHaveBeenCalledTimes(1);
		expect(camera.request).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 an AppState active refreshes the permission, and leaving removes the listener", async () => {
		const camera = fakeCamera(BLOCKED);
		const view = await render(<ScanQrScreen {...props(camera.port)} />);

		await changeAppState("background");
		expect(camera.refresh).not.toHaveBeenCalled();
		await changeAppState("active");
		expect(camera.refresh).toHaveBeenCalledTimes(1);

		await view.unmount();
		expect(removeAppStateListener).toHaveBeenCalled();
	});

	it("REQ-007 AC-28 a mount error shows its message in place of the preview", async () => {
		const camera = fakeCamera(GRANTED);
		await render(<ScanQrScreen {...props(camera.port)} />);

		await act(async () => preview?.onError());

		expect(screen.getByText(START_ERROR)).toBeOnTheScreen();
		expect(screen.queryByText("fake preview")).toBeNull();
	});

	it("REQ-007 AC-28 a refused permission request shows the camera start message", async () => {
		const camera = fakeCamera(UNDETERMINED);
		camera.request.mockRejectedValue(new Error("no camera module"));

		await render(<ScanQrScreen {...props(camera.port)} />);

		expect(screen.getByText(START_ERROR)).toBeOnTheScreen();
	});

	it.each<[string, CameraPermission | null, Partial<ScanQrScreenProps>]>([
		["unread", null, {}],
		["undetermined", UNDETERMINED, {}],
		["granted", GRANTED, {}],
		["denied", DENIED, {}],
		["denied for good", BLOCKED, {}],
		["pending", GRANTED, { pending: true, connectingHost: "a.example" }],
		["failed", GRANTED, { error: "Pairing failed" }],
	])(
		"REQ-007 AC-28 Back and Enter URL manually work when %s",
		async (_name, permission, overrides) => {
			const onBack = jest.fn();
			const onManual = jest.fn();
			const camera = fakeCamera(permission);
			await render(
				<ScanQrScreen
					{...props(camera.port, { ...overrides, onBack, onManual })}
				/>,
			);

			await fireEvent.press(screen.getByRole("button", { name: "Back" }));
			await fireEvent.press(
				screen.getByRole("button", { name: "Enter URL manually" }),
			);

			expect(onBack).toHaveBeenCalledTimes(1);
			expect(onManual).toHaveBeenCalledTimes(1);
		},
	);

	it("REQ-007 AC-28 the scanned value is in no Text and no accessibility prop", async () => {
		const camera = fakeCamera(GRANTED);
		const given = props(camera.port);
		const view = await render(<ScanQrScreen {...given} />);
		await camera.scan(CODE_A);

		for (const state of [
			{ pending: true, connectingHost: "a.example" },
			{ error: "Pairing failed" },
		]) {
			await view.rerender(<ScanQrScreen {...given} {...state} />);
			const tree = JSON.stringify(view.toJSON());
			expect(tree).toContain("Scan the QR code");
			expect(tree).not.toContain("waw_pair_synthetic_a");
		}
	});
});
