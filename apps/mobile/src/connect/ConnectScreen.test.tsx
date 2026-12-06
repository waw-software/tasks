import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ConnectError } from "@waw/api-contract/connect";
import type { ClientConnection } from "@waw/api-contract/connection";
import { Brand, ConnectScreen, type ConnectScreenProps } from "./ConnectScreen";
import { connectErrorText, MAX_INPUT_LENGTH } from "./connect-text";

// Synthetic credentials: shaped like real ones, accepted by no server.
const TYPED_TOKEN = `waw_dev_${"t".repeat(43)}`;
const PAIRING_TOKEN = `waw_pair_${"p".repeat(43)}`;
const SERVER = "https://tasks.example.com";
const PAIRING_LINK = `${SERVER}/pair#token=${PAIRING_TOKEN}`;

const SERVER_URL = "input-Server URL";
const ACCESS_TOKEN = "input-Access token";

const probeUnreachable: ClientConnection["probe"] = async () => ({
	ok: false,
	error: "unreachable",
});

const probeReachable: ClientConnection["probe"] = async (serverUrl) => ({
	ok: true,
	value: {
		serverUrl,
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
	},
});

function props(
	overrides: Partial<ConnectScreenProps> = {},
): ConnectScreenProps {
	return {
		pending: false,
		onSubmit: jest.fn(),
		onScan: jest.fn(),
		probe: probeUnreachable,
		// Long enough that no probe answers unless a test asks for one.
		probeDelayMs: 60_000,
		...overrides,
	};
}

function field(testID: string) {
	return screen.getByTestId(testID);
}

async function type(testID: string, value: string) {
	await fireEvent.changeText(field(testID), value);
}

function connectButton() {
	return screen.getByRole("button", { name: "Connect" });
}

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

