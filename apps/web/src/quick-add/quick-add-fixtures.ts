import {
	type HighlightSegment,
	highlightSegments,
	type LabelView,
	type ParseView,
	type ProjectChoice,
	type QuickAddChip,
	quickAddChips,
	shownKinds,
} from "@waw/api-contract/today";

export const sampleText = "Pay rent every 1st at 9:00 p1 #Home @money";
export const sampleToday = "2026-11-22";
export const sampleParse: ParseView = {
	text: sampleText,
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

// Capability sets: an M6 server and a server without quick-add.
export type QuickAddFixture = {
	text: string;
	segments: HighlightSegment[];
	chips: QuickAddChip[];
	showTime: boolean;
};

const m6Shown = shownKinds((name) =>
	["connect", "today", "quick-add"].includes(name),
);
const plainShown = shownKinds((name) => ["connect", "today"].includes(name));

export const m6Fixture: QuickAddFixture = {
	text: sampleText,
	segments: highlightSegments(sampleText, sampleParse.tokens, m6Shown),
	chips: quickAddChips(sampleParse, sampleToday, m6Shown),
	showTime: true,
};

const labelsShown = shownKinds((name) =>
	["connect", "today", "quick-add", "task-detail"].includes(name),
);

export const labelsFixture: QuickAddFixture = {
	text: sampleText,
	segments: highlightSegments(sampleText, sampleParse.tokens, labelsShown),
	chips: quickAddChips(sampleParse, sampleToday, labelsShown),
	showTime: true,
};

export const homeChoice: ProjectChoice = {
	id: "00000000-0000-4000-8000-0000000000b1",
	name: "Home",
	color: "red",
};

const projectShown = shownKinds((name) =>
	[
		"connect",
		"today",
		"quick-add",
		"task-detail",
		"projects",
		"upcoming",
		"filters",
	].includes(name),
);

export const projectFixture: QuickAddFixture = {
	text: sampleText,
	segments: highlightSegments(
		sampleText,
		sampleParse.tokens,
		projectShown,
		homeChoice,
	),
	chips: quickAddChips(sampleParse, sampleToday, projectShown, homeChoice),
	showTime: true,
};

export const sampleKnownLabels: LabelView[] = [
	{
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "money",
		color: "green",
	},
];

/** Quick add opened from Thursday's column: the default day is the first chip. */
export const dayFixture: QuickAddFixture = {
	text: "Call Anna",
	segments: highlightSegments("Call Anna", [], labelsShown),
	chips: [{ kind: "date", text: "Thu 26 Nov" }],
	showTime: true,
};

export const plainFixture: QuickAddFixture = {
	text: sampleText,
	segments: highlightSegments(sampleText, sampleParse.tokens, plainShown),
	chips: [],
	showTime: false,
};
