import { act, renderHook } from "@testing-library/react-native";
import type {
	ConnectResult,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type {
	LabelCountView,
	ManualFields,
	ParseView,
	QuickAddTokenKind,
	TaskView,
} from "@waw/api-contract/today";
import {
	NOTICE_MS,
	type QuickAdd,
	TITLE_ERROR_TEXT,
	understoodChips,
	useQuickAdd,
} from "./useQuickAdd";

const TODAY = "2026-11-22";
const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";
const UNREACHABLE_TEXT = "The server did not answer. Try again.";
const FAILED_TEXT = "Something went wrong. Try again.";

const M6 = new Set(["connect", "today", "quick-add"]);
const M5 = new Set(["connect", "today"]);
const M6_SHOWN: ReadonlySet<QuickAddTokenKind> = new Set([
	"date",
	"time",
	"recurrence",
	"priority",
]);

function view(overrides: Partial<ParseView> & { text: string }): ParseView {
	return {
		title: overrides.text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
		...overrides,
	};
}

const SAMPLE_VIEW: ParseView = {
	text: SAMPLE,
	title: "Pay rent #Home @money",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: {
		rule: "FREQ=MONTHLY;BYMONTHDAY=1",
		text: "Every month on the 1st",
	},
	priority: 1,
	project: "Home",
	labels: ["money"],
	tokens: [
		{ kind: "recurrence", start: 9, end: 18 },
		{ kind: "time", start: 19, end: 26 },
		{ kind: "priority", start: 27, end: 29 },
		{ kind: "project", start: 30, end: 35 },
		{ kind: "label", start: 36, end: 42 },
	],
};

function task(overrides: Partial<TaskView> = {}): TaskView {
	return {
		id: "t1",
		title: "Pay rent #Home @money",
		priority: 2,
		dueDate: "2026-11-23",
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		completedAt: null,
		createdAt: "2026-11-22T10:00:00.000Z",
		...overrides,
	};
}

type Pending<T> = {
	body: unknown;
	resolve(value: ConnectResult<T>): void;
	reject(reason: Error): void;
};

function fakeTasks() {
	const parses: Pending<ParseView>[] = [];
	const creates: Pending<TaskView>[] = [];
	const pending = <T>(
		list: Pending<T>[],
		body: unknown,
	): Promise<ConnectResult<T>> =>
		new Promise((resolve, reject) => {
			list.push({ body, resolve, reject });
		});
	const parse = jest.fn((body: { text: string; date: string }) =>
		pending(parses, body),
	);
	const create = jest.fn((input: unknown) => pending(creates, input));
	const cancelParse = jest.fn(async () => undefined);
	const tasks = {
		today: jest.fn(),
		setCompleted: jest.fn(),
		parse,
		cancelParse,
		create,
	} as unknown as TasksBridge;
	return { tasks, parse, create, cancelParse, parses, creates };
}

const M7 = new Set(["connect", "today", "quick-add", "task-detail"]);

const KNOWN_LABELS: LabelCountView[] = [
	{
		id: "00000000-0000-4000-8000-000000000101",
		name: "money",
		color: "green",
		openTasks: 2,
	},
];

function fakeDetail() {
	const labels = jest.fn(
		async (): Promise<ConnectResult<LabelCountView[]>> => ({
			ok: true,
			value: KNOWN_LABELS,
		}),
	);
	const detail = { labels } as unknown as TaskDetailBridge;
	return { detail, labels };
}

async function mount(
	capabilities: ReadonlySet<string> = M6,
	detail?: TaskDetailBridge,
) {
	const fake = fakeTasks();
	const onUnauthorized = jest.fn(async () => undefined);
	const onAdded = jest.fn();
	const hook = await renderHook(() =>
		useQuickAdd({
			tasks: fake.tasks,
			hasCapability: (name) => capabilities.has(name),
			today: () => TODAY,
			onUnauthorized,
			onAdded,
			...(detail === undefined ? {} : { detail }),
		}),
	);
	const current = (): QuickAdd => hook.result.current;
	return { ...fake, ...hook, current, onUnauthorized, onAdded };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

async function flush(run: () => void | Promise<void>) {
	await act(async () => {
		await run();
	});
}

const open = (m: Mounted) => flush(() => m.current().actions.open());
const type = (m: Mounted, text: string) =>
	flush(() => m.current().actions.setText(text));
const submit = (m: Mounted) => flush(() => m.current().actions.submit());

async function answerParse(
	m: Mounted,
	index: number,
	result: ConnectResult<ParseView>,
) {
	const call = m.parses[index];
	if (call === undefined) throw new Error(`no parse call ${index}`);
	await flush(() => call.resolve(result));
}

async function answerCreate(
	m: Mounted,
	index: number,
	result: ConnectResult<TaskView>,
) {
	const call = m.creates[index];
	if (call === undefined) throw new Error(`no create call ${index}`);
	await flush(() => call.resolve(result));
}

async function openAndApply(m: Mounted, text: string, parsed: ParseView) {
	await open(m);
	await type(m, text);
	await answerParse(m, m.parses.length - 1, { ok: true, value: parsed });
}

afterEach(() => {
	jest.useRealTimers();
});

describe("useQuickAdd", () => {
	it("REQ-010 AC-34 no parse call without quick-add", async () => {
		const m = await mount(M5);
		await open(m);
		for (let length = 1; length <= SAMPLE.length; length++) {
			const prefix = SAMPLE.slice(0, length);
			await type(m, prefix);
			expect(m.current().sheet.segments).toStrictEqual([
				{ text: prefix, kind: null },
			]);
		}

		expect(m.parse).not.toHaveBeenCalled();
		expect(m.current().sheet.showTime).toBe(false);
		expect(m.current().sheet.chips).toStrictEqual([]);
		expect(m.current().sheet.segments).toStrictEqual([
			{ text: SAMPLE, kind: null },
		]);
	});

	it("REQ-005 AC-22 one parse per keystroke with the local date", async () => {
		const m = await mount();
		await open(m);
		await type(m, "P");
		await type(m, "Pa");

		expect(m.parse.mock.calls).toStrictEqual([
			[{ text: "P", date: "2026-11-22" }],
			[{ text: "Pa", date: "2026-11-22" }],
		]);
	});

	it("REQ-005 AC-22 a superseded reply is ignored", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay");
		await type(m, "Pay rent");
		await answerParse(m, 1, {
			ok: true,
			value: view({ text: "Pay rent", title: "Pay rent" }),
		});
		await answerParse(m, 0, {
			ok: true,
			value: view({
				text: "Pay",
				title: "",
				priority: 1,
				tokens: [{ kind: "priority", start: 0, end: 3 }],
			}),
		});

		expect(m.current().sheet.segments).toStrictEqual([
			{ text: "Pay rent", kind: null },
		]);
		expect(m.current().sheet.chips).toStrictEqual([]);

		const other = await mount();
		await open(other);
		await type(other, "Pay rent");
		await answerParse(other, 0, {
			ok: true,
			value: view({
				text: "Pay",
				title: "",
				priority: 1,
				tokens: [{ kind: "priority", start: 0, end: 3 }],
			}),
		});

		expect(other.current().sheet.segments).toStrictEqual([
			{ text: "Pay rent", kind: null },
		]);
		expect(other.current().sheet.chips).toStrictEqual([]);
	});

	it("REQ-005 AC-21 AC-22 AC-23 the sample highlights recurrence, time and p1 and shows three chips", async () => {
		const m = await mount();
		await openAndApply(m, SAMPLE, SAMPLE_VIEW);

		expect(m.current().sheet.segments).toStrictEqual([
			{ text: "Pay rent ", kind: null },
			{ text: "every 1st", kind: "recurrence" },
			{ text: " ", kind: null },
			{ text: "at 9:00", kind: "time" },
			{ text: " ", kind: null },
			{ text: "p1", kind: "priority" },
			{ text: " #Home @money", kind: null },
		]);
		expect(m.current().sheet.chips).toStrictEqual([
			{ kind: "recurrence", text: "Every month on the 1st" },
			{ kind: "time", text: "09:00" },
			{ kind: "priority", text: "Priority 1", priority: 1 },
		]);
	});

	describe("REQ-005 AC-23 AC-24 understoodChips shows what will be saved", () => {
		const recurrence = { kind: "recurrence", text: "Every month on the 1st" };
		const time = { kind: "time", text: "09:00" };
		const priority1 = { kind: "priority", text: "Priority 1", priority: 1 };
		const callBob = view({
			text: "Call Bob at 9:00",
			title: "Call Bob",
			dueTime: "09:00",
			tokens: [{ kind: "time", start: 9, end: 16 }],
		});

		it.each<{
			name: string;
			view: ParseView | null;
			text: string;
			manual: ManualFields;
			quickAdd: boolean;
			chips: unknown[];
		}>([
			{
				name: "no manual values",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: {},
				quickAdd: true,
				chips: [recurrence, time, priority1],
			},
			{
				name: "a manual date",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: { dueDate: "2026-11-23" },
				quickAdd: true,
				chips: [
					{ kind: "date", text: "Tomorrow" },
					recurrence,
					time,
					priority1,
				],
			},
			{
				name: "no date",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: { dueDate: "none" },
				quickAdd: true,
				chips: [priority1],
			},
			{
				name: "no time",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: { dueTime: "none" },
				quickAdd: true,
				chips: [recurrence, priority1],
			},
			{
				name: "a manual time",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: { dueTime: "10:30" },
				quickAdd: true,
				chips: [recurrence, { kind: "time", text: "10:30" }, priority1],
			},
			{
				name: "a manual priority",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: { priority: 2 },
				quickAdd: true,
				chips: [
					recurrence,
					time,
					{ kind: "priority", text: "Priority 2", priority: 2 },
				],
			},
			{
				name: "quick add off",
				view: SAMPLE_VIEW,
				text: SAMPLE,
				manual: {},
				quickAdd: false,
				chips: [],
			},
			{
				name: "a time without a date stays in the title",
				view: callBob,
				text: "Call Bob at 9:00",
				manual: {},
				quickAdd: true,
				chips: [],
			},
			{
				name: "manual values without a parse",
				view: null,
				text: "Buy milk",
				manual: { dueDate: "2026-11-23", priority: 2 },
				quickAdd: true,
				chips: [
					{ kind: "date", text: "Tomorrow" },
					{ kind: "priority", text: "Priority 2", priority: 2 },
				],
			},
			{
				name: "a stale view",
				view: SAMPLE_VIEW,
				text: "Pay rent every 1st",
				manual: { dueDate: "2026-11-23", priority: 2 },
				quickAdd: true,
				chips: [
					{ kind: "date", text: "Tomorrow" },
					{ kind: "priority", text: "Priority 2", priority: 2 },
				],
			},
		])("$name", (row) => {
			expect(
				understoodChips(
					row.view,
					row.text,
					row.manual,
					M6_SHOWN,
					row.quickAdd,
					TODAY,
				),
			).toStrictEqual(row.chips);
		});
	});

	it("REQ-005 AC-24 create sends the final values", async () => {
		const m = await mount();
		await openAndApply(m, SAMPLE, SAMPLE_VIEW);
		await flush(() => m.current().actions.chooseDate("tomorrow"));
		await flush(() => m.current().actions.choosePriority(2));
		await submit(m);

		expect(m.create).toHaveBeenCalledTimes(1);
		expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
			title: "Pay rent #Home @money",
			dueDate: "2026-11-23",
			dueTime: "09:00",
			recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
			priority: 2,
		});
	});

	it("REQ-010 AC-34 without quick-add create sends exactly the title, or the manual date and priority", async () => {
		const m = await mount(M5);
		await open(m);
		await type(m, "Buy milk");
		await submit(m);

		expect(m.create.mock.calls[0]?.[0]).toStrictEqual({ title: "Buy milk" });

		await answerCreate(m, 0, { ok: true, value: task({ title: "Buy milk" }) });
		await open(m);
		await type(m, "Buy milk");
		await flush(() => m.current().actions.chooseDate("tomorrow"));
		await flush(() => m.current().actions.choosePriority(2));
		await submit(m);

		expect(m.create).toHaveBeenCalledTimes(2);
		expect(m.create.mock.calls[1]?.[0]).toStrictEqual({
			title: "Buy milk",
			dueDate: "2026-11-23",
			priority: 2,
		});
		expect(m.parse).not.toHaveBeenCalled();
	});

	describe("REQ-005 a create error keeps the text", () => {
		it.each([
			["unreachable", UNREACHABLE_TEXT],
			["invalid-response", FAILED_TEXT],
		] as const)("%s", async (error, text) => {
			const m = await mount(M5);
			await open(m);
			await type(m, "Buy milk");
			await submit(m);
			await answerCreate(m, 0, { ok: false, error });

			expect(m.current().sheet.error).toBe(text);
			expect(m.current().sheet.text).toBe("Buy milk");
			expect(m.current().sheet.open).toBe(true);
			expect(m.current().sheet.pending).toBe(false);
		});

		it("a rejected create promise", async () => {
			const m = await mount(M5);
			await open(m);
			await type(m, "Buy milk");
			await submit(m);
			await flush(() => m.creates[0]?.reject(new Error("boom")));

			expect(m.current().sheet.error).toBe(FAILED_TEXT);
			expect(m.current().sheet.text).toBe("Buy milk");
			expect(m.current().sheet.open).toBe(true);
			expect(m.current().sheet.pending).toBe(false);
		});
	});

	describe("REQ-005 unauthorized from parse or create starts the recheck", () => {
		it("parse", async () => {
			const m = await mount();
			await open(m);
			await type(m, "Pay");
			await answerParse(m, 0, { ok: false, error: "unauthorized" });

			expect(m.onUnauthorized).toHaveBeenCalledTimes(1);
		});

		it("create", async () => {
			const m = await mount(M5);
			await open(m);
			await type(m, "Buy milk");
			await submit(m);
			await answerCreate(m, 0, { ok: false, error: "unauthorized" });

			expect(m.onUnauthorized).toHaveBeenCalledTimes(1);
			expect(m.current().sheet.error).toBe(FAILED_TEXT);
			expect(m.current().sheet.text).toBe("Buy milk");
		});
	});

	describe("REQ-005 a title error sends nothing", () => {
		it.each<{
			name: string;
			capabilities: ReadonlySet<string>;
			text: string;
			parsed: ParseView | null;
			error: string;
		}>([
			{
				name: "blank",
				capabilities: M6,
				text: "tomorrow p1",
				parsed: view({
					text: "tomorrow p1",
					title: "",
					dueDate: "2026-11-23",
					priority: 1,
					tokens: [
						{ kind: "date", start: 0, end: 8 },
						{ kind: "priority", start: 9, end: 11 },
					],
				}),
				error: "Type a title for the task.",
			},
			{
				name: "too long",
				capabilities: M5,
				text: "a".repeat(501),
				parsed: null,
				error: "The title is too long. Use at most 500 characters.",
			},
			{
				name: "control character",
				capabilities: M5,
				text: "a\u0007b",
				parsed: null,
				error: "The title has characters that cannot be saved.",
			},
		])("$name", async (row) => {
			const m = await mount(row.capabilities);
			await open(m);
			await type(m, row.text);
			if (row.parsed !== null) {
				await answerParse(m, 0, { ok: true, value: row.parsed });
			}
			await submit(m);

			expect(m.create).not.toHaveBeenCalled();
			expect(m.current().sheet.error).toBe(row.error);
		});

		it("the copy of each title error", () => {
			expect(TITLE_ERROR_TEXT).toStrictEqual({
				blank: "Type a title for the task.",
				"too-long": "The title is too long. Use at most 500 characters.",
				"control-character": "The title has characters that cannot be saved.",
				malformed: "The title has characters that cannot be saved.",
			});
		});
	});

	it("REQ-005 AC-23 a submit before the current parse answers waits for it", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay rent p1");
		await submit(m);

		expect(m.current().sheet.pending).toBe(true);
		expect(m.create).not.toHaveBeenCalled();

		await answerParse(m, 0, {
			ok: true,
			value: view({
				text: "Pay rent p1",
				title: "Pay rent",
				priority: 1,
				tokens: [{ kind: "priority", start: 9, end: 11 }],
			}),
		});

		expect(m.create).toHaveBeenCalledTimes(1);
		expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
			title: "Pay rent",
			priority: 1,
		});

		const failed = await mount();
		await open(failed);
		await type(failed, "Pay rent p1");
		await flush(() => failed.current().actions.chooseDate("tomorrow"));
		await flush(() => failed.current().actions.choosePriority(3));
		await submit(failed);
		await answerParse(failed, 0, { ok: false, error: "unreachable" });

		expect(failed.create).toHaveBeenCalledTimes(1);
		expect(failed.create.mock.calls[0]?.[0]).toStrictEqual({
			title: "Pay rent p1",
			dueDate: "2026-11-23",
			priority: 3,
		});
	});

	it("REQ-005 AC-23 a submit with no current view starts a parse and waits for it", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay rent p1");
		await answerParse(m, 0, { ok: false, error: "unreachable" });
		await flush(() => m.current().actions.choosePriority(3));
		await flush(() => m.current().actions.chooseDate("tomorrow"));
		await submit(m);

		expect(m.parse).toHaveBeenCalledTimes(2);
		expect(m.parse.mock.calls[1]).toStrictEqual([
			{ text: "Pay rent p1", date: "2026-11-22" },
		]);
		expect(m.current().sheet.pending).toBe(true);
		expect(m.create).not.toHaveBeenCalled();

		await answerParse(m, 1, { ok: false, error: "unreachable" });

		expect(m.create).toHaveBeenCalledTimes(1);
		expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
			title: "Pay rent p1",
			dueDate: "2026-11-23",
			priority: 3,
		});
	});

	it("REQ-005 AC-22 an applied view keeps only the highlights whose text is unchanged until the next reply", async () => {
		const m = await mount();
		await openAndApply(m, SAMPLE, SAMPLE_VIEW);
		await type(m, `${SAMPLE}!`);

		expect(m.current().sheet.segments).toStrictEqual([
			{ text: "Pay rent ", kind: null },
			{ text: "every 1st", kind: "recurrence" },
			{ text: " ", kind: null },
			{ text: "at 9:00", kind: "time" },
			{ text: " ", kind: null },
			{ text: "p1", kind: "priority" },
			{ text: " #Home @money!", kind: null },
		]);
		expect(m.current().sheet.chips).toStrictEqual([]);

		await type(m, "Pay rent every 1st at 9:00 p2 #Home @money");

		expect(m.current().sheet.segments).toStrictEqual([
			{ text: "Pay rent ", kind: null },
			{ text: "every 1st", kind: "recurrence" },
			{ text: " ", kind: null },
			{ text: "at 9:00", kind: "time" },
			{ text: " p2 #Home @money", kind: null },
		]);
		expect(m.current().sheet.chips).toStrictEqual([]);
	});

	describe("REQ-005 success refreshes Today, closes and shows the added line for 4 s", () => {
		it.each([
			["a task with a date", task()],
			["a task without a date", task({ dueDate: null })],
		])("%s", async (_name, created) => {
			jest.useFakeTimers({
				doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
			});
			const m = await mount(M5);
			await open(m);
			await type(m, "Pay rent #Home @money");
			await submit(m);
			await answerCreate(m, 0, { ok: true, value: created });

			expect(NOTICE_MS).toBe(4000);
			expect(m.onAdded).toHaveBeenCalledTimes(1);
			expect(m.current().sheet.open).toBe(false);
			expect(m.current().notice).toBe("Added “Pay rent #Home @money”.");

			await flush(() => jest.advanceTimersByTime(3999));
			expect(m.current().notice).toBe("Added “Pay rent #Home @money”.");

			await flush(() => jest.advanceTimersByTime(1));
			expect(m.current().notice).toBeNull();
		});
	});

	it("REQ-005 no added line for a task due today", async () => {
		const m = await mount(M5);
		await open(m);
		await type(m, "Buy milk");
		await submit(m);
		await answerCreate(m, 0, {
			ok: true,
			value: task({ title: "Buy milk", dueDate: "2026-11-22" }),
		});

		expect(m.current().notice).toBeNull();
		expect(m.onAdded).toHaveBeenCalledTimes(1);
	});

	it("REQ-005 one create at a time", async () => {
		const m = await mount(M5);
		await open(m);
		await type(m, "Buy milk");
		await submit(m);
		await submit(m);

		expect(m.create).toHaveBeenCalledTimes(1);
		expect(m.current().sheet.pending).toBe(true);

		await answerCreate(m, 0, { ok: true, value: task({ title: "Buy milk" }) });

		expect(m.create).toHaveBeenCalledTimes(1);
		expect(m.current().sheet.pending).toBe(false);
	});

	describe("REQ-005 closing during a create keeps the lock and a late reply leaves the next draft alone", () => {
		async function reopenedDuringCreate() {
			const m = await mount(M5);
			await open(m);
			await type(m, "Buy milk");
			await submit(m);
			await flush(() => m.current().sheet.onCancel());
			await open(m);
			await type(m, "Next");
			return m;
		}

		it("a created task", async () => {
			const m = await reopenedDuringCreate();

			expect(m.current().sheet.pending).toBe(true);

			await submit(m);

			expect(m.create).toHaveBeenCalledTimes(1);

			await answerCreate(m, 0, {
				ok: true,
				value: task({ title: "Buy milk", dueDate: null }),
			});

			expect(m.onAdded).toHaveBeenCalledTimes(1);
			expect(m.current().notice).toBe("Added “Buy milk”.");
			expect(m.current().sheet.open).toBe(true);
			expect(m.current().sheet.text).toBe("Next");
			expect(m.current().sheet.pending).toBe(false);

			await submit(m);

			expect(m.create).toHaveBeenCalledTimes(2);
			expect(m.create.mock.calls[1]?.[0]).toStrictEqual({ title: "Next" });
		});

		it("a failed create", async () => {
			const m = await reopenedDuringCreate();
			await answerCreate(m, 0, { ok: false, error: "unreachable" });

			expect(m.current().sheet.error).toBeUndefined();
			expect(m.current().sheet.text).toBe("Next");
			expect(m.current().sheet.open).toBe(true);
			expect(m.current().sheet.pending).toBe(false);
		});
	});

	it("REQ-005 editing the text while a submit waits for its parse cancels the queued submit", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay rent p1");
		await submit(m);

		expect(m.current().sheet.pending).toBe(true);

		await type(m, "");
		await type(m, "Buy milk");
		await answerParse(m, 1, {
			ok: true,
			value: view({ text: "Buy milk", title: "Buy milk" }),
		});

		expect(m.create).not.toHaveBeenCalled();
		expect(m.current().sheet.pending).toBe(false);
	});

	it("REQ-005 close cancels the parse", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay rent p1");
		await flush(() => m.current().sheet.onCancel());

		expect(m.cancelParse).toHaveBeenCalledTimes(1);
		expect(m.current().sheet.open).toBe(false);

		await answerParse(m, 0, {
			ok: true,
			value: view({
				text: "Pay rent p1",
				title: "Pay rent",
				priority: 1,
				tokens: [{ kind: "priority", start: 9, end: 11 }],
			}),
		});

		expect(
			m.current().sheet.segments.map((segment) => segment.kind),
		).toStrictEqual([null]);
		expect(m.current().sheet.chips).toStrictEqual([]);
	});

	describe("REQ-005 unmount cancels the parse and drops late results", () => {
		it("a late parse reply", async () => {
			const m = await mount();
			await open(m);
			await type(m, "Pay");
			await m.unmount();

			expect(m.cancelParse).toHaveBeenCalled();

			await act(async () => {
				m.parses[0]?.resolve({ ok: false, error: "unauthorized" });
			});

			expect(m.onUnauthorized).not.toHaveBeenCalled();
		});

		it("a late create reply", async () => {
			const m = await mount(M5);
			await open(m);
			await type(m, "Buy milk");
			await submit(m);
			await m.unmount();

			expect(m.cancelParse).toHaveBeenCalled();

			await act(async () => {
				m.creates[0]?.resolve({ ok: true, value: task({ title: "Buy milk" }) });
			});

			expect(m.onAdded).not.toHaveBeenCalled();
			expect(m.onUnauthorized).not.toHaveBeenCalled();
		});
	});

	it("REQ-005 open starts empty", async () => {
		const m = await mount();
		await open(m);
		await type(m, "Pay rent p1");
		await flush(() => m.current().actions.choosePriority(2));
		await flush(() => m.current().sheet.onCancel());
		const before = m.current().sheetKey;
		await open(m);

		expect(m.current().sheet.text).toBe("");
		expect(m.current().sheet.manual).toStrictEqual({});
		expect(m.current().sheet.chips).toStrictEqual([]);
		expect(m.current().sheet.error).toBeUndefined();
		expect(m.current().sheetKey).not.toBe(before);
	});

	describe("M7 carry-over with task-detail", () => {
		it.each([
			["with task-detail", true],
			["without task-detail", false],
		] as const)(
			"REQ-010 AC-34 %s: labels are loaded and sent only with task-detail",
			async (_name, withDetail) => {
				const { detail, labels } = fakeDetail();
				const m = withDetail ? await mount(M7, detail) : await mount(M6);
				await openAndApply(m, SAMPLE, SAMPLE_VIEW);
				await submit(m);

				expect(labels).toHaveBeenCalledTimes(withDetail ? 1 : 0);
				expect(m.create).toHaveBeenCalledTimes(1);
				if (withDetail) {
					expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
						title: "Pay rent #Home",
						dueDate: "2026-12-01",
						dueTime: "09:00",
						recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
						priority: 1,
						labels: ["money"],
					});
				} else {
					expect(Object.keys(m.create.mock.calls[0]?.[0] as object)).toEqual([
						"title",
						"dueDate",
						"dueTime",
						"recurrence",
						"priority",
					]);
					expect(m.current().sheet.detail).toBeUndefined();
				}
			},
		);

		it("REQ-005 AC-23 the sample saves labels ['money'] and loads the labels once per opening", async () => {
			const { detail, labels } = fakeDetail();
			const m = await mount(M7, detail);
			await openAndApply(m, SAMPLE, SAMPLE_VIEW);

			expect(labels).toHaveBeenCalledTimes(1);
			expect(m.current().sheet.detail).toStrictEqual({ labels: KNOWN_LABELS });

			await submit(m);
			expect(m.create.mock.calls[0]?.[0]).toMatchObject({ labels: ["money"] });

			await flush(() => m.current().sheet.onCancel());
			await open(m);
			expect(labels).toHaveBeenCalledTimes(2);
		});

		it("REQ-005 AC-24 a manual label and a manual repeat reach the body and the chips", async () => {
			const { detail, labels } = fakeDetail();
			const m = await mount(M7, detail);
			await openAndApply(m, SAMPLE, SAMPLE_VIEW);

			expect(labels).toHaveBeenCalledTimes(1);

			await flush(() => m.current().actions.addLabel("calls"));
			await flush(() =>
				m.current().sheet.onManualChange({
					...m.current().sheet.manual,
					recurrence: "FREQ=WEEKLY;BYDAY=MO",
				}),
			);

			expect(m.current().sheet.chips).toStrictEqual([
				{ kind: "recurrence", text: "Every Monday" },
				{ kind: "time", text: "09:00" },
				{ kind: "priority", text: "Priority 1", priority: 1 },
				{ kind: "label", text: "@money" },
				{ kind: "label", text: "@calls" },
			]);

			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
				title: "Pay rent #Home",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=WEEKLY;BYDAY=MO",
				priority: 1,
				labels: ["money", "calls"],
			});
		});

		it.each([
			[
				"with task-detail",
				true,
				"Type it the way you say it: dates, p1 to p4, @label.",
			],
			[
				"without task-detail",
				false,
				"Type it the way you say it: dates, p1 to p4.",
			],
		] as const)(
			"REQ-005 the hint names @label only with task-detail (%s)",
			async (_name, withDetail, hint) => {
				const m = withDetail
					? await mount(M7, fakeDetail().detail)
					: await mount(M6);

				expect(m.current().sheet.hintText).toBe(hint);
			},
		);

		it("REQ-010 AC-34 a server listing projects keeps #Home in the title with no project chip, highlight or #project hint", async () => {
			const { detail } = fakeDetail();
			const m = await mount(new Set([...M7, "projects"]), detail);
			await openAndApply(m, SAMPLE, SAMPLE_VIEW);

			expect(
				m.current().sheet.chips.filter((chip) => chip.kind === "project"),
			).toStrictEqual([]);
			expect(
				m.current().sheet.segments.filter((seg) => seg.kind === "project"),
			).toStrictEqual([]);
			expect(m.current().sheet.hintText).toBe(
				"Type it the way you say it: dates, p1 to p4, @label.",
			);

			await submit(m);

			const body = m.create.mock.calls[0]?.[0] as object;
			expect(body).toMatchObject({
				title: "Pay rent #Home",
				labels: ["money"],
			});
			expect(Object.keys(body)).not.toContain("projectId");
		});

		it("REQ-005 AC-24 openDate opens the date picker without picking a date", async () => {
			const m = await mount(M7, fakeDetail().detail);
			await open(m);

			expect(m.current().sheet.picker).toBeNull();

			await flush(() => m.current().actions.openDate());

			expect(m.current().sheet.picker).toBe("date");
			expect(m.current().sheet.manual).toStrictEqual({});
		});
	});

	describe("the pressed day of Upcoming is the default day", () => {
		const PRESSED = "2026-11-26";

		async function mountWithDay(defaultDueDate: () => string | null) {
			const fake = fakeTasks();
			const onAdded = jest.fn();
			const onUnauthorized = jest.fn(async () => undefined);
			const dueDates = { defaultDueDate };
			const hook = await renderHook(() =>
				useQuickAdd({
					tasks: fake.tasks,
					hasCapability: (name) => M6.has(name),
					today: () => TODAY,
					onUnauthorized,
					onAdded,
					...{ dueDates },
				}),
			);
			const current = (): QuickAdd => hook.result.current;
			return { ...fake, ...hook, current, onAdded, onUnauthorized };
		}

		it("REQ-005 AC-23 the pressed day is the default with its chip", async () => {
			const m = await mountWithDay(() => PRESSED);
			await open(m);

			expect(m.current().sheet.chips).toStrictEqual([
				{ kind: "date", text: "Thu 26 Nov" },
			]);

			await type(m, "Call Anna");
			await answerParse(m, 0, {
				ok: true,
				value: view({ text: "Call Anna", title: "Call Anna" }),
			});

			expect(m.current().sheet.chips).toStrictEqual([
				{ kind: "date", text: "Thu 26 Nov" },
			]);

			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
				title: "Call Anna",
				dueDate: PRESSED,
			});
		});

		it("REQ-005 AC-23 the date controls start on the default day (calendar month, Repeat enabled)", async () => {
			const m = await mountWithDay(() => PRESSED);
			await open(m);

			expect(m.current().sheet.parsed?.dueDate).toBe(PRESSED);

			await type(m, "Call Anna tomorrow");
			await answerParse(m, 0, {
				ok: true,
				value: view({
					text: "Call Anna tomorrow",
					title: "Call Anna",
					dueDate: "2026-11-23",
					tokens: [{ kind: "date", start: 10, end: 18 }],
				}),
			});

			expect(m.current().sheet.parsed?.dueDate).toBe("2026-11-23");
		});

		it("REQ-005 AC-21 a typed date wins", async () => {
			const m = await mountWithDay(() => PRESSED);
			await openAndApply(
				m,
				"Call Anna",
				view({ text: "Call Anna", title: "Call Anna" }),
			);

			expect(m.current().sheet.chips).toStrictEqual([
				{ kind: "date", text: "Thu 26 Nov" },
			]);

			await type(m, "Call Anna tomorrow");
			await answerParse(m, 1, {
				ok: true,
				value: view({
					text: "Call Anna tomorrow",
					title: "Call Anna",
					dueDate: "2026-11-23",
					tokens: [{ kind: "date", start: 10, end: 18 }],
				}),
			});

			expect(m.current().sheet.chips).toStrictEqual([
				{ kind: "date", text: "Tomorrow" },
			]);

			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
				title: "Call Anna",
				dueDate: "2026-11-23",
			});
		});
	});

	describe("with projects", () => {
		const HOME = "00000000-0000-4000-8000-000000000201";
		const WORK = "00000000-0000-4000-8000-000000000202";
		const CHOICES = [
			{ id: HOME, name: "Home", color: "red" },
			{ id: WORK, name: "Work", color: "blue" },
		] as const;
		const WITH_PROJECTS = new Set([...M7, "projects"]);
		const GATE = "Fix the gate";

		async function mountWithProjects(
			defaultProjectId: string | null,
			isLive?: (projectId: string) => Promise<boolean | null>,
			capabilities: ReadonlySet<string> = WITH_PROJECTS,
		) {
			const fake = fakeTasks();
			const onUnauthorized = jest.fn(async () => undefined);
			const onAdded = jest.fn();
			const live = isLive === undefined ? undefined : jest.fn(isLive);
			const detail = capabilities.has("task-detail")
				? fakeDetail().detail
				: undefined;
			const hook = await renderHook(() =>
				useQuickAdd({
					tasks: fake.tasks,
					hasCapability: (name) => capabilities.has(name),
					today: () => TODAY,
					onUnauthorized,
					onAdded,
					...(detail === undefined ? {} : { detail }),
					projects: {
						choices: () => [...CHOICES],
						defaultProjectId: () => defaultProjectId,
						...(live === undefined ? {} : { isLive: live }),
					},
				}),
			);
			const current = (): QuickAdd => hook.result.current;
			return { ...fake, ...hook, current, onUnauthorized, onAdded, live };
		}

		function parsedProject(text: string, project: string): ParseView {
			const start = text.indexOf(`#${project}`);
			return view({
				text,
				title: text,
				project,
				tokens: [{ kind: "project", start, end: start + project.length + 1 }],
			});
		}

		it("REQ-005 AC-21 a matched #Home sends projectId and title 'Pay rent'", async () => {
			const m = await mountWithProjects(null);
			await openAndApply(m, SAMPLE, SAMPLE_VIEW);
			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
				title: "Pay rent",
				dueDate: "2026-12-01",
				dueTime: "09:00",
				recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
				priority: 1,
				labels: ["money"],
				projectId: HOME,
			});
		});

		it("REQ-005 AC-21 from a project screen the default projectId is that project", async () => {
			const m = await mountWithProjects(HOME);
			await openAndApply(m, GATE, view({ text: GATE, title: GATE }));
			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
				title: GATE,
				projectId: HOME,
			});
		});

		it.each([
			["Today", null, { title: GATE }],
			["a project screen", WORK, { title: GATE, projectId: WORK }],
		] as const)(
			"REQ-005 AC-21 a #Home removed after its parse is not sent as the project (from %s)",
			async (_name, defaultProjectId, expected) => {
				const text = `${GATE} #Home`;
				const m = await mountWithProjects(defaultProjectId);
				await openAndApply(m, text, parsedProject(text, "Home"));
				await type(m, GATE);
				await submit(m);
				await answerParse(m, 1, { ok: false, error: "unreachable" });

				expect(m.create).toHaveBeenCalledTimes(1);
				expect(m.create.mock.calls[0]?.[0]).toStrictEqual(expected);
			},
		);

		it("REQ-005 AC-21 from Today none", async () => {
			const m = await mountWithProjects(null);
			await openAndApply(m, GATE, view({ text: GATE, title: GATE }));
			await submit(m);

			expect(m.create.mock.calls[0]?.[0]).toStrictEqual({ title: GATE });
			expect(Object.keys(m.create.mock.calls[0]?.[0] as object)).not.toContain(
				"projectId",
			);
		});

		it.each([
			["#Nowhere", "Nowhere"],
			["#Old", "Old"],
		])(
			"REQ-005 AC-21 #Nowhere and an archived #Old stay in the title with no chip and go to the default (%s)",
			async (_name, project) => {
				const text = `${GATE} #${project}`;
				const m = await mountWithProjects(WORK);
				await openAndApply(m, text, parsedProject(text, project));

				expect(
					m.current().sheet.chips.filter((chip) => chip.kind === "project"),
				).toStrictEqual([]);
				expect(
					m.current().sheet.segments.filter((seg) => seg.kind === "project"),
				).toStrictEqual([]);

				await submit(m);

				expect(m.create.mock.calls[0]?.[0]).toStrictEqual({
					title: text,
					projectId: WORK,
				});
			},
		);

		it("REQ-005 AC-22 AC-23 a matched #Home gives a project segment and a chip with color red", async () => {
			const m = await mountWithProjects(null);
			await openAndApply(m, SAMPLE, SAMPLE_VIEW);

			expect(
				m.current().sheet.segments.filter((seg) => seg.kind === "project"),
			).toStrictEqual([{ text: "#Home", kind: "project", color: "red" }]);
			expect(
				m.current().sheet.chips.filter((chip) => chip.kind === "project"),
			).toStrictEqual([{ kind: "project", text: "Home", color: "red" }]);
		});

		it("REQ-005 AC-22 the hint names #project", async () => {
			const m = await mountWithProjects(null);

			expect(m.current().sheet.hintText).toBe(
				"Type it the way you say it: dates, p1 to p4, #project, @label.",
			);
		});

		describe("a create the server refused", () => {
			const GONE_TEXT =
				"Couldn't add the task. The project is no longer available.";
			const TEXT = `${GATE} #Home`;

			async function refused(
				isLive: (projectId: string) => Promise<boolean | null>,
				error: "invalid-response" | "unreachable",
			) {
				const m = await mountWithProjects(null, isLive);
				await openAndApply(m, TEXT, parsedProject(TEXT, "Home"));
				await submit(m);
				await answerCreate(m, 0, { ok: false, error });
				await flush(() => undefined);
				return m;
			}

			it("REQ-005 a create refused for a gone project shows the project text when the re-read confirms it", async () => {
				const m = await refused(async () => false, "invalid-response");

				expect(m.live).toHaveBeenCalledWith(HOME);
				expect(m.current().sheet.error).toBe(GONE_TEXT);
				expect(m.current().sheet.text).toBe(TEXT);
				expect(m.current().sheet.open).toBe(true);
				expect(m.current().sheet.pending).toBe(false);
			});

			it("REQ-005 a create refused while the project is still live shows the generic error", async () => {
				const m = await refused(async () => true, "invalid-response");

				expect(m.live).toHaveBeenCalledWith(HOME);
				expect(m.current().sheet.error).toBe(FAILED_TEXT);
				expect(m.current().sheet.text).toBe(TEXT);
				expect(m.current().sheet.pending).toBe(false);
			});

			it("REQ-005 a create refused when the re-read fails shows the generic error", async () => {
				const m = await refused(async () => null, "invalid-response");

				expect(m.live).toHaveBeenCalledWith(HOME);
				expect(m.current().sheet.error).toBe(FAILED_TEXT);
				expect(m.current().sheet.text).toBe(TEXT);
				expect(m.current().sheet.pending).toBe(false);
			});

			it("REQ-005 a project re-read that settles after the sheet was reopened leaves the new draft alone", async () => {
				let settle: (live: boolean | null) => void = () => undefined;
				const m = await mountWithProjects(
					null,
					() =>
						new Promise<boolean | null>((resolve) => {
							settle = resolve;
						}),
				);
				await openAndApply(m, TEXT, parsedProject(TEXT, "Home"));
				await submit(m);
				await answerCreate(m, 0, { ok: false, error: "invalid-response" });
				await open(m);
				await type(m, "Water the plants");
				await flush(() => settle(false));

				expect(m.current().sheet.text).toBe("Water the plants");
				expect(m.current().sheet.error).toBeUndefined();
				expect(m.current().sheet.pending).toBe(false);
			});

			it("REQ-005 an unreachable create does not re-read the projects", async () => {
				const m = await refused(async () => false, "unreachable");

				expect(m.live).not.toHaveBeenCalled();
				expect(m.current().sheet.error).toBe(UNREACHABLE_TEXT);
				expect(m.current().sheet.text).toBe(TEXT);
			});
		});
	});
});
