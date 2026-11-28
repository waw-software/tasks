---
status: accepted
date: 2026-11-28
decision-makers: oleksandrv (owner)
scope: security
summary: "In the context of a mobile app, on iOS first, that connects to the owner's server, facing the need to stay connected across launches, we decided on one iOS Keychain item through expo-secure-store that holds the server address with the device token and stays on this device, and rejected AsyncStorage or a plain file and asking for the token on every launch, to achieve a lasting connection with its token in the system's protected storage, accepting that the item stays readable while the phone is locked after the first unlock, it can outlive an uninstall and Android is not covered."
supersedes: []
---

# The mobile app keeps its connection in one iOS Keychain item that stays on this device

## Context and Problem Statement

The mobile app has to keep a server address and a device token of its own across launches
([REQ-007](../requirements.md), AC-28), on iOS first. Device tokens stay as decided in
[ADR 0002](0002-device-authentication.md); the desktop's choice is
[ADR 0004](0004-desktop-credential.md). Where does the mobile app keep its connection, and how is it
protected?

## Considered Options

* A. The iOS Keychain, through `expo-secure-store`
* B. AsyncStorage or a plain file
* C. Asking for the token on every launch

## Decision Outcome

Chosen option: "A. The iOS Keychain, through `expo-secure-store`", because the app can stay
connected with its token in the system's protected storage. The store is
`apps/mobile/src/connect/credential-store.ts`.

* **One item.** `waw.connection.v1` holds `{v:1, serverUrl, token, limitedAck}`, so the address and
  the token are bound and replaced together, as ADR 0004's sealed address binds them on the desktop.
* **Accessibility.** The item is saved with `keychainAccessible:
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. It is readable after the first unlock, so that later
  background sync and reminders can use it. It is never synced to iCloud or restored to another
  device, which keeps each device on its own token (ADR 0002).
* **Failures.** A malformed record is removed; if the removal is refused, the read fails. If the
  Keychain cannot be read, the store reports `unavailable` and keeps the record. What the Connect
  screen then shows is decided in the screens item of issue #17. A refused write or removal is
  reported, and the error never holds the token.
* **Forgetting a token.** When the mobile connection is built, it follows ADR 0004's rules: a refused
  request makes the app forget its token only when the refusal is the server's own 401.

Rejected: B, as it is unencrypted and goes into backups; C, as REQ-007 keeps the app connected.

### Consequences

* Good, because the address and the token cannot be replaced separately.
* Good, because the token does not move to another device through iCloud or a restore.
* Bad, because the token is readable while the phone is locked, once it was unlocked after a start.
* Bad, because Keychain items survive an app uninstall on iOS, so a reinstall can find an old token.
  Revoking it on the server still ends it.
* Bad, because in Expo Go the item belongs to Expo Go's keychain, so a standalone build starts empty.
* Bad, because iOS has no reliable quit event, so the app does not try to revoke a token at quit.
* Bad, because Android is not covered yet.

### Confirmation

`apps/mobile/src/connect/credential-store.test.ts` checks the stored record and its failure rules
against a fake of the secure store. The development runtime check, opened with the deep link
`/--/dev/runtime-check` on the iOS simulator, checks a save, read and removal on a disposable key on
the device's JavaScript engine.

Not checked yet: restore after a relaunch, in the screens item of issue #17.
