import { act, renderHook } from "@testing-library/react-native";
import { type Action, useFlowRunner } from "./useFlowRunner";

/** A call whose answer the test gives. */
function deferred() {
	let resolve: (value: string) => void = () => {};
	let reject: (reason: Error) => void = () => {};
	const promise = new Promise<string>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { call: jest.fn(() => promise), resolve, reject };
}

async function renderRunner() {
	const { result } = await renderHook(() => useFlowRunner());
	/** Starts a run and returns what it can be answered and observed with. */
	async function start(action: Action) {
		const run = { ...deferred(), apply: jest.fn(), late: jest.fn() };
		await act(async () => {
			result.current.run(action, run.call, run.apply, run.late);
		});
		return run;
	}
	return { result, start };
}

function settle(give: () => void) {
	return act(async () => {
		give();
	});
}

describe("useFlowRunner", () => {
	it("REQ-007 AC-28 the newest run applies its result and is pending until then", async () => {
		const { result, start } = await renderRunner();
		expect(result.current.pending).toBeNull();
		expect(result.current.blocked).toBe(false);

		const load = await start("load");
		expect(load.call).toHaveBeenCalledTimes(1);
		expect(result.current.pending).toBe("load");
		expect(load.apply).not.toHaveBeenCalled();

		await settle(() => load.resolve("loaded"));
		expect(load.apply.mock.calls).toEqual([["loaded"]]);
		expect(load.late).not.toHaveBeenCalled();
		expect(result.current.pending).toBeNull();
		expect(result.current.blocked).toBe(false);
	});

	it.each(["older first", "newer first"] as const)(
		"REQ-007 AC-28 an older run is dropped, settled %s",
		async (order) => {
			const { result, start } = await renderRunner();
			const older = await start("submit");
			const newer = await start("recheck");

			if (order === "older first") {
				await settle(() => older.resolve("old"));
				expect(result.current.pending).toBe("recheck");
				await settle(() => newer.resolve("new"));
			} else {
				await settle(() => newer.resolve("new"));
				await settle(() => older.resolve("old"));
			}

			expect(older.apply).not.toHaveBeenCalled();
			expect(older.late).not.toHaveBeenCalled();
			expect(newer.apply.mock.calls).toEqual([["new"]]);
			expect(result.current.pending).toBeNull();
		},
	);

	it("REQ-007 AC-28 an abandoned run calls late and not apply", async () => {
		const { result, start } = await renderRunner();
		const submit = await start("submit");
		await act(async () => result.current.abandon());
		expect(result.current.pending).toBeNull();
		expect(submit.late).not.toHaveBeenCalled();

		await settle(() => submit.resolve("connected"));
		expect(submit.late.mock.calls).toEqual([["connected"]]);
		expect(submit.apply).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 blocked until the abandoned run settles", async () => {
		const { result, start } = await renderRunner();
		const submit = await start("submit");
		expect(result.current.blocked).toBe(false);
		await act(async () => result.current.abandon());
		expect(result.current.blocked).toBe(true);
		// A second abandon changes nothing.
		await act(async () => result.current.abandon());
		expect(result.current.blocked).toBe(true);

		await settle(() => submit.resolve("connected"));
		expect(result.current.blocked).toBe(false);
		expect(submit.late).toHaveBeenCalledTimes(1);

		const next = await start("submit");
		await settle(() => next.resolve("again"));
		expect(next.apply.mock.calls).toEqual([["again"]]);
		expect(next.late).not.toHaveBeenCalled();
	});

	it.each(["load", "submit", "recheck", "continue", "signOut"] as const)(
		"REQ-007 AC-28 a run started while blocked is refused: %s",
		async (action) => {
			const { result, start } = await renderRunner();
			const submit = await start("submit");
			await act(async () => result.current.abandon());

			const refused = await start(action);
			expect(refused.call).not.toHaveBeenCalled();
			expect(result.current.pending).toBeNull();
			expect(result.current.blocked).toBe(true);

			await settle(() => submit.resolve("connected"));
			expect(refused.apply).not.toHaveBeenCalled();
			expect(refused.late).not.toHaveBeenCalled();
			expect(submit.late).toHaveBeenCalledTimes(1);
		},
	);

	it("REQ-007 AC-28 a run in the same tick as abandon is refused", async () => {
		const { result, start } = await renderRunner();
		await start("submit");
		const call = jest.fn(async () => "refused");

		await act(async () => {
			result.current.abandon();
			result.current.run("submit", call, jest.fn());
		});

		expect(call).not.toHaveBeenCalled();
	});

	it("REQ-007 AC-28 the late handler can start the next run", async () => {
		const { result, start } = await renderRunner();
		const submit = await start("submit");
		await act(async () => result.current.abandon());
		const signOut = deferred();
		const apply = jest.fn();
		submit.late.mockImplementation(() => {
			result.current.run("signOut", signOut.call, apply);
		});

		await settle(() => submit.resolve("connected"));
		expect(signOut.call).toHaveBeenCalledTimes(1);
		expect(result.current.pending).toBe("signOut");

		await settle(() => signOut.resolve("signed out"));
		expect(apply.mock.calls).toEqual([["signed out"]]);
		expect(result.current.pending).toBeNull();
	});

	it("REQ-007 AC-28 an abandoned run without a late handler unblocks", async () => {
		const { result } = await renderRunner();
		const submit = deferred();
		const apply = jest.fn();
		await act(async () => {
			result.current.run("submit", submit.call, apply);
		});
		await act(async () => result.current.abandon());

		await settle(() => submit.resolve("connected"));
		expect(apply).not.toHaveBeenCalled();
		expect(result.current.blocked).toBe(false);
	});

	it.each(["load", "recheck", "continue", "signOut"] as const)(
		"REQ-007 AC-28 abandon detaches only a submit: %s still applies",
		async (action) => {
			const { result, start } = await renderRunner();
			const run = await start(action);
			await act(async () => result.current.abandon());
			expect(result.current.pending).toBe(action);
			expect(result.current.blocked).toBe(false);

			await settle(() => run.resolve("done"));
			expect(run.apply.mock.calls).toEqual([["done"]]);
			expect(run.late).not.toHaveBeenCalled();
		},
	);

	it("REQ-007 AC-28 abandon after a settled submit does not block", async () => {
		const { result, start } = await renderRunner();
		const submit = await start("submit");
		await settle(() => submit.resolve("connected"));

		await act(async () => result.current.abandon());
		expect(result.current.blocked).toBe(false);
	});

	it.each(["kept", "abandoned"] as const)(
		"REQ-007 AC-28 a call that rejects leaves nothing pending or blocked: %s",
		async (fate) => {
			const { result, start } = await renderRunner();
			const submit = await start("submit");
			if (fate === "abandoned") {
				await act(async () => result.current.abandon());
			}

			await settle(() => submit.reject(new Error("synthetic")));
			expect(submit.apply).not.toHaveBeenCalled();
			expect(submit.late).not.toHaveBeenCalled();
			expect(result.current.pending).toBeNull();
			expect(result.current.blocked).toBe(false);
		},
	);

	it("isBusy is true from run() in the same tick until the run settles, and while an abandoned submit blocks", async () => {
		const { result, start } = await renderRunner();
		const { isBusy } = result.current;
		expect(isBusy()).toBe(false);

		const load = deferred();
		const sameTick: boolean[] = [];
		await act(async () => {
			result.current.run("load", load.call, jest.fn());
			sameTick.push(isBusy());
		});
		expect(sameTick).toEqual([true]);
		expect(isBusy()).toBe(true);
		await settle(() => load.resolve("loaded"));
		expect(isBusy()).toBe(false);

		const submit = await start("submit");
		await act(async () => result.current.abandon());
		expect(isBusy()).toBe(true);
		await settle(() => submit.resolve("connected"));
		expect(isBusy()).toBe(false);
		expect(result.current.isBusy).toBe(isBusy);
	});

	it("REQ-007 AC-28 run and abandon keep their identity across renders", async () => {
		const { result, start } = await renderRunner();
		const first = result.current;
		const { run, abandon } = first;
		await start("submit");
		// A new render happened: the comparison below is not with itself.
		expect(result.current).not.toBe(first);
		await act(async () => result.current.abandon());

		expect(result.current.run).toBe(run);
		expect(result.current.abandon).toBe(abandon);
	});
});
