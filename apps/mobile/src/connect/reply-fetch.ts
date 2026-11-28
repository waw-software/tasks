import type { ConnectReply } from "@waw/api-contract/connect";
import type { PlatformFetch } from "@waw/api-contract/connection";
import { fetch as expoFetch, type FetchRequestInit } from "expo/fetch";

export type ReplyPath = "stream" | "text";
export type ExpoFetchLike = (
	url: string,
	init: FetchRequestInit,
) => Promise<ConnectReply>;

/** "stream" when the engine has a TextDecoder (the shared reader fails closed without one), else "text". */
export function replyPath(): ReplyPath {
	return typeof TextDecoder === "function" ? "stream" : "text";
}

/** Calls expo/fetch (never the global fetch); on "text" the reply is passed on without its body. */
export function mobileFetch(
	fetch: ExpoFetchLike = expoFetch,
	path: ReplyPath = replyPath(),
): PlatformFetch<AbortSignal> {
	return async (
		url,
		{ method, headers, body, redirect, credentials, signal },
	) => {
		// No `cache`: expo/fetch has no such option.
		const reply = await fetch(url, {
			method,
			headers,
			redirect,
			credentials,
			signal,
			...(body === undefined ? {} : { body }),
		});
		if (path === "stream") return reply;
		return {
			status: reply.status,
			headers: reply.headers,
			text: () => reply.text(),
		};
	};
}
