import { act, cleanup, renderHook } from "@testing-library/react";
import type {
	ConnectResult,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type {
	LabelCountView,
	ManualFields,
	NewTaskInput,
	ParseView,
	ProjectChoice,
	TaskView,
} from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import {
	DESKTOP_SHORTCUT_BADGE,
	DESKTOP_SHORTCUT_HINT,
	QUICK_ADD_HINT,
} from "./QuickAddView.tsx";
import {
	ADDED_MS,
	FAILED_TEXT,
	PROJECT_GONE_TEXT,
	type QuickAddProjects,
	TITLE_ERROR_TEXT,
	UNREACHABLE_TEXT,
	useQuickAdd,
} from "./useQuickAdd.ts";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const TODAY = "2026-12-01";
const M6_CAPS = ["connect", "today", "quick-add"];
const M7_CAPS = [...M6_CAPS, "task-detail"];
const PLAIN_CAPS = ["connect", "today"];
const SAMPLE = "Pay rent every 1st at 9:00 p1 #Home @money";
const PROJECTS_CAPS = [...M7_CAPS, "projects"];
const HOME = "00000000-0000-4000-8000-0000000000b1";
const WORK = "00000000-0000-4000-8000-0000000000b2";
const HOME_CHOICE: ProjectChoice = { id: HOME, name: "Home", color: "red" };
const WORK_CHOICE: ProjectChoice = { id: WORK, name: "Work", color: "blue" };

/** Choices and the default are read on every call, so a test can change them. */
function projectsOption(choices: ProjectChoice[], def: string | null) {
	const state = { choices, def };
	const option: QuickAddProjects = {
		choices: () => state.choices,
		defaultProjectId: () => state.def,
	};
	return { option, state };
}

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void };

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function parseReply(text: string, over: Partial<ParseView> = {}): ParseView {
	return {
		text,
		title: text,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		priority: null,
		project: null,
		labels: [],
		tokens: [],
		...over,
	};
}

function sampleReply(): ParseView {
	return parseReply(SAMPLE, {
		title: "Pay rent #Home @money",
		dueDate: TODAY,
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
	});
}

function priorityReply(text: string, title: string): ParseView {
	return parseReply(text, {
		title,
		priority: 1,
		tokens: [{ kind: "priority", start: text.length - 2, end: text.length }],
	});
}

function taskOf(over: Partial<TaskView> = {}): TaskView {
	return {
		id: "task-1",
		title: "Buy milk",
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-12-01T08:00:00.000Z",
		...over,
	};
}

function fakeTasks() {
	const parses: Deferred<ConnectResult<ParseView>>[] = [];
	const creates: Deferred<ConnectResult<TaskView>>[] = [];
	const parse = vi.fn((_body: { text: string; date: string }) => {
		const call = deferred<ConnectResult<ParseView>>();
		parses.push(call);
		return call.promise;
	});
	const create = vi.fn((_input: NewTaskInput) => {
		const call = deferred<ConnectResult<TaskView>>();
		creates.push(call);
		return call.promise;
	});
	const cancelParse = vi.fn(async () => {});
	const tasks: TasksBridge = {
		today: vi.fn(() => Promise.reject(new Error("unused"))),
		setCompleted: vi.fn(() => Promise.reject(new Error("unused"))),
		parse,
		cancelParse,
		create,
	};
	return { tasks, parse, create, cancelParse, parses, creates };
}

/** `labels` answers when the test says so; every other call is unused. */
function fakeDetail() {
	const calls: Deferred<ConnectResult<LabelCountView[]>>[] = [];
	const labels = vi.fn(() => {
		const call = deferred<ConnectResult<LabelCountView[]>>();
		calls.push(call);
		return call.promise;
	});
	const unused = () => Promise.reject(new Error("unused"));
	const createLabel = vi.fn(unused);
	const bridge: TaskDetailBridge = {
		get: vi.fn(unused),
		update: vi.fn(unused),
		remove: vi.fn(unused),
		complete: vi.fn(unused),
		addSubtask: vi.fn(unused),
		labels,
		createLabel,
	};
	return { bridge, labels, createLabel, calls };
}

const MONEY: LabelCountView = {
	id: "00000000-0000-4000-8000-0000000000a1",
	name: "money",
	color: "green",
	openTasks: 1,
};

function setup(
	caps: string[],
	extra: {
		shortcutHint?: boolean;
		detail?: TaskDetailBridge;
		projects?: QuickAddProjects;
		dueDates?: { defaultDueDate(): string | null };
	} = {},
) {
	const fake = fakeTasks();
	const onAdded = vi.fn((_task: TaskView) => {});
	const onUnauthorized = vi.fn(async () => {});
	const hook = renderHook(() =>
		useQuickAdd({
			tasks: fake.tasks,
			hasCapability: (name) => caps.includes(name),
			today: () => TODAY,
			onAdded,
			onUnauthorized,
			...extra,
		}),
	);
	act(() => hook.result.current.show());
	const type = (text: string) =>
		act(() => hook.result.current.view.onTextChange(text));
	const manual = (fields: ManualFields) =>
		act(() => hook.result.current.view.onManualChange(fields));
	const submit = () =>
		act(async () => {
			hook.result.current.view.onSubmit();
		});
	const settle = <T>(call: Deferred<T>, value: T) =>
		act(async () => {
			call.resolve(value);
		});
	return {
		...fake,
		...hook,
		onAdded,
		onUnauthorized,
		type,
		manual,
		submit,
		settle,
	};
}

test("REQ-005 AC-25 with shortcutHint the dialog shows the desktop hint and the shortcut badge; without it the web hint and no badge", () => {
	const desktop = setup(M6_CAPS, { shortcutHint: true });
	expect(desktop.result.current.view.hintText).toBe(DESKTOP_SHORTCUT_HINT);
	expect(desktop.result.current.view.shortcutBadge).toBe(
		DESKTOP_SHORTCUT_BADGE,
	);

	const web = setup(M6_CAPS);
	expect(web.result.current.view.hintText).toBe(QUICK_ADD_HINT);
	expect("shortcutBadge" in web.result.current.view).toBe(false);
});

