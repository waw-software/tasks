import type {
	ConnectError,
	PairingBridge,
	PairingView,
} from "@waw/api-contract/connect";
import type { TodayClock } from "@waw/api-contract/today";
import { useCallback, useEffect, useRef, useState } from "react";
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

export function untilTime(expiresAt: string, timeZone: string): string {
	return new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone,
	}).format(new Date(expiresAt));
}

type Snapshot = {
	state: PairingState;
	view?: PairingView;
	until?: string;
	error?: string;
};

export function usePairing(bridge: PairingBridge, clock: TodayClock): Pairing {
	const [snapshot, setSnapshot] = useState<Snapshot>({ state: "idle" });
	const seqRef = useRef(0);
	const cancelRef = useRef<(() => void) | null>(null);
	const mountedRef = useRef(false);
	const bridgeRef = useRef(bridge);
	const clockRef = useRef(clock);
	bridgeRef.current = bridge;
	clockRef.current = clock;

	const cancelTimer = useCallback(() => {
		cancelRef.current?.();
		cancelRef.current = null;
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			seqRef.current += 1;
			cancelTimer();
		};
	}, [cancelTimer]);

	const issue = useCallback(async () => {
		const seq = ++seqRef.current;
		cancelTimer();
		setSnapshot({ state: "loading" });
		const result = await bridgeRef.current.issue();
		if (!mountedRef.current || seq !== seqRef.current) return;
		if (result.ok) {
			const ms =
				Date.parse(result.value.expiresAt) - clockRef.current.now().getTime();
			if (!(ms > 0)) {
				setSnapshot({ state: "expired" });
				return;
			}
			setSnapshot({
				state: "shown",
				view: result.value,
				until: untilTime(result.value.expiresAt, clockRef.current.timeZone()),
			});
			cancelRef.current = clockRef.current.setTimer(ms, () => {
				if (seq === seqRef.current) {
					cancelRef.current = null;
					setSnapshot({ state: "expired" });
				}
			});
			return;
		}
		setSnapshot({
			state: "error",
			error: result.limited
				? LIMITED_TEXT
				: (PAIRING_ERROR_TEXT[result.error] ?? FAILED_TEXT),
		});
	}, [cancelTimer]);

	const clear = useCallback(() => {
		seqRef.current += 1;
		cancelTimer();
		setSnapshot({ state: "idle" });
	}, [cancelTimer]);

	return { ...snapshot, issue, clear };
}
