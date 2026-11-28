import { pathToFileURL } from "node:url";
import type { Session } from "electron";

/** On Linux, dictionaries are looked up in a local directory only; elsewhere nothing changes. */
export function keepSpellcheckLocal(
	session: Pick<Session, "setSpellCheckerDictionaryDownloadURL">,
	platform: NodeJS.Platform,
	dictionaryDir: string,
): void {
	// Elsewhere Electron uses the OS spellchecker. On Linux it would otherwise
	// download hunspell dictionaries from the network.
	if (platform !== "linux") return;
	session.setSpellCheckerDictionaryDownloadURL(
		`${pathToFileURL(dictionaryDir).href}/`,
	);
}