test("REQ-005 AC-25 show while the dialog is open keeps the text and the manual fields", () => {
	const s = setup(M6_CAPS);
	s.type("Buy milk");
	s.manual({ priority: 2 });
	const parsesBefore = s.parse.mock.calls.length;

	act(() => s.result.current.show());

	expect(s.result.current.open).toBe(true);
	expect(s.result.current.view.text).toBe("Buy milk");
	expect(s.result.current.view.manual).toEqual({ priority: 2 });
	expect(s.parse.mock.calls).toHaveLength(parsesBefore);
});

test("REQ-010 AC-34 no parse call without quick-add", () => {
	const s = setup(PLAIN_CAPS);
	s.type("Buy milk tomorrow p1");
	expect(s.parse.mock.calls).toEqual([]);
	expect(s.result.current.view.chips).toEqual([]);
	expect(s.result.current.view.showTime).toBe(false);
	expect(s.result.current.view.segments).toEqual([
		{ text: "Buy milk tomorrow p1", kind: null },
	]);
});

test("REQ-005 AC-22 a superseded reply is ignored", async () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p");
	s.type("Pay rent p1");
	expect(s.parse.mock.calls.map(([body]) => body)).toEqual([
		{ text: "Pay rent p", date: TODAY },
		{ text: "Pay rent p1", date: TODAY },
	]);

	await s.settle(s.parses[1] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: priorityReply("Pay rent p1", "Pay rent"),
	});
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: parseReply("Pay rent p"),
	});
	expect(s.result.current.view.segments).toEqual([
		{ text: "Pay rent ", kind: null },
		{ text: "p1", kind: "priority" },
	]);

	const other = setup(M6_CAPS);
	other.type("Pay rent p");
	other.type("Pay rent p1");
	await other.settle(other.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "unreachable",
	});
	expect(other.result.current.view.error).toBeUndefined();

	// A superseded reply for the same text as the latest call must not win either.
	const again = setup(M6_CAPS);
	again.type("Pay rent p1");
	again.type("Pay rent p2");
	again.type("Pay rent p1");
	expect(again.parses).toHaveLength(3);
	await again.settle(again.parses[2] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: priorityReply("Pay rent p1", "Pay rent"),
	});
	const stale = parseReply("Pay rent p1", {
		title: "Pay rent",
		priority: 3,
		tokens: [{ kind: "priority", start: 9, end: 11 }],
	});
	for (const index of [0, 1]) {
		await again.settle(
			again.parses[index] as Deferred<ConnectResult<ParseView>>,
			{
				ok: true,
				value: index === 0 ? stale : priorityReply("Pay rent p2", "Pay rent"),
			},
		);
		expect(again.result.current.view.segments).toEqual([
			{ text: "Pay rent ", kind: null },
			{ text: "p1", kind: "priority" },
		]);
		expect(again.result.current.view.chips.map((chip) => chip.text)).toEqual([
			"Priority 1",
		]);
	}
});

test("REQ-005 AC-22 earlier highlights stay while a newer parse is pending", async () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p1");
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: priorityReply("Pay rent p1", "Pay rent"),
	});
	s.type("Pay rent p1 x");
	expect(s.parses).toHaveLength(2);
	expect(s.result.current.view.segments).toEqual([
		{ text: "Pay rent ", kind: null },
		{ text: "p1", kind: "priority" },
		{ text: " x", kind: null },
	]);
});

test("REQ-005 AC-23 chips show what will be saved", async () => {
	const rows: {
		label: string;
		reply: ParseView;
		manual: ManualFields;
		chips: string[];
	}[] = [
		{
			label: "sample, no manual",
			reply: sampleReply(),
			manual: {},
			chips: ["Every month on the 1st", "09:00", "Priority 1"],
		},
		{
			label: "manual no date",
			reply: sampleReply(),
			manual: { dueDate: "none" },
			chips: ["Priority 1"],
		},
		{
			label: "manual no time",
			reply: sampleReply(),
			manual: { dueTime: "none" },
			chips: ["Every month on the 1st", "Priority 1"],
		},
		{
			label: "manual date, time and priority",
			reply: sampleReply(),
			manual: { dueDate: "2026-12-02", dueTime: "10:30", priority: 2 },
			chips: ["Tomorrow", "Every month on the 1st", "10:30", "Priority 2"],
		},
		{
			label: "a time without a date",
			reply: parseReply("Call at 9", {
				title: "Call",
				dueTime: "09:00",
				tokens: [{ kind: "time", start: 5, end: 9 }],
			}),
			manual: {},
			chips: [],
		},
	];
	for (const row of rows) {
		const s = setup(M6_CAPS);
		s.type(row.reply.text);
		await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
			ok: true,
			value: row.reply,
		});
		s.manual(row.manual);
		expect({
			label: row.label,
			chips: s.result.current.view.chips.map((chip) => chip.text),
		}).toEqual({ label: row.label, chips: row.chips });
		s.unmount();
	}
});

test("REQ-005 AC-24 parsed values feed the pickers", async () => {
	const s = setup(M6_CAPS);
	s.type(SAMPLE);
	expect(s.result.current.view.parsed).toEqual({
		dueDate: null,
		dueTime: null,
		priority: null,
	});
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: sampleReply(),
	});
	expect(s.result.current.view.parsed).toEqual({
		dueDate: "2026-12-01",
		dueTime: "09:00",
		priority: 1,
	});
});

