import type { ParseResult, QuickAddToken } from "@waw/api-contract";
import { matchDate, matchTime } from "./dates.ts";
import {
	firstOccurrence,
	matchRecurrence,
	type Recurrence,
} from "./recurrence.ts";
import { type Match, splitWords, type Word } from "./words.ts";

type Priority = NonNullable<ParseResult["priority"]>;

type Candidate =
	| (Match<Recurrence> & { kind: "recurrence" })
	| (Match<string> & { kind: "date" | "time" | "project" | "label" })
	| (Match<Priority> & { kind: "priority" });

// One bounded quantifier, so it cannot backtrack badly; "u" counts code points.
const NAME = /^[\p{L}\p{N}_-]{1,64}$/u;

function matchPriority(words: Word[], at: number): Match<Priority> | null {
	const word = words[at]?.lower ?? "";
	return /^p[1-4]$/.test(word)
		? { first: at, count: 1, value: Number(word[1]) as Priority }
		: null;
}

/** "#Home" or "@money"; the name keeps its case. */
function matchName(
	words: Word[],
	at: number,
	mark: "#" | "@",
): Match<string> | null {
	const word = words[at]?.text ?? "";
	const name = word.slice(1);
	return word.startsWith(mark) && NAME.test(name)
		? { first: at, count: 1, value: name }
		: null;
}

// No two matchers take the same first word, so the order only keeps this deterministic.
function candidateAt(
	words: Word[],
	at: number,
	today: string,
): Candidate | null {
	const recurrence = matchRecurrence(words, at);
	// A rule with no date left in range stays text.
	if (
		recurrence !== null &&
		firstOccurrence(recurrence.value.rule, today) !== null
	) {
		return { kind: "recurrence", ...recurrence };
	}
	const date = matchDate(words, at, today);
	if (date !== null) {
		return { kind: "date", ...date };
	}
	const time = matchTime(words, at);
	if (time !== null) {
		return { kind: "time", ...time };
	}
	const priority = matchPriority(words, at);
	if (priority !== null) {
		return { kind: "priority", ...priority };
	}
	const project = matchName(words, at, "#");
	if (project !== null) {
		return { kind: "project", ...project };
	}
	const label = matchName(words, at, "@");
	return label === null ? null : { kind: "label", ...label };
}

/** Left to right: the earliest-starting match takes its words. */
function scan(words: Word[], today: string): Candidate[] {
	const candidates: Candidate[] = [];
	for (let at = 0; at < words.length; ) {
		const candidate = candidateAt(words, at, today);
		if (candidate === null) {
			at += 1;
		} else {
			candidates.push(candidate);
			at += candidate.count;
		}
	}
	return candidates;
}

function toToken(words: Word[], candidate: Candidate): QuickAddToken {
	const covered = words.slice(
		candidate.first,
		candidate.first + candidate.count,
	);
	return {
		kind: candidate.kind,
		// A match covers at least one word.
		start: (covered[0] as Word).start,
		end: (covered.at(-1) as Word).end,
	};
}

export function parseQuickAdd(text: string, today: string): ParseResult {
	const words = splitWords(text);
	const candidates = scan(words, today);
	// A later entry replaces an earlier one: the last of each kind wins.
	const last = new Map(
		candidates.map((candidate) => [candidate.kind, candidate]),
	);
	const winners = candidates.filter(
		(candidate) =>
			candidate.kind === "label" || last.get(candidate.kind) === candidate,
	);

	let date: string | null = null;
	let dueTime: string | null = null;
	let recurrence: Recurrence | null = null;
	let priority: Priority | null = null;
	let project: string | null = null;
	const labels = new Set<string>();
	// The words of these winners leave the title; "#" and "@" words stay.
	const removed = new Set<number>();
	for (const winner of winners) {
		switch (winner.kind) {
			case "project":
				project = winner.value;
				continue;
			case "label":
				labels.add(winner.value);
				continue;
			case "date":
				date = winner.value;
				break;
			case "time":
				dueTime = winner.value;
				break;
			case "recurrence":
				recurrence = { ...winner.value };
				break;
			case "priority":
				priority = winner.value;
				break;
		}
		for (let offset = 0; offset < winner.count; offset += 1) {
			removed.add(winner.first + offset);
		}
	}

	return {
		text,
		title: words
			.filter((_, index) => !removed.has(index))
			.map((word) => word.text)
			.join(" "),
		dueDate:
			date ??
			(recurrence === null ? null : firstOccurrence(recurrence.rule, today)),
		dueTime,
		recurrence,
		priority,
		project,
		labels: [...labels],
		tokens: winners.map((winner) => toToken(words, winner)),
	};
}
