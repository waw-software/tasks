import type { QuickAddTasks } from "@waw/api-contract/connect";
import {
	dueDayLabel,
	type HighlightSegment,
	highlightSegments,
	type ManualDateChoice,
	type ManualFields,
	manualDueDate,
	type ParseView,
	type QuickAddChip,
	type QuickAddTokenKind,
	quickAddChips,
	shownKinds,
	type TaskView,
	type TitleError,
	taskInputOf,
} from "@waw/api-contract/today";
import { useEffect, useReducer, useRef } from "react";
import { connectErrorText } from "../connect/connect-text";
import { QUICK_ADD_HINT, type QuickAddSheetProps } from "./QuickAddSheet";

export const NOTICE_MS = 4000;

const FAILED_TEXT = "Something went wrong. Try again.";

export const TITLE_ERROR_TEXT: Record<TitleError, string> = {
	blank: "Type a title for the task.",
	"too-long": "The title is too long. Use at most 500 characters.",
	"control-character": "The title has characters that cannot be saved.",
	malformed: "The title has characters that cannot be saved.",
};

export type QuickAddActions = {
	open(): void;
	setText(text: string): void;
	chooseDate(choice: ManualDateChoice): void;
	choosePriority(priority: 1 | 2 | 3 | 4): void;
	submit(): void;
};

export type UseQuickAddOptions = {
	tasks: QuickAddTasks;
	hasCapability(name: string): boolean;
	today(): string;
	onUnauthorized(): Promise<void>;
	onAdded(): void;
};

export type QuickAdd = {
	sheet: QuickAddSheetProps;
	sheetKey: number;
	notice: string | null;
	actions: QuickAddActions;
};

/** The chips of what will be saved: the parsed values of the current text under the manual fields. */
export function understoodChips(
	view: ParseView | null,
	text: string,
	manual: ManualFields,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
	today: string,
): QuickAddChip[] {
	if (!quickAdd) return [];
	const parsed = view !== null && view.text === text ? view : null;
	const kinds = new Set<QuickAddTokenKind>();
	if (parsed !== null) {
		for (const segment of highlightSegments(text, parsed.tokens, shown)) {
			if (segment.kind !== null) kinds.add(segment.kind);
		}
	}
	const parsedDate =
		parsed !== null && (kinds.has("date") || kinds.has("recurrence"))
			? parsed.dueDate
			: null;
	const dueDate =
		manual.dueDate === "none" ? null : (manual.dueDate ?? parsedDate);
	const recurrence =
		parsed === null || manual.dueDate === "none" || !kinds.has("recurrence")
			? null
			: parsed.recurrence;
	const dueTime =
		manual.dueTime === "none" || dueDate === null
			? null
			: (manual.dueTime ??
				(parsed !== null && kinds.has("time") ? parsed.dueTime : null));
	const priority =
		manual.priority ??
		(parsed !== null && kinds.has("priority") ? parsed.priority : null);

	const chips: QuickAddChip[] = [];
	if (dueDate !== null && (manual.dueDate !== undefined || kinds.has("date"))) {
		chips.push({ kind: "date", text: dueDayLabel(dueDate, today) });
	}
	if (recurrence !== null) {
		chips.push({ kind: "recurrence", text: recurrence.text });
	}
	if (dueTime !== null) chips.push({ kind: "time", text: dueTime });
	if (priority !== null) {
		chips.push({ kind: "priority", text: `Priority ${priority}`, priority });
	}
	if (parsed !== null) {
		for (const chip of quickAddChips(parsed, today, shown)) {
			if (chip.kind === "project" || chip.kind === "label") chips.push(chip);
		}
	}
	return chips;
}

type State = {
	open: boolean;
	text: string;
	manual: ManualFields;
	view: ParseView | null;
	error: string | null;
	pending: boolean;
	notice: string | null;
	day: string;
	sheetKey: number;
};

