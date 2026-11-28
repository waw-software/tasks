/** A WAW credential of any family: setup, dev, pair, ses and later ones. */
export const CREDENTIAL = /waw_[a-z]+_[A-Za-z0-9_-]+/g;

export function redact(text: string): string {
	return text.replace(CREDENTIAL, "<credential>");
}
