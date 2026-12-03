// The longest stored title, in code points.
export const TASK_TITLE_MAX = 500;

// Why a title is refused.
export type TitleError =
	| "control-character"
	| "malformed"
	| "blank"
	| "too-long";

// The title to store, or why there is none.
export type TitleCheck =
	| { ok: true; title: string }
	| { ok: false; error: TitleError };

// The one title rule: the raw value is well-formed text without controls; trimmed, it
// is 1..500 code points, counted like Postgres' char_length.
export function checkTaskTitle(raw: string): TitleCheck {
	if (hasControlCharacter(raw))
		return { ok: false, error: "control-character" };
	if (hasLoneSurrogate(raw)) return { ok: false, error: "malformed" };
	const title = raw.trim();
	if (title.length === 0) return { ok: false, error: "blank" };
	if ([...title].length > TASK_TITLE_MAX) {
		return { ok: false, error: "too-long" };
	}
	return { ok: true, title };
}

// C0, DEL and C1 controls, \t and \n among them, since a title is one line. A loop and
// not a regex because of Biome's noControlCharactersInRegex.
export function hasControlCharacter(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

// The lib is ES2023, so no isWellFormed, and the Postgres driver would turn a lone
// surrogate into U+FFFD.
export function hasLoneSurrogate(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code >= 0xdc00 && code <= 0xdfff) return true;
		if (code >= 0xd800 && code <= 0xdbff) {
			const next = text.charCodeAt(i + 1);
			// NaN past the end, so the negated range check refuses it too.
			if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
			// The pair is complete; its low half is not checked again.
			i += 1;
		}
	}
	return false;
}
