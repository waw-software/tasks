import { useCallback, useSyncExternalStore } from "react";
import { parseRoute, type Route, routeHash } from "./route.ts";

function subscribe(listener: () => void): () => void {
	window.addEventListener("hashchange", listener);
	return () => window.removeEventListener("hashchange", listener);
}

function readHash(): string {
	return window.location.hash;
}

export function useRoute(override?: Route): {
	route: Route;
	navigate(r: Route): void;
} {
	const hash = useSyncExternalStore(subscribe, readHash, () => "");
	const navigate = useCallback(
		(r: Route) => {
			if (override !== undefined) return;
			window.location.hash = routeHash(r);
		},
		[override],
	);
	return { route: override ?? parseRoute(hash), navigate };
}
