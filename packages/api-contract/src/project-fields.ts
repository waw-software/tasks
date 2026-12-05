import { hasControlCharacter, hasLoneSurrogate } from "./task-title.js";

// The six project colours, in the order new projects take them.
export const PROJECT_COLORS = [
	"red",
	"blue",
	"green",
	"amber",
	"violet",
	"black",
] as const;
export type ProjectColorName = (typeof PROJECT_COLORS)[number];
// The most projects the account holds.
export const PROJECTS_MAX = 500;
// The most sections one project holds.
export const SECTIONS_MAX = 200;
// The longest project or section name, in code points.
export const PROJECT_NAME_MAX = 120;
// The most open tasks a project or the inbox lists.
export const OPEN_LISTED_MAX = 500;
// The most completed tasks a project lists.
export const COMPLETED_LISTED_MAX = 200;
// The most sections one page of the section list holds.
export const SECTIONS_PAGE_MAX = 500;

// Why a project or section name is refused.
export type NameError =
	| "control-character"
	| "malformed"
	| "blank"
	| "too-long";

// The one project and section name rule: the raw value is well-formed text without
// controls; trimmed, it is 1..120 code points, counted like Postgres' char_length.
export function checkProjectName(
	raw: string,
): { ok: true; name: string } | { ok: false; error: NameError } {
	if (hasControlCharacter(raw))
		return { ok: false, error: "control-character" };
	if (hasLoneSurrogate(raw)) return { ok: false, error: "malformed" };
	const name = raw.trim();
	if (name.length === 0) return { ok: false, error: "blank" };
	if ([...name].length > PROJECT_NAME_MAX) {
		return { ok: false, error: "too-long" };
	}
	return { ok: true, name };
}

// A section name follows the project name rule.
export const checkSectionName = checkProjectName;

// Two names are the same when their keys are equal.
export function nameKey(name: string): string {
	return name.toLowerCase();
}

// The colour of the next project: the six in turn.
export function nextProjectColor(existing: number): ProjectColorName {
	return PROJECT_COLORS[existing % PROJECT_COLORS.length] as ProjectColorName;
}
