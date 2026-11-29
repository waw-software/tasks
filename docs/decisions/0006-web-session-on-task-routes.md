---
status: accepted
date: 2026-11-28
decision-makers: oleksandrv (owner)
scope: security
summary: "In the context of a web client that reads and changes tasks on the owner's server, facing the need to authenticate the browser without a token that page scripts can read, we decided to accept the browser's session cookie on the task routes, with the server's own Origin on every write, and rejected a separate token that the web client sends in a header, to achieve task access from the browser within the session of ADR 0003, accepting that a service on another port of the same hostname receives the cookie and can replay it."
supersedes: []
---

# The task routes accept the browser session cookie, and a write needs the server's own Origin

## Context and Problem Statement

The web client lists and checks off tasks ([REQ-004](../requirements.md)) on the owner's server
([REQ-007](../requirements.md)). [ADR 0003](0003-web-session-and-server-compatibility.md) keeps the
browser signed in with a session token in an HttpOnly cookie, and accepts that token only to check
the session and to sign out. The task routes are the first routes the web client needs beyond
that. How does the browser authenticate to them? This record amends the second point of the web
session decision of ADR 0003 (its lines 47-49); the rest of ADR 0003 stays as it is.

## Considered Options

* The session cookie on the task routes, with the server's own Origin on every write
* A separate token that the web client sends in a header

## Decision Outcome

Chosen option: "The session cookie on the task routes, with the server's own Origin on every
write", because the browser already holds the cookie where page scripts cannot read it, and
sign-out revokes it like any other device.

* A task route accepts a device token as a Bearer token, or the session cookie when the request
  has no Authorization header. A read accepts the cookie alone; a write with the cookie also needs
  an `Origin` that is the server's own address. The session over plain http from a non-loopback
  address is refused, as in ADR 0003.
* The session token is still refused as a Bearer token, and the cookie still cannot issue tokens
  or pairing links.
* The task routes do not refresh the cookie.

Rejected: a separate token that the web client sends in a header, as it cannot be kept from page
scripts, as ADR 0003 explains.

### Consequences

* Good, because the web client works with tasks without holding a token that page scripts can read.
* Good, because a page of another site, or of another port of the same host, cannot change tasks
  through the browser: SameSite=Strict refuses the first, and the Origin check the second.
* Bad, because cookies are not isolated by port: the cookie has no Domain attribute (host-only), so every service on another port of the same hostname receives it. Such a service can replay it with any Origin header and read and change tasks. Recommended to the owner: serve WAW Tasks on a hostname of its own, with no other service on any port of it. Other subdomains do not receive a host-only cookie.
* Bad, because a read is not Origin-checked, so a task route that the cookie reaches with GET must
  change nothing.

### Confirmation

`apps/core-server/test/tasks-routes.test.ts` checks which credentials each task route accepts and
refuses, the Origin rule and the https rule. `packages/e2e/tests/tasks-api.spec.ts` checks against a
real server that a session cookie creates a task with the server's Origin and is refused with
another one.