test("REQ-005 submit waits for the parse of the current text", async () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p1");
	await s.submit();
	expect(s.result.current.view.pending).toBe(true);
	expect(s.create.mock.calls).toEqual([]);
	expect(s.parse).toHaveBeenCalledTimes(1);
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: priorityReply("Pay rent p1", "Pay rent"),
	});
	expect(s.create.mock.calls).toEqual([[{ title: "Pay rent", priority: 1 }]]);

	const failed = setup(M6_CAPS);
	failed.type("Pay rent p1");
	await failed.submit();
	expect(failed.result.current.view.pending).toBe(true);
	await failed.settle(failed.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "invalid-response",
	});
	expect(failed.create.mock.calls).toEqual([[{ title: "Pay rent p1" }]]);

	const lost = setup(M6_CAPS);
	lost.type("Pay rent p1");
	await lost.settle(lost.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "unreachable",
	});
	lost.manual({ dueDate: "2026-12-02", priority: 2 });
	await lost.submit();
	expect(lost.parse.mock.calls.map(([body]) => body)).toEqual([
		{ text: "Pay rent p1", date: TODAY },
		{ text: "Pay rent p1", date: TODAY },
	]);
	expect(lost.result.current.view.pending).toBe(true);
	expect(lost.create.mock.calls).toEqual([]);
	await lost.settle(lost.parses[1] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "invalid-response",
	});
	expect(lost.create.mock.calls).toEqual([
		[{ title: "Pay rent p1", dueDate: "2026-12-02", priority: 2 }],
	]);
});

test("REQ-010 AC-34 a plain add sends exactly the title", async () => {
	const s = setup(PLAIN_CAPS);
	s.type("Buy milk");
	await s.submit();
	expect(s.create.mock.calls).toEqual([[{ title: "Buy milk" }]]);
	expect(s.parse.mock.calls).toEqual([]);

	const manual = setup(PLAIN_CAPS);
	manual.type("Buy milk");
	manual.manual({ dueDate: "2026-12-02", dueTime: "10:30", priority: 2 });
	await manual.submit();
	expect(manual.create.mock.calls).toEqual([
		[{ title: "Buy milk", dueDate: "2026-12-02", priority: 2 }],
	]);
});

test("REQ-005 a title the client refuses shows its line", async () => {
	const rows: { label: string; caps: string[]; text: string; error: string }[] =
		[
			{
				label: "blank after the tokens",
				caps: M6_CAPS,
				text: "p1",
				error: "Type a title for the task.",
			},
			{
				label: "too long",
				caps: PLAIN_CAPS,
				text: "a".repeat(501),
				error: "The title is too long. Use at most 500 characters.",
			},
			{
				label: "control character",
				caps: PLAIN_CAPS,
				text: "Buy\u0007milk",
				error: "The title has characters that cannot be saved.",
			},
		];
	for (const row of rows) {
		const s = setup(row.caps);
		s.type(row.text);
		if (row.caps === M6_CAPS) {
			await s.submit();
			await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
				ok: true,
				value: priorityReply(row.text, ""),
			});
		} else {
			await s.submit();
		}
		expect({ label: row.label, error: s.result.current.view.error }).toEqual({
			label: row.label,
			error: row.error,
		});
		expect(s.create.mock.calls).toEqual([]);
		expect(s.result.current.view.pending).toBe(false);
		s.unmount();
	}
	expect(TITLE_ERROR_TEXT.blank).toBe("Type a title for the task.");
	expect(TITLE_ERROR_TEXT["too-long"]).toBe(
		"The title is too long. Use at most 500 characters.",
	);
	expect(TITLE_ERROR_TEXT["control-character"]).toBe(
		"The title has characters that cannot be saved.",
	);
	expect(TITLE_ERROR_TEXT.malformed).toBe(
		"The title has characters that cannot be saved.",
	);
});

test("REQ-005 a create error keeps the text", async () => {
	const rows = [
		{ error: "unreachable", line: "The server did not answer. Try again." },
		{ error: "invalid-response", line: "Something went wrong. Try again." },
	] as const;
	for (const row of rows) {
		const s = setup(PLAIN_CAPS);
		const manual: ManualFields = { dueDate: "2026-12-02", priority: 3 };
		s.type("Buy milk");
		s.manual(manual);
		await s.submit();
		expect(s.result.current.view.pending).toBe(true);
		await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
			ok: false,
			error: row.error,
		});
		expect({ error: row.error, line: s.result.current.view.error }).toEqual({
			error: row.error,
			line: row.line,
		});
		expect(s.result.current.view.text).toBe("Buy milk");
		expect(s.result.current.view.manual).toEqual(manual);
		expect(s.result.current.open).toBe(true);
		expect(s.result.current.view.pending).toBe(false);
		expect(s.onAdded.mock.calls).toEqual([]);
		s.unmount();
	}
	expect(UNREACHABLE_TEXT).toBe("The server did not answer. Try again.");
	expect(FAILED_TEXT).toBe("Something went wrong. Try again.");
});

test("REQ-007 AC-28 unauthorized from create runs the recheck", async () => {
	const s = setup(PLAIN_CAPS);
	s.type("Buy milk");
	await s.submit();
	await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
		ok: false,
		error: "unauthorized",
	});
	expect(s.onUnauthorized).toHaveBeenCalledTimes(1);
	expect(s.result.current.view.error).toBe("Something went wrong. Try again.");
	expect(s.result.current.view.text).toBe("Buy milk");
	expect(s.result.current.open).toBe(true);

	const parsing = setup(M6_CAPS);
	parsing.type("Buy milk p1");
	await parsing.settle(
		parsing.parses[0] as Deferred<ConnectResult<ParseView>>,
		{ ok: false, error: "unauthorized" },
	);
	expect(parsing.onUnauthorized).toHaveBeenCalledTimes(1);
	expect(parsing.result.current.view.error).toBeUndefined();
});

test("REQ-005 a successful add refreshes Today and closes", async () => {
	const s = setup(PLAIN_CAPS);
	s.type("Buy milk");
	s.manual({ dueDate: TODAY });
	await s.submit();
	const task = taskOf({ dueDate: TODAY });
	await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
		ok: true,
		value: task,
	});
	expect(s.onAdded.mock.calls).toEqual([[task]]);
	expect(s.result.current.open).toBe(false);
	expect(s.result.current.added).toBeNull();
	act(() => s.result.current.show());
	expect(s.result.current.open).toBe(true);
	expect(s.result.current.view.text).toBe("");
	expect(s.result.current.view.manual).toEqual({});
	expect(s.result.current.view.error).toBeUndefined();
});

