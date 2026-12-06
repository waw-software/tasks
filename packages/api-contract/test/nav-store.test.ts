import { describe, expect, it, vi } from "vitest";
import type { ConnectError, ConnectResult } from "../src/connect.js";
import type { FilterSummaryView } from "../src/filters-client.js";
import {
	createNavStore,
	createSectionLoader,
	type NavPort,
	type NavSnapshot,
	type SectionsPort,
} from "../src/nav-store.js";
import type {
	ProjectListView,
	ProjectView,
	SectionPageView,
	SectionView,
} from "../src/projects-client.js";
import type { LabelCountView } from "../src/task-detail-client.js";

const HOST = "tasks.example.com";

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function project(id: string, extra: Partial<ProjectView> = {}): ProjectView {
	return {
		id,
		name: id.charAt(0).toUpperCase() + id.slice(1),
		color: "red",
		parentId: null,
		pinned: false,
		archivedAt: null,
		createdAt: "2026-11-01T09:00:00.000Z",
		openTasks: 0,
		...extra,
	};
}

const LIST: ProjectListView = {
	projects: [
		project("home", { color: "red" }),
		project("work", { color: "green", pinned: true }),
		project("old", { archivedAt: "2026-11-20T09:00:00.000Z" }),
		project("oldsub", {
			parentId: "old",
			archivedAt: "2026-11-20T09:00:00.000Z",
		}),
		project("utilities", { color: "blue", parentId: "home" }),
		project("stray", { parentId: "old", archivedAt: null }),
	],
	counts: { inbox: 3, today: 2 },
};

const LIST2: ProjectListView = {
	projects: [project("home", { color: "red", openTasks: 9 })],
	counts: { inbox: 0, today: 1 },
};

const LABELS: LabelCountView[] = [
	{ id: "l-money", name: "money", color: "green", openTasks: 2, tasks: 6 },
];

const LABELS2: LabelCountView[] = [
	{ id: "l-home", name: "home", color: "blue", openTasks: 1, tasks: 1 },
];

type ListResult = ConnectResult<ProjectListView>;
type LabelsResult = ConnectResult<LabelCountView[]>;

function fakeNav() {
	const listCalls: string[] = [];
	let labelCalls = 0;
	const lists: ReturnType<typeof deferred<ListResult>>[] = [];
	const labels: ReturnType<typeof deferred<LabelsResult>>[] = [];
	const port: NavPort = {
		list(date) {
			listCalls.push(date);
			const call = deferred<ListResult>();
			lists.push(call);
			return call.promise;
		},
		labels() {
			labelCalls += 1;
			const call = deferred<LabelsResult>();
			labels.push(call);
			return call.promise;
		},
	};
	function list(index: number) {
		const call = lists[index];
		if (call === undefined) throw new Error(`no list call ${index}`);
		return call;
	}
	function label(index: number) {
		const call = labels[index];
		if (call === undefined) throw new Error(`no labels call ${index}`);
		return call;
	}
	return {
		port,
		listCalls,
		labelCalls: () => labelCalls,
		list,
		label,
	};
}

function setup(onUnauthorized?: () => void) {
	const nav = fakeNav();
	let date = "2026-12-05";
	const store = createNavStore(nav.port, {
		host: HOST,
		today: () => date,
		...(onUnauthorized === undefined ? {} : { onUnauthorized }),
	});
	const listener = vi.fn();
	store.subscribe(listener);
	return {
		nav,
		store,
		listener,
		setDate(value: string) {
			date = value;
		},
	};
}

type Setup = ReturnType<typeof setup>;

/** Runs one refresh to the end; the run is number `run` of the fake port. */
async function settle(
	s: Setup,
	run: number,
	list: ListResult,
	labels: LabelsResult,
): Promise<void> {
	const done = s.store.refresh();
	s.nav.list(run).resolve(list);
	s.nav.label(run).resolve(labels);
	await done;
}

