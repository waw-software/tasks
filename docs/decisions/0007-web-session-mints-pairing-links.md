---
status: accepted
date: 2026-11-29
decision-makers: oleksandrv (owner)
scope: security
summary: "In the context of a signed-in web client that should pair a phone, facing the need to issue a pairing link from a browser that holds only its session cookie, we decided to accept the cookie for issuing pairing links with the server's own Origin and Sec-Fetch-Site same-origin, with at most 10 links open, and rejected Bearer only and a token that page scripts hold, to achieve pairing from the web, accepting that a script on the server's origin, or a service that obtains the cookie, can create a device token that outlives the browser session."
supersedes: []
---

# The browser session cookie may issue pairing links, with Sec-Fetch-Site same-origin and at most 10 open

## Context and Problem Statement

A signed-in web client should offer "Pair a phone" ([REQ-007](../requirements.md)), but the browser
holds only the session cookie, which could not issue pairing links. May it? This record amends
[ADR 0006](0006-web-session-on-task-routes.md) ("the cookie still cannot issue tokens or pairing
links") for pairing links. It also amends [ADR 0003](0003-web-session-and-server-compatibility.md):
its clause that a service holding the cookie cannot issue pairing links with it, and its consequence
that "a script in the page cannot use the cookie to create a credential that outlives sign-out". The
rest of both records stays as it is.

## Considered Options

* The session cookie on `POST /tokens/pairing`, with the server's own Origin and
  `Sec-Fetch-Site: same-origin`
* Bearer only, with no "Pair a phone" on the web
* A token that the web client sends in a header

## Decision Outcome

Chosen option: "The session cookie on `POST /tokens/pairing`, with the server's own Origin and
`Sec-Fetch-Site: same-origin`", because the web can pair a phone while page scripts still cannot read
what the browser keeps.

* A request with an `Authorization` header is authenticated by it alone, as before, and never
  falls back to the cookie. Without one, the cookie is accepted only under the https rule of
  ADR 0003, with the server's own `Origin` and `Sec-Fetch-Site: same-origin`; otherwise the
  request is refused with 403. The cookie still cannot issue or revoke device tokens directly, and
  the session token is still refused as a Bearer token.
* At most 10 unexpired, unconsumed links are open across all callers of the route; the next request
  gets 429 `too_many_pairing_links`. Counting and issuing happen in one transaction under an
  advisory lock, which also removes rows that expired or were consumed more than 24 hours ago. The
  link that setup issues is not refused by the cap. Links still last 1 hour and work once.

Rejected: Bearer only, as phones could then be paired only from setup or the desktop client; a token
that the web client sends in a header, as it cannot be kept from page scripts (ADR 0003).

### Consequences

* Good, because the web client pairs a phone without holding a token that page scripts can read.
* Good, because browser pages of another site, or of another port of the same host, are refused:
  by SameSite=Strict for another site, and by the Origin and `Sec-Fetch-Site` checks.
* Bad, because a script running on the WAW Tasks origin, for example through an XSS, can now issue a
  link, redeem it and keep a device token after sign-out. This cost is accepted.
* Bad, because a service on another port of the same hostname that obtains the cookie can replay it
  with any `Origin` and `Sec-Fetch-Site` and pair a device, which gets a device token with full
  rights. This cost is accepted. What limits it: a hostname of its own for WAW Tasks (the advice of
  ADR 0006), the `Sec-Fetch-Site` check (against browser pages only), the cap of 10, links that last
  1 hour and work once, and revocation of each device.
* Bad, because a browser without Fetch Metadata cannot pair from the web.
* Bad, because any holder of a credential can fill the cap and block new links for up to 1 hour.

### Confirmation

`apps/core-server/test/pairing-routes.test.ts` checks which requests may issue a link, the cap's
reply and the log. `apps/core-server/test/pairing-store.test.ts` checks the lock, the pruning and the
limit. `packages/e2e/tests/pairing.spec.ts` checks pairing against a real server, and
`packages/e2e/tests/connect-web.spec.ts` checks it from a signed-in page in Chromium.
