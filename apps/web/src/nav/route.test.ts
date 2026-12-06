import { expect, test } from "vitest";
import { parseRoute, type Route, routeHash } from "./route.ts";

const ID = "00000000-0000-4000-8000-0000000000c1";

test.each([
	["", { name: "today" }],
	["#/today", { name: "today" }],
	["#/inbox", { name: "inbox" }],
	["#/browse", { name: "browse" }],
	[`#/project/${ID}`, { name: "project", id: ID }],
	["#/project/", { name: "today" }],
	["#/project/not-a-uuid", { name: "today" }],
	["#/gallery/main", { name: "today" }],
	["#/Today", { name: "today" }],
] as [string, Route][])(
	"REQ-004 parseRoute: '', '#/today', '#/inbox', '#/browse', '#/project/<uuid>', unknown → today (%s)",
	(hash, route) => {
		expect(parseRoute(hash)).toEqual(route);
	},
);

test("REQ-004 AC-20 parseRoute('#/upcoming') is upcoming and round-trips", () => {
	expect(parseRoute("#/upcoming")).toEqual({ name: "upcoming" });
	expect(routeHash({ name: "upcoming" })).toBe("#/upcoming");
	expect(parseRoute(routeHash({ name: "upcoming" }))).toEqual({
		name: "upcoming",
	});
	expect(parseRoute("#/Upcoming")).toEqual({ name: "today" });
});

test("REQ-004 AC-20 #/search and #/filter/<uuid> parse and round-trip; #/filter/abc is today", () => {
	expect(parseRoute("#/search")).toEqual({ name: "search" });
	expect(parseRoute(`#/filter/${ID}`)).toEqual({ name: "filter", id: ID });
	expect(routeHash({ name: "search" })).toBe("#/search");
	expect(routeHash({ name: "filter", id: ID })).toBe(`#/filter/${ID}`);
	expect(parseRoute(routeHash({ name: "search" }))).toEqual({
		name: "search",
	});
	expect(parseRoute(routeHash({ name: "filter", id: ID }))).toEqual({
		name: "filter",
		id: ID,
	});
	expect(parseRoute("#/filter/abc")).toEqual({ name: "today" });
	expect(parseRoute("#/filter/")).toEqual({ name: "today" });
	expect(parseRoute("#/searchx")).toEqual({ name: "today" });
});

test("REQ-004 routeHash round-trips", () => {
	const routes: Route[] = [
		{ name: "today" },
		{ name: "inbox" },
		{ name: "browse" },
		{ name: "project", id: ID },
	];
	for (const route of routes) {
		expect(parseRoute(routeHash(route))).toEqual(route);
	}
	expect(routes.map(routeHash)).toEqual([
		"#/today",
		"#/inbox",
		"#/browse",
		`#/project/${ID}`,
	]);
});
