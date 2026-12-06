export type Route =
	| { name: "today" }
	| { name: "inbox" }
	| { name: "browse" }
	| { name: "upcoming" }
	| { name: "search" }
	| { name: "project"; id: string }
	| { name: "filter"; id: string };

const PROJECT_PREFIX = "#/project/";
const FILTER_PREFIX = "#/filter/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRoute(hash: string): Route {
	if (hash === "#/inbox") return { name: "inbox" };
	if (hash === "#/browse") return { name: "browse" };
	if (hash === "#/upcoming") return { name: "upcoming" };
	if (hash === "#/search") return { name: "search" };
	if (hash.startsWith(PROJECT_PREFIX)) {
		const id = hash.slice(PROJECT_PREFIX.length);
		if (UUID.test(id)) return { name: "project", id };
	}
	if (hash.startsWith(FILTER_PREFIX)) {
		const id = hash.slice(FILTER_PREFIX.length);
		if (UUID.test(id)) return { name: "filter", id };
	}
	return { name: "today" };
}

export function routeHash(r: Route): string {
	if (r.name === "project") return `${PROJECT_PREFIX}${r.id}`;
	if (r.name === "filter") return `${FILTER_PREFIX}${r.id}`;
	return `#/${r.name}`;
}
