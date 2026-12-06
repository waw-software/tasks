---
status: accepted
date: 2026-11-28
decision-makers: oleksandrv (owner)
scope: security
summary: "In the context of a desktop app that connects to the owner's server, facing the need to stay connected across relaunches without exposing a token to page scripts, we decided on a device token of its own, encrypted by the operating system and used only by the main process, and rejected loading the server's web client with its cookie session and keeping the token in the renderer, to achieve a lasting connection that can be revoked per desktop, accepting that nothing is saved without a secure keyring, a failure can leave an orphaned token and renderer scripts can use the bridge while the app runs."
supersedes: []
---

# The desktop keeps its own device token in the main process, encrypted by the operating system

## Context and Problem Statement

The desktop app has to connect to the owner's server and keep that connection across relaunches
([REQ-007](../requirements.md)). [ADR 0003](0003-web-session-and-server-compatibility.md) covers
how browsers stay signed in, not the desktop. Device tokens, Bearer authentication and pairing links
stay as decided in [ADR 0002](0002-device-authentication.md). Where does the desktop keep its
credential, how is it protected, and which process may use it?

## Considered Options

* A. A token in the main process, encrypted with Electron's `safeStorage`, and a preload bridge
* B. Loading the server's web client and using its cookie session
* C. A token in the renderer

## Decision Outcome

Chosen option: "A. A token in the main process, encrypted with Electron's `safeStorage`, and a
preload bridge", because the desktop stays connected and page scripts cannot read the token it
keeps.

* **Own token.** After the user enters a server URL and a token, the desktop creates a device token
  of its own and keeps only that one. A pairing link gives the desktop its own token. One credential
  is active at a time.
* **Storage.** The record is replaced atomically, is private (mode 0600) and holds the token only in
  encrypted form, sealed together with the server address, so editing the file cannot send the token
  to another server. If the record cannot be saved, the app tries to remove the old one and the
  connection lasts for this run only. A failed removal is reported to the caller of the connection,
  without a path or a token, and is tried again at sign-out. The discard step for a clean quit tries to revoke an unsaved token
  within a given time limit. On Linux with the `basic_text` backend (no keyring), nothing is saved.
  If the keyring is unavailable or the record file cannot be read at launch, the app keeps the record
  and shows Connect. A malformed record is removed.
* **Revocation and sign-out.** The desktop forgets a token only when the server itself refuses
  it (its 401 with `{"error": "unauthorized"}`); any other 401, for example from a proxy, keeps the
  credential. Sign-out revokes
  the desktop's token on the server and forgets it. If the revocation fails for any other reason,
  such as an unreachable server, the desktop keeps the credential.
* **Process boundary.** The main process makes every request to the server with Electron's
  `net.fetch`, which uses the system's proxy and trust store. Requests use `credentials: "omit"` and
  refuse redirects. The renderer holds what the user types only while they type it, and never
  receives a minted, redeemed or stored token. The preload bridge passes its calls to the main
  process. IPC is accepted only from the app window's main frame on the app URL. The window's
  navigations and redirects stay on the web client, and webviews are off. Popups never open in the
  app, and only https links go to the system browser. Permission requests are denied. One instance
  runs per profile. From the first quit request, connect calls are refused while the app tries, for
  at most 3 s, to revoke an unsaved credential.

Rejected: B, as the server's own web client would never show the update screen for an old server,
nothing would load offline, and a later privileged preload would be exposed to remote content; C, as
it needs CORS on the server and page scripts could read the token, the reason ADR 0003 rejected
browser storage.

### Consequences

* Good, because the token the owner types to connect is never saved on the desktop.
* Good, because each desktop can be revoked by itself.
* Good, because page scripts cannot read the token that the desktop keeps.
* Bad, because on Linux without a keyring the user has to connect on every launch.
* Bad, because a crash, or a lost reply when a token is created or a pairing link is redeemed, can
  leave an orphaned device token that the user has to revoke on the server. The same applies to an
  unsaved token that was not revoked at quit.
* Bad, because connecting again while a credential is active (for example after the server was
  unreachable) replaces it without revoking the old device token on the server. That token stays
  until the user revokes it there.
* Bad, because a script in the renderer can use the bridge while the app runs.
* Bad, because a keyring that is unavailable at launch leads to Connect, and connecting then
  replaces the kept record or, if the new credential cannot be saved, tries to remove it. Neither
  revokes the old token on the server.

### Confirmation

`apps/desktop/src/main/credential-store.test.ts` checks the stored record and when saving is
refused. `apps/desktop/src/main/transport.test.ts` checks how requests are sent.
`apps/desktop/src/main/connection.connect.test.ts` and
`apps/desktop/src/main/connection.session.test.ts` check which token is kept, restore, sign-out and
revocation. `apps/desktop/src/main/device-api.test.ts` checks the requests that create, identify and
revoke a device token.

A one-time host check on Electron 44, whose script is not committed, passed: `net.fetch` refused a
redirect without contacting the target, an abort ended the read of a stalled body, and a request
with `credentials: "omit"` sent no cookie. It did not check the proxy or the trust store.

`apps/desktop/src/main/ipc.test.ts` checks which IPC senders and inputs are accepted.
`apps/desktop/src/main/web-target.test.ts` checks where the window may navigate or be redirected
and which links open outside. `apps/desktop/src/main/lifecycle.test.ts` and
`apps/desktop/src/main/shutdown.test.ts` check the bounded quit, the refusal of calls during it and
one instance per profile. `apps/desktop/src/preload/bridge.test.ts` checks that the bridge has
exactly the six connect calls, the five task calls, `upcoming.week`, `pairing.issue`,
`onQuickAddRequest`, the seven `taskDetail` calls, the fourteen `projects` calls and the five
`filters` calls.
`apps/desktop/src/main/tasks-ipc.test.ts` checks which senders and inputs the task channels accept,
`apps/desktop/src/main/upcoming-ipc.test.ts` those of the Upcoming channel, and
`apps/desktop/src/main/filters-ipc.test.ts` those of the filters channels.

A second one-time host check, on Electron 44 on macOS, whose script is not committed either, passed
for the bridge's shape and a first load on a fresh profile, a refused malformed call, no bridge in
a subframe, cancelled https and file navigations with hash changes still working, a denied
notification permission, file and https popups (neither opened a window, and only the https link was
sent outside), one instance per profile with another profile running beside it, and the revocation
of a memory-only credential at quit. Two points rest on unit tests and code only. IPC from a
subframe could not be sent, because the preload runs only in the main frame. Redirects could not be
produced, because the built app loads a `file:` URL and cancels every http(s) navigation first.

`packages/e2e/tests/connect-electron.spec.ts`, `packages/e2e/tests/pairing-electron.spec.ts` and
`packages/e2e/tests/update-electron.spec.ts` check the desktop journeys in Electron. The CI `e2e`
job (`.github/workflows/e2e.yml`) runs them.
