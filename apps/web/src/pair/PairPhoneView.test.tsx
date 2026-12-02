import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type {
	PairingBridge,
	PairingResult,
	PairingView,
} from "@waw/api-contract/connect";
import type { TodayClock } from "@waw/api-contract/today";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PairPhoneDialog } from "./PairPhoneDialog.tsx";
import { PairPhoneView } from "./PairPhoneView.tsx";
import { usePairing } from "./usePairing.ts";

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

const clipboardDescriptor = Object.getOwnPropertyDescriptor(
	navigator,
	"clipboard",
);

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	if (clipboardDescriptor) {
		Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
});

const V1: PairingView = {
	pairingLink: `https://tasks.example.com/pair#token=waw_pair_${"B".repeat(43)}`,
	linkHost: "tasks.example.com",
	expiresAt: "2026-12-02T13:00:00.000Z",
	qrDataUrl: "data:image/png;base64,AAAA",
};

const V2_LINK = `https://tasks.example.com/pair#token=waw_pair_${"C".repeat(43)}`;

const INTRO =
	"Open WAW Tasks on your phone and scan this code. It carries the server address and a one-time token.";

function stubWidth(width: number) {
	vi.stubGlobal("matchMedia", (query: string) => ({
		media: query,
		matches: width < Number(/\d+/.exec(query)?.[0]),
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
}

function setup() {
	let now = new Date("2026-12-02T12:00:00.000Z");
	const timers: { run(): void; cancelled: boolean }[] = [];
	const clock: TodayClock = {
		now: () => now,
		timeZone: () => "Europe/Kyiv",
		setTimer: (_ms, run) => {
			const timer = { run, cancelled: false };
			timers.push(timer);
			return () => {
				timer.cancelled = true;
			};
		},
	};
	const replies: ((result: PairingResult) => void)[] = [];
	const issue = vi.fn(
		() =>
			new Promise<PairingResult>((resolve) => {
				replies.push(resolve);
			}),
	);
	const bridge: PairingBridge = { issue };
	return {
		timers,
		replies,
		issue,
		clock,
		bridge,
		setNow(value: string) {
			now = new Date(value);
		},
	};
}

function dismiss(container: HTMLElement, how: string): void {
	if (how === "close") {
		fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
		return;
	}
	const dialog = container.querySelector("dialog");
	expect(dialog).not.toBeNull();
	if (dialog) fireEvent.keyDown(dialog, { key: "Escape" });
}

function Harness({
	bridge,
	clock,
}: {
	bridge: PairingBridge;
	clock: TodayClock;
}): React.JSX.Element {
	const p = usePairing(bridge, clock);
	return (
		<>
			<button
				type="button"
				onClick={() => {
					void p.issue();
				}}
			>
				Open
			</button>
			<PairPhoneDialog pairing={p} />
		</>
	);
}

async function openShown(rig: ReturnType<typeof setup>) {
	const view = render(<Harness bridge={rig.bridge} clock={rig.clock} />);
	fireEvent.click(screen.getByRole("button", { name: "Open" }));
	await act(async () => {
		rig.replies[0]?.({ ok: true, value: V1 });
	});
	return view;
}

describe("PairPhoneView", () => {
	it("REQ-007 AC-28 shows the QR, the label, the host, the link and the until time", () => {
		render(
			<PairPhoneView
				state="shown"
				view={V1}
				until="15:00"
				onCopy={vi.fn()}
				onNewCode={vi.fn()}
			/>,
		);
		const qr = screen.getByRole("img", {
			name: "QR code for the pairing link",
		});
		expect(qr.getAttribute("src")).toBe(V1.qrDataUrl);
		expect(qr.getAttribute("width")).toBe("120");
		expect(
			screen.getByRole("heading", { level: 2, name: "PAIR A PHONE" })
				.textContent,
		).toBe("PAIR A PHONE");
		expect(screen.getByText(INTRO)).toBeTruthy();
		expect(screen.getByText("For tasks.example.com")).toBeTruthy();
		expect(screen.getByText(V1.pairingLink)).toBeTruthy();
		expect(screen.getByText("Works once, until 15:00")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "New code" })).toBeTruthy();
	});

	it("REQ-007 Copy only on press", () => {
		const onCopy = vi.fn();
		render(
			<PairPhoneView
				state="shown"
				view={V1}
				until="15:00"
				onCopy={onCopy}
				onNewCode={vi.fn()}
			/>,
		);
		expect(onCopy).toHaveBeenCalledTimes(0);
		fireEvent.click(screen.getByRole("button", { name: "Copy" }));
		expect(onCopy).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 the expired state offers New code without the link or QR", () => {
		const onNewCode = vi.fn();
		const { container } = render(
			<PairPhoneView state="expired" onCopy={vi.fn()} onNewCode={onNewCode} />,
		);
		expect(screen.getByText("This code has expired.")).toBeTruthy();
		expect(screen.queryByRole("img")).toBeNull();
		expect(container.innerHTML).not.toContain("waw_pair_");
		const button = screen.getByRole("button", {
			name: "New code",
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
		fireEvent.click(button);
		expect(onNewCode).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 a 429 shows Too many open codes with New code", () => {
		render(
			<PairPhoneView
				state="error"
				error="Too many open codes. Try again later."
				onCopy={vi.fn()}
				onNewCode={vi.fn()}
			/>,
		);
		expect(screen.getByRole("alert").textContent).toBe(
			"Too many open codes. Try again later.",
		);
		const button = screen.getByRole("button", {
			name: "New code",
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
	});

	it("REQ-007 loading shows no link and New code is disabled", () => {
		const { container } = render(
			<PairPhoneView state="loading" onCopy={vi.fn()} onNewCode={vi.fn()} />,
		);
		expect(container.innerHTML).not.toContain("waw_pair_");
		expect(screen.queryByRole("img")).toBeNull();
		const button = screen.getByRole("button", {
			name: "New code",
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(true);
	});
});

describe("PairPhoneDialog", () => {
	it.each<[PairingResult, string]>([
		[
			{ ok: false, error: "invalid-response", limited: true },
			"Too many open codes. Try again later.",
		],
		[
			{ ok: false, error: "unreachable" },
			"The server did not answer. Try again.",
		],
		[
			{ ok: false, error: "https-required" },
			"Open this page over HTTPS to sign in.",
		],
		[
			{ ok: false, error: "csrf-forbidden" },
			"Sign-in was refused. Reload the page and try again.",
		],
		[
			{ ok: false, error: "unauthorized" },
			"This token is not valid on this server. It may have been revoked.",
		],
		[
			{ ok: false, error: "invalid-response" },
			"Something went wrong. Try again.",
		],
	])(
		"REQ-007 a failure shows its sentence in the dialog with New code (%j)",
		async (result, sentence) => {
			stubWidth(1440);
			const rig = setup();
			render(<Harness bridge={rig.bridge} clock={rig.clock} />);
			fireEvent.click(screen.getByRole("button", { name: "Open" }));
			await act(async () => {
				rig.replies[0]?.(result);
			});
			expect(screen.getByRole("alert").textContent).toBe(sentence);
			expect(
				screen.getByRole("heading", { level: 1, name: "Pair a phone" }),
			).toBeTruthy();
			expect(screen.queryByRole("img")).toBeNull();
			const button = screen.getByRole("button", {
				name: "New code",
			}) as HTMLButtonElement;
			expect(button.disabled).toBe(false);
		},
	);

	it("REQ-007 the dialog title is the level-1 heading Pair a phone", async () => {
		stubWidth(1440);
		const rig = setup();
		render(<Harness bridge={rig.bridge} clock={rig.clock} />);
		expect(
			screen.queryByRole("heading", { level: 1, name: "Pair a phone" }),
		).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Open" }));
		await act(async () => {
			rig.replies[0]?.({ ok: true, value: V1 });
		});
		expect(
			screen.getByRole("heading", { level: 1, name: "Pair a phone" }),
		).toBeTruthy();
	});

	it.each([
		["the close button", "close"],
		["Escape", "escape"],
	])("REQ-007 close drops the link (%s)", async (_name, how) => {
		stubWidth(1440);
		const rig = setup();
		const { container } = await openShown(rig);
		expect(document.body.innerHTML).toContain("waw_pair_");
		dismiss(container, how);
		expect(document.body.innerHTML).not.toContain("waw_pair_");
		expect(document.body.innerHTML).not.toContain(V1.qrDataUrl);
		expect(screen.queryByRole("heading", { name: "Pair a phone" })).toBeNull();
	});

	it.each([
		["the close button", "close"],
		["Escape", "escape"],
	])(
		"REQ-007 closing while the code loads keeps the dialog closed when the reply lands (%s)",
		async (_name, how) => {
			stubWidth(1440);
			const rig = setup();
			const { container } = render(
				<Harness bridge={rig.bridge} clock={rig.clock} />,
			);
			fireEvent.click(screen.getByRole("button", { name: "Open" }));
			expect(
				screen.getByRole("heading", { level: 1, name: "Pair a phone" }),
			).toBeTruthy();
			dismiss(container, how);
			await act(async () => {
				rig.replies[0]?.({ ok: true, value: V1 });
			});
			expect(
				screen.queryByRole("heading", { name: "Pair a phone" }),
			).toBeNull();
			expect(document.body.innerHTML).not.toContain("waw_pair_");
			expect(document.body.innerHTML).not.toContain(V1.qrDataUrl);
		},
	);

	it("REQ-007 the dialog never writes the link to storage, the URL or the console", async () => {
		stubWidth(1440);
		const setItem = vi.spyOn(Storage.prototype, "setItem");
		const pushState = vi.spyOn(window.history, "pushState");
		const replaceState = vi.spyOn(window.history, "replaceState");
		const consoleSpies = (
			["log", "info", "warn", "error", "debug"] as const
		).map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const rig = setup();
		const noLinkInUrl = () =>
			expect(window.location.href).not.toContain("waw_pair_");

		await openShown(rig);
		noLinkInUrl();
		fireEvent.click(screen.getByRole("button", { name: "Copy" }));
		noLinkInUrl();
		fireEvent.click(screen.getByRole("button", { name: "New code" }));
		await act(async () => {
			rig.replies[1]?.({
				ok: true,
				value: { ...V1, pairingLink: V2_LINK },
			});
		});
		noLinkInUrl();
		await act(async () => {
			rig.timers.at(-1)?.run();
		});
		noLinkInUrl();
		fireEvent.click(screen.getByRole("button", { name: "New code" }));
		await act(async () => {
			rig.replies[2]?.({ ok: true, value: V1 });
		});
		noLinkInUrl();
		fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
		noLinkInUrl();

		expect(setItem).not.toHaveBeenCalled();
		for (const spy of [pushState, replaceState]) {
			for (const call of spy.mock.calls) {
				expect(JSON.stringify(call)).not.toContain("waw_pair_");
			}
		}
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
		for (const spy of consoleSpies) {
			for (const call of spy.mock.calls) {
				for (const arg of call) {
					expect(String(arg)).not.toContain("waw_pair_");
					expect(JSON.stringify(arg) ?? "").not.toContain("waw_pair_");
				}
			}
		}
	});

	it("REQ-007 expiry swaps to the expired state", async () => {
		stubWidth(1440);
		const rig = setup();
		await openShown(rig);
		rig.setNow(V1.expiresAt);
		await act(async () => {
			rig.timers[0]?.run();
		});
		expect(screen.getByText("This code has expired.")).toBeTruthy();
		expect(document.body.innerHTML).not.toContain("waw_pair_");
		expect(document.body.innerHTML).not.toContain(V1.qrDataUrl);
		expect(
			screen.queryByRole("img", { name: "QR code for the pairing link" }),
		).toBeNull();
		const button = screen.getByRole("button", {
			name: "New code",
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
	});

	it("REQ-007 New code calls issue again", async () => {
		stubWidth(1440);
		const rig = setup();
		await openShown(rig);
		expect(rig.issue).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("button", { name: "New code" }));
		expect(rig.issue).toHaveBeenCalledTimes(2);
	});

	it("REQ-007 Copy writes the link to the clipboard on press only", async () => {
		stubWidth(1440);
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const rig = setup();
		await openShown(rig);
		expect(writeText).toHaveBeenCalledTimes(0);
		fireEvent.click(screen.getByRole("button", { name: "Copy" }));
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(writeText).toHaveBeenCalledWith(V1.pairingLink);
	});

	it.each([
		[699, "Close sheet"],
		[700, "Close dialog"],
	])(
		"REQ-007 under 700 px the dialog is a sheet (width %i)",
		async (width, label) => {
			stubWidth(width);
			const rig = setup();
			await openShown(rig);
			expect(screen.getByRole("button", { name: label })).toBeTruthy();
		},
	);
});
