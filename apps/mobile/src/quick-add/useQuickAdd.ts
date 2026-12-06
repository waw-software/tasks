import type { TaskDetailBridge, TasksBridge } from "@waw/api-contract/connect";
import {
	dueDayLabel,
	type HighlightSegment,
	highlightSegments,
	type LabelCountView,
	labelKey,
	type ManualDateChoice,
	type ManualFields,
	manualDueDate,
	matchProject,
	type ParseView,
	type ProjectChoice,
	type QuickAddChip,
	type QuickAddTokenKind,
	quickAddChips,
	quickAddHint,
	recurrenceText,
	shownKinds,
	type TaskView,
	type TitleError,
	taskInputOf,
} from "@waw/api-contract/today";
import { useEffect, useReducer, useRef } from "react";
import { connectErrorText } from "../connect/connect-text";
import type { QuickAddPicker, QuickAddSheetProps } from "./QuickAddSheet";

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
	/** Opens the date picker of the open sheet; no date is picked. */
	openDate(): void;
	/** Adds a label to the manual labels; ignored without `detail` or an open sheet. */
	addLabel(name: string): void;
};

export type UseQuickAddOptions = {
	tasks: TasksBridge;
	hasCapability(name: string): boolean;
	today(): string;
	onUnauthorized(): Promise<void>;
	onAdded(): void;
	/** Present only with the capability task-detail. */
	detail?: TaskDetailBridge;
	/** Present when #project is understood; without it quick add is as before. */
	projects?: {
		choices(): ProjectChoice[];
		/** The open live project's id; null otherwise. */
		defaultProjectId(): string | null;
		/** A re-read: true live, false gone, null could not check. */
		isLive?(projectId: string): Promise<boolean | null>;
	};
	/** Given with the Upcoming tab: the day pressed there is the due date of a task with no date. */
	dueDates?: {
		/** The pressed day when Upcoming is open; null elsewhere. Read when the sheet opens. */
		defaultDueDate(): string | null;
	};
};

export const PROJECT_GONE_TEXT =
	"Couldn't add the task. The project is no longer available.";

/** The token kinds shown: #project only when the app passes its live projects. */
function shownOf(options: UseQuickAddOptions): ReadonlySet<QuickAddTokenKind> {
	const kinds = shownKinds(options.hasCapability);
	if (options.projects !== undefined) return kinds;
	return new Set([...kinds].filter((kind) => kind !== "project"));
}

