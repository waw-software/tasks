import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import Fastify from "fastify";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { type AppDb, hashDeviceToken } from "../src/auth/device-store.js";
// A namespace import, so that a missing export fails its own cases only.
import * as pairingStore from "../src/auth/pairing-store.js";
import {
	issuePairingToken,
	PAIRING_TTL_MS,
	redeemPairingToken,
} from "../src/auth/pairing-store.js";
import { WARM_APP_TIMEOUT, warmApp } from "./support/warm-app.js";

const pairingToken = `waw_pair_${"A".repeat(43)}`;

function insertInto(rows: unknown[]) {
	return () => ({
		values: async (row: unknown) => {
			rows.push(row);
		},
	});
}

/** A database whose one transaction consumes `consumed` rows. */
function fakeDb(consumed: () => Promise<unknown[]>) {
	const rows: unknown[] = [];
	const query = {
		set: () => query,
		where: () => query,
		returning: consumed,
	};
	const tx = { update: () => query, insert: insertInto(rows) };
	const db = {
		transaction: async (run: (inner: typeof tx) => unknown) => run(tx),
	} as unknown as AppDb;
	return { db, rows };
}

/**
 * A database for the capped issue. It has only `transaction`, so a statement outside the
 * transaction throws. It records the statements in order, with their rendered SQL, and
 * the config of each transaction. `onLock` runs while the lock statement is pending.
 */
function fakeCapTx(open: number, onLock?: () => void) {
	const dialect = new PgDialect();
	const render = (query: SQL) => {
		const { sql, params } = dialect.sqlToQuery(query);
		return { sql, params };
	};
	const steps: string[] = [];
	const queries: Record<string, ReturnType<typeof render>> = {};
	const rows: unknown[] = [];
	const record = (step: string, query: SQL) => {
		steps.push(step);
		queries[step] = render(query);
	};
	const tx = {
		execute: async (query: SQL) => {
			record("lock", query);
			onLock?.();
		},
		delete: () => ({
			where: async (condition: SQL) => {
				record("delete", condition);
			},
		}),
		select: () => ({
			from: () => ({
				where: async (condition: SQL) => {
					record("count", condition);
					return [{ open }];
				},
			}),
		}),
		insert: () => ({
			values: async (row: unknown) => {
				steps.push("insert");
				rows.push(row);
			},
		}),
	};
	const configs: unknown[] = [];
	const db = {
		transaction: async (
			run: (inner: typeof tx) => unknown,
			config?: unknown,
		) => {
			configs.push(config);
			return run(tx);
		},
	} as unknown as AppDb;
	return { db, tx, steps, queries, rows, configs };
}

describe("pairing store", () => {
	it("REQ-011 AC-39: issues a token for one hour and stores only its SHA-256 digest", async () => {
		const rows: unknown[] = [];
		const db = { insert: insertInto(rows) } as unknown as AppDb;
		const now = new Date("2026-01-02T03:04:05.000Z");

		const issued = await issuePairingToken(db, now);

		expect(PAIRING_TTL_MS).toBe(3_600_000);
		expect(issued.token).toMatch(/^waw_pair_[A-Za-z0-9_-]{43}$/);
		expect(issued.expiresAt.toISOString()).toBe("2026-01-02T04:04:05.000Z");
		expect(rows).toEqual([
			{
				tokenHash: hashDeviceToken(issued.token),
				expiresAt: issued.expiresAt,
			},
		]);
	});

	it("REQ-011 AC-39: a token that consumes no row gets no device token", async () => {
		const { db, rows } = fakeDb(async () => []);

		expect(await redeemPairingToken(db, pairingToken)).toBeNull();
		expect(rows).toEqual([]);
	});

	it("REQ-011 AC-39: a consumed row yields a new device token in the same transaction", async () => {
		const { db, rows } = fakeDb(async () => [{ tokenHash: "digest" }]);

		const credential = await redeemPairingToken(db, pairingToken);

		expect(credential?.token).toMatch(/^waw_dev_[A-Za-z0-9_-]{43}$/);
		expect(rows).toEqual([
			{
				id: credential?.id,
				tokenHash: hashDeviceToken(credential?.token ?? ""),
			},
		]);
	});

	it("a failed query keeps the token and its digest out of the error", async () => {
		const digest = hashDeviceToken(pairingToken);
		const fail = async (): Promise<never> => {
			throw Object.assign(new Error(`Failed query\nparams: ${digest}`), {
				cause: { code: "08006" },
			});
		};
		const issuing = {
			insert: () => ({ values: fail }),
		} as unknown as AppDb;

		await expect(issuePairingToken(issuing)).rejects.toThrow(
			/^pairing token query failed \(08006\)$/,
		);
		await expect(
			redeemPairingToken(fakeDb(fail).db, pairingToken),
		).rejects.toThrow(/^pairing token query failed \(08006\)$/);
		for (const statement of ["execute", "delete", "select"] as const) {
			const { db, tx } = fakeCapTx(0);
			Object.assign(tx, {
				[statement]: {
					execute: fail,
					delete: () => ({ where: fail }),
					select: () => ({ from: () => ({ where: fail }) }),
				}[statement],
			});

			await expect(
				pairingStore.issueCappedPairingToken(db),
				statement,
			).rejects.toThrow(/^pairing token query failed \(08006\)$/);
		}
	});
});