describe("ConnectScreen", () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("REQ-007 AC-28 shows the brand, the heading and both fields", async () => {
		await render(<ConnectScreen {...props()} />);

		expect(screen.getByText("WAW Tasks")).toBeOnTheScreen();
		expect(
			screen.getByRole("header", { name: "Connect to your server" }),
		).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Your tasks live on a machine you control. Enter its address to continue.",
			),
		).toBeOnTheScreen();
		expect(field(SERVER_URL).props.value).toBe("");
		expect(field(ACCESS_TOKEN).props.value).toBe("");
		expect(screen.queryByText(/Docker/)).toBeNull();
	});

	it("REQ-007 AC-28 Brand names the app on its own", async () => {
		await render(<Brand />);

		expect(screen.getByText("WAW Tasks")).toBeOnTheScreen();
	});

	it("REQ-007 AC-28 starts from initialServerUrl", async () => {
		const onSubmit = jest.fn();
		await render(
			<ConnectScreen {...props({ initialServerUrl: SERVER, onSubmit })} />,
		);

		expect(field(SERVER_URL).props.value).toBe(SERVER);
		await type(ACCESS_TOKEN, TYPED_TOKEN);
		await fireEvent.press(connectButton());

		expect(onSubmit).toHaveBeenCalledWith({
			kind: "manual",
			serverUrl: SERVER,
			token: TYPED_TOKEN,
		});
	});

	it("REQ-007 AC-28 submits the typed server address and access token", async () => {
		const onSubmit = jest.fn();
		await render(<ConnectScreen {...props({ onSubmit })} />);

		await type(SERVER_URL, SERVER);
		await type(ACCESS_TOKEN, TYPED_TOKEN);
		await fireEvent.press(connectButton());

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit).toHaveBeenCalledWith({
			kind: "manual",
			serverUrl: SERVER,
			token: TYPED_TOKEN,
		});
	});

	it("REQ-007 AC-28 a pairing link hides Access token and submits pairing", async () => {
		const onSubmit = jest.fn();
		await render(<ConnectScreen {...props({ onSubmit })} />);

		await type(SERVER_URL, PAIRING_LINK);

		expect(screen.queryByTestId(ACCESS_TOKEN)).toBeNull();
		expect(screen.queryByText("Access token")).toBeNull();
		await fireEvent.press(connectButton());
		expect(onSubmit).toHaveBeenCalledWith({
			kind: "pairing",
			link: PAIRING_LINK,
		});
	});

	it("REQ-007 AC-28 Connect is disabled while a value is missing or too long", async () => {
		const onSubmit = jest.fn();
		await render(<ConnectScreen {...props({ onSubmit })} />);
		const tooLong = "a".repeat(MAX_INPUT_LENGTH + 1);

		for (const [address, token] of [
			["", ""],
			[SERVER, ""],
			[SERVER, "   "],
			["   ", TYPED_TOKEN],
			[tooLong, TYPED_TOKEN],
			[SERVER, tooLong],
			[`${PAIRING_LINK}${tooLong}`, ""],
		] as const) {
			await type(SERVER_URL, address);
			if (screen.queryByTestId(ACCESS_TOKEN)) await type(ACCESS_TOKEN, token);
			expect(connectButton()).toBeDisabled();
			await fireEvent.press(connectButton());
		}
		expect(onSubmit).not.toHaveBeenCalled();

		await type(SERVER_URL, SERVER);
		await type(ACCESS_TOKEN, "a".repeat(MAX_INPUT_LENGTH));
		expect(connectButton()).toBeEnabled();
	});

	it("REQ-007 AC-28 Connect and Scan QR code are disabled while pending", async () => {
		const onSubmit = jest.fn();
		const onScan = jest.fn();
		const shown = props({ onSubmit, onScan, initialServerUrl: SERVER });
		const view = await render(<ConnectScreen {...shown} />);
		await type(ACCESS_TOKEN, TYPED_TOKEN);

		await view.rerender(<ConnectScreen {...shown} pending />);

		const scan = screen.getByRole("button", { name: "Scan QR code" });
		expect(connectButton()).toBeDisabled();
		expect(scan).toBeDisabled();
		await fireEvent.press(connectButton());
		await fireEvent.press(scan);
		expect(onSubmit).not.toHaveBeenCalled();
		expect(onScan).not.toHaveBeenCalled();
	});

	it.each<ConnectError>(["invalid-token", "unauthorized"])(
		"REQ-007 AC-28 shows the %s error under Access token",
		async (error) => {
			await render(<ConnectScreen {...props({ error })} />);
			const text = {
				"invalid-token":
					"That is not an access token. It starts with waw_dev_.",
				unauthorized:
					"This token is not valid on this server. It may have been revoked.",
			}[error as "invalid-token" | "unauthorized"];

			expect(screen.getByText(text)).toBeOnTheScreen();
			expect(field(ACCESS_TOKEN).props.accessibilityHint).toBe(text);
			expect(field(SERVER_URL).props.accessibilityHint).toBeUndefined();
		},
	);

	it.each<[ConnectError, string]>([
		[
			"invalid-address",
			"Enter a server address like https://tasks.example.com, or paste a pairing link.",
		],
		[
			"https-required",
			"Use an https:// address. http:// is allowed for loopback addresses such as localhost.",
		],
		["unreachable", "The server did not answer. Try again."],
		["invalid-response", "Something went wrong. Try again."],
	])(
		"REQ-007 AC-28 shows the %s error under Server URL",
		async (error, text) => {
			await render(<ConnectScreen {...props({ error })} />);

			expect(screen.getByText(text)).toBeOnTheScreen();
			expect(field(SERVER_URL).props.accessibilityHint).toBe(text);
			expect(field(ACCESS_TOKEN).props.accessibilityHint).toBeUndefined();
		},
	);

	it("REQ-007 AC-28 shows a token error under Server URL for a pairing link", async () => {
		await render(
			<ConnectScreen
				{...props({ error: "unauthorized", initialServerUrl: PAIRING_LINK })}
			/>,
		);

		expect(field(SERVER_URL).props.accessibilityHint).toBe(
			connectErrorText("unauthorized"),
		);
		expect(
			screen.getByText(connectErrorText("unauthorized")),
		).toBeOnTheScreen();
	});

	it("REQ-007 AC-28 clears a token typed for one server when the address names another", async () => {
		await render(<ConnectScreen {...props()} />);
		await type(SERVER_URL, SERVER);
		await type(ACCESS_TOKEN, TYPED_TOKEN);

		// The same server, and text that names no server, keep it.
		await type(SERVER_URL, `${SERVER}/`);
		await type(SERVER_URL, "");
		expect(field(ACCESS_TOKEN).props.value).toBe(TYPED_TOKEN);

		await type(SERVER_URL, "https://other.example.com");
		expect(field(ACCESS_TOKEN).props.value).toBe("");
	});

	it("REQ-007 AC-28 clears a typed token after a submit when the address changes server", async () => {
		await render(<ConnectScreen {...props()} />);
		await type(ACCESS_TOKEN, TYPED_TOKEN);
		await type(SERVER_URL, SERVER);
		await fireEvent.press(connectButton());

		await type(SERVER_URL, "https://other.example.com");

		expect(field(ACCESS_TOKEN).props.value).toBe("");
	});

	it("REQ-007 AC-28 the token is cleared when the address changes to another origin even when probing is suppressed", async () => {
		const onSubmit = jest.fn();
		await render(<ConnectScreen {...props({ onSubmit })} />);
		await type(SERVER_URL, "https://a.example.com");
		await type(ACCESS_TOKEN, TYPED_TOKEN);

		await type(SERVER_URL, "https://waw_dev_x.example.com/");

		expect(field(ACCESS_TOKEN).props.value).toBe("");
		await fireEvent.press(connectButton());
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 an address that names no server does not release the token to the next one", async () => {
		await render(<ConnectScreen {...props()} />);
		await type(SERVER_URL, SERVER);
		await type(ACCESS_TOKEN, TYPED_TOKEN);

		// Neither a submit nor a token edit here forgets which server it was for.
		await type(SERVER_URL, "not an address");
		await fireEvent.press(connectButton());
		await type(ACCESS_TOKEN, `${TYPED_TOKEN}x`);
		await type(SERVER_URL, "https://other.example.com");

		expect(field(ACCESS_TOKEN).props.value).toBe("");
	});

	it("REQ-007 AC-28 clears a typed token when a pairing link is entered", async () => {
		await render(<ConnectScreen {...props()} />);
		await type(ACCESS_TOKEN, TYPED_TOKEN);

		await type(SERVER_URL, PAIRING_LINK);
		await type(SERVER_URL, SERVER);

		expect(field(ACCESS_TOKEN).props.value).toBe("");
	});

	it("REQ-007 AC-28 shows that the typed server is reachable, with its API version", async () => {
		const probe = jest.fn(probeReachable);
		await render(<ConnectScreen {...props({ probe, probeDelayMs: 0 })} />);
		expect(screen.queryByText(/Server reachable/)).toBeNull();

		await type(SERVER_URL, SERVER);

		expect(
			await screen.findByText("Server reachable · API v1"),
		).toBeOnTheScreen();
		expect(screen.getByTestId("banner-success")).toBeOnTheScreen();
		expect(probe).toHaveBeenCalledWith(SERVER);
	});

	it.each<[string, ClientConnection["probe"], string]>([
		["an unreachable server", probeUnreachable, "Can't reach the server"],
		[
			"a broken probe",
			async () => {
				throw new Error("synthetic");
			},
			"Something went wrong. Try again.",
		],
	])("REQ-007 AC-28 warns about %s", async (_name, probe, title) => {
		await render(
			<ConnectScreen
				{...props({ probe, probeDelayMs: 0, initialServerUrl: SERVER })}
			/>,
		);

		expect(await screen.findByText(title)).toBeOnTheScreen();
		expect(screen.getByTestId("banner-warning")).toBeOnTheScreen();
	});

	it("REQ-007 AC-28 Access token is masked, and Server URL is masked for a pairing link, incomplete pairing text and a pasted waw_dev_ value", async () => {
		await render(<ConnectScreen {...props()} />);
		expect(field(ACCESS_TOKEN).props.secureTextEntry).toBe(true);

		for (const hidden of [
			PAIRING_LINK,
			`${SERVER}/pair`,
			`${SERVER}/pair#token=waw_pa`,
			TYPED_TOKEN,
			`tasks.example.com ${TYPED_TOKEN}`,
		]) {
			await type(SERVER_URL, SERVER);
			expect(field(SERVER_URL).props.secureTextEntry).toBe(false);
			expect(field(SERVER_URL).props.keyboardType).toBe("url");

			await type(SERVER_URL, hidden);
			expect(field(SERVER_URL).props.secureTextEntry).toBe(true);
		}
	});

	it("REQ-007 AC-28 the exact typed token and pairing token appear in no Text and no accessibilityLabel or Hint", async () => {
		const consoles = (["log", "info", "warn", "error", "debug"] as const).map(
			(name) => jest.spyOn(console, name),
		);
		const shown = props({ probe: probeReachable, probeDelayMs: 0 });
		const view = await render(<ConnectScreen {...shown} />);
		const expectHidden = () => {
			const strings = exposedStrings(view.toJSON());
			expect(strings).toContain("Connect to your server");
			for (const token of [TYPED_TOKEN, PAIRING_TOKEN]) {
				expect(strings.filter((s) => s.includes(token))).toEqual([]);
			}
		};

		await type(SERVER_URL, SERVER);
		await type(ACCESS_TOKEN, TYPED_TOKEN);
		await screen.findByText("Server reachable · API v1");
		await fireEvent.press(connectButton());
		await view.rerender(<ConnectScreen {...shown} error="unauthorized" />);
		expectHidden();

		await type(SERVER_URL, TYPED_TOKEN);
		await view.rerender(<ConnectScreen {...shown} error="invalid-address" />);
		expectHidden();

		await type(SERVER_URL, PAIRING_LINK);
		await fireEvent.press(connectButton());
		await view.rerender(<ConnectScreen {...shown} error="pairing-rejected" />);
		expectHidden();

		for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 Scan QR code calls onScan", async () => {
		const onScan = jest.fn();
		const onSubmit = jest.fn();
		await render(<ConnectScreen {...props({ onScan, onSubmit })} />);

		await fireEvent.press(screen.getByRole("button", { name: "Scan QR code" }));

		expect(onScan).toHaveBeenCalledTimes(1);
		expect(onSubmit).not.toHaveBeenCalled();
	});
});
