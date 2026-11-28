import { describe, expect, it } from "vitest";
import { redact } from "./redact.ts";

// Made-up values in the shape of real credentials.
const fake = (family: string, fill: string) =>
	`waw_${family}_${fill.repeat(43)}`;

describe("redact", () => {
	it.each(["setup", "dev", "pair", "ses"])(
		"E9 replaces a waw_%s_ credential inside a JSON log line",
		(family) => {
			const line = JSON.stringify({
				level: 30,
				token: fake(family, "A"),
				msg: "listening",
			});
			expect(redact(line)).toBe(
				'{"level":30,"token":"<credential>","msg":"listening"}',
			);
		},
	);

	it("E9 replaces two credentials on one line", () => {
		const line = `a=${fake("dev", "b")} b=${fake("pair", "_")}.`;
		expect(redact(line)).toBe("a=<credential> b=<credential>.");
		// The same result again: the global pattern keeps no position.
		expect(redact(line)).toBe("a=<credential> b=<credential>.");
	});

	it("E9 leaves text without a credential unchanged", () => {
		const line = "server listening at http://127.0.0.1:3000 (waw_tasks db)";
		expect(redact(line)).toBe(line);
	});
});
