---
status: accepted
date: 2026-12-06
decision-makers: oleksandrv (owner; technical decisions accepted with Q11 of 2026-12-06)
scope: data
summary: "In the context of saved filters that the server stores and every client and a later bot reads, facing the need for a stored format and a public contract that newer versions can extend, we decided on a closed JSON object with one value per kind that names projects and labels by id, and rejected a query string, a versioned envelope and condition rows, to achieve one validator on both sides and renames that follow, accepting that an older app or server can only show, not edit or match, a filter that a newer one wrote."
supersedes: []
---

# Saved filter conditions are a closed JSON object of ids

## Context and Problem Statement

M10 adds search and saved filters ([REQ-004](../requirements.md), [REQ-006](../requirements.md), the
owner's answers of 2026-12-06). A filter's conditions are stored in the `filters` table and travel in
every filter reply and in each search request, so older clients, the server and the MCP tools of M12
all read them. The shape is a persistent format and a public contract within API version 1
([ADR 0003](0003-web-session-and-server-compatibility.md)), costly to change later. The kinds and
their values are in [the SPEC](../SPEC.md), sections 5.9 and 6.

## Considered Options

* A closed JSON object with at most one value per kind (`text`, `project`, `label`, `priority`, `due`), naming projects and labels by id
* A query string in the style of Todoist ("#Home & p1 & today")
* A versioned envelope `{ "v": 1, … }` around the conditions
* Condition rows in a table of their own (filter id, kind, value)

## Decision Outcome

Chosen option: "a closed JSON object of ids", because it maps one to one to the four chips and the
text field, one schema and one check in `@waw/api-contract` validate it on the server and in every
client, ids keep a filter right when a project or label is renamed, and a new kind is an added key,
which API version 1 allows.

- Writes are strict: `POST /search`, `POST /filters` and `PATCH /filters/:id` refuse an unknown key or
  a value outside the known ones with 400 `invalid_conditions`, and a saved filter needs at least one
  condition.
- Reads are lenient: a reply carries the conditions as stored, and the reply schema allows added
  keys. A client puts a key it does not know, or a known key whose string value it does not know,
  into the filter's unknown keys and shows the filter read-only; a value of another JSON type is a
  malformed reply.
- A server that does not know a stored key or value matches no task with that filter and answers
  409 `conflict` to a change of its conditions; a rename stays allowed.
- Forward rule: a later kind comes as a new key, and a later choice as a new string value of an
  existing key. The JSON type of an existing key never changes, because an older client refuses
  such a reply.

Rejected: the query string, because every client and the server would need the same parser and a
name in it breaks on a rename; the versioned envelope, because the capability list and additive keys
already version the API and a second version number would have to agree with them; condition rows,
because one value per kind needs no join, and OR within a kind and date ranges are left out of M10.

### Consequences

* Good, because a renamed project or label needs no change to any filter.
* Good, because a filter written by a newer app or server still lists and opens in an older app.
* Bad, because a deleted project or label leaves its id in the filter, which then matches nothing and reads "Deleted project" or "Deleted label".
* Bad, because an older app cannot edit, and an older server cannot match, a filter that uses a key or value it does not know.
* Bad, because OR within a kind or a date range will need new keys rather than a richer value of an existing one.

### Confirmation

`packages/api-contract/test/filter-conditions.test.ts` and
`packages/api-contract/test/filters-schema.test.ts` check the rules and the reply schema;
`packages/api-contract/test/filters-client.test.ts` checks that unknown keys and values decode into
the unknown keys and that a value of another type is refused; `apps/core-server/test/search-route.test.ts`,
`apps/core-server/test/filters-routes.test.ts` and `apps/core-server/test/filter-store.test.ts` check
the refusals, the stored replies and the 409; `packages/e2e/tests/filters-api.spec.ts` checks them
against a real database.
