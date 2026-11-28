import { describe, expect, it } from "vitest";
import { type GuardedContents, guardNavigation } from "./window-guard";

const APP_URL = "file:///x/apps/web/dist/index.html";
const NAVIGATION_EVENTS = [
	"will-navigate",
	"will-frame-navigate",
	"will-redirect",
] as const;

type FakeEvent = { url: string; preventDefault(): void };

/** The guarded contents over a fake that keeps every listener by event name. */
function guarded() {
	const listeners = new Map<string, ((event: FakeEvent) => void)[]>();
	const contents: GuardedContents = {
		on: (name: string, listener: (event: FakeEvent) => void) => {
			listeners.set(name, [...(listeners.get(name) ?? []), listener]);
		},
	};
	guardNavigation(contents, APP_URL);
	/** True when a listener of the event cancelled it. */
	function cancelled(name: string, url: string): boolean {
		let prevented = false;
		const event: FakeEvent = {
			url,
			preventDefault: () => {
				prevented = true;
			},
		};
		for (const listener of listeners.get(name) ?? []) listener(event);
		return prevented;
	}
	return { listeners, cancelled };
}

describe("guardNavigation", () => {
	it.each(NAVIGATION_EVENTS)(
		"REQ-001 AC-05: each navigation event to another place is cancelled: %s",
		(name) => {
			const { cancelled } = guarded();

			expect(cancelled(name, "https://evil.example/")).toBe(true);
			expect(cancelled(name, "file:///etc/hosts")).toBe(true);
		},
	);

	it.each(NAVIGATION_EVENTS)(
		"REQ-001 AC-05: a navigation within the web client goes ahead: %s",
		(name) => {
			const { listeners, cancelled } = guarded();

			expect(listeners.get(name)).toHaveLength(1);
			expect(cancelled(name, `${APP_URL}#/gallery`)).toBe(false);
		},
	);

	it("REQ-001 AC-05: a webview is never attached", () => {
		const { cancelled } = guarded();

		expect(cancelled("will-attach-webview", `${APP_URL}#/gallery`)).toBe(true);
	});

	it("REQ-001 AC-05: the guard listens to exactly these events", () => {
		const { listeners } = guarded();

		expect([...listeners.keys()].sort()).toEqual(
			[
				"will-navigate",
				"will-frame-navigate",
				"will-redirect",
				"will-attach-webview",
			].sort(),
		);
	});
});
