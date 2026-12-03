import {
	type HighlightSegment,
	highlightSegments,
	type ParseView,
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

export const plainFixture: QuickAddFixture = {
	text: sampleText,
	segments: highlightSegments(sampleText, sampleParse.tokens, plainShown),
	chips: [],
	showTime: false,
};