describe("the navigation store", () => {
	it("REQ-004 AC-20 refresh loads projects and labels; status connected", async () => {
		const s = setup();
		expect(s.store.snapshot()).toStrictEqual({
			status: { host: HOST, state: "unknown" },
			projects: null,
			labels: [],
			filters: null,
		});
		const done = s.store.refresh();
		expect(s.nav.listCalls).toStrictEqual(["2026-12-05"]);
		expect(s.nav.labelCalls()).toBe(1);
		s.nav.list(0).resolve({ ok: true, value: LIST });
		s.nav.label(0).resolve({ ok: true, value: LABELS });
		await done;
		expect(s.store.snapshot()).toStrictEqual({
			status: { host: HOST, state: "connected" },
			projects: LIST,
			labels: LABELS,
			filters: null,
		});
		expect(s.listener).toHaveBeenCalledTimes(1);
		expect(s.store.snapshot()).toBe(s.store.snapshot());

		s.setDate("2026-12-06");
		const second = s.store.refresh();
		s.nav.list(1).resolve({ ok: true, value: LIST });
		s.nav.label(1).resolve({ ok: true, value: LABELS });
		await second;
		expect(s.nav.listCalls[1]).toBe("2026-12-06");
	});

	it("REQ-004 AC-20 a refresh after unsubscribing does not call the listener", async () => {
		const nav = fakeNav();
		const store = createNavStore(nav.port, {
			host: HOST,
			today: () => "2026-12-05",
		});
		const listener = vi.fn();
		const unsubscribe = store.subscribe(listener);
		unsubscribe();
		const done = store.refresh();
		nav.list(0).resolve({ ok: true, value: LIST });
		nav.label(0).resolve({ ok: true, value: LABELS });
		await done;
		expect(store.snapshot().projects).toStrictEqual(LIST);
		expect(listener).not.toHaveBeenCalled();
	});

	describe("an unreachable refresh sets not-reachable and the next success connected", () => {
		const failures: [
			string,
			(d: ReturnType<typeof deferred<ListResult>>) => void,
		][] = [
			["unreachable", (d) => d.resolve({ ok: false, error: "unreachable" })],
			[
				"invalid-response",
				(d) => d.resolve({ ok: false, error: "invalid-response" }),
			],
			["a rejected promise", (d) => d.reject(new Error("network down"))],
		];
		it.each(failures)("list fails with %s", async (_name, fail) => {
			const s = setup();
			await settle(
				s,
				0,
				{ ok: true, value: LIST },
				{ ok: true, value: LABELS },
			);
			const done = s.store.refresh();
			fail(s.nav.list(1));
			s.nav.label(1).resolve({ ok: true, value: LABELS2 });
			await done;
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "not-reachable" },
				projects: LIST,
				labels: LABELS2,
				filters: null,
			});
			await settle(
				s,
				2,
				{ ok: true, value: LIST2 },
				{ ok: true, value: LABELS2 },
			);
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "connected" },
				projects: LIST2,
				labels: LABELS2,
				filters: null,
			});
		});

		it("a failing labels call alone sets not-reachable and the projects update", async () => {
			const s = setup();
			await settle(
				s,
				0,
				{ ok: true, value: LIST },
				{ ok: true, value: LABELS },
			);
			await settle(
				s,
				1,
				{ ok: true, value: LIST2 },
				{ ok: false, error: "unreachable" },
			);
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "not-reachable" },
				projects: LIST2,
				labels: LABELS,
				filters: null,
			});
		});

		it("a not-found list reply is a server reply: connected, projects unchanged", async () => {
			const s = setup();
			await settle(
				s,
				0,
				{ ok: true, value: LIST },
				{ ok: true, value: LABELS },
			);
			await settle(
				s,
				1,
				{ ok: false, error: "not-found" },
				{ ok: true, value: LABELS },
			);
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "connected" },
				projects: LIST,
				labels: LABELS,
				filters: null,
			});
		});
	});

	it("refresh calls coalesce: one in flight, one queued", async () => {
		const s = setup();
		const p1 = s.store.refresh();
		const p2 = s.store.refresh();
		const p3 = s.store.refresh();
		expect(s.nav.listCalls.length).toBe(1);
		let second = false;
		let third = false;
		void p2.then(() => {
			second = true;
		});
		void p3.then(() => {
			third = true;
		});
		s.nav.list(0).resolve({ ok: true, value: LIST });
		s.nav.label(0).resolve({ ok: true, value: LABELS });
		await p1;
		await vi.waitFor(() => {
			expect(s.nav.listCalls.length).toBe(2);
		});
		await drain();
		expect(second).toBe(false);
		expect(third).toBe(false);
		s.nav.list(1).resolve({ ok: true, value: LIST2 });
		s.nav.label(1).resolve({ ok: true, value: LABELS2 });
		await p2;
		await p3;
		expect(second).toBe(true);
		expect(third).toBe(true);
		await drain();
		expect(s.nav.listCalls.length).toBe(2);
		const p4 = s.store.refresh();
		expect(s.nav.listCalls.length).toBe(3);
		s.nav.list(2).resolve({ ok: true, value: LIST2 });
		s.nav.label(2).resolve({ ok: true, value: LABELS2 });
		await p4;
	});

	it("unauthorized keeps the status and reports it", async () => {
		const onUnauthorized = vi.fn();
		const s = setup(onUnauthorized);
		await settle(s, 0, { ok: true, value: LIST }, { ok: true, value: LABELS });
		const s0 = s.store.snapshot();
		expect(s0.status.state).toBe("connected");
		expect(s.listener).toHaveBeenCalledTimes(1);

		await settle(
			s,
			1,
			{ ok: false, error: "unauthorized" },
			{ ok: true, value: LABELS },
		);
		expect(s.store.snapshot()).toBe(s0);
		expect(s.store.snapshot().status.state).toBe("connected");
		expect(s.listener).toHaveBeenCalledTimes(1);
		expect(onUnauthorized).toHaveBeenCalledTimes(1);

		s.store.reportFailure("unauthorized");
		expect(s.store.snapshot()).toBe(s0);
		expect(s.listener).toHaveBeenCalledTimes(1);
		expect(onUnauthorized).toHaveBeenCalledTimes(2);

		const bare = setup();
		const initial = bare.store.snapshot();
		bare.store.reportFailure("unauthorized");
		expect(bare.store.snapshot()).toBe(initial);
		expect(bare.listener).not.toHaveBeenCalled();
	});

	describe("reportFailure maps errors to the status", () => {
		const reached: ConnectError[] = [
			"not-found",
			"conflict",
			"name-taken",
			"limit-reached",
			"csrf-forbidden",
		];
		it("unreachable and invalid-response set not-reachable", () => {
			for (const error of ["unreachable", "invalid-response"] as const) {
				const s = setup();
				expect(s.store.snapshot().status.state).toBe("unknown");
				s.store.reportFailure(error);
				expect(s.store.snapshot().status).toStrictEqual({
					host: HOST,
					state: "not-reachable",
				});
				expect(s.listener).toHaveBeenCalledTimes(1);
			}
		});
		it.each(reached)("%s sets connected", (error) => {
			const s = setup();
			s.store.reportFailure(error);
			expect(s.store.snapshot().status).toStrictEqual({
				host: HOST,
				state: "connected",
			});
			expect(s.listener).toHaveBeenCalledTimes(1);
		});
		it.each(["invalid-input", "storage"] as const)(
			"%s leaves the status unknown",
			(error) => {
				const s = setup();
				const before: NavSnapshot = s.store.snapshot();
				s.store.reportFailure(error);
				expect(s.store.snapshot()).toBe(before);
				expect(s.store.snapshot().status.state).toBe("unknown");
				expect(s.listener).not.toHaveBeenCalled();
			},
		);
		it("the same state twice makes no new snapshot and no notification", () => {
			const s = setup();
			s.store.reportFailure("unreachable");
			const after = s.store.snapshot();
			s.store.reportFailure("unreachable");
			expect(s.store.snapshot()).toBe(after);
			expect(s.listener).toHaveBeenCalledTimes(1);
		});
	});

	describe("the filters of the navigation snapshot", () => {
		const FILTER: FilterSummaryView = {
			id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
			name: "Rent",
			conditions: { text: "rent" },
			unknownKeys: [],
			createdAt: "2026-12-01T09:00:00.000Z",
			project: null,
			label: null,
			count: 2,
		};
		type FiltersResult = ConnectResult<FilterSummaryView[]>;

		function withFilters(onUnauthorized?: () => void) {
			const nav = fakeNav();
			const calls: string[] = [];
			const replies: ReturnType<typeof deferred<FiltersResult>>[] = [];
			const port: NavPort = {
				...nav.port,
				filters(date) {
					calls.push(date);
					const call = deferred<FiltersResult>();
					replies.push(call);
					return call.promise;
				},
			};
			const store = createNavStore(port, {
				host: HOST,
				today: () => "2026-12-05",
				...(onUnauthorized === undefined ? {} : { onUnauthorized }),
			});
			async function run(
				index: number,
				filters: FiltersResult,
				list: ListResult = { ok: true, value: LIST },
			): Promise<void> {
				const done = store.refresh();
				nav.list(index).resolve(list);
				nav.label(index).resolve({ ok: true, value: LABELS });
				const reply = replies[index];
				if (reply === undefined) throw new Error(`no filters call ${index}`);
				reply.resolve(filters);
				await done;
			}
			return { store, calls, run };
		}

		it("REQ-004 AC-20 with a filters port the snapshot carries filters with counts", async () => {
			const s = withFilters();
			await s.run(0, { ok: true, value: [FILTER] });
			expect(s.calls).toStrictEqual(["2026-12-05"]);
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "connected" },
				projects: LIST,
				labels: LABELS,
				filters: [FILTER],
			});
		});

		it("without it filters is null", async () => {
			const s = setup();
			expect(s.store.snapshot().filters).toBeNull();
			await settle(
				s,
				0,
				{ ok: true, value: LIST },
				{ ok: true, value: LABELS },
			);
			expect(s.store.snapshot().filters).toBeNull();
		});

		it("a failed filters read keeps the last list", async () => {
			const s = withFilters();
			await s.run(0, { ok: true, value: [FILTER] });
			await s.run(1, { ok: false, error: "unreachable" });
			expect(s.store.snapshot()).toStrictEqual({
				status: { host: HOST, state: "not-reachable" },
				projects: LIST,
				labels: LABELS,
				filters: [FILTER],
			});
		});

		it("an unauthorized filters read calls onUnauthorized", async () => {
			const onUnauthorized = vi.fn();
			const s = withFilters(onUnauthorized);
			const before = s.store.snapshot();
			await s.run(0, { ok: false, error: "unauthorized" });
			expect(onUnauthorized).toHaveBeenCalledTimes(1);
			expect(s.store.snapshot()).toBe(before);
			expect(s.store.snapshot().filters).toBeNull();
		});
	});

	it("choices() lists live, non-archived projects", async () => {
		const s = setup();
		expect(s.store.choices()).toStrictEqual([]);
		await settle(s, 0, { ok: true, value: LIST }, { ok: true, value: LABELS });
		expect(s.store.choices()).toStrictEqual([
			{ id: "home", name: "Home", color: "red" },
			{ id: "work", name: "Work", color: "green" },
			{ id: "utilities", name: "Utilities", color: "blue" },
		]);
	});
});

