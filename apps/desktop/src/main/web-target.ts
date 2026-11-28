import { join } from "node:path";
import { pathToFileURL } from "node:url";

export type WebTarget =
	| { kind: "url"; url: string }
	| { kind: "file"; path: string };

export const DEFAULT_WEB_DEV_URL = "http://localhost:5173";

export function resolveWebTarget(opts: {
	isDev: boolean;
	devUrl: string | undefined;
	appPath: string;
}): WebTarget {
	if (opts.isDev) {
		return { kind: "url", url: opts.devUrl ?? DEFAULT_WEB_DEV_URL };
	}
	return {
		kind: "file",
		path: join(opts.appPath, "..", "web", "dist", "index.html"),
	};
}

export function appUrlOf(target: WebTarget): string {
	return target.kind === "url"
		? new URL(target.url).href
		: pathToFileURL(target.path).href;
}

function parseUrl(url: string): URL | null {
	try {
		return new URL(url);
	} catch {
		return null;
	}
}

function withoutFragment(url: URL): string {
	const hash = url.href.indexOf("#");
	return hash === -1 ? url.href : url.href.slice(0, hash);
}

/** Whether the desktop window may go to `url`: the web client and nothing else. */
export function isAppUrl(url: string, appUrl: string): boolean {
	const candidate = parseUrl(url);
	const app = parseUrl(appUrl);
	if (!candidate || !app || candidate.protocol !== app.protocol) {
		return false;
	}
	if (app.protocol === "file:") {
		return (
			candidate.host === app.host &&
			withoutFragment(candidate) === withoutFragment(app)
		);
	}
	if (app.protocol === "http:" || app.protocol === "https:") {
		return candidate.origin === app.origin;
	}
	return false;
}

/** The address to hand to the system browser for a link, or null to drop it. */
export function externalLinkTarget(url: string): string | null {
	const link = parseUrl(url);
	if (
		link?.protocol !== "https:" ||
		link.hostname === "" ||
		link.username !== "" ||
		link.password !== ""
	) {
		return null;
	}
	return link.href;
}
