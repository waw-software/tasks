import type {
	ConnectResult,
	TaskDetailBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import {
	dueDayLabel,
	type HighlightSegment,
	highlightSegments,
	LABELS_PER_TASK_MAX,
	type LabelCountView,
	labelKey,
	type ManualFields,
	matchProject,
	type ParseView,
	type ProjectChoice,
	type QuickAddChip,
	type QuickAddToken,
	type QuickAddTokenKind,
	quickAddChips,
	quickAddHint,
	recurrenceText,
	shownKinds,
	type TaskView,
	type TitleError,
	taskInputOf,
	usesDefaultDueDate,
} from "@waw/api-contract/today";
import { useEffect, useRef, useState } from "react";
import { labelHues } from "./HighlightField.tsx";
import {
	DESKTOP_SHORTCUT_BADGE,
	type QuickAddViewProps,
} from "./QuickAddView.tsx";

export const UNREACHABLE_TEXT = "The server did not answer. Try again.";
export const FAILED_TEXT = "Something went wrong. Try again.";
export const TITLE_ERROR_TEXT: Record<TitleError, string> = {
	blank: "Type a title for the task.",
	"too-long": "The title is too long. Use at most 500 characters.",
	"control-character": "The title has characters that cannot be saved.",
	malformed: "The title has characters that cannot be saved.",
};
export const PROJECT_GONE_TEXT =
	"Couldn't add the task. The project is no longer available.";
export const ADDED_MS = 4000;

/** Requests to open the dialog from outside the shell button (P16's desktop shortcut). */
export type QuickAddRequests = { subscribe(listener: () => void): () => void };

/** The live projects #project may name, and the project a task lands in without one; both read on each call. */
export type QuickAddProjects = {
	choices(): ProjectChoice[];
	defaultProjectId(): string | null;
};

export type UseQuickAddOptions = {
	tasks: TasksBridge;
	hasCapability(name: string): boolean;
	today(): string;
	onAdded(task: TaskView): void;
	onUnauthorized(): Promise<void>;
	/** The live desktop dialog: the hint names the shortcut and the badge shows it. */
	shortcutHint?: boolean;
	/** With task-detail: the label list, the calendar and Repeat come from it. */
	detail?: TaskDetailBridge;
	/** With it, #project matches these projects; without it quick add ignores the projects capability. */
	projects?: QuickAddProjects;
	/** The day a task lands on when nothing typed or chosen gives one; read when the dialog opens. */
	dueDates?: { defaultDueDate(): string | null };
};

/** A caller without `projects` stays as in M7 on a server that lists projects. */
function withoutProjects(
	has: (name: string) => boolean,
): (name: string) => boolean {
	return (name) => name !== "projects" && has(name);
}

export type QuickAdd = {
	open: boolean;
	show(): void;
	/** Counts every show(); the dialog focuses its field on each. */
	focusRequest: number;
	view: QuickAddViewProps;
	added: string | null;
};

type Flight = {
	seq: number;
	text: string;
	promise: Promise<ConnectResult<ParseView>>;
};

function commonPrefixLength(a: string, b: string): number {
	let index = 0;
	while (index < a.length && index < b.length && a[index] === b[index]) {
		index += 1;
	}
	return index;
}

function segmentsOf(
	applied: ParseView | null,
	parsing: boolean,
	text: string,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
	project: ProjectChoice | null,
): HighlightSegment[] {
	if (!quickAdd || applied === null) return highlightSegments(text, [], shown);
	if (applied.text === text) {
		return highlightSegments(text, applied.tokens, shown, project);
	}
	if (!parsing) return highlightSegments(text, [], shown);
	const prefix = commonPrefixLength(applied.text, text);
	const kept: QuickAddToken[] = applied.tokens.filter(
		(token) => token.end <= prefix,
	);
	return highlightSegments(text, kept, shown, project);
}

function finalChips(
	applied: ParseView | null,
	text: string,
	manual: ManualFields,
	today: string,
	shown: ReadonlySet<QuickAddTokenKind>,
	quickAdd: boolean,
	project: ProjectChoice | null,
	defaultDueDate: string | null,
): QuickAddChip[] {
	if (!quickAdd) return [];
	const input = taskInputOf(
		applied,
		text,
		manual,
		shown,
		true,
		undefined,
		defaultDueDate,
	);
	if ("error" in input) return [];
	const base =
		applied !== null && applied.text === text
			? quickAddChips(applied, today, shown, project)
			: [];
	const chips: QuickAddChip[] = [];
	if (manual.dueDate === undefined) {
		const date = base.find((chip) => chip.kind === "date");
		if (date !== undefined) chips.push(date);
		else if (
			defaultDueDate !== null &&
			usesDefaultDueDate(applied, text, manual, shown, true)
		) {
			chips.push({ kind: "date", text: dueDayLabel(defaultDueDate, today) });
		}
	} else if (manual.dueDate !== "none") {
		chips.push({ kind: "date", text: dueDayLabel(manual.dueDate, today) });
	}
	if (input.recurrence !== undefined) {
		if (manual.recurrence === undefined) {
			const recurrence = base.find((chip) => chip.kind === "recurrence");
			if (recurrence !== undefined) chips.push(recurrence);
		} else if (manual.recurrence !== "none") {
			chips.push({
				kind: "recurrence",
				text: recurrenceText(input.recurrence) ?? "Custom",
			});
		}
	}
	if (input.dueTime !== undefined) {
		chips.push({ kind: "time", text: input.dueTime });
	}
	if (input.priority !== undefined) {
		chips.push({
			kind: "priority",
			text: `Priority ${input.priority}`,
			priority: input.priority,
		});
	}
	for (const chip of base) {
		if (chip.kind === "project") chips.push(chip);
	}
	for (const name of input.labels ?? []) {
		chips.push({ kind: "label", text: `@${name}` });
	}
	return chips;
}

export function useQuickAdd(options: UseQuickAddOptions): QuickAdd {
	const [open, setOpen] = useState(false);
	const openRef = useRef(false);
	const [focusRequest, setFocusRequest] = useState(0);
	const [text, setText] = useState("");
	const [manual, setManual] = useState<ManualFields>({});
	const [error, setError] = useState<string | undefined>(undefined);
	const [pending, setPending] = useState(false);
	const [applied, setApplied] = useState<ParseView | null>(null);
	const [parsing, setParsing] = useState(false);
	const [added, setAdded] = useState<string | null>(null);
	const [known, setKnown] = useState<LabelCountView[]>([]);
	const [month, setMonth] = useState<string | null>(null);

	const optionsRef = useRef(options);
	optionsRef.current = options;
	const textRef = useRef("");
	const manualRef = useRef<ManualFields>({});
	const appliedRef = useRef<ParseView | null>(null);
	const seqRef = useRef(0);
	const flightRef = useRef<Flight | null>(null);
	const sessionRef = useRef(0);
	const defaultDayRef = useRef<string | null>(null);
	const pendingRef = useRef(false);
	const mountedRef = useRef(true);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (timerRef.current !== null) clearTimeout(timerRef.current);
			void optionsRef.current.tasks.cancelParse();
		};
	}, []);

	const apply = (view: ParseView | null) => {
		appliedRef.current = view;
		setApplied(view);
	};

	const startParse = (parseText: string): Flight => {
		const o = optionsRef.current;
		seqRef.current += 1;
		const seq = seqRef.current;
		setParsing(true);
		const flight: Flight = {
			seq,
			text: parseText,
			promise: o.tasks
				.parse({ text: parseText, date: o.today() })
				.then((reply) => {
					if (!mountedRef.current || seqRef.current !== seq) return reply;
					if (flightRef.current === flight) flightRef.current = null;
					setParsing(false);
					if (reply.ok) {
						if (reply.value.text === textRef.current) apply(reply.value);
					} else if (reply.error === "unauthorized") {
						void optionsRef.current.onUnauthorized();
					}
					return reply;
				}),
		};
		flightRef.current = flight;
		return flight;
	};

	const supersedeParse = () => {
		seqRef.current += 1;
		flightRef.current = null;
		setParsing(false);
	};

	const reset = () => {
		textRef.current = "";
		manualRef.current = {};
		setText("");
		setManual({});
		setError(undefined);
		setMonth(null);
		apply(null);
	};

	const quickAdd = options.hasCapability("quick-add");
	const shown = shownKinds(
		options.projects
			? options.hasCapability
			: withoutProjects(options.hasCapability),
	);
	const detailUi = quickAdd && options.hasCapability("task-detail");
	const labelsOn = shown.has("label") && options.detail !== undefined;

	const show = () => {
		setFocusRequest((count) => count + 1);
		// Already open: the draft stays and only the focus is requested.
		if (openRef.current) return;
		sessionRef.current += 1;
		const session = sessionRef.current;
		supersedeParse();
		reset();
		defaultDayRef.current =
			optionsRef.current.dueDates?.defaultDueDate() ?? null;
		setKnown([]);
		openRef.current = true;
		setOpen(true);
		const detail = optionsRef.current.detail;
		if (labelsOn && detail !== undefined) {
			void detail.labels().then((reply) => {
				if (!mountedRef.current || sessionRef.current !== session) return;
				if (reply.ok) {
					setKnown(reply.value);
				} else if (reply.error === "unauthorized") {
					void optionsRef.current.onUnauthorized();
				}
			});
		}
	};

	const onTextChange = (next: string) => {
		textRef.current = next;
		setText(next);
		setError(undefined);
		if (quickAdd && next.trim() !== "") {
			startParse(next);
		} else {
			supersedeParse();
		}
	};

	const onManualChange = (next: ManualFields) => {
		manualRef.current = next;
		setManual(next);
		setError(undefined);
	};

	const onCancel = () => {
		sessionRef.current += 1;
		void optionsRef.current.tasks.cancelParse();
		supersedeParse();
		reset();
		openRef.current = false;
		setOpen(false);
	};

	const showAdded = (task: TaskView) => {
		const today = optionsRef.current.today();
		if (task.dueDate !== null && task.dueDate === today) return;
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		setAdded(`Added “${task.title}”.`);
		timerRef.current = setTimeout(() => {
			timerRef.current = null;
			if (mountedRef.current) setAdded(null);
		}, ADDED_MS);
	};

	const submit = async () => {
		if (pendingRef.current) return;
		pendingRef.current = true;
		setPending(true);
		const session = sessionRef.current;
		const submitted = textRef.current;
		const submittedManual = manualRef.current;
		const o = optionsRef.current;
		const isQuickAdd = o.hasCapability("quick-add");
		const kinds = shownKinds(
			o.projects ? o.hasCapability : withoutProjects(o.hasCapability),
		);
		const finish = () => {
			pendingRef.current = false;
			if (mountedRef.current) setPending(false);
		};

		let view: ParseView | null = appliedRef.current;
		if (view !== null && view.text !== submitted) view = null;
		if (isQuickAdd && view === null && submitted.trim() !== "") {
			let flight = flightRef.current;
			if (flight === null || flight.text !== submitted) {
				flight = startParse(submitted);
			}
			const reply = await flight.promise;
			if (!mountedRef.current || sessionRef.current !== session) {
				finish();
				return;
			}
			if (
				textRef.current !== submitted ||
				manualRef.current !== submittedManual
			) {
				finish();
				return;
			}
			view = reply.ok && reply.value.text === submitted ? reply.value : null;
		}

		// The choices are read now: a project archived or deleted meanwhile no longer matches.
		let projectId: string | null | undefined;
		if (o.projects) {
			const matched =
				view === null ? null : matchProject(view, o.projects.choices());
			if (matched !== null) view = matched.view;
			projectId = matched?.project?.id ?? o.projects.defaultProjectId();
		}
		const input = taskInputOf(
			view,
			submitted,
			submittedManual,
			kinds,
			isQuickAdd,
			projectId,
			defaultDayRef.current,
		);
		if ("error" in input) {
			setError(TITLE_ERROR_TEXT[input.error]);
			finish();
			return;
		}

		const result = await o.tasks.create(input);
		if (!mountedRef.current) {
			pendingRef.current = false;
			return;
		}
		const sameSession = sessionRef.current === session;
		if (result.ok) {
			optionsRef.current.onAdded(result.value);
			if (sameSession) {
				supersedeParse();
				reset();
				openRef.current = false;
				setOpen(false);
			}
			showAdded(result.value);
			finish();
			return;
		}
		if (result.error === "unauthorized") {
			await optionsRef.current.onUnauthorized();
		}
		if (mountedRef.current && sameSession) {
			setError(
				result.error === "unreachable"
					? UNREACHABLE_TEXT
					: input.projectId !== undefined && result.error !== "unauthorized"
						? PROJECT_GONE_TEXT
						: FAILED_TEXT,
			);
		}
		finish();
	};

	const today = options.today();
	// Read on every render, so a list that arrives after the parse re-matches #project.
	const matched: { view: ParseView | null; project: ProjectChoice | null } =
		options.projects && applied !== null
			? matchProject(applied, options.projects.choices())
			: { view: applied, project: null };
	const matchedView = matched.view;
	const input = quickAdd
		? taskInputOf(
				matchedView,
				text,
				manual.dueDate === undefined ? {} : { dueDate: manual.dueDate },
				shown,
				quickAdd,
				undefined,
				defaultDayRef.current,
			)
		: null;
	const parsed =
		input === null || "error" in input
			? { dueDate: null, dueTime: null, priority: null }
			: {
					dueDate: input.dueDate ?? null,
					dueTime: input.dueTime ?? null,
					priority: input.priority ?? null,
				};

	const typedInput = quickAdd
		? taskInputOf(matchedView, text, {}, shown, quickAdd)
		: null;
	const typedLabels =
		typedInput === null || "error" in typedInput
			? []
			: (typedInput.labels ?? []);
	const manualLabels = manual.labels ?? [];

	const setManualLabels = (names: string[]) => {
		const { labels: _dropped, ...rest } = manualRef.current;
		onManualChange(names.length === 0 ? rest : { ...rest, labels: names });
	};
	const onToggleLabel = (name: string) => {
		const key = labelKey(name);
		const current = manualRef.current.labels ?? [];
		if (current.some((own) => labelKey(own) === key)) {
			setManualLabels(current.filter((own) => labelKey(own) !== key));
			return;
		}
		const union = new Set(
			[...typedLabels, ...current].map((own) => labelKey(own)),
		);
		if (!union.has(key) && union.size >= LABELS_PER_TASK_MAX) return;
		setManualLabels([...current, name]);
	};

	const labelsView: Pick<QuickAddViewProps, "labels"> = labelsOn
		? (() => {
				const hues = labelHues(known, [...typedLabels, ...manualLabels]);
				const knownKeys = new Set(known.map((label) => labelKey(label.name)));
				const extra: LabelCountView[] = [];
				for (const name of manualLabels) {
					const key = labelKey(name);
					if (knownKeys.has(key)) continue;
					knownKeys.add(key);
					extra.push({
						id: `new-${key}`,
						name,
						color: hues.get(key) ?? "green",
						openTasks: 0,
					});
				}
				return {
					labels: {
						known,
						picker: {
							labels: [...known, ...extra],
							selected: manualLabels,
							pending: false,
							onToggle: onToggleLabel,
							onCreate: onToggleLabel,
							onDone: () => {},
						},
					},
				};
			})()
		: {};

	const detailView: Pick<QuickAddViewProps, "calendar" | "repeat"> = detailUi
		? (() => {
				const full = taskInputOf(matchedView, text, manual, shown, quickAdd);
				const rule = "error" in full ? null : (full.recurrence ?? null);
				return {
					calendar: {
						month: month ?? (parsed.dueDate ?? today).slice(0, 7),
						onMonthChange: setMonth,
					},
					repeat: { rule },
				};
			})()
		: {};

	const view: QuickAddViewProps = {
		...labelsView,
		...detailView,
		text,
		onTextChange,
		segments: segmentsOf(
			matchedView,
			parsing,
			text,
			shown,
			quickAdd,
			matched.project,
		),
		chips: finalChips(
			matchedView,
			text,
			manual,
			today,
			shown,
			quickAdd,
			matched.project,
			defaultDayRef.current,
		),
		manual,
		onManualChange,
		showTime: quickAdd,
		today,
		parsed,
		hintText: quickAddHint({
			labels: shown.has("label"),
			projects: shown.has("project"),
			desktop: options.shortcutHint === true,
		}),
		...(options.shortcutHint ? { shortcutBadge: DESKTOP_SHORTCUT_BADGE } : {}),
		pending,
		...(error === undefined ? {} : { error }),
		onSubmit: () => {
			void submit();
		},
		onCancel,
	};
	return { open, show, focusRequest, view, added };
}