type Machine = {
	state: State;
	options: UseQuickAddOptions;
	seq: number;
	inflight: string | null;
	waitingSubmit: boolean;
	/** A create is in flight; it locks submit until it settles, even after the sheet closes. */
	creating: boolean;
	/** The sheet generation the in-flight create was sent from. */
	createGen: number;
	/** Bumped by open() and onCancel: tells a create's reply whether its sheet is still the current one. */
	gen: number;
	noticeTimer: ReturnType<typeof setTimeout> | null;
	live: boolean;
	actions: QuickAddActions;
	onCancel(): void;
	onManualChange(manual: ManualFields): void;
	rerender(): void;
};

function createMachine(
	options: UseQuickAddOptions,
	rerender: () => void,
): Machine {
	const machine: Machine = {
		state: {
			open: false,
			text: "",
			manual: {},
			view: null,
			error: null,
			pending: false,
			notice: null,
			day: options.today(),
			sheetKey: 0,
		},
		options,
		seq: 0,
		inflight: null,
		waitingSubmit: false,
		creating: false,
		createGen: 0,
		gen: 0,
		noticeTimer: null,
		live: true,
		rerender,
		actions: {
			open: () => undefined,
			setText: () => undefined,
			chooseDate: () => undefined,
			choosePriority: () => undefined,
			submit: () => undefined,
		},
		onCancel: () => undefined,
		onManualChange: () => undefined,
	};
	const m = machine;
	const set = (patch: Partial<State>) => {
		m.state = { ...m.state, ...patch };
		if (m.live) m.rerender();
	};
	const quickAdd = () => m.options.hasCapability("quick-add");
	const shown = () => shownKinds(m.options.hasCapability);

	const cancelParse = () => {
		m.seq += 1;
		m.inflight = null;
		m.options.tasks.cancelParse().catch(() => undefined);
	};

	const showNotice = (title: string) => {
		if (m.noticeTimer !== null) clearTimeout(m.noticeTimer);
		set({ notice: `Added “${title}”.` });
		m.noticeTimer = setTimeout(() => {
			m.noticeTimer = null;
			set({ notice: null });
		}, NOTICE_MS);
	};

	const created = (value: TaskView, current: boolean) => {
		m.options.onAdded();
		if (current) {
			cancelParse();
			set({ open: false, text: "", manual: {}, view: null, pending: false });
		} else {
			set({ pending: m.waitingSubmit });
		}
		if (value.dueDate === null || value.dueDate !== m.options.today()) {
			showNotice(value.title);
		}
	};

	const create = () => {
		const { text, manual, view } = m.state;
		const input = taskInputOf(view, text, manual, shown(), quickAdd());
		if ("error" in input) {
			set({ error: TITLE_ERROR_TEXT[input.error], pending: false });
			return;
		}
		m.creating = true;
		const mine = m.gen;
		m.createGen = mine;
		const settled = (): boolean => {
			m.creating = false;
			return mine === m.gen;
		};
		// A reply after the sheet was closed never touches the current sheet.
		const fail = (message: string, current: boolean) =>
			set(
				current
					? { error: message, pending: false }
					: { pending: m.waitingSubmit },
			);
		m.options.tasks.create(input).then(
			(result) => {
				if (!m.live) return;
				const current = settled();
				if (result.ok) {
					created(result.value, current);
				} else if (result.error === "unauthorized") {
					void m.options.onUnauthorized();
					fail(FAILED_TEXT, current);
				} else if (result.error === "unreachable") {
					fail(connectErrorText("unreachable"), current);
				} else {
					fail(FAILED_TEXT, current);
				}
			},
			() => {
				if (m.live) fail(FAILED_TEXT, settled());
			},
		);
	};

	const startParse = (text: string) => {
		m.seq += 1;
		const mine = m.seq;
		m.inflight = text;
		const settle = (view: ParseView | null, unauthorized: boolean) => {
			if (!m.live || mine !== m.seq) return;
			m.inflight = null;
			if (unauthorized) void m.options.onUnauthorized();
			if (view !== null && view.text === m.state.text) set({ view });
			if (m.waitingSubmit) {
				m.waitingSubmit = false;
				create();
			}
		};
		m.options.tasks.parse({ text, date: m.options.today() }).then(
			(result) =>
				result.ok
					? settle(result.value, false)
					: settle(null, result.error === "unauthorized"),
			() => settle(null, false),
		);
	};

	m.actions = {
		open: () => {
			m.waitingSubmit = false;
			m.gen += 1;
			set({
				open: true,
				text: "",
				manual: {},
				view: null,
				error: null,
				pending: m.creating,
				day: m.options.today(),
				sheetKey: m.state.sheetKey + 1,
			});
		},
		setText: (next) => {
			if (!m.state.open || (m.creating && m.createGen === m.gen)) return;
			if (m.waitingSubmit) {
				m.waitingSubmit = false;
				set({ pending: false });
			}
			set({ text: next, error: null });
			if (!quickAdd()) return;
			if (next.trim() === "") {
				cancelParse();
				set({ view: null });
				return;
			}
			startParse(next);
		},
		chooseDate: (choice) => {
			if (!m.state.open) return;
			const due = manualDueDate(choice, m.state.day);
			set({
				manual: {
					...m.state.manual,
					...(due === null ? {} : { dueDate: due }),
				},
			});
		},
		choosePriority: (priority) => {
			if (!m.state.open) return;
			set({ manual: { ...m.state.manual, priority } });
		},
		submit: () => {
			const { open, pending, text, view } = m.state;
			if (!open || pending || m.creating || text.trim() === "") return;
			set({ pending: true });
			if (quickAdd() && (view === null || view.text !== text)) {
				m.waitingSubmit = true;
				if (m.inflight !== text) startParse(text);
				return;
			}
			create();
		},
	};
	m.onCancel = () => {
		cancelParse();
		m.waitingSubmit = false;
		m.gen += 1;
		set({ open: false, pending: false });
	};
	m.onManualChange = (manual) => set({ manual });
	return machine;
}