function page(ids: string[], projectId: string): SectionView[] {
	return ids.map((id) => ({
		id,
		projectId,
		name: `Section ${id}`,
		createdAt: "2026-11-01T09:00:00.000Z",
	}));
}

/** The ids `s-<from>` to `s-<to>`, four digits, both included. */
function sectionsRange(from: number, to: number): string[] {
	const ids: string[] = [];
	for (let n = from; n <= to; n += 1) {
		ids.push(`s-${String(n).padStart(4, "0")}`);
	}
	return ids;
}

type PageResult = ConnectResult<SectionPageView>;

function fakeSections() {
	const afters: (string | null)[] = [];
	const calls: ReturnType<typeof deferred<PageResult>>[] = [];
	const port: SectionsPort = {
		sections(after) {
			afters.push(after);
			const call = deferred<PageResult>();
			calls.push(call);
			return call.promise;
		},
	};
	function call(index: number) {
		const found = calls[index];
		if (found === undefined) throw new Error(`no sections call ${index}`);
		return found;
	}
	return { port, afters, call };
}

function loaderSetup() {
	const sections = fakeSections();
	const loader = createSectionLoader(sections.port);
	const listener = vi.fn();
	loader.subscribe(listener);
	return { sections, loader, listener };
}

/** Drains all pending promise work: one macrotask. */
const drain = () =>
	new Promise<void>((resolve) => {
		(
			globalThis as unknown as {
				setTimeout(f: () => void, ms: number): unknown;
			}
		).setTimeout(resolve, 0);
	});

