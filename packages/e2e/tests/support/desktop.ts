// What the desktop journeys share. The specs print their failures to the CI log:
// no helper puts a credential, or a reply body, into an error.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import type { Locator, Page } from "playwright";
import type { Defer } from "../../src/cleanup.ts";
import { type Guard, startGuard } from "../../src/electron-guard.ts";
import {
	type Desktop,
	launchDesktop,
	newProfile,
	type StoreMode,
} from "../../src/electron-launch.ts";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const REQUEST_TIMEOUT_MS = 30_000;

export const CONNECT_H1 = "Connect to your server";
export const SHELL_H1 = "WAW Tasks";
export const UPDATE_TITLE = "Your server needs an update";
export const REJECTED =
	"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.";

export function heading(win: Page, name: string): Locator {
	return win.getByRole("heading", { level: 1, name, exact: true });
}

/** POSTs to the server, expects 201 and returns one string of the JSON reply. */
async function postForString(
	url: string,
	field: string,
	init: { headers: Record<string, string>; body?: string },
): Promise<string> {
	const { hostname, pathname } = new URL(url);
	// These requests carry live credentials: to the fixture on this machine only.
	if (hostname !== "127.0.0.1" && hostname !== "localhost") {
		throw new Error(`POST ${pathname}: the server must be on loopback`);
	}
	const response = await fetch(url, {
		method: "POST",
		...init,
		redirect: "error",
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (response.status !== 201) {
		await response.body?.cancel();
		throw new Error(`POST ${pathname} answered ${response.status}, not 201`);
	}
	// A parse error would quote the reply, so it is replaced.
	const reply: unknown = await response.json().catch(() => null);
	const value = (reply as Record<string, unknown> | null)?.[field];
	if (typeof value !== "string" || value === "") {
		throw new Error(`POST ${pathname} answered without ${field}`);
	}
	return value;
}

/** Claims a fresh server and returns the owner's access token. */
export function claim(origin: string, code: string): Promise<string> {
	return postForString(`${origin}/setup/claim`, "accessToken", {
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ code }),
	});
}

export function issuePairingLink(
	origin: string,
	owner: string,
): Promise<string> {
	return postForString(`${origin}/tokens/pairing`, "pairingLink", {
		headers: { authorization: `Bearer ${owner}` },
	});
}

/**
 * Types a token or a pairing link. `fill` would put the value into Playwright's
 * call log; this sets it in the page and tells React with an input event.
 */
export async function typeSecret(
	win: Page,
	label: string,
	value: string,
): Promise<void> {
	await win.getByLabel(label, { exact: true }).evaluate((field, text) => {
		// React sees a change only through the prototype's own setter.
		const prototype =
			field instanceof HTMLTextAreaElement
				? HTMLTextAreaElement.prototype
				: HTMLInputElement.prototype;
		Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
		field.dispatchEvent(new Event("input", { bubbles: true }));
	}, value);
}

export type Row = { id: string; revoked: boolean };

/** The server's device tokens, oldest first, by id alone. */
export async function deviceRows(databaseUrl: string): Promise<Row[]> {
	const client = new Client({ connectionString: databaseUrl });
	await client.connect();
	try {
		const { rows } = await client.query<Row>(
			"select id, revoked_at is not null as revoked from device_tokens order by created_at, id",
		);
		return rows;
	} finally {
		await client.end();
	}
}

/** Whether the page stored nothing it could keep a credential in. */
export function rendererClean(win: Page): Promise<boolean> {
	return win.evaluate(
		() =>
			localStorage.length === 0 &&
			sessionStorage.length === 0 &&
			document.cookie === "",
	);
}

/**
 * Whether connection.json holds a credential or the server's address in plain
 * text; null when there is no such file.
 */
export async function recordHoldsSecret(
	profile: string,
	host: string,
): Promise<boolean | null> {
	let record: string;
	try {
		record = await readFile(join(profile, "connection.json"), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	return /waw_/.test(record) || record.includes(host);
}

export function fieldIsEmpty(win: Page, label: string): Promise<boolean> {
	return win
		.getByLabel(label, { exact: true })
		.evaluate(
			(field) => (field as HTMLInputElement | HTMLTextAreaElement).value === "",
		);
}

/** A guard that allows each origin's port, by its own name and as 127.0.0.1. */
export function guardFor(...origins: string[]): Promise<Guard> {
	return startGuard(
		origins.flatMap((origin) => {
			const url = new URL(origin);
			const port = Number(url.port);
			return [url.host, `127.0.0.1:${port}`].map((authority) => ({
				authority,
				port,
			}));
		}),
	);
}

/** launchDesktop, closed with the other cleanups; closing twice is harmless. */
export async function openDesktop(
	defer: Defer,
	o: {
		profile: string;
		guard: Guard;
		mode: StoreMode;
		/** The TLS front's key hash, under the name pairing-electron.spec.ts uses. */
		pinFingerprint?: string;
	},
): Promise<Desktop> {
	const { pinFingerprint: trustSpki, ...options } = o;
	const desktop = await launchDesktop({
		repoRoot,
		...options,
		...(trustSpki !== undefined && { trustSpki }),
	});
	defer(() => desktop.close());
	return desktop;
}

/** A new temporary profile, removed with the other cleanups. */
export async function freshProfile(defer: Defer): Promise<string> {
	const profile = await newProfile();
	defer(() => rm(profile, { recursive: true, force: true }));
	return profile;
}

/** The journeys prove a restore, so they use the secure store. */
export function storeMode(): StoreMode {
	return "secure";
}