describe("capped pairing tokens", () => {
	const now = new Date("2026-01-02T03:04:05.000Z");

	it("REQ-007 AC-28 the cap takes pg_advisory_xact_lock before counting", async () => {
		const { db, steps, queries, rows, configs } = fakeCapTx(9);

		const issued = await pairingStore.issueCappedPairingToken(db, now);

		// Under a stricter default, the count after the lock would use an older snapshot.
		expect(configs).toEqual([{ isolationLevel: "read committed" }]);
		expect(steps).toEqual(["lock", "delete", "count", "insert"]);
		expect(queries.lock).toEqual({
			sql: "select pg_advisory_xact_lock($1)",
			params: [72026114],
		});
		expect(pairingStore.PAIRING_CAP_LOCK_KEY).toBe(72026114);
		// A boolean, so that a failure does not print the token.
		expect(/^waw_pair_[A-Za-z0-9_-]{43}$/.test(issued?.token ?? "")).toBe(true);
		expect(issued?.expiresAt.toISOString()).toBe("2026-01-02T04:04:05.000Z");
		expect(rows).toEqual([
			{
				tokenHash: hashDeviceToken(issued?.token ?? ""),
				expiresAt: issued?.expiresAt,
			},
		]);
	});

	it("REQ-007 AC-28 the capped issue reads the clock after the lock", async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"));
			// The wait for the lock lasts until 05:00.
			const { db, queries } = fakeCapTx(0, () => {
				vi.setSystemTime(new Date("2026-01-02T05:00:00.000Z"));
			});

			const issued = await pairingStore.issueCappedPairingToken(db);

			expect(issued?.expiresAt.toISOString()).toBe("2026-01-02T06:00:00.000Z");
			expect(queries.delete?.params).toEqual([
				"2026-01-01T05:00:00.000Z",
				"2026-01-01T05:00:00.000Z",
			]);
			expect(queries.count?.params).toEqual(["2026-01-02T05:00:00.000Z"]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("REQ-007 AC-28 pruning removes rows expired or consumed over 24 h ago", async () => {
		const { db, queries } = fakeCapTx(0);

		await pairingStore.issueCappedPairingToken(db, now);

		expect(queries.delete).toEqual({
			sql: '("pairing_tokens"."expires_at" < $1 or "pairing_tokens"."consumed_at" < $2)',
			params: ["2026-01-01T03:04:05.000Z", "2026-01-01T03:04:05.000Z"],
		});
		expect(queries.count).toEqual({
			sql: '("pairing_tokens"."consumed_at" is null and "pairing_tokens"."expires_at" > $1)',
			params: ["2026-01-02T03:04:05.000Z"],
		});
		expect(pairingStore.PAIRING_PRUNE_AFTER_MS).toBe(86_400_000);
	});

	it("REQ-007 AC-28 at 10 open links nothing is issued", async () => {
		for (const open of [10, 11]) {
			const { db, steps, rows } = fakeCapTx(open);

			const issued = await pairingStore.issueCappedPairingToken(db, now);

			expect(issued, `${open} open`).toBeNull();
			expect(steps, `${open} open`).toEqual(["lock", "delete", "count"]);
			expect(rows).toEqual([]);
		}
		expect(pairingStore.PAIRING_OPEN_LIMIT).toBe(10);
	});
});

describe("pairing routes", () => {
	beforeAll(warmApp, WARM_APP_TIMEOUT);

	it("a malformed body is not reported as a bad public address", async () => {
		const server = Fastify();
		await server.register(app, { db: {} as AppDb });

		const res = await server.inject({
			method: "POST",
			url: "/tokens/pairing",
			headers: { "content-type": "application/json" },
			payload: "{bad",
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toMatchObject({ code: "FST_ERR_CTP_INVALID_JSON_BODY" });
		await server.close();
	});
});
