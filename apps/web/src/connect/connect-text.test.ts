import { describe, expect, it } from "vitest";
import { isPairingText, probeTarget } from "./connect-text.ts";

const PAIR = `waw_pair_${"p".repeat(43)}`;
const link = `https://tasks.example.com/pair#token=${PAIR}`;

describe("connect text", () => {
	it.each<[string, boolean]>([
		[link, true],
		[" HTTPS://Tasks.example.com/pair#token=x ", true],
		["https://tasks.example.com/pair", true],
		["http://localhost:8080/pair#token=x", true],
		["https://tasks.example.com/", false],
		["https://tasks.example.com/pairing", false],
		["https://tasks.example.com/x?u=/pair#", false],
		["ftp://tasks.example.com/pair", false],
		["tasks.example.com/pair", false],
		["", false],
	])("REQ-007 AC-28 isPairingText: %j", (text, expected) => {
		expect(isPairingText(text)).toBe(expected);
	});

	it.each<[string, string | null]>([
		[link, "https://tasks.example.com"],
		["https://tasks.example.com/", "https://tasks.example.com"],
		["http://localhost:8080", "http://localhost:8080"],
		["https://tasks.example.com/pair#token=x", null],
		["http://192.168.1.2", null],
		["tasks", null],
		["", null],
	])("REQ-007 AC-28 probeTarget: %j", (text, expected) => {
		expect(probeTarget(text)).toBe(expected);
	});

	it.each([
		`https://${PAIR}.example.com/pair#token=${PAIR}`,
		"https://waw_pair_x.example.com/",
		"https://waw_dev_x.example.com/",
		`https://WAW_DEV_x.example.com/pair#token=${PAIR}`,
		"https://WAW_PAIR_x.example.com/",
	])(
		"REQ-007 AC-28 no probe when the origin carries the pairing token: %s",
		(text) => {
			expect(probeTarget(text)).toBeNull();
		},
	);
});
