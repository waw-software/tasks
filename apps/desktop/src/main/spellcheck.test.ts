import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { keepSpellcheckLocal } from "./spellcheck";

const dir = join(sep, "tmp", "waw profile", "dictionaries");

describe("spellcheck dictionaries", () => {
	it("REQ-007 AC-28: on linux the dictionaries are looked up in a local directory", () => {
		const setSpellCheckerDictionaryDownloadURL = vi.fn();

		keepSpellcheckLocal({ setSpellCheckerDictionaryDownloadURL }, "linux", dir);

		expect(setSpellCheckerDictionaryDownloadURL).toHaveBeenCalledTimes(1);
		const url: string = setSpellCheckerDictionaryDownloadURL.mock.calls[0]?.[0];
		expect(url.startsWith("file://")).toBe(true);
		expect(url.endsWith("/")).toBe(true);
		expect(url).toBe(`${pathToFileURL(dir).href}/`);
	});

	it.each(["darwin", "win32"] as const)(
		"REQ-007 AC-28: on %s the OS spellchecker is left unchanged",
		(platform) => {
			const setSpellCheckerDictionaryDownloadURL = vi.fn();

			keepSpellcheckLocal(
				{ setSpellCheckerDictionaryDownloadURL },
				platform,
				dir,
			);

			expect(setSpellCheckerDictionaryDownloadURL).not.toHaveBeenCalled();
		},
	);
});
