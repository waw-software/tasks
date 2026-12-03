import { describe, expect, it } from "vitest";
import * as root from "../src/index.js";
import {
	checkLabelName,
	checkTaskDescription,
	DESCRIPTION_MAX,
	LABEL_HUES,
	LABEL_NAME_PATTERN,
	LABELS_MAX,
	LABELS_PER_TASK_MAX,
	labelKey,
	mergeLabelNames,
	SUBTASKS_MAX,
} from "../src/task-fields.js";
import * as today from "../src/today.js";

describe("task field rules", () => {
	it.each([
		["CRLF becomes LF", "a\r\nb", { ok: true, description: "a\nb" }],
		["a lone CR becomes LF", "a\rb", { ok: true, description: "a\nb" }],
		[
			"a leading tab is trimmed",
			"\tindent",
			{ ok: true, description: "indent" },
		],
		["an interior tab is kept", "a\tb", { ok: true, description: "a\tb" }],
		[
			"an interior newline is kept",
			"line1\nline2",
			{ ok: true, description: "line1\nline2" },
		],
		["a BEL", "x\u0007", { ok: false, error: "control-character" }],
		["a DEL", "x\u007f", { ok: false, error: "control-character" }],
		[
			"a BEL before the text (checked before trim)",
			"\u0007hi",
			{ ok: false, error: "control-character" },
		],
		[
			"a control before a lone surrogate",
			"\u0007\uD800",
			{ ok: false, error: "control-character" },
		],
		[
			"10,000 emoji with spaces around (trim before the length check)",
			`  ${"😀".repeat(10_000)}  `,
			{ ok: true, description: "😀".repeat(10_000) },
		],
		[
			"a C1 control U+0085",
			"x\u0085",
			{ ok: false, error: "control-character" },
		],
		["a lone surrogate", "a\uD800b", { ok: false, error: "malformed" }],
		["only spaces", "   ", { ok: true, description: null }],
		["only newlines", "\n\n", { ok: true, description: null }],
		[
			"10,000 emoji",
			"😀".repeat(10_000),
			{ ok: true, description: "😀".repeat(10_000) },
		],
		["10,001 emoji", "😀".repeat(10_001), { ok: false, error: "too-long" }],
		["spaces around", "  hi  ", { ok: true, description: "hi" }],
	] as const)(
		"REQ-002 checkTaskDescription edge table: %s",
		(_name, raw, verdict) => {
			expect(checkTaskDescription(raw)).toStrictEqual(verdict);
		},
	);

	it.each(["money", "Ünïcode_1-x", "a".repeat(64), "Деньги", "42"])(
		"REQ-002 checkLabelName accepts %s",
		(name) => {
			expect(checkLabelName(name)).toStrictEqual({ ok: true, name });
		},
	);

	it.each([
		["empty", ""],
		["a space inside", "has space"],
		["an at sign", "@money"],
		["65 characters", "a".repeat(65)],
		["a dot", "a.b"],
		["a leading space", " money"],
	])("REQ-002 checkLabelName refuses %s", (_name, name) => {
		expect(checkLabelName(name)).toStrictEqual({ ok: false });
	});

	it.each([
		[
			["Money", "money", "calls"],
			["Money", "calls"],
		],
		[
			["a", "B", "A", "b", "c"],
			["a", "B", "c"],
		],
		[[], []],
		[
			["has space", "x", "Has Space"],
			["has space", "x"],
		],
	])(
		"REQ-002 mergeLabelNames keeps the first spelling: %j",
		(names, merged) => {
			expect(mergeLabelNames(names)).toStrictEqual(merged);
		},
	);

	it("REQ-002 labelKey lowercases", () => {
		expect(labelKey("Ünïcode")).toBe("ünïcode");
	});

	it("REQ-002 both entries export the field rules", () => {
		for (const entry of [root, today]) {
			expect(entry.checkLabelName).toBe(checkLabelName);
			expect(entry.checkTaskDescription).toBe(checkTaskDescription);
		}
	});

	it("REQ-002 the limits", () => {
		expect(DESCRIPTION_MAX).toBe(10_000);
		expect(LABELS_PER_TASK_MAX).toBe(20);
		expect(SUBTASKS_MAX).toBe(100);
		expect(LABELS_MAX).toBe(500);
		expect(LABEL_NAME_PATTERN).toBe("^[\\p{L}\\p{N}_-]{1,64}$");
		expect(LABEL_HUES).toStrictEqual(["green", "blue", "amber", "violet"]);
	});
});
