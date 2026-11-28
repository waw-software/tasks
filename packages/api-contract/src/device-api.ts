// The device calls of the connection core every app shares.
import {
	type ConnectReply,
	decodeDeviceCredential,
	decodeDeviceIdentity,
	discardReplyBody,
	readReplyJson,
} from "./connect.js";
import type {
	DeviceRequestInit,
	Failure,
	RequestFn,
} from "./connection-types.js";

type Reply = {
	status: number;
	body: unknown; // only of a `bodyStatus` reply
	refused: boolean; // the WAW server's own 401
};

function authorization(token: string): Record<string, string> {
	return { authorization: `Bearer ${token}` };
}

/** A 401 of a proxy says nothing about the token; only the server's body does. */
async function isRefusal(response: ConnectReply): Promise<boolean> {
	try {
		const body = await readBody(response);
		return (
			typeof body === "object" &&
			body !== null &&
			"error" in body &&
			body.error === "unauthorized"
		);
	} catch {
		// The status arrived, so the server was reached.
		return false;
	}
}

/** The reply's JSON within the size limit; undefined when it has none. */
async function readBody(response: ConnectReply): Promise<unknown> {
	const read = await readReplyJson(response);
	return read.kind === "json" ? read.value : undefined;
}

/**
 * One authorized request. The body is read only on `bodyStatus` and on 401,
 * within the reply size limit, and disposed of otherwise. Null when the request
 * or a `bodyStatus` read throws; the error is dropped, it can name the URL or a
 * header.
 */
async function send<S>(
	request: RequestFn<S>,
	url: string,
	init: Pick<DeviceRequestInit<S>, "method" | "headers" | "signal">,
	bodyStatus?: number,
): Promise<Reply | null> {
	try {
		const response: ConnectReply = await request(url, {
			...init,
			redirect: "error",
		});
		const { status } = response;
		const refused = status === 401 && (await isRefusal(response));
		const body = status === bodyStatus ? await readBody(response) : undefined;
		discardReplyBody(response);
		return { status, body, refused };
	} catch {
		return null;
	}
}

/** The failure of a reply that is not the expected one. */
function refusal(reply: Reply | null): Failure {
	if (reply === null) return { ok: false, error: "unreachable" };
	return {
		ok: false,
		error: reply.refused ? "unauthorized" : "invalid-response",
	};
}

export async function currentDevice<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	token: string,
): Promise<{ ok: true; id: string } | Failure> {
	const reply = await send(
		request,
		`${serverUrl}/tokens/current`,
		{
			method: "GET",
			headers: { accept: "application/json", ...authorization(token) },
			signal,
		},
		200,
	);
	// The body is undefined on every other status, which no decoder accepts.
	const identity = decodeDeviceIdentity(reply?.body);
	return identity === null ? refusal(reply) : { ok: true, id: identity.id };
}

export async function mintDevice<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	token: string,
): Promise<{ ok: true; id: string; token: string } | Failure> {
	const reply = await send(
		request,
		`${serverUrl}/tokens`,
		{
			method: "POST",
			headers: { accept: "application/json", ...authorization(token) },
			signal,
		},
		201,
	);
	const credential = decodeDeviceCredential(reply?.body);
	return credential === null
		? refusal(reply)
		: { ok: true, id: credential.id, token: credential.token };
}

export async function revokeDevice<S>(
	request: RequestFn<S>,
	signal: S,
	serverUrl: string,
	token: string,
	id: string,
): Promise<{ ok: true } | Failure> {
	const reply = await send(
		request,
		`${serverUrl}/tokens/${encodeURIComponent(id)}`,
		{ method: "DELETE", headers: authorization(token), signal },
	);
	return reply?.status === 204 ? { ok: true } : refusal(reply);
}