test("REQ-005 an undated or later add shows Added for 4 s", async () => {
	vi.useFakeTimers();
	expect(ADDED_MS).toBe(4000);
	for (const dueDate of [null, "2026-12-02", "2026-11-30"]) {
		const s = setup(PLAIN_CAPS);
		s.type("Buy milk");
		await s.submit();
		await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
			ok: true,
			value: taskOf({ dueDate }),
		});
		expect(s.result.current.added).toBe("Added “Buy milk”.");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(3999);
		});
		expect(s.result.current.added).toBe("Added “Buy milk”.");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1);
		});
		expect(s.result.current.added).toBeNull();
		s.unmount();
	}

	const again = setup(PLAIN_CAPS);
	again.type("Buy milk");
	await again.submit();
	await again.settle(again.creates[0] as Deferred<ConnectResult<TaskView>>, {
		ok: true,
		value: taskOf({ title: "Buy milk" }),
	});
	await act(async () => {
		await vi.advanceTimersByTimeAsync(3000);
	});
	act(() => again.result.current.show());
	again.type("Walk dog");
	await again.submit();
	await again.settle(again.creates[1] as Deferred<ConnectResult<TaskView>>, {
		ok: true,
		value: taskOf({ id: "task-2", title: "Walk dog" }),
	});
	expect(again.result.current.added).toBe("Added “Walk dog”.");
	await act(async () => {
		await vi.advanceTimersByTimeAsync(3999);
	});
	expect(again.result.current.added).toBe("Added “Walk dog”.");
	await act(async () => {
		await vi.advanceTimersByTimeAsync(1);
	});
	expect(again.result.current.added).toBeNull();
});

test("REQ-005 closing while submit waits for the parse leaves the next dialog usable", async () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p1");
	await s.submit();
	expect(s.result.current.view.pending).toBe(true);
	expect(s.create.mock.calls).toEqual([]);
	act(() => s.result.current.view.onCancel());
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "unreachable",
	});
	act(() => s.result.current.show());
	expect(s.result.current.view.pending).toBe(false);
	expect(s.create.mock.calls).toEqual([]);

	s.type("Buy milk p2");
	await s.settle(s.parses[1] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: parseReply("Buy milk p2", {
			title: "Buy milk",
			priority: 2,
			tokens: [{ kind: "priority", start: 9, end: 11 }],
		}),
	});
	await s.submit();
	expect(s.create.mock.calls).toEqual([[{ title: "Buy milk", priority: 2 }]]);
});

test("REQ-005 an edit while submit waits for the parse cancels that submit", async () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p1");
	await s.submit();
	expect(s.result.current.view.pending).toBe(true);
	s.type("Pay rent p2");
	expect(s.parses).toHaveLength(2);
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: false,
		error: "unreachable",
	});
	expect(s.create.mock.calls).toEqual([]);
	expect(s.result.current.view.pending).toBe(false);
	expect(s.result.current.open).toBe(true);
	expect(s.result.current.view.text).toBe("Pay rent p2");
	await s.settle(s.parses[1] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: parseReply("Pay rent p2", {
			title: "Pay rent",
			priority: 2,
			tokens: [{ kind: "priority", start: 9, end: 11 }],
		}),
	});
	await s.submit();
	expect(s.create.mock.calls).toEqual([[{ title: "Pay rent", priority: 2 }]]);

	const manual = setup(M6_CAPS);
	manual.type("Buy milk p1");
	await manual.submit();
	manual.manual({ priority: 3 });
	await manual.settle(manual.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: priorityReply("Buy milk p1", "Buy milk"),
	});
	expect(manual.create.mock.calls).toEqual([]);
	expect(manual.result.current.view.pending).toBe(false);
	expect(manual.result.current.view.manual).toEqual({ priority: 3 });
});

test("REQ-005 AC-24 a manual date keeps the parsed time in the picker", async () => {
	const s = setup(M6_CAPS);
	s.type("Call at 9");
	await s.settle(s.parses[0] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value: parseReply("Call at 9", {
			title: "Call",
			dueTime: "09:00",
			tokens: [{ kind: "time", start: 5, end: 9 }],
		}),
	});
	expect(s.result.current.view.parsed?.dueTime).toBeNull();
	expect(s.result.current.view.chips).toEqual([]);
	s.manual({ dueDate: "2026-12-01" });
	expect(s.result.current.view.parsed?.dueTime).toBe("09:00");
	expect(s.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Today",
		"09:00",
	]);
	await s.submit();
	expect(s.create.mock.calls).toEqual([
		[{ title: "Call", dueDate: "2026-12-01", dueTime: "09:00" }],
	]);
});

test("REQ-005 close calls cancelParse", () => {
	const s = setup(M6_CAPS);
	s.type("Pay rent p1");
	act(() => s.result.current.view.onCancel());
	expect(s.cancelParse).toHaveBeenCalledTimes(1);
	expect(s.result.current.open).toBe(false);
	s.unmount();
	expect(s.cancelParse).toHaveBeenCalledTimes(2);
});

test("REQ-005 a create that answers after close is still added", async () => {
	const s = setup(PLAIN_CAPS);
	s.type("Buy milk");
	await s.submit();
	act(() => s.result.current.view.onCancel());
	expect(s.result.current.open).toBe(false);
	const task = taskOf({ dueDate: null });
	await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
		ok: true,
		value: task,
	});
	expect(s.onAdded.mock.calls).toEqual([[task]]);
	expect(s.result.current.added).toBe("Added “Buy milk”.");
});

type Setup = ReturnType<typeof setup>;

function labelsOf(s: Setup) {
	const labels = s.result.current.view.labels;
	if (labels === undefined) throw new Error("the view has no labels");
	return labels;
}

function pick(s: Setup, name: string) {
	act(() => labelsOf(s).picker.onToggle(name));
}

function labelChips(s: Setup): string[] {
	return s.result.current.view.chips
		.filter((chip) => chip.kind === "label")
		.map((chip) => chip.text);
}

