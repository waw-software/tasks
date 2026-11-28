import { describe, expect, it, vi } from "vitest";
import { createRecordKeeper } from "../src/connection-records.js";
import type {
	CredentialStore,
	StoredConnection,
} from "../src/connection-types.js";

const RECORD: StoredConnection = {
	serverUrl: "https://tasks.example.com",
	token: "waw_dev_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL01_-9",
	limitedAck: null,
};

function fakeStore(overrides: Partial<CredentialStore> = {}): CredentialStore {
	return {
		read: async () => ({ kind: "none" }),
		write: async () => {},
		clear: async () => {},
		...overrides,
	};
}

/** A promise the test resolves itself. */
function gate() {
	let open = () => {};
	const opened = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { opened, open };
}

/** Lets every settled promise run its callbacks. */
async function flush(): Promise<void> {
	for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe("record keeper", () => {
	it("REQ-007 AC-28 an unreadable store reads as unavailable", async () => {
		const records = createRecordKeeper(
			fakeStore({
				read: async () => {
					throw new Error("EACCES: /home/user/connection.bin");
				},
			}),
		);

		await expect(records.read()).resolves.toEqual({ kind: "unavailable" });
	});

	it("REQ-007 AC-28 a failed removal is reported once and stays pending until a write succeeds", async () => {
		let failing = true;
		const onStoreProblem = vi.fn();
		const records = createRecordKeeper(
			fakeStore({
				clear: async () => {
					if (failing) throw new Error("clear refused");
				},
				write: async () => {
					if (failing) throw new Error("write refused");
				},
			}),
			onStoreProblem,
		);
		expect(records.removalPending).toBe(false);

		await expect(records.remove()).resolves.toBe(false);
		expect(onStoreProblem.mock.calls).toEqual([["clear-failed"]]);
		expect(records.removalPending).toBe(true);

		await expect(records.write(RECORD)).resolves.toBe(false);
		expect(records.removalPending).toBe(true);

		failing = false;
		await expect(records.write(RECORD)).resolves.toBe(true);
		expect(records.removalPending).toBe(false);
		expect(onStoreProblem).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 AC-28 removalsSettled waits for every removal in flight", async () => {
		const gates = [gate(), gate()];
		let call = 0;
		const records = createRecordKeeper(
			fakeStore({ clear: () => gates[call++]?.opened ?? Promise.resolve() }),
		);
		const removals = [records.remove(), records.remove()];
		let settled = false;
		const waited = records.removalsSettled().then(() => {
			settled = true;
		});

		await flush();
		expect(settled).toBe(false);
		gates[1]?.open();
		await flush();
		expect(settled).toBe(false);
		gates[0]?.open();
		await waited;

		expect(settled).toBe(true);
		await expect(Promise.all(removals)).resolves.toEqual([true, true]);
	});
});
