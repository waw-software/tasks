import { hasLoneSurrogate } from "./task-title.js";

// The longest stored description, in code points.
export const DESCRIPTION_MAX = 10_000;
// The most labels one task carries.
export const LABELS_PER_TASK_MAX = 20;
// The most subtasks one task carries.
export const SUBTASKS_MAX = 100;
// The most labels the account holds.
export const LABELS_MAX = 500;
// A label name: 1..64 letters, digits, "_" or "-". Used with the "u" flag.
export const LABEL_NAME_PATTERN = "^[\\p{L}\\p{N}_-]{1,64}$";
export const LABEL_HUES = ["green", "blue", "amber", "violet"] as const;
export type LabelHue = (typeof LABEL_HUES)[number];

// Why a description is refused.
export type DescriptionError = "control-character" | "malformed" | "too-long";

// The description to store (null when it is blank), or why there is none.
export type DescriptionCheck =
	| { ok: true; description: string | null }
	| { ok: false; error: DescriptionError };

// The one description rule: line ends become \n; the text has no control character
// but \n and \t and is well-formed; trimmed, it is at most 10,000 code points, and
// empty is null.
export function checkTaskDescription(raw: string): DescriptionCheck {
	const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	if (hasDescriptionControl(text)) {
		return { ok: false, error: "control-character" };
	}
	if (hasLoneSurrogate(text)) return { ok: false, error: "malformed" };
	const description = text.trim();
	if (description.length === 0) return { ok: true, description: null };
	if ([...description].length > DESCRIPTION_MAX) {
		return { ok: false, error: "too-long" };
	}
	return { ok: true, description };
}

// C0, DEL and C1 controls except \n and \t. A loop and not a regex because of Biome's
// noControlCharactersInRegex.
function hasDescriptionControl(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code === 0x0a || code === 0x09) continue;
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

// A label name is stored as given: no trimming.
export function checkLabelName(
	raw: string,
): { ok: true; name: string } | { ok: false } {
	if (new RegExp(LABEL_NAME_PATTERN, "u").test(raw)) {
		return { ok: true, name: raw };
	}
	return { ok: false };
}

// Two names are the same label when their keys are equal.
export function labelKey(name: string): string {
	return name.toLowerCase();
}

// Keeps the order and drops a name whose key was seen already; the first spelling wins.
// It does not validate.
export function mergeLabelNames(names: readonly string[]): string[] {
	const seen = new Set<string>();
	const merged: string[] = [];
	for (const name of names) {
		const key = labelKey(name);
		if (seen.has(key)) continue;
		seen.add(key);
		merged.push(name);
	}
	return merged;
}
