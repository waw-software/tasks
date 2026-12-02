// Stub for the tests slice of M6 P19; the implementation replaces it.
import type {
	ConnectError,
	PairingBridge,
	PairingView,
} from "@waw/api-contract/connect";
import type { TodayClock } from "@waw/api-contract/today";
import { FAILED_TEXT, UNREACHABLE_TEXT } from "../quick-add/useQuickAdd.ts";

export type PairingState = "idle" | "loading" | "shown" | "expired" | "error";

export type Pairing = {
	state: PairingState;
	view?: PairingView;
	until?: string;
	error?: string;
	issue(): Promise<void>;
	clear(): void;
};

export const PAIRING_INTRO =
	"Open WAW Tasks on your phone and scan this code. It carries the server address and a one-time token.";
export const EXPIRED_TEXT = "This code has expired.";
export const LIMITED_TEXT = "Too many open codes. Try again later.";

export const PAIRING_ERROR_TEXT: Partial<Record<ConnectError, string>> = {
	unreachable: UNREACHABLE_TEXT,
	"https-required": "Open this page over HTTPS to sign in.",
	"csrf-forbidden": "Sign-in was refused. Reload the page and try again.",
	unauthorized:
		"This token is not valid on this server. It may have been revoked.",
	"invalid-response": FAILED_TEXT,
};

export const pairingClock: TodayClock = {
	now: () => new Date(),
	timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
	setTimer: (ms, run) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

export function untilTime(_expiresAt: string, _timeZone: string): string {
	return "";
}

export function usePairing(
	_bridge: PairingBridge,
	_clock: TodayClock,
): Pairing {
	return { state: "idle", issue: async () => {}, clear: () => {} };
}