function reply(s: Setup, index: number, value: ParseView) {
	return s.settle(s.parses[index] as Deferred<ConnectResult<ParseView>>, {
		ok: true,
		value,
	});
}

test("REQ-005 AC-22 opening the dialog loads the labels once and hands them to the view", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	expect(detail.labels).toHaveBeenCalledTimes(1);
	await s.settle(detail.calls[0] as Deferred<ConnectResult<LabelCountView[]>>, {
		ok: true,
		value: [MONEY],
	});
	expect(labelsOf(s).known.map((label) => [label.name, label.color])).toEqual([
		["money", "green"],
	]);
	s.type("Pay rent @money");
	act(() => s.result.current.show());
	expect(detail.labels).toHaveBeenCalledTimes(1);
});

test("REQ-005 AC-23 chip @money and the saved body has labels ['money'] and a title without @money", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	s.type(SAMPLE);
	await reply(s, 0, sampleReply());
	expect(s.result.current.view.labels).toBeDefined();
	expect(s.result.current.view.chips.map((chip) => chip.text).at(-1)).toBe(
		"@money",
	);
	await s.submit();
	expect(s.create.mock.calls).toHaveLength(1);
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Pay rent #Home",
		dueDate: "2026-12-01",
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		priority: 1,
		labels: ["money"],
	});
});

test("REQ-010 AC-34 a server listing projects keeps #Home in the title with no project chip, highlight or #project hint", async () => {
	const detail = fakeDetail();
	const s = setup([...M7_CAPS, "projects"], { detail: detail.bridge });
	s.type(SAMPLE);
	await reply(s, 0, sampleReply());
	const view = s.result.current.view;
	expect(view.chips.filter((chip) => chip.kind === "project")).toEqual([]);
	expect(view.segments.filter((segment) => segment.kind === "project")).toEqual(
		[],
	);
	expect(view.hintText).toBe(
		"Type it the way you say it: dates, p1 to p4, @label.",
	);
	await s.submit();
	expect(s.create.mock.calls).toHaveLength(1);
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Pay rent #Home",
		dueDate: "2026-12-01",
		dueTime: "09:00",
		recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
		priority: 1,
		labels: ["money"],
	});
});

test("REQ-005 AC-24 Set labels adds 'calls' to the body", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	s.type(SAMPLE);
	await reply(s, 0, sampleReply());
	pick(s, "calls");
	expect(s.result.current.view.manual.labels).toEqual(["calls"]);
	expect(labelChips(s)).toEqual(["@money", "@calls"]);
	expect(labelsOf(s).picker.selected).toEqual(["calls"]);
	pick(s, "calls");
	expect(s.result.current.view.manual).toEqual({});
	expect(labelsOf(s).picker.selected).toEqual([]);
	expect(labelChips(s)).toEqual(["@money"]);
	pick(s, "calls");
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toMatchObject({
		labels: ["money", "calls"],
	});
});

test("REQ-005 AC-24 New label adds the name to the body and creates no label", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	s.type("Water plants");
	await reply(s, 0, parseReply("Water plants"));
	act(() => labelsOf(s).picker.onCreate("errands"));
	expect(s.result.current.view.manual.labels).toEqual(["errands"]);
	expect(s.result.current.view.chips.at(-1)?.text).toBe("@errands");
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Water plants",
		labels: ["errands"],
	});
	expect(detail.createLabel).not.toHaveBeenCalled();
});

test("REQ-005 AC-24 calendar day and Repeat every day are saved", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	expect(s.result.current.view.calendar?.month).toBe("2026-12");
	act(() => s.result.current.view.calendar?.onMonthChange("2027-01"));
	expect(s.result.current.view.calendar?.month).toBe("2027-01");
	s.type("Water plants");
	await reply(s, 0, parseReply("Water plants"));
	s.manual({ dueDate: "2026-12-07", recurrence: "FREQ=DAILY" });
	expect(s.result.current.view.repeat?.rule).toBe("FREQ=DAILY");
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Water plants",
		dueDate: "2026-12-07",
		recurrence: "FREQ=DAILY",
	});
});

test("REQ-005 hint names @label only with task-detail", () => {
	const hint = "Type it the way you say it: dates, p1 to p4, @label.";
	const web = setup(M7_CAPS, { detail: fakeDetail().bridge });
	expect(web.result.current.view.hintText).toBe(hint);
	const desktop = setup(M7_CAPS, {
		detail: fakeDetail().bridge,
		shortcutHint: true,
	});
	expect(desktop.result.current.view.hintText).toBe(
		`${hint} The shortcut works from any app while WAW Tasks is running.`,
	);
	const m6 = setup(M6_CAPS, { detail: fakeDetail().bridge });
	expect(m6.result.current.view.hintText).toBe(
		"Type it the way you say it: dates, p1 to p4.",
	);
});

test("REQ-010 AC-34 without task-detail: no labels, description or parentId key; no @label highlight, chip or Set labels; no calendar; no Repeat link; the M6 hint", async () => {
	const detail = fakeDetail();
	const s = setup(M6_CAPS, { detail: detail.bridge });
	expect(detail.labels).not.toHaveBeenCalled();
	s.type(SAMPLE);
	await reply(s, 0, sampleReply());
	const view = s.result.current.view;
	expect(view.labels).toBeUndefined();
	expect(view.calendar).toBeUndefined();
	expect(view.repeat).toBeUndefined();
	expect(view.hintText).toBe("Type it the way you say it: dates, p1 to p4.");
	expect(view.segments.filter((segment) => segment.kind === "label")).toEqual(
		[],
	);
	expect(labelChips(s)).toEqual([]);
	await s.submit();
	const body = s.create.mock.calls[0]?.[0] ?? {};
	expect(Object.keys(body).sort()).toEqual([
		"dueDate",
		"dueTime",
		"priority",
		"recurrence",
		"title",
	]);
	expect(s.create.mock.calls[0]?.[0].title).toBe("Pay rent #Home @money");
	s.unmount();

	const withDetail = fakeDetail();
	const m7 = setup(M7_CAPS, { detail: withDetail.bridge });
	expect(withDetail.labels).toHaveBeenCalledTimes(1);
	expect(m7.result.current.view.labels).toBeDefined();
});