/** The parse with only a #project that names a live project; null view stays null. */
function matchedOf(
	options: UseQuickAddOptions,
	view: ParseView | null,
): { view: ParseView | null; project: ProjectChoice | null } {
	if (view === null || options.projects === undefined) {
		return { view, project: null };
	}
	return matchProject(view, options.projects.choices());
}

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
	project?: ProjectChoice | null,
	defaultDue?: string | null,
): QuickAddChip[] {
	if (!quickAdd) return [];
	const parsed = view !== null && view.text === text ? view : null;
	const kinds = new Set<QuickAddTokenKind>();
	if (parsed !== null) {
		for (const segment of highlightSegments(
			text,
			parsed.tokens,
			shown,
			project,
		)) {
			if (segment.kind !== null) kinds.add(segment.kind);
		}
	}
	const parsedDate =
		parsed !== null && (kinds.has("date") || kinds.has("recurrence"))
			? parsed.dueDate
			: null;
	// The default day gives the date only when neither the user nor the text does.
	const usesDefault =
		manual.dueDate === undefined && parsedDate === null && !!defaultDue;
	const dueDate =
		manual.dueDate === "none"
			? null
			: (manual.dueDate ?? parsedDate ?? (usesDefault ? defaultDue : null));
	const parsedRecurrence =
		parsed === null || manual.dueDate === "none" || !kinds.has("recurrence")
			? null
			: parsed.recurrence;
	const recurrence =
		manual.recurrence === "none" || manual.dueDate === "none"
			? null
			: manual.recurrence !== undefined
				? { text: recurrenceText(manual.recurrence) ?? "Custom" }
				: parsedRecurrence;
	const dueTime =
		manual.dueTime === "none" || dueDate === null
			? null
			: (manual.dueTime ??
				(parsed !== null && kinds.has("time") ? parsed.dueTime : null));
	const priority =
		manual.priority ??
		(parsed !== null && kinds.has("priority") ? parsed.priority : null);

	const chips: QuickAddChip[] = [];
	if (
		dueDate !== null &&
		(manual.dueDate !== undefined || kinds.has("date") || usesDefault)
	) {
		chips.push({ kind: "date", text: dueDayLabel(dueDate, today) });
	}
	if (recurrence !== null) {
		chips.push({ kind: "recurrence", text: recurrence.text });
	}
	if (dueTime !== null) chips.push({ kind: "time", text: dueTime });
	if (priority !== null) {
		chips.push({ kind: "priority", text: `Priority ${priority}`, priority });
	}
	const seen = new Set<string>();
	if (parsed !== null) {
		for (const chip of quickAddChips(parsed, today, shown, project)) {
			if (chip.kind === "project" || chip.kind === "label") chips.push(chip);
			if (chip.kind === "label")
				seen.add(labelKey(chip.text.replace(/^@/, "")));
		}
	}
	for (const name of manual.labels ?? []) {
		if (seen.has(labelKey(name))) continue;
		seen.add(labelKey(name));
		chips.push({ kind: "label", text: `@${name}` });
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
	/** The pressed day of Upcoming when the sheet opened; null otherwise. */
	defaultDue: string | null;
	sheetKey: number;
	picker: QuickAddPicker | null;
	labels: LabelCountView[];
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
	onPickerChange(picker: QuickAddPicker | null): void;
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
			defaultDue: null,
			sheetKey: 0,
			picker: null,
			labels: [],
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
			openDate: () => undefined,
			addLabel: () => undefined,
		},
		onCancel: () => undefined,
		onManualChange: () => undefined,
		onPickerChange: () => undefined,
	};
	const m = machine;
	const set = (patch: Partial<State>) => {
		m.state = { ...m.state, ...patch };
		if (m.live) m.rerender();
	};
	const quickAdd = () => m.options.hasCapability("quick-add");
	const shown = () => shownOf(m.options);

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
			set({
				open: false,
				text: "",
				manual: {},
				view: null,
				pending: false,
				picker: null,
			});
		} else {
			set({ pending: m.waitingSubmit });
		}
		if (value.dueDate === null || value.dueDate !== m.options.today()) {
			showNotice(value.title);
		}
	};

	const create = () => {
		const { text, manual, view } = m.state;
		const matched = matchedOf(
			m.options,
			view !== null && view.text === text ? view : null,
		);
		const input = taskInputOf(
			matched.view,
			text,
			manual,
			shown(),
			quickAdd(),
			matched.project?.id ?? m.options.projects?.defaultProjectId() ?? null,
			m.state.defaultDue,
		);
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
					const { projectId } = input;
					const isLive = m.options.projects?.isLive;
					if (projectId === undefined || isLive === undefined) {
						fail(FAILED_TEXT, current);
						return;
					}
					isLive(projectId).then(
						(live) => {
							if (m.live) {
								fail(
									live === false ? PROJECT_GONE_TEXT : FAILED_TEXT,
									current && mine === m.gen,
								);
							}
						},
						() => {
							if (m.live) fail(FAILED_TEXT, current && mine === m.gen);
						},
					);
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
				defaultDue: m.options.dueDates?.defaultDueDate() ?? null,
				sheetKey: m.state.sheetKey + 1,
				picker: null,
			});
			const { detail } = m.options;
			if (detail === undefined) return;
			const mine = m.gen;
			detail.labels().then(
				(result) => {
					if (m.live && mine === m.gen && result.ok) {
						set({ labels: result.value });
					}
				},
				() => undefined,
			);
		},
		openDate: () => {
			if (!m.state.open) return;
			set({ picker: "date" });
		},
		addLabel: (name) => {
			if (!m.state.open || m.options.detail === undefined) return;
			const current = m.state.manual.labels ?? [];
			if (current.some((label) => labelKey(label) === labelKey(name))) return;
			set({ manual: { ...m.state.manual, labels: [...current, name] } });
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
		set({ open: false, pending: false, picker: null });
	};
	m.onManualChange = (manual) => set({ manual });
	m.onPickerChange = (picker) => set({ picker });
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
	const shown = shownOf(options);
	const { text } = state;
	const { view, project } = matchedOf(options, state.view);

	let segments: HighlightSegment[];
	if (!quickAdd || view === null) {
		segments = highlightSegments(text, [], shown);
	} else if (view.text === text) {
		segments = highlightSegments(text, view.tokens, shown, project);
	} else {
		const kept = view.tokens.filter(
			(token) =>
				text.slice(token.start, token.end) ===
				view.text.slice(token.start, token.end),
		);
		segments = highlightSegments(text, kept, shown, project);
	}

	const fresh = quickAdd && view !== null && view.text === text ? view : null;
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
			project,
			state.defaultDue,
		),
		manual: state.manual,
		onManualChange: machine.onManualChange,
		showTime: quickAdd,
		today: state.day,
		hintText: quickAddHint({
			labels: options.hasCapability("task-detail"),
			projects: shown.has("project"),
			desktop: false,
		}),
		pending: state.pending,
		onSubmit: machine.actions.submit,
		onCancel: machine.onCancel,
		picker: state.picker,
		onPickerChange: machine.onPickerChange,
		...(options.detail === undefined
			? {}
			: { detail: { labels: state.labels } }),
		// The date controls read the day the sheet will save: the parsed one, else the default day.
		...(options.detail === undefined && state.defaultDue === null
			? {}
			: {
					parsed: {
						dueDate: fresh?.dueDate ?? state.defaultDue,
						dueTime: fresh?.dueTime ?? null,
						recurrence: fresh?.recurrence?.rule ?? null,
					},
				}),
		...(state.error === null ? {} : { error: state.error }),
	};
	return {
		sheet,
		sheetKey: state.sheetKey,
		notice: state.notice,
		actions: machine.actions,
	};
}
