// The one runner of the connect flow's calls: only the newest run applies its
// result, and a submit the user walks away from still gets its late handler.
import { useCallback, useRef, useState } from "react";

export type Action = "load" | "submit" | "recheck" | "continue" | "signOut";

type Run = { action: Action; abandoned: boolean };

export function useFlowRunner(): {
	pending: Action | null;
	/** Applies the result only while this run is the newest and not abandoned. */
	run<T>(
		action: Action,
		call: () => Promise<T>,
		apply: (r: T) => void,
		late?: (r: T) => void,
	): void;
	/** Detaches the running submit: `apply` will not run, `late` runs when it settles; blocked stays true until then. */
	abandon(): void;
	/** True while an abandoned submit has not settled. */
	blocked: boolean;
	/** Whether a run is pending or blocked right now, also before the next render. */
	isBusy(): boolean;
} {
	const [pending, setPending] = useState<Action | null>(null);
	const [blocked, setBlocked] = useState(false);
	// Refs, not state: a call in the same tick as abandon() must already see it.
	/** The newest run, until it settles or is abandoned. */
	const current = useRef<Run | null>(null);
	const blockedRef = useRef(false);

	const run = useCallback(
		<T>(
			action: Action,
			call: () => Promise<T>,
			apply: (r: T) => void,
			late?: (r: T) => void,
		) => {
			if (blockedRef.current) return;
			const mine: Run = { action, abandoned: false };
			current.current = mine;
			setPending(action);

			/** Frees what this run holds; `then` is what its result may still do. */
			function settle(then: () => void) {
				if (mine.abandoned) {
					// Unblocked first: the late handler may start the next run.
					blockedRef.current = false;
					setBlocked(false);
					then();
				} else if (current.current === mine) {
					current.current = null;
					setPending(null);
					then();
				}
			}

			void (async () => call())().then(
				(result) => settle(() => (mine.abandoned ? late : apply)?.(result)),
				// No result to hand on. The error is dropped: it can name the URL or a header.
				() => settle(() => {}),
			);
		},
		[],
	);

	const abandon = useCallback(() => {
		const running = current.current;
		if (running?.action !== "submit") return;
		running.abandoned = true;
		current.current = null;
		blockedRef.current = true;
		setPending(null);
		setBlocked(true);
	}, []);

	const isBusy = useCallback(
		() => current.current !== null || blockedRef.current,
		[],
	);

	return { pending, run, abandon, blocked, isBusy };
}