test("REQ-007 AC-28 unauthorized from labels runs the recheck", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	await s.settle(detail.calls[0] as Deferred<ConnectResult<LabelCountView[]>>, {
		ok: false,
		error: "unauthorized",
	});
	expect(s.onUnauthorized).toHaveBeenCalledTimes(1);
	expect(labelsOf(s).known).toEqual([]);
});

test("a labels reply for an earlier opening is ignored", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	act(() => s.result.current.view.onCancel());
	act(() => s.result.current.show());
	expect(detail.labels).toHaveBeenCalledTimes(2);
	await s.settle(detail.calls[1] as Deferred<ConnectResult<LabelCountView[]>>, {
		ok: true,
		value: [],
	});
	await s.settle(detail.calls[0] as Deferred<ConnectResult<LabelCountView[]>>, {
		ok: true,
		value: [MONEY],
	});
	expect(labelsOf(s).known).toEqual([]);
});

test("REQ-005 AC-24 the 20-label limit counts typed and picked labels", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	s.type("x @a @b");
	await reply(
		s,
		0,
		parseReply("x @a @b", {
			title: "x",
			labels: ["a", "b"],
			tokens: [
				{ kind: "label", start: 2, end: 4 },
				{ kind: "label", start: 5, end: 7 },
			],
		}),
	);
	for (const name of [
		"p01",
		"p02",
		"p03",
		"p04",
		"p05",
		"p06",
		"p07",
		"p08",
		"p09",
		"p10",
		"p11",
		"p12",
		"p13",
		"p14",
		"p15",
		"p16",
		"p17",
		"p18",
	]) {
		pick(s, name);
	}
	const picked = [
		"p01",
		"p02",
		"p03",
		"p04",
		"p05",
		"p06",
		"p07",
		"p08",
		"p09",
		"p10",
		"p11",
		"p12",
		"p13",
		"p14",
		"p15",
		"p16",
		"p17",
		"p18",
	];
	expect(s.result.current.view.manual.labels).toEqual(picked);

	// 2 typed + 18 picked is the limit: a further label is not added.
	pick(s, "t");
	expect(s.result.current.view.manual.labels).toEqual(picked);

	// A picked name equal to a typed one (any case) is one label, not two.
	pick(s, "p18");
	pick(s, "A");
	pick(s, "t");
	expect(labelChips(s)).toHaveLength(20);
	expect(labelChips(s)).toContain("@t");
	pick(s, "u");
	expect(labelChips(s)).toHaveLength(20);
	expect(labelChips(s)).not.toContain("@u");
	expect(s.result.current.view.manual.labels).not.toContain("u");
});

function chipTexts(s: Setup, kind: string): string[] {
	return s.result.current.view.chips
		.filter((chip) => chip.kind === kind)
		.map((chip) => chip.text);
}

test("REQ-005 AC-23 the label chips are exactly the labels that are saved", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	pick(s, "zeta");
	const typed = [
		"a1",
		"a2",
		"a3",
		"a4",
		"a5",
		"a6",
		"a7",
		"a8",
		"a9",
		"a10",
		"a11",
		"a12",
		"a13",
		"a14",
		"a15",
		"a16",
		"a17",
		"a18",
		"a19",
		"a20",
	];
	const text =
		"x @a1 @a2 @a3 @a4 @a5 @a6 @a7 @a8 @a9 @a10 @a11 @a12 @a13 @a14 @a15 @a16 @a17 @a18 @a19 @a20";
	s.type(text);
	await reply(
		s,
		0,
		parseReply(text, {
			title: "x",
			labels: typed,
			tokens: [
				{ kind: "label", start: 2, end: 5 },
				{ kind: "label", start: 6, end: 9 },
				{ kind: "label", start: 10, end: 13 },
				{ kind: "label", start: 14, end: 17 },
				{ kind: "label", start: 18, end: 21 },
				{ kind: "label", start: 22, end: 25 },
				{ kind: "label", start: 26, end: 29 },
				{ kind: "label", start: 30, end: 33 },
				{ kind: "label", start: 34, end: 37 },
				{ kind: "label", start: 38, end: 42 },
				{ kind: "label", start: 43, end: 47 },
				{ kind: "label", start: 48, end: 52 },
				{ kind: "label", start: 53, end: 57 },
				{ kind: "label", start: 58, end: 62 },
				{ kind: "label", start: 63, end: 67 },
				{ kind: "label", start: 68, end: 72 },
				{ kind: "label", start: 73, end: 77 },
				{ kind: "label", start: 78, end: 82 },
				{ kind: "label", start: 83, end: 87 },
				{ kind: "label", start: 88, end: 92 },
			],
		}),
	);
	expect(chipTexts(s, "label")).toEqual([
		"@a1",
		"@a2",
		"@a3",
		"@a4",
		"@a5",
		"@a6",
		"@a7",
		"@a8",
		"@a9",
		"@a10",
		"@a11",
		"@a12",
		"@a13",
		"@a14",
		"@a15",
		"@a16",
		"@a17",
		"@a18",
		"@a19",
		"@a20",
	]);
	await s.submit();
	expect(s.create.mock.calls[0]?.[0].labels).toEqual([
		"a1",
		"a2",
		"a3",
		"a4",
		"a5",
		"a6",
		"a7",
		"a8",
		"a9",
		"a10",
		"a11",
		"a12",
		"a13",
		"a14",
		"a15",
		"a16",
		"a17",
		"a18",
		"a19",
		"a20",
	]);
});

