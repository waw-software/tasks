// A sandboxed preload can require only `electron`, so the contract is a type-only import.
import type { DesktopBridge, QuickAddTasks } from "@waw/api-contract/connect";
import { CONNECT_CHANNELS, TASKS_CHANNELS } from "./channels";

export type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/** The desktop bridge with the quick-add task calls. */
export type DesktopQuickAddBridge = DesktopBridge & { tasks: QuickAddTasks };

/** Each call forwards to the main process on its own channel; no other channel is reachable. */
export function createBridge(invoke: Invoke): DesktopQuickAddBridge {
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
	});
}
