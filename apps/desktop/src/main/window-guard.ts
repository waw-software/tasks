import { isAppUrl } from "./web-target";

export type NavigationEventLike = { url: string; preventDefault(): void };

export type GuardedContents = {
	on(
		event: "will-navigate" | "will-frame-navigate" | "will-redirect",
		listener: (event: NavigationEventLike) => void,
	): unknown;
	on(
		event: "will-attach-webview",
		listener: (event: { preventDefault(): void }) => void,
	): unknown;
};

/** Keeps the window and its frames on the web client, with no webview in it. */
export function guardNavigation(
	contents: GuardedContents,
	appUrl: string,
): void {
	const stayOnApp = (event: NavigationEventLike) => {
		if (!isAppUrl(event.url, appUrl)) event.preventDefault();
	};
	contents.on("will-navigate", stayOnApp);
	contents.on("will-frame-navigate", stayOnApp);
	contents.on("will-redirect", stayOnApp);
	contents.on("will-attach-webview", (event) => {
		event.preventDefault();
	});
}