describe("the section loader", () => {
	it("REQ-002 AC-12 the section loader requests pages one at a time with after = next, appends them and stops on next null", async () => {
		const ids = (from: number, to: number) =>
			Array.from(
				{ length: to - from + 1 },
				(_, i) => `s-${String(from + i).padStart(4, "0")}`,
			);
		const l = loaderSetup();
		expect(l.loader.snapshot()).toStrictEqual({
			sections: [],
			state: "loading",
		});
		l.loader.start();
		expect(l.sections.afters).toStrictEqual([null]);
		l.sections.call(0).resolve({
			ok: true,
			value: {
				sections: page(sectionsRange(1, 500), "p"),
				next: "s-0500",
			},
		});
		await vi.waitFor(() => {
			expect(l.sections.afters).toStrictEqual([null, "s-0500"]);
			expect(l.loader.snapshot().sections.map((s) => s.id)).toStrictEqual(
				ids(1, 500),
			);
		});
		expect(l.loader.snapshot().state).toBe("loading");
		expect(l.listener).toHaveBeenCalledTimes(1);

		l.sections.call(1).resolve({
			ok: true,
			value: {
				sections: page(sectionsRange(501, 1000), "p"),
				next: null,
			},
		});
		await vi.waitFor(() => {
			expect(l.loader.snapshot().state).toBe("done");
		});
		await drain();
		const done = l.loader.snapshot();
		expect(done.sections.map((s) => s.id)).toStrictEqual(ids(1, 1000));
		expect(l.sections.afters).toStrictEqual([null, "s-0500"]);
		expect(l.listener).toHaveBeenCalledTimes(2);
	});

	it("the section loader follows a non-null next to a third page", async () => {
		const ids = (from: number, to: number) =>
			Array.from(
				{ length: to - from + 1 },
				(_, i) => `s-${String(from + i).padStart(4, "0")}`,
			);
		const l = loaderSetup();
		l.loader.start();
		l.sections.call(0).resolve({
			ok: true,
			value: {
				sections: page(sectionsRange(1, 500), "p"),
				next: "s-0500",
			},
		});
		await vi.waitFor(() => {
			expect(l.sections.afters).toStrictEqual([null, "s-0500"]);
		});
		l.sections.call(1).resolve({
			ok: true,
			value: {
				sections: page(sectionsRange(501, 1000), "p"),
				next: "s-1000",
			},
		});
		await vi.waitFor(() => {
			expect(l.sections.afters).toStrictEqual([null, "s-0500", "s-1000"]);
		});
		l.sections.call(2).resolve({
			ok: true,
			value: {
				sections: page(sectionsRange(1001, 1003), "p"),
				next: null,
			},
		});
		await vi.waitFor(() => {
			expect(l.loader.snapshot().state).toBe("done");
		});
		expect(l.sections.afters).toStrictEqual([null, "s-0500", "s-1000"]);
		expect(l.loader.snapshot().sections.map((s) => s.id)).toStrictEqual([
			...ids(1, 1000),
			"s-1001",
			"s-1002",
			"s-1003",
		]);
	});

	describe("a failed page keeps the sections and sets error; retry continues from the last cursor", () => {
		const failures: [
			string,
			(d: ReturnType<typeof deferred<PageResult>>) => void,
		][] = [
			["unreachable", (d) => d.resolve({ ok: false, error: "unreachable" })],
			["a rejected promise", (d) => d.reject(new Error("network down"))],
		];
		it.each(failures)("page 2 fails with %s", async (_name, fail) => {
			const l = loaderSetup();
			const first = page(["a-1", "a-2"], "p");
			l.loader.start();
			l.sections.call(0).resolve({
				ok: true,
				value: { sections: first, next: "c1" },
			});
			await vi.waitFor(() => {
				expect(l.sections.afters).toStrictEqual([null, "c1"]);
			});
			fail(l.sections.call(1));
			await vi.waitFor(() => {
				expect(l.loader.snapshot()).toStrictEqual({
					sections: first,
					state: "error",
				});
			});
			await drain();
			expect(l.sections.afters).toStrictEqual([null, "c1"]);

			l.loader.retry();
			expect(l.loader.snapshot()).toStrictEqual({
				sections: first,
				state: "loading",
			});
			expect(l.sections.afters[2]).toBe("c1");
			l.sections.call(2).resolve({
				ok: true,
				value: { sections: page(["a-3"], "p"), next: null },
			});
			await vi.waitFor(() => {
				expect(l.loader.snapshot()).toStrictEqual({
					sections: [...first, ...page(["a-3"], "p")],
					state: "done",
				});
			});
		});

		it("a failed first page retries after null", async () => {
			const l = loaderSetup();
			l.loader.start();
			l.sections.call(0).resolve({ ok: false, error: "unreachable" });
			await vi.waitFor(() => {
				expect(l.loader.snapshot()).toStrictEqual({
					sections: [],
					state: "error",
				});
			});
			l.loader.retry();
			expect(l.sections.afters).toStrictEqual([null, null]);
		});

		it("retry while loading or done makes no new call", async () => {
			const l = loaderSetup();
			l.loader.start();
			l.loader.retry();
			await drain();
			expect(l.sections.afters).toStrictEqual([null]);
			l.sections.call(0).resolve({
				ok: true,
				value: { sections: page(["a-1"], "p"), next: null },
			});
			await vi.waitFor(() => {
				expect(l.loader.snapshot().state).toBe("done");
			});
			l.loader.retry();
			await drain();
			expect(l.sections.afters).toStrictEqual([null]);
		});
	});

	describe("cancel stops", () => {
		it("a page that resolves after cancel is ignored", async () => {
			const l = loaderSetup();
			l.loader.start();
			const before = l.loader.snapshot();
			l.loader.cancel();
			l.sections.call(0).resolve({
				ok: true,
				value: { sections: page(["a-1"], "p"), next: "c1" },
			});
			await drain();
			expect(l.loader.snapshot()).toBe(before);
			expect(l.listener).not.toHaveBeenCalled();
			expect(l.sections.afters).toStrictEqual([null]);
		});

		it("cancel after the first page stops the next request", async () => {
			const l = loaderSetup();
			l.loader.start();
			l.sections.call(0).resolve({
				ok: true,
				value: { sections: page(["a-1"], "p"), next: "c1" },
			});
			await vi.waitFor(() => {
				expect(l.loader.snapshot().sections).toStrictEqual(page(["a-1"], "p"));
				expect(l.sections.afters).toStrictEqual([null, "c1"]);
			});
			l.loader.cancel();
			l.sections.call(1).resolve({
				ok: true,
				value: { sections: page(["a-2"], "p"), next: null },
			});
			await drain();
			expect(l.loader.snapshot().sections).toStrictEqual(page(["a-1"], "p"));
			expect(l.sections.afters).toStrictEqual([null, "c1"]);
		});
	});

	it("cancel from a subscriber during a page publish stops the loader", async () => {
		const l = loaderSetup();
		l.loader.subscribe(() => {
			l.loader.cancel();
		});
		l.loader.start();
		l.sections.call(0).resolve({
			ok: true,
			value: { sections: page(["a-1", "a-2"], "p"), next: "c1" },
		});
		await drain();
		expect(l.sections.afters).toStrictEqual([null]);
		expect(l.loader.snapshot()).toStrictEqual({
			sections: page(["a-1", "a-2"], "p"),
			state: "loading",
		});
	});

	it("a throwing listener does not break later refreshes", async () => {
		const s = setup();
		let calls = 0;
		s.store.subscribe(() => {
			calls += 1;
			if (calls === 1) throw new Error("listener failed");
		});
		const p1 = s.store.refresh();
		const p2 = s.store.refresh();
		s.nav.list(0).resolve({ ok: true, value: LIST });
		s.nav.label(0).resolve({ ok: true, value: LABELS });
		await expect(p1).resolves.toBeUndefined();
		await vi.waitFor(() => {
			expect(s.nav.listCalls.length).toBe(2);
		});
		s.nav.list(1).resolve({ ok: true, value: LIST2 });
		s.nav.label(1).resolve({ ok: true, value: LABELS2 });
		await expect(p2).resolves.toBeUndefined();
		const p3 = s.store.refresh();
		expect(s.nav.listCalls.length).toBe(3);
		s.nav.list(2).resolve({ ok: true, value: LIST2 });
		s.nav.label(2).resolve({ ok: true, value: LABELS2 });
		await expect(p3).resolves.toBeUndefined();
	});

	it("start() again restarts from the first page", async () => {
		const l = loaderSetup();
		l.loader.start();
		l.loader.start();
		expect(l.sections.afters).toStrictEqual([null, null]);
		l.sections.call(0).resolve({
			ok: true,
			value: { sections: page(["old-1"], "p"), next: null },
		});
		await drain();
		expect(l.loader.snapshot()).toStrictEqual({
			sections: [],
			state: "loading",
		});
		l.sections.call(1).resolve({
			ok: true,
			value: { sections: page(["new-1"], "p"), next: null },
		});
		await vi.waitFor(() => {
			expect(l.loader.snapshot()).toStrictEqual({
				sections: page(["new-1"], "p"),
				state: "done",
			});
		});
	});
});
