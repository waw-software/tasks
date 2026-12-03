import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import * as root from "../src/index.js";
import {
	checkTaskTitle,
	hasControlCharacter,
	hasLoneSurrogate,
	TASK_TITLE_MAX,
} from "../src/task-title.js";
import { CreateTaskBodySchema } from "../src/tasks.js";
import * as today from "../src/today.js";

// The same literal table is in apps/core-server/test/tasks-routes.test.ts.
const TITLE_CASES = [
	[
		"500 code points with spaces around",
		`  ${"a".repeat(500)}  `,
		{ ok: true, title: "a".repeat(500) },
	],
	[
		"499 ASCII and one emoji",
		`${"a".repeat(499)}😀`,
		{ ok: true, title: `${"a".repeat(499)}😀` },
	],
	[
		"500 emoji with 50 spaces on each side",
		`${" ".repeat(50)}${"😀".repeat(500)}${" ".repeat(50)}`,
		{ ok: true, title: "😀".repeat(500) },
	],
	["501 code points", "a".repeat(501), { ok: false, error: "too-long" }],
	["a tab inside", "a\tb", { ok: false, error: "control-character" }],
	["a trailing tab", "title\t", { ok: false, error: "control-character" }],
	["only spaces", "   ", { ok: false, error: "blank" }],
	["empty", "", { ok: false, error: "blank" }],
	["a lone high surrogate", "\uD800", { ok: false, error: "malformed" }],
	[
		"a tab and a lone surrogate",
		"\t\uD800",
		{ ok: false, error: "control-character" },
	],
	["only a tab", "\t", { ok: false, error: "control-character" }],
	[
		"a lone surrogate between spaces",
		" \uD800 ",
		{ ok: false, error: "malformed" },
	],
] as const;

describe("task title rule", () => {
	it.each(TITLE_CASES)(
		"REQ-005 checkTaskTitle edge table: %s",
		(_name, raw, verdict) => {
			expect(checkTaskTitle(raw)).toEqual(verdict);
		},
	);

	it("REQ-005 CreateTaskBodySchema accepts every title checkTaskTitle accepts", () => {
		for (const [name, raw, verdict] of TITLE_CASES) {
			if (verdict.ok) {
				expect(Value.Check(CreateTaskBodySchema, { title: raw }), name).toBe(
					true,
				);
			}
		}
		expect(Value.Check(CreateTaskBodySchema, { title: "" })).toBe(false);
	});

	it.each([
		["NUL", "\u0000", true],
		["U+001F inside", "a\u001fb", true],
		["DEL", "\u007f", true],
		["U+0080", "\u0080", true],
		["U+009F", "\u009f", true],
		["a newline", "\n", true],
		["a space", " ", false],
		["a no-break space", "\u{a0}", false],
		["a letter", "a", false],
		["empty", "", false],
		["an emoji", "😀", false],
	])("REQ-005 hasControlCharacter: %s", (_name, text, expected) => {
		expect(hasControlCharacter(text)).toBe(expected);
	});

	it.each([
		["the first high surrogate", "\uD800", true],
		["the last high surrogate", "\uDBFF", true],
		["a low surrogate", "\uDC00", true],
		["a high surrogate between letters", "a\uD800b", true],
		["a reversed pair", "\uDC00\uD800", true],
		["a high surrogate after a pair", "😀\uD800", true],
		["an emoji", "😀", false],
		["an emoji between letters", "a😀b", false],
		["empty", "", false],
		["a letter", "a", false],
	])("REQ-005 hasLoneSurrogate: %s", (_name, text, expected) => {
		expect(hasLoneSurrogate(text)).toBe(expected);
	});

	it("REQ-005 checkTaskTitle is exported from . and ./today", () => {
		expect(TASK_TITLE_MAX).toBe(500);
		for (const entry of [root, today]) {
			expect(entry).toHaveProperty("checkTaskTitle");
			expect(entry).toHaveProperty("TASK_TITLE_MAX");
		}
		expect(root.checkTaskTitle).toBe(checkTaskTitle);
		expect(root.TASK_TITLE_MAX).toBe(TASK_TITLE_MAX);
		expect(today.checkTaskTitle).toBe(checkTaskTitle);
		expect(today.TASK_TITLE_MAX).toBe(TASK_TITLE_MAX);
	});
});
