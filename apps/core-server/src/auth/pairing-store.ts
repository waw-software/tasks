import { randomBytes } from "node:crypto";
import type { DeviceCredential } from "@waw/api-contract";
import { and, count, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { pairingTokens } from "../db/schema.ts";
import {
	type AppDb,
	hashDeviceToken,
	issueDeviceToken,
} from "./device-store.ts";

export const PAIRING_TTL_MS = 60 * 60 * 1000;
export const PAIRING_OPEN_LIMIT = 10;
export const PAIRING_PRUNE_AFTER_MS = 24 * 60 * 60 * 1000;
/** Serializes capped issuing; distinct from MIGRATION_LOCK_KEY (72_026_113) in src/db/database.ts. */
export const PAIRING_CAP_LOCK_KEY = 72_026_114;

// Drizzle puts the query parameters, the digest among them, into its error message.
// Only the driver's error code is kept, so nothing sensitive reaches a log or a response.
function hideQuery(error: unknown): never {
	const code = (error as { cause?: { code?: unknown } }).cause?.code;
	const suffix = typeof code === "string" ? ` (${code})` : "";
	throw new Error(`pairing token query failed${suffix}`);
}

export async function issuePairingToken(
	db: Pick<AppDb, "insert">,
	now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
	const token = `waw_pair_${randomBytes(32).toString("base64url")}`;
	const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
	await db
		.insert(pairingTokens)
		.values({ tokenHash: hashDeviceToken(token), expiresAt })
		.catch(hideQuery);
	return { token, expiresAt };
}

/**
 * Issues a pairing token unless PAIRING_OPEN_LIMIT links are already open, and prunes
 * old rows. The advisory lock, held until commit, keeps concurrent calls from counting
 * the same open links. Returns null at the limit.
 * The count must see the previous lock holder's rows, so the isolation is not the default's.
 */
export function issueCappedPairingToken(
	db: AppDb,
	now?: Date,
): Promise<{ token: string; expiresAt: Date } | null> {
	return db.transaction(
		async (tx) => {
			await tx
				.execute(sql`select pg_advisory_xact_lock(${PAIRING_CAP_LOCK_KEY})`)
				.catch(hideQuery);
			// Read after the lock: a wait neither shortens the new link nor leaves an old time.
			const at = now ?? new Date();
			const cutoff = new Date(at.getTime() - PAIRING_PRUNE_AFTER_MS);
			await tx
				.delete(pairingTokens)
				.where(
					or(
						lt(pairingTokens.expiresAt, cutoff),
						lt(pairingTokens.consumedAt, cutoff),
					),
				)
				.catch(hideQuery);
			const [row] = await tx
				.select({ open: count() })
				.from(pairingTokens)
				.where(
					and(
						isNull(pairingTokens.consumedAt),
						gt(pairingTokens.expiresAt, at),
					),
				)
				.catch(hideQuery);
			if ((row?.open ?? 0) >= PAIRING_OPEN_LIMIT) return null;
			return issuePairingToken(tx, at);
		},
		{ isolationLevel: "read committed" },
	);
}

/**
 * Consumes the pairing token and issues a device token in one transaction. The update
 * locks the row, so only one of several concurrent redemptions finds it unconsumed.
 * Returns null for an unknown, expired or consumed token.
 */
export function redeemPairingToken(
	db: AppDb,
	token: string,
): Promise<DeviceCredential | null> {
	return db.transaction(async (tx) => {
		const consumed = await tx
			.update(pairingTokens)
			.set({ consumedAt: sql`now()` })
			.where(
				and(
					eq(pairingTokens.tokenHash, hashDeviceToken(token)),
					isNull(pairingTokens.consumedAt),
					gt(pairingTokens.expiresAt, sql`now()`),
				),
			)
			.returning({ tokenHash: pairingTokens.tokenHash })
			.catch(hideQuery);
		return consumed.length > 0 ? issueDeviceToken(tx) : null;
	});
}
