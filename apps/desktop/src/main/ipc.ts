import type { ConnectInput, DesktopBridge } from "@waw/api-contract/connect";
import { CONNECT_CHANNELS, type ConnectMethod } from "../preload/channels";
import { isAppUrl } from "./web-target";

export type FrameLike = { readonly url: string };

export type IpcEventLike = { readonly senderFrame: FrameLike | null };

export type IpcMainLike = {
	handle(
		channel: string,
		listener: (event: IpcEventLike, ...args: unknown[]) => Promise<unknown>,
	): void;
};

/** The longest string a renderer may send. */
export const MAX_INPUT_LENGTH = 4096;

/** Only the window's main frame, while it shows the web client, may use the bridge. */
export function isTrustedSender(
	event: IpcEventLike,
	app: { mainFrame(): FrameLike | null; appUrl: string },
): boolean {
	const { senderFrame } = event;
	return (
		senderFrame !== null &&
		senderFrame === app.mainFrame() &&
		isAppUrl(senderFrame.url, app.appUrl)
	);
}

function isInput(value: unknown): value is string {
	return typeof value === "string" && value.length <= MAX_INPUT_LENGTH;
}

/** A copy of the known fields of a well-formed input, or null. */
export function parseConnectInput(value: unknown): ConnectInput | null {
	if (typeof value !== "object" || value === null) return null;
	const { kind, serverUrl, token, link } = value as Record<string, unknown>;
	if (kind === "manual" && isInput(serverUrl) && isInput(token)) {
		return { kind, serverUrl, token };
	}
	if (kind === "pairing" && isInput(link)) return { kind, link };
	return null;
}

function refused(): Error {
	return new Error("refused");
}

/** One handler per connect call; the connection sees only trusted, well-formed calls. */
export function registerConnectHandlers(
	ipc: IpcMainLike,
	connection: DesktopBridge["connect"],
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	function register(
		method: ConnectMethod,
		call: (args: unknown[]) => Promise<unknown>,
	): void {
		ipc.handle(CONNECT_CHANNELS[method], async (event, ...args) => {
			if (!isTrusted(event)) throw refused();
			return call(args);
		});
	}

	register("load", () => connection.load());
	register("submit", ([value]) => {
		const input = parseConnectInput(value);
		if (input === null) throw refused();
		return connection.submit(input);
	});
	register("recheck", () => connection.recheck());
	register("acknowledgeLimited", () => connection.acknowledgeLimited());
	register("signOut", () => connection.signOut());
	register("probe", ([text]) => {
		if (!isInput(text)) throw refused();
		return connection.probe(text);
	});
}
