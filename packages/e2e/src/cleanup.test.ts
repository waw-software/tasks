import { afterEach, describe, expect, it, vi } from "vitest";
import { withCleanup } from "./cleanup.ts";

// A made-up value in the shape of a real credential.
const TOKEN = `waw_dev_${"A".repeat(43)}`;

/** What the code under test writes to stderr. */
function captureStderr(): string[] {
	const lines: string[] = [];
	vi.spyOn(console, "error").mockImplementation((...parts) => {
		lines.push(parts.join(" "));
	});
	return lines;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("withCleanup", () => {
	it("E8 returns the body's value after the steps ran in reverse order, each awaited", async () => {
		const ran: string[] = [];
		const value = await withCleanup(async (defer) => {
			defer(() => {
				ran.push("first");
			});
			defer(async () => {
				await new Promise((resolve) => setImmediate(resolve));
				ran.push("second");
			});
			defer(() => {
				ran.push("third");
			});
			ran.push("body");
			return 7;
		});
		expect(value).toBe(7);
		expect(ran).toEqual(["body", "third", "second", "first"]);
	});

	it("E8 still runs the first step when the second one rejects", async () => {
		const ran: string[] = [];
		const run = withCleanup(async (defer) => {
			defer(() => {
				ran.push("first");
			});
			defer(() => Promise.reject(new Error("second broke")));
		});
		await expect(run).rejects.toThrow(
			new Error("cleanup failed: second broke"),
		);
		expect(ran).toEqual(["first"]);
	});

	it("E8 rethrows the body's own error even when cleanups fail, and reports them on stderr", async () => {
		const stderr = captureStderr();
		const failure = new Error("body broke");
		const ran: string[] = [];
		const run = withCleanup(async (defer) => {
			defer(() => {
				ran.push("first");
			});
			defer(() => {
				throw new Error("sync step broke");
			});
			defer(() => Promise.reject(new Error("async step broke")));
			throw failure;
		});
		await expect(run).rejects.toBe(failure);
		expect(ran).toEqual(["first"]);
		expect(stderr).toEqual([
			"cleanup: async step broke",
			"cleanup: sync step broke",
		]);
	});

	it("E8 fails a passing body with every cleanup failure", async () => {
		const run = withCleanup(async (defer) => {
			defer(() => Promise.reject("not an Error"));
			defer(() => Promise.reject(new Error("later step broke")));
			return "ok";
		});
		await expect(run).rejects.toThrow(
			new Error("cleanup failed: later step broke; not an Error"),
		);
	});

	it("E9 redacts a credential in a cleanup message, thrown or written to stderr", async () => {
		const stderr = captureStderr();
		const leak = () => Promise.reject(new Error(`cannot revoke ${TOKEN}`));

		const passing = await withCleanup(async (defer) => {
			defer(leak);
		}).catch((error: Error) => error.message);
		await withCleanup(async (defer) => {
			defer(leak);
			throw new Error("body broke");
		}).catch(() => {});

		expect(passing).toBe("cleanup failed: cannot revoke <credential>");
		expect(stderr).toEqual(["cleanup: cannot revoke <credential>"]);
	});
});
