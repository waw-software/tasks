import { describe, expect, it } from "vitest";
import {
	appUrlOf,
	externalLinkTarget,
	isAppUrl,
	resolveWebTarget,
} from "./web-target";

describe("resolveWebTarget", () => {
	it("REQ-001 AC-05: loads the web dev server in development", () => {
		expect(
			resolveWebTarget({
				isDev: true,
				devUrl: undefined,
				appPath: "/x/apps/desktop",
			}),
		).toEqual({ kind: "url", url: "http://localhost:5173" });
	});

	it("REQ-001 AC-05: uses WAW_WEB_URL in development when set", () => {
		expect(
			resolveWebTarget({
				isDev: true,
				devUrl: "http://127.0.0.1:6000",
				appPath: "/x/apps/desktop",
			}),
		).toEqual({ kind: "url", url: "http://127.0.0.1:6000" });
	});

	it("REQ-001 AC-05: loads the web build from disk outside development", () => {
		expect(
			resolveWebTarget({
				isDev: false,
				devUrl: "http://ignored",
				appPath: "/x/apps/desktop",
			}),
		).toEqual({ kind: "file", path: "/x/apps/web/dist/index.html" });
	});
});

describe("appUrlOf", () => {
	it("REQ-001 AC-05: the app URL of the built web client is its file URL", () => {
		expect(
			appUrlOf({ kind: "file", path: "/x/apps/web/dist/index.html" }),
		).toBe("file:///x/apps/web/dist/index.html");
	});
});

describe("isAppUrl", () => {
	const built = "file:///x/apps/web/dist/index.html";

	it.each([
		[built, true],
		[`${built}#/gallery`, true],
		[`${built}?`, false],
		[`${built}?q=1`, false],
		["file:///x/apps/web/dist/other.html", false],
		["file:///etc/hosts", false],
		["file://host/x/apps/web/dist/index.html", false],
		["https://evil.example/", false],
		["about:blank", false],
		["about:srcdoc", false],
		["not a url", false],
	])(
		"REQ-001 AC-05: the window stays on the built web client: %s -> %s",
		(url, expected) => {
			expect(isAppUrl(url, built)).toBe(expected);
		},
	);

	it.each([
		["http://localhost:5173/#/x", true],
		["http://localhost:5173/src/main.tsx", true],
		["https://localhost:5173/", false],
		["http://localhost:5174/", false],
		["http://127.0.0.1:5173/", false],
		["blob:http://localhost:5173/0b6e2f1c-8a4d-4c1e-9f3a-2d7b5e6c1a90", false],
		["ws://localhost:5173/", false],
	])(
		"REQ-001 AC-05: in development only the dev server's protocol and origin are the app: %s -> %s",
		(url, expected) => {
			expect(isAppUrl(url, "http://localhost:5173/")).toBe(expected);
		},
	);
});

describe("externalLinkTarget", () => {
	it.each([
		["https://docs.example.com/guide", "https://docs.example.com/guide"],
		["HTTPS://Docs.Example.com", "https://docs.example.com/"],
		["http://a.test", null],
		["file:///etc/hosts", null],
		["javascript:alert(1)", null],
		["smb://h/s", null],
		["https://u:p@a.test", null],
		["mailto:a@b.test", null],
		["", null],
	])(
		"REQ-001 AC-05 (issue #17 item 2): only https links leave the app, to the system browser: %j -> %j",
		(url, expected) => {
			expect(externalLinkTarget(url)).toBe(expected);
		},
	);
});
