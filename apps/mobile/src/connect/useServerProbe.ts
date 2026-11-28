import type { ClientConnection } from "@waw/api-contract/connection";
import { useEffect, useRef, useState } from "react";
import { probeTarget } from "./connect-text";

export type ProbeState =
	| { kind: "idle" }
	| { kind: "checking" }
	| { kind: "reachable"; apiVersion: number }
	| { kind: "unreachable" }
	| { kind: "failed" };

/** "failed" means the probe call itself broke, not that the server failed. */
async function ask(
	probe: ClientConnection["probe"],
	origin: string,
): Promise<ProbeState> {
	try {
		const reply = await probe(origin);
		return reply.ok
			? { kind: "reachable", apiVersion: reply.value.health.apiVersion }
			: { kind: "unreachable" };
	} catch {
		// The error is dropped: it can name the URL or a header.
		return { kind: "failed" };
	}
}

/** Probes the server that `text` names, once the text has paused for `delayMs`. */
export function useServerProbe(
	text: string,
	probe: ClientConnection["probe"],
	delayMs = 400,
): ProbeState {
	const target = probeTarget(text);
	const [answer, setAnswer] = useState<{
		target: string;
		state: ProbeState;
	} | null>(null);
	// Only the newest probe may answer.
	const newest = useRef(0);
	// A new probe function on a render is not a reason to probe again.
	const probeRef = useRef(probe);
	useEffect(() => {
		probeRef.current = probe;
	});

	useEffect(() => {
		setAnswer(null);
		if (target === null) return;
		const run = ++newest.current;
		const timer = setTimeout(async () => {
			const state = await ask(probeRef.current, target);
			if (run === newest.current) setAnswer({ target, state });
		}, delayMs);
		return () => {
			clearTimeout(timer);
			newest.current += 1;
		};
	}, [target, delayMs]);

	if (target === null) return { kind: "idle" };
	// An answer for an earlier target is never shown.
	return answer?.target === target ? answer.state : { kind: "checking" };
}
