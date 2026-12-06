export type Route =
	| { name: "today" }
	| { name: "inbox" }
	| { name: "browse" }
	| { name: "upcoming" }
	| { name: "project"; id: string };

const PROJECT_PREFIX = "#/project/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRoute(hash: string): Route {
	if (hash === "#/inbox") return { name: "inbox" };
	if (hash === "#/browse") return { name: "browse" };
	if (hash === "#/upcoming") return { name: "upcoming" };
	if (hash.startsWith(PROJECT_PREFIX)) {
		const id = hash.slice(PROJECT_PREFIX.length);
		if (UUID.test(id)) return { name: "project", id };
	}
	return { name: "today" };
}

export function routeHash(r: Route): string {
	return r.name === "project" ? `${PROJECT_PREFIX}${r.id}` : `#/${r.name}`;
}
