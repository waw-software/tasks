export type Word = { text: string; lower: string; start: number; end: number }; // UTF-16 offsets

export type Match<V> = { first: number; count: number; value: V };

// ASCII only: toLowerCase changes the length of "İ" and turns the Kelvin sign into "k".
function lowerAscii(text: string): string {
	return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function splitWords(text: string): Word[] {
	return Array.from(text.matchAll(/\S+/g), (found) => ({
		text: found[0],
		lower: lowerAscii(found[0]),
		start: found.index,
		end: found.index + found[0].length,
	}));
}
