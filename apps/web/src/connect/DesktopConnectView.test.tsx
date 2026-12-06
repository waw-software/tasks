import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ConnectError } from "@waw/api-contract/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DesktopConnectView,
	type DesktopConnectViewProps,
} from "./DesktopConnectView.tsx";
import type { ProbeReply } from "./desktop.ts";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const OWNER = `waw_dev_${"o".repeat(43)}`;
const PAIR = `waw_pair_${"p".repeat(43)}`;
const origin = "https://tasks.example.com";
const link = `${origin}/pair#token=${PAIR}`;

const addressLabel = "Server URL or pairing link";
const tokenLabel = "Access token";

const reachable: ProbeReply = {
	ok: true,
	value: {
		serverUrl: origin,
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
};

const neverAnswers = () => new Promise<ProbeReply>(() => {});

function view(props: Partial<DesktopConnectViewProps> = {}) {
	return (
		<DesktopConnectView
			pending={false}
			onSubmit={() => {}}
			probe={neverAnswers}
			probeDelayMs={0}
			{...props}
		/>
	);
}

function field(label: string) {
	return screen.getByLabelText<HTMLInputElement>(label);
}

function enter(label: string, value: string) {
	fireEvent.change(field(label), { target: { value } });
}

function connectButton() {
	return screen.getByRole<HTMLButtonElement>("button", { name: "Connect" });
}

function submitForm() {
	const { form } = field(addressLabel);
	if (!form) throw new Error("the address field is in no form");
	fireEvent.submit(form);
}

/**
 * Enter in a field, which jsdom does not turn into a submission. This is the
 * browser's implicit submission: it clicks the form's submit button (a disabled
 * one does nothing); without one, only a form with a single field is submitted.
 */
function pressEnter(label: string) {
	const input = field(label);
	if (!fireEvent.keyDown(input, { key: "Enter" })) return;
	const { form } = input;
	if (!form) throw new Error("the field is in no form");
	const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
	if (button) fireEvent.click(button);
	else if (form.querySelectorAll("input").length === 1) fireEvent.submit(form);
}

/** The error a field shows, or null when the field is valid. */
function errorOf(label: string): string | null {
	const input = field(label);
	if (input.getAttribute("aria-invalid") !== "true") return null;
	const id = input.getAttribute("aria-describedby") ?? "";
	return document.getElementById(id)?.textContent ?? null;
}

const failed = "Something went wrong. Try again.";

describe("DesktopConnectView", () => {
	it("REQ-007 AC-28 shows the desktop Connect copy", () => {
		render(view());

		expect(
			screen.getByRole("heading", { level: 1, name: "Connect to your server" }),
		).toBeDefined();
		expect(
			screen.getByText(
				"Your tasks live on a machine you control. Enter its address, or paste the pairing link from its setup page.",
			),
		).toBeDefined();
		expect(field(addressLabel).getAttribute("type")).toBe("url");
		expect(field(tokenLabel).getAttribute("type")).toBe("password");
		expect(
			screen.getByRole("heading", { level: 2, name: "No server yet?" }),
		).toBeDefined();
		expect(
			screen.getAllByRole("listitem").map((item) => item.textContent),
		).toEqual([
			"1Deploy the serverDownload the compose file and start it on your machine, or deploy it from Coolify.",
			"2Open its setup pageThe server shows its address, a token and a pairing link.",
			"3Paste them hereThe phone app pairs by scanning the QR code on the same page.",
		]);
		expect(screen.getByText("docker compose up -d")).toBeDefined();
		expect(screen.queryByRole("link")).toBeNull();
		expect(screen.queryByText("Read the full deployment guide")).toBeNull();
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("REQ-007 AC-28 a server URL and token submit a manual input", () => {
		const onSubmit = vi.fn();
		render(view({ onSubmit }));

		enter(addressLabel, origin);
		enter(tokenLabel, OWNER);
		fireEvent.click(connectButton());
		submitForm();

		const input = { kind: "manual", serverUrl: origin, token: OWNER };
		expect(onSubmit.mock.calls).toEqual([[input], [input]]);
	});

	it("REQ-007 AC-28 a pasted pairing link hides the token field and submits a pairing input", () => {
		const onSubmit = vi.fn();
		render(view({ onSubmit }));

		enter(addressLabel, link);

		expect(screen.queryByLabelText(tokenLabel)).toBeNull();
		fireEvent.click(connectButton());
		expect(onSubmit.mock.calls).toEqual([[{ kind: "pairing", link }]]);
	});

	it("REQ-007 AC-28 Enter in the token field submits the manual input", () => {
		const onSubmit = vi.fn();
		render(view({ onSubmit }));
		enter(addressLabel, origin);
		enter(tokenLabel, OWNER);

		pressEnter(tokenLabel);

		expect(onSubmit.mock.calls).toEqual([
			[{ kind: "manual", serverUrl: origin, token: OWNER }],
		]);
	});

	it("REQ-007 AC-28 Enter in a pasted pairing link submits the pairing input", () => {
		const onSubmit = vi.fn();
		render(view({ onSubmit }));
		enter(addressLabel, link);

		pressEnter(addressLabel);

		expect(onSubmit.mock.calls).toEqual([[{ kind: "pairing", link }]]);
	});

	it("REQ-007 AC-28 Enter submits nothing while Connect is disabled", () => {
		const onSubmit = vi.fn();
		const { rerender } = render(view({ onSubmit }));
		enter(addressLabel, origin);
		pressEnter(addressLabel);
		enter(tokenLabel, OWNER);
		rerender(view({ onSubmit, pending: true }));
		pressEnter(tokenLabel);

		expect(onSubmit.mock.calls).toEqual([]);
	});

	it("REQ-007 AC-28 the token is cleared when the address becomes a pairing link", () => {
		render(view());
		enter(tokenLabel, OWNER);

		enter(addressLabel, link);
		enter(addressLabel, origin);

		expect(field(tokenLabel).value).toBe("");
		expect(connectButton().disabled).toBe(true);
	});

	it("REQ-007 AC-28 the token is cleared when the server origin changes", () => {
		render(view());
		enter(addressLabel, "https://a.example.com");
		enter(tokenLabel, OWNER);
		// The same server, and text that names none, keep the token.
		enter(addressLabel, "https://a.example.com/");
		enter(addressLabel, "https://");
		expect(field(tokenLabel).value).toBe(OWNER);

		enter(addressLabel, "https://b.example.com");

		expect(field(tokenLabel).value).toBe("");
		expect(connectButton().disabled).toBe(true);
	});

	it("REQ-007 AC-28 a token typed before any valid address is kept", () => {
		render(view());
		enter(tokenLabel, OWNER);

		enter(addressLabel, "https://t");
		enter(addressLabel, origin);

		expect(field(tokenLabel).value).toBe(OWNER);
	});

	it("REQ-007 AC-28 a token submitted to one server is cleared when the address changes to another", () => {
		const onSubmit = vi.fn();
		render(view({ onSubmit }));
		enter(tokenLabel, OWNER);
		enter(addressLabel, "https://a.example.com");
		fireEvent.click(connectButton());
		expect(onSubmit).toHaveBeenCalledTimes(1);

		enter(addressLabel, "https://b.example.com");

		expect(field(tokenLabel).value).toBe("");
		expect(connectButton().disabled).toBe(true);
	});

	it("REQ-007 AC-28 Connect is disabled while pending, with an empty address, or with an address and no token", () => {
		const onSubmit = vi.fn();
		const { rerender } = render(view({ onSubmit }));
		const expectBlocked = () => {
			expect(connectButton().disabled).toBe(true);
			submitForm();
		};

		expectBlocked();
		enter(tokenLabel, OWNER);
		enter(addressLabel, "   ");
		expectBlocked();
		enter(addressLabel, origin);
		enter(tokenLabel, "  ");
		expectBlocked();
		enter(tokenLabel, OWNER);
		expect(connectButton().disabled).toBe(false);
		rerender(view({ onSubmit, pending: true }));
		expectBlocked();

		expect(onSubmit.mock.calls).toEqual([]);
	});

	it.each<[ConnectError, "address" | "token", string]>([
		[
			"invalid-address",
			"address",
			"Enter a server address like https://tasks.example.com, or paste a pairing link.",
		],
		[
			"https-required",
			"address",
			"Use an https:// address. http:// is allowed for loopback addresses such as localhost.",
		],
		[
			"invalid-pairing-link",
			"address",
			"That pairing link is incomplete. Copy it again from the setup page.",
		],
		[
			"pairing-rejected",
			"address",
			"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.",
		],
		[
			"invalid-token",
			"token",
			"That is not an access token. It starts with waw_dev_.",
		],
		[
			"unauthorized",
			"token",
			"This token is not valid on this server. It may have been revoked.",
		],
		["unreachable", "address", "The server did not answer. Try again."],
		["invalid-response", "address", failed],
		["storage", "address", failed],
		["csrf-forbidden", "address", failed],
	])("REQ-007 AC-28 each error shows its text: %s", (error, under, text) => {
		render(view({ error }));

		expect(errorOf(addressLabel)).toBe(under === "address" ? text : null);
		expect(errorOf(tokenLabel)).toBe(under === "token" ? text : null);

		// With the token field hidden, every error is under the address.
		enter(addressLabel, link);

		expect(errorOf(addressLabel)).toBe(text);
	});

	it.each<[string, ProbeReply, string, string]>([
		[
			"Server reachable · API v1",
			reachable,
			"success",
			"Server reachable · API v1",
		],
		[
			"Can't reach the server",
			{ ok: false, error: "unreachable" },
			"warning",
			"Can't reach the server",
		],
	])(
		"REQ-007 AC-28 the probe status shows %s",
		async (_name, reply, tone, text) => {
			render(view({ probe: async () => reply }));

			enter(addressLabel, origin);

			const status = await screen.findByRole("status");
			expect(status.textContent).toBe(text);
			expect(status.parentElement?.getAttribute("data-tone")).toBe(tone);
		},
	);

	it("REQ-007 AC-28 a refused probe shows Something went wrong", async () => {
		render(view({ probe: async () => ({ ok: false, error: "refused" }) }));

		enter(addressLabel, origin);

		const status = await screen.findByRole("status");
		expect(status.textContent).toBe(failed);
		expect(status.parentElement?.getAttribute("data-tone")).toBe("warning");
	});

	it("REQ-007 AC-28 shows no probe status while the probe is checking", async () => {
		const probe = vi.fn(neverAnswers);
		render(view({ probe }));

		enter(addressLabel, origin);
		await waitFor(() => expect(probe).toHaveBeenCalled());

		expect(screen.queryByRole("status")).toBeNull();
	});

	it("REQ-007 AC-28 the pairing token is sent only by Connect", async () => {
		vi.useFakeTimers();
		const probed: string[] = [];
		const onSubmit = vi.fn();
		render(
			view({
				onSubmit,
				probe: async (target) => {
					probed.push(target);
					return reachable;
				},
				probeDelayMs: 400,
			}),
		);
		const type = async (text: string) => {
			enter(addressLabel, text);
			await act(() => vi.advanceTimersByTimeAsync(400));
		};

		await type(`https://${PAIR}.example.com/pair#token=${PAIR}`);
		await type(link);

		expect(probed).toEqual([origin]);
		expect(onSubmit.mock.calls).toEqual([]);
		fireEvent.click(connectButton());
		expect(onSubmit.mock.calls).toEqual([[{ kind: "pairing", link }]]);
	});

	it.each<[string, string, string]>([
		["address", `${origin}/${"a".repeat(4096)}`, OWNER],
		["pairing link", `${link}${"a".repeat(4096)}`, ""],
		["token", origin, "a".repeat(4097)],
	])(
		"REQ-007 AC-28 an input over 4096 characters is not submitted: %s",
		(_name, address, token) => {
			const onSubmit = vi.fn();
			render(view({ onSubmit }));

			enter(tokenLabel, token);
			enter(addressLabel, address);

			expect(connectButton().disabled).toBe(true);
			submitForm();
			expect(onSubmit.mock.calls).toEqual([]);
		},
	);
});