export function useQuickAdd(options: UseQuickAddOptions): QuickAdd {
	const [, rerender] = useReducer((count: number) => count + 1, 0);
	const ref = useRef<Machine | null>(null);
	if (ref.current === null) ref.current = createMachine(options, rerender);
	const machine = ref.current;
	machine.options = options;

	useEffect(() => {
		machine.live = true;
		return () => {
			machine.live = false;
			if (machine.noticeTimer !== null) clearTimeout(machine.noticeTimer);
			machine.seq += 1;
			machine.inflight = null;
			machine.options.tasks.cancelParse().catch(() => undefined);
		};
	}, [machine]);

	const { state } = machine;
	const quickAdd = options.hasCapability("quick-add");
	const shown = shownKinds(options.hasCapability);
	const { text, view } = state;

	let segments: HighlightSegment[];
	if (!quickAdd || view === null) {
		segments = highlightSegments(text, [], shown);
	} else if (view.text === text) {
		segments = highlightSegments(text, view.tokens, shown);
	} else {
		const kept = view.tokens.filter(
			(token) =>
				text.slice(token.start, token.end) ===
				view.text.slice(token.start, token.end),
		);
		segments = highlightSegments(text, kept, shown);
	}

	const sheet: QuickAddSheetProps = {
		open: state.open,
		text,
		onTextChange: machine.actions.setText,
		segments,
		chips: understoodChips(
			view,
			text,
			state.manual,
			shown,
			quickAdd,
			state.day,
		),
		manual: state.manual,
		onManualChange: machine.onManualChange,
		showTime: quickAdd,
		today: state.day,
		hintText: QUICK_ADD_HINT,
		pending: state.pending,
		onSubmit: machine.actions.submit,
		onCancel: machine.onCancel,
		...(state.error === null ? {} : { error: state.error }),
	};
	return {
		sheet,
		sheetKey: state.sheetKey,
		notice: state.notice,
		actions: machine.actions,
	};
}