test("REQ-005 AC-24 the recurrence chip follows the Repeat choice", async () => {
	const detail = fakeDetail();
	const s = setup(M7_CAPS, { detail: detail.bridge });
	s.type("Pay rent every week");
	await reply(
		s,
		0,
		parseReply("Pay rent every week", {
			title: "Pay rent",
			dueDate: TODAY,
			recurrence: { rule: "FREQ=WEEKLY", text: "Every week" },
			tokens: [{ kind: "recurrence", start: 9, end: 19 }],
		}),
	);
	expect(chipTexts(s, "recurrence")).toEqual(["Every week"]);
	s.manual({ recurrence: "FREQ=DAILY" });
	expect(chipTexts(s, "recurrence")).toEqual(["Every day"]);
	expect(s.result.current.view.repeat?.rule).toBe("FREQ=DAILY");
	s.manual({ recurrence: "none" });
	expect(chipTexts(s, "recurrence")).toEqual([]);
});

function homeReply(): ParseView {
	return parseReply("Buy milk #Home", {
		title: "Buy milk",
		project: "Home",
		tokens: [{ kind: "project", start: 9, end: 14 }],
	});
}

function projectSegments(s: Setup) {
	return s.result.current.view.segments.filter(
		(segment) => segment.kind === "project",
	);
}

const SAMPLE_BODY: NewTaskInput = {
	title: "Pay rent",
	dueDate: "2026-12-01",
	dueTime: "09:00",
	recurrence: "FREQ=MONTHLY;BYMONTHDAY=1",
	priority: 1,
	labels: ["money"],
};

test.each([
	{
		label: "projects listed",
		caps: PROJECTS_CAPS,
		body: { ...SAMPLE_BODY, projectId: HOME } as NewTaskInput,
		chips: ["Home"],
		projectSegments: 1,
		hint: "Type it the way you say it: dates, p1 to p4, #project, @label.",
	},
	{
		label: "projects not listed",
		caps: M7_CAPS,
		body: { ...SAMPLE_BODY, title: "Pay rent #Home" } as NewTaskInput,
		chips: [] as string[],
		projectSegments: 0,
		hint: "Type it the way you say it: dates, p1 to p4, @label.",
	},
])(
	"REQ-005 AC-21 REQ-010 AC-34 #Home sends projectId only when the server lists projects ($label)",
	async ({ caps, body, chips, projectSegments: segmentCount, hint }) => {
		const { option } = projectsOption([HOME_CHOICE], HOME);
		const s = setup(caps, { detail: fakeDetail().bridge, projects: option });
		s.type(SAMPLE);
		await reply(s, 0, sampleReply());
		expect(chipTexts(s, "project")).toEqual(chips);
		expect(projectSegments(s)).toHaveLength(segmentCount);
		expect(s.result.current.view.hintText).toBe(hint);
		await s.submit();
		expect(s.create.mock.calls).toHaveLength(1);
		expect(s.create.mock.calls[0]?.[0]).toStrictEqual(body);
	},
);

test("REQ-005 AC-22 AC-23 #Home highlights with red and the chip Home carries red", async () => {
	const { option } = projectsOption([HOME_CHOICE], null);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk #Home");
	await reply(s, 0, homeReply());
	expect(s.result.current.view.segments).toContainEqual({
		text: "#Home",
		kind: "project",
		color: "red",
	});
	expect(s.result.current.view.chips).toContainEqual({
		kind: "project",
		text: "Home",
		color: "red",
	});
});

test("REQ-005 AC-22 #Nowhere stays in the title with no highlight or chip and saves to the default", async () => {
	const { option } = projectsOption([HOME_CHOICE], HOME);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk #Nowhere");
	await reply(
		s,
		0,
		parseReply("Buy milk #Nowhere", {
			title: "Buy milk",
			project: "Nowhere",
			tokens: [{ kind: "project", start: 9, end: 17 }],
		}),
	);
	expect(projectSegments(s)).toEqual([]);
	expect(chipTexts(s, "project")).toEqual([]);
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Buy milk #Nowhere",
		projectId: HOME,
	});
});

test.each([
	{
		label: "project",
		def: HOME as string | null,
		expected: { title: "Buy milk", projectId: HOME } as NewTaskInput,
	},
	{
		label: "Today",
		def: null as string | null,
		expected: { title: "Buy milk" } as NewTaskInput,
	},
])(
	"REQ-005 AC-21 the default projectId follows the route: a project sends its id, Today none ($label)",
	async ({ def, expected }) => {
		const { option } = projectsOption([HOME_CHOICE], def);
		const s = setup(PROJECTS_CAPS, { projects: option });
		s.type("Buy milk");
		await reply(s, 0, parseReply("Buy milk"));
		await s.submit();
		expect(s.create.mock.calls[0]?.[0]).toStrictEqual(expected);
	},
);

test("REQ-005 AC-21 a matched #Home overrides the default", async () => {
	const { option } = projectsOption([HOME_CHOICE, WORK_CHOICE], WORK);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk #Home");
	await reply(s, 0, homeReply());
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Buy milk",
		projectId: HOME,
	});
});

test("REQ-005 the default and the choices are read when saving", async () => {
	const { option, state } = projectsOption([HOME_CHOICE], null);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk");
	await reply(s, 0, parseReply("Buy milk"));
	state.def = HOME;
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Buy milk",
		projectId: HOME,
	});

	const gone = projectsOption([HOME_CHOICE], null);
	const later = setup(PROJECTS_CAPS, { projects: gone.option });
	later.type("Buy milk #Home");
	await reply(later, 0, homeReply());
	expect(projectSegments(later)).toEqual([
		{ text: "#Home", kind: "project", color: "red" },
	]);
	gone.state.choices = [];
	gone.state.def = WORK;
	await later.submit();
	expect(later.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Buy milk #Home",
		projectId: WORK,
	});
});

test("REQ-005 a list that arrives after the parse re-matches #Home", async () => {
	const { option, state } = projectsOption([], null);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk #Home");
	await reply(s, 0, homeReply());
	expect(projectSegments(s)).toEqual([]);
	state.choices = [HOME_CHOICE];
	s.rerender();
	expect(projectSegments(s)).toEqual([
		{ text: "#Home", kind: "project", color: "red" },
	]);
});

