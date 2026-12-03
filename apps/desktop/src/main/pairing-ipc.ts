import type { PairingBridge } from "@waw/api-contract/connect";
import { PAIRING_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";

// The same message for every refusal: it names no sender and no argument.
function refused(): Error {
	return new Error("refused");
}

/** Registers the pairing channel: a trusted sender and no argument, else a refusal. */
export function registerPairingHandlers(
	ipc: IpcMainLike,
	pairing: PairingBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(PAIRING_CHANNELS.issue, async (event, ...args) => {
		if (!isTrusted(event) || args.length !== 0) throw refused();
		return pairing.issue();
	});
}
