// A sandboxed preload can require only `electron`, so the contract is a type-only import.
import type {
	DesktopBridge,
	PairingBridge,
	QuickAddTasks,
} from "@waw/api-contract/connect";
import {
	CONNECT_CHANNELS,
	PAIRING_CHANNELS,
	QUICK_ADD_CHANNELS,
	TASKS_CHANNELS,
} from "./channels";

export type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/** Listens on a channel; the returned function stops it. */
export type Listen = (
	channel: string,
	handler: (...args: unknown[]) => void,
) => () => void;

/** The desktop bridge with the quick-add task calls and the quick-add request. */
export type DesktopQuickAddBridge = DesktopBridge & {
	tasks: QuickAddTasks;
	pairing: PairingBridge;
	onQuickAddRequest(listener: () => void): () => void;
};

/** Each call forwards to the main process on its own channel; no other channel is reachable. */
export function createBridge(
	invoke: Invoke,
	listen: Listen,
): DesktopQuickAddBridge {
	let current: (() => void) | null = null;

	// The main process owns the answers, so their types are the contract's.
	function forward<T>(channel: string, ...args: unknown[]): Promise<T> {
		return invoke(channel, ...args) as Promise<T>;
	}

	return Object.freeze({
		connect: Object.freeze<DesktopBridge["connect"]>({
			load: () => forward(CONNECT_CHANNELS.load),
			submit: (input) => forward(CONNECT_CHANNELS.submit, input),
			recheck: () => forward(CONNECT_CHANNELS.recheck),
			acknowledgeLimited: () => forward(CONNECT_CHANNELS.acknowledgeLimited),
			signOut: () => forward(CONNECT_CHANNELS.signOut),
			probe: (text) => forward(CONNECT_CHANNELS.probe, text),
		}),
		tasks: Object.freeze<QuickAddTasks>({
			today: (query) => forward(TASKS_CHANNELS.today, query),
			setCompleted: (id, completed) =>
				forward(TASKS_CHANNELS.setCompleted, id, completed),
			parse: (body) => forward(TASKS_CHANNELS.parse, body),
			cancelParse: () => forward(TASKS_CHANNELS.cancelParse),
			create: (input) => forward(TASKS_CHANNELS.create, input),
		}),
		pairing: Object.freeze<PairingBridge>({
			issue: () => forward(PAIRING_CHANNELS.issue),
		}),
		onQuickAddRequest: (listener) => {
			current?.();
			const stop = listen(QUICK_ADD_CHANNELS.open, () => listener());
			let stopped = false;
			const unsubscribe = () => {
				if (stopped) return;
				stopped = true;
				stop();
				if (current === unsubscribe) current = null;
			};
			current = unsubscribe;
			// A refused ready only means no open request arrives.
			invoke(QUICK_ADD_CHANNELS.ready).catch(() => {});
			return unsubscribe;
		},
	});
}