test("REQ-005 the hint names #project with projects", () => {
	const { option } = projectsOption([HOME_CHOICE], null);
	const s = setup(PROJECTS_CAPS, {
		detail: fakeDetail().bridge,
		projects: option,
	});
	expect(s.result.current.view.hintText).toBe(
		"Type it the way you say it: dates, p1 to p4, #project, @label.",
	);
});

test("REQ-005 a refused save shows the T13 text only when a project was sent", async () => {
	expect(PROJECT_GONE_TEXT).toBe(
		"Couldn't add the task. The project is no longer available.",
	);
	const rows = [
		{
			label: "refused with a project",
			text: "Buy milk #Home",
			error: "invalid-response",
			line: "Couldn't add the task. The project is no longer available.",
			body: { title: "Buy milk", projectId: HOME },
		},
		{
			label: "refused without a project",
			text: "Buy milk",
			error: "invalid-response",
			line: "Something went wrong. Try again.",
			body: { title: "Buy milk" },
		},
		{
			label: "unreachable with a project",
			text: "Buy milk #Home",
			error: "unreachable",
			line: "The server did not answer. Try again.",
			body: { title: "Buy milk", projectId: HOME },
		},
	] as const;
	for (const row of rows) {
		const { option } = projectsOption([HOME_CHOICE], null);
		const s = setup(PROJECTS_CAPS, { projects: option });
		s.type(row.text);
		await reply(
			s,
			0,
			row.text === "Buy milk #Home" ? homeReply() : parseReply(row.text),
		);
		await s.submit();
		expect({
			label: row.label,
			body: s.create.mock.calls[0]?.[0],
		}).toStrictEqual({ label: row.label, body: row.body });
		await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
			ok: false,
			error: row.error,
		});
		expect({ label: row.label, error: s.result.current.view.error }).toEqual({
			label: row.label,
			error: row.line,
		});
		expect(s.result.current.view.text).toBe(row.text);
		expect(s.result.current.open).toBe(true);
		expect(s.result.current.view.pending).toBe(false);
		s.unmount();
	}
});

test("REQ-005 after the refusal, with Home gone from the choices, the retry saves #Home in the title to the default", async () => {
	const { option, state } = projectsOption([HOME_CHOICE], null);
	const s = setup(PROJECTS_CAPS, { projects: option });
	s.type("Buy milk #Home");
	await reply(s, 0, homeReply());
	await s.submit();
	await s.settle(s.creates[0] as Deferred<ConnectResult<TaskView>>, {
		ok: false,
		error: "invalid-response",
	});
	expect(s.result.current.view.error).toBe(
		"Couldn't add the task. The project is no longer available.",
	);
	state.choices = [];
	s.rerender();
	await s.submit();
	expect(s.create.mock.calls).toHaveLength(2);
	const retry = s.create.mock.calls[1]?.[0] ?? {};
	expect(retry).toStrictEqual({ title: "Buy milk #Home" });
	expect("projectId" in retry).toBe(false);
});

const THURSDAY = "2026-11-26";

test("REQ-005 AC-23 a default day shows the date chip Thu 26 Nov first", async () => {
	const s = setup(M6_CAPS, { dueDates: { defaultDueDate: () => THURSDAY } });
	s.type("Call Anna p1");
	await reply(s, 0, priorityReply("Call Anna p1", "Call Anna"));

	expect(s.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Thu 26 Nov",
		"Priority 1",
	]);
	expect(s.result.current.view.chips[0]?.kind).toBe("date");
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Call Anna",
		priority: 1,
		dueDate: THURSDAY,
	});
});

test("REQ-005 AC-21 a typed date replaces the default chip and is saved", async () => {
	const s = setup(M6_CAPS, { dueDates: { defaultDueDate: () => THURSDAY } });
	s.type("Call Anna tomorrow");
	await reply(
		s,
		0,
		parseReply("Call Anna tomorrow", {
			title: "Call Anna",
			dueDate: "2026-12-02",
			tokens: [{ kind: "date", start: 10, end: 18 }],
		}),
	);

	expect(s.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Tomorrow",
	]);
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Call Anna",
		dueDate: "2026-12-02",
	});

	const manual = setup(M6_CAPS, {
		dueDates: { defaultDueDate: () => THURSDAY },
	});
	manual.type("Call Anna");
	await reply(manual, 0, parseReply("Call Anna"));
	expect(manual.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Thu 26 Nov",
	]);
	manual.manual({ dueDate: "2026-12-03" });
	expect(manual.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Thu 3 Dec",
	]);
	await manual.submit();
	expect(manual.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Call Anna",
		dueDate: "2026-12-03",
	});
});

test("REQ-005 the default day is read at show and kept for the session", async () => {
	const state = { day: THURSDAY as string | null };
	const s = setup(M6_CAPS, { dueDates: { defaultDueDate: () => state.day } });
	state.day = "2026-11-27";
	s.type("Call Anna");
	await reply(s, 0, parseReply("Call Anna"));

	expect(s.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Thu 26 Nov",
	]);
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Call Anna",
		dueDate: THURSDAY,
	});

	const none = setup(M6_CAPS, { dueDates: { defaultDueDate: () => null } });
	none.type("Call Anna");
	await reply(none, 0, parseReply("Call Anna"));
	expect(none.result.current.view.chips).toEqual([]);
});

test("REQ-005 AC-23 a typed time with the default day shows both chips Thu 26 Nov and 09:00 and saves both", async () => {
	const s = setup(M6_CAPS, { dueDates: { defaultDueDate: () => THURSDAY } });
	s.type("Call Anna at 9:00");
	await reply(
		s,
		0,
		parseReply("Call Anna at 9:00", {
			title: "Call Anna",
			dueTime: "09:00",
			tokens: [{ kind: "time", start: 10, end: 17 }],
		}),
	);

	expect(s.result.current.view.chips.map((chip) => chip.text)).toEqual([
		"Thu 26 Nov",
		"09:00",
	]);
	await s.submit();
	expect(s.create.mock.calls[0]?.[0]).toStrictEqual({
		title: "Call Anna",
		dueDate: THURSDAY,
		dueTime: "09:00",
	});
});
