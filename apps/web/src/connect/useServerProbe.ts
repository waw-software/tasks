import { useEffect, useRef, useState } from "react";
import { probeTarget } from "./connect-text.ts";
import type { ProbeReply } from "./desktop.ts";

export type ProbeState =
	| { kind: "idle" }
	| { kind: "checking" }
	| { kind: "reachable"; apiVersion: number }
	| { kind: "unreachable" }
	| { kind: "failed" };

function stateOf(reply: ProbeReply): ProbeState {
	if (reply.ok) {
		return { kind: "reachable", apiVersion: reply.value.health.apiVersion };
	}
	return { kind: reply.error === "refused" ? "failed" : "unreachable" };
}

/** Probes the server that `text` names, once the text has paused for `delayMs`. */
export function useServerProbe(
	text: string,
	probe: (origin: string) => Promise<ProbeReply>,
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
			const reply = await probeRef.current(target);
			if (run === newest.current) {
				setAnswer({ target, state: stateOf(reply) });
			}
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
