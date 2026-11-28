// The store side of the connection core: no store error leaves it, and it tracks
// the removals of the saved record.
import type {
	CredentialStore,
	StoredConnection,
	StoreRead,
} from "./connection-types.js";

export type RecordKeeper = {
	/** Never rejects: a failed read is "unavailable". */
	read(): Promise<StoreRead>;
	/** False when the removal failed. */
	remove(): Promise<boolean>;
	/** False when the record was not written. */
	write(record: StoredConnection): Promise<boolean>;
	/** A removal failed, so the store may still hold an older record. */
	readonly removalPending: boolean;
	/** Resolves once no removal is in flight. */
	removalsSettled(): Promise<void>;
};

export function createRecordKeeper(
	store: CredentialStore,
	/** Called once when a removal of the record failed; no path, no token. */
	onStoreProblem?: (what: "clear-failed") => void,
): RecordKeeper {
	let removalPending = false;
	/** The removals in flight, which a quit waits for. */
	const removals = new Set<Promise<boolean>>();

	async function readStore(): Promise<StoreRead> {
		try {
			return await store.read();
		} catch {
			// Show Connect for this run; the error is dropped, it can name the path.
			return { kind: "unavailable" };
		}
	}

	/** False when the removal failed. */
	function removeRecord(): Promise<boolean> {
		const removal = clearRecord();
		removals.add(removal);
		const done = () => {
			removals.delete(removal);
		};
		removal.then(done, done);
		return removal;
	}

	async function clearRecord(): Promise<boolean> {
		try {
			await store.clear();
			removalPending = false;
		} catch {
			removalPending = true;
			onStoreProblem?.("clear-failed");
		}
		return !removalPending;
	}

	/** False when the record was not written; the error is dropped, it can name the path. */
	async function writeRecord(record: StoredConnection): Promise<boolean> {
		try {
			await store.write(record);
		} catch {
			return false;
		}
		// The write replaced whatever was left on disk.
		removalPending = false;
		return true;
	}

	return {
		read: readStore,
		remove: removeRecord,
		write: writeRecord,
		get removalPending() {
			return removalPending;
		},
		async removalsSettled() {
			while (removals.size > 0) await Promise.all([...removals]);
		},
	};
}
