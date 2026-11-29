import {
	type Static,
	Type,
	type TypeBoxTypeProvider,
} from "@fastify/type-provider-typebox";
import {
	type BadPublicAddressSchema,
	DeviceCredentialSchema,
	PairingLinkSchema,
	PairingRedeemBodySchema,
	SessionForbiddenSchema,
	type TooManyPairingLinks,
	TooManyPairingLinksSchema,
	UnauthorizedSchema,
} from "@waw/api-contract";
import type { FastifyPluginAsync, onRequestAsyncHookHandler } from "fastify";
import QRCode from "qrcode";
import type { AppOptions } from "../app.ts";
import { requireDevice } from "../auth/device-auth.ts";
import {
	issueCappedPairingToken,
	redeemPairingToken,
} from "../auth/pairing-store.ts";
import {
	hasSessionCookie,
	sessionRequestError,
} from "../auth/session-cookie.ts";
import { makePairingLink, resolvePublicUrl } from "../public-url.ts";

// The DNS limit on a hostname. It also keeps the link within a QR code's capacity, so
// drawing the code cannot fail after the link is committed.
const MAX_HOSTNAME_LENGTH = 253;

const noStore: onRequestAsyncHookHandler = async (_request, reply) => {
	reply.header("cache-control", "no-store");
};

// The cookie path of requireDevice, refused before the body and before any lookup. The
// cookie also needs the browser's word that the page is same-origin (ADR 0007).
const sameOriginCookie: onRequestAsyncHookHandler = async (request, reply) => {
	const { authorization, cookie } = request.headers;
	if (authorization !== undefined || !hasSessionCookie(cookie)) return;
	const error =
		sessionRequestError(request, true) ??
		(request.headers["sec-fetch-site"] === "same-origin"
			? null
			: ({ error: "csrf_forbidden" } as const));
	// Returning the reply stops the request here.
	if (error) return reply.code(403).send(error);
};

// The serializer writes a literal over whatever it is given, and Fastify's own 400 (a
// malformed body) goes through the same schema. So this one accepts both shapes.
const BadRequestSchema = Type.Object({
	error: Type.String(),
	statusCode: Type.Optional(Type.Integer()),
	code: Type.Optional(Type.String()),
	message: Type.Optional(Type.String()),
});

const pairing: FastifyPluginAsync<AppOptions> = async (
	fastify,
	{ db, publicUrl },
): Promise<void> => {
	if (!db) return;

	const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
	const limited = { onRequest: noStore, bodyLimit: 1024 };

	server.post(
		"/tokens/pairing",
		{
			...limited,
			onRequest: [noStore, sameOriginCookie],
			// Authenticates after the body has arrived, like the other writes.
			preHandler: requireDevice(db, { mode: "either" }),
			schema: {
				response: {
					201: PairingLinkSchema,
					400: BadRequestSchema,
					401: UnauthorizedSchema,
					403: SessionForbiddenSchema,
					429: TooManyPairingLinksSchema,
				},
			},
		},
		async (request, reply) => {
			const origin = resolvePublicUrl(request, publicUrl);
			// A trailing dot names the same host, so it does not count.
			if (
				origin === null ||
				new URL(origin).hostname.replace(/\.$/, "").length > MAX_HOSTNAME_LENGTH
			) {
				const body: Static<typeof BadPublicAddressSchema> = {
					error: "invalid_public_address",
				};
				return reply.code(400).send(body);
			}
			const issued = await issueCappedPairingToken(db);
			if (issued === null) {
				const body: TooManyPairingLinks = { error: "too_many_pairing_links" };
				return reply.code(429).send(body);
			}
			const pairingLink = makePairingLink(origin, issued.token);
			return reply.code(201).send({
				pairingLink,
				expiresAt: issued.expiresAt.toISOString(),
				qrDataUrl: await QRCode.toDataURL(pairingLink),
			});
		},
	);

	// Public: the pairing token in the body is the credential. It is not Bearer
	// authentication, so a 401 carries no challenge.
	server.post(
		"/tokens/pairing/redeem",
		{
			...limited,
			schema: {
				body: PairingRedeemBodySchema,
				response: { 201: DeviceCredentialSchema, 401: UnauthorizedSchema },
			},
		},
		async (request, reply) => {
			const credential = await redeemPairingToken(db, request.body.token);
			if (credential === null) {
				return reply.code(401).send({ error: "unauthorized" });
			}
			return reply.code(201).send(credential);
		},
	);
};

export default pairing;
