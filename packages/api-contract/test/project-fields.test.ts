import { describe, expect, it } from "vitest";
import {
	COMPLETED_LISTED_MAX,
	checkProjectName,
	checkSectionName,
	nameKey,
	nextProjectColor,
	OPEN_LISTED_MAX,
	PROJECT_NAME_MAX,
	PROJECTS_MAX,
	SECTIONS_MAX,
	SECTIONS_PAGE_MAX,
} from "../src/project-fields.js";

describe("project fields", () => {
	it.each([
		["Home", { ok: true, name: "Home" }],
		["Home repairs", { ok: true, name: "Home repairs" }],
		["🏠".repeat(120), { ok: true, name: "🏠".repeat(120) }],
		["  Home  ", { ok: true, name: "Home" }],
		["", { ok: false, error: "blank" }],
		["   ", { ok: false, error: "blank" }],
		["🏠".repeat(121), { ok: false, error: "too-long" }],
		["a".repeat(121), { ok: false, error: "too-long" }],
		["a\u0007", { ok: false, error: "control-character" }],
		["a\nb", { ok: false, error: "control-character" }],
		["a\uD800", { ok: false, error: "malformed" }],
		["\uDC00a", { ok: false, error: "malformed" }],
	])("REQ-002 checkProjectName edge table: %j", (raw, expected) => {
		expect(checkProjectName(raw)).toStrictEqual(expected);
	});

	it.each([
		[0, "red"],
		[1, "blue"],
		[2, "green"],
		[3, "amber"],
		[4, "violet"],
		[5, "black"],
		[6, "red"],
		[11, "black"],
	])("REQ-002 nextProjectColor rotates the six: %i", (existing, color) => {
		expect(nextProjectColor(existing)).toBe(color);
	});

	it("REQ-002 nameKey ignores case", () => {
		expect(nameKey("Home")).toBe("home");
		expect(nameKey("Home")).toBe(nameKey("HOME"));
		expect(nameKey("Home")).not.toBe(nameKey("Hom"));
	});

	it("REQ-002 checkSectionName follows the project name rule", () => {
		expect(checkSectionName("")).toStrictEqual({ ok: false, error: "blank" });
		expect(checkSectionName("🏠".repeat(121))).toStrictEqual({
			ok: false,
			error: "too-long",
		});
		expect(checkSectionName("a\nb")).toStrictEqual({
			ok: false,
			error: "control-character",
		});
		expect(checkSectionName("  Bills  ")).toStrictEqual({
			ok: true,
			name: "Bills",
		});
	});

	it("REQ-002 project caps", () => {
		expect(PROJECTS_MAX).toBe(500);
		expect(SECTIONS_MAX).toBe(200);
		expect(PROJECT_NAME_MAX).toBe(120);
		expect(OPEN_LISTED_MAX).toBe(500);
		expect(COMPLETED_LISTED_MAX).toBe(200);
		expect(SECTIONS_PAGE_MAX).toBe(500);
	});
});
