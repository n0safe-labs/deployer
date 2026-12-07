# `@deployer/setup-ui` — the static first-run wizard

The Vite/React artifact served by the hosted CDN and by the local `setup`
container. It is the presentation half of setup: it renders the session
snapshot, drafts the non-secret configuration, submits, and streams progress.
It does not own Docker, `node_config`, ingress, migrations, or `setup_done`.

This directory is deliberately separate from the `apps/setup` Next.js local
host. The Next app still serves the claim edge, `/setup/*`, `/api/auth/*` and
the boot gate; this artifact contains none of that.

## Commands

```bash
bun run dev        # Vite on 127.0.0.1:5180
bun run build      # static artifact in ./dist (or $SETUP_UI_OUT_DIR)
bun check --no-script
```

Build inputs:

| Variable                 | Default | Purpose                                     |
| ------------------------ | ------- | ------------------------------------------- |
| `SETUP_UI_VERSION`       | `dev`   | Immutable artifact version (`34-1` in prod) |
| `SETUP_PROTOCOL_VERSION` | `1`     | Protocol the bundle speaks                  |
| `SETUP_RELEASE_COMMIT`   | empty   | Commit recorded in `manifest.json`          |
| `SETUP_UI_OUT_DIR`       | `dist`  | Output directory, e.g. `../public/ui/34-1`  |

`build` emits `index.html`, content-hashed `assets/`, the Vite manifest, the
artifact `manifest.json` (version, protocol, commit, per-file SHA-256) and the
host-provided `setup-runtime.json` copied from `public/`. The runtime document
is intentionally **not** part of the artifact hash.

## Runtime document

The bytes are immutable and contain no environment URLs. The host serves
`setup-runtime.json` next to `index.html` with `Cache-Control: no-store`.

Local defaults (`public/setup-runtime.json`):

```json
{
    "mode": "local",
    "uiVersion": "dev",
    "protocolVersion": 1,
    "transport": {
        "kind": "orpc-ws",
        "url": "ws://127.0.0.1:3010/rpc"
    },
    "authProxy": "/api/auth",
    "legacyProxy": true
}
```

Hosted:

```json
{
    "mode": "hosted",
    "uiVersion": "34-1",
    "protocolVersion": 1,
    "transport": {
        "kind": "orpc-http",
        "baseUrl": "https://setup.example.com/rpc"
    },
    "authProxy": null,
    "legacyProxy": false
}
```

`orpc-http` is also valid locally (`baseUrl: "http://127.0.0.1:3010/rpc"`). A
missing/invalid document or a protocol mismatch fails closed; it never guesses
a transport or falls back from hosted to local. Both `baseUrl` and `url` include
the RPC mount (`/rpc` for the CLI bridge and the hosted relay).

A host may also inject `window.__SETUP_RUNTIME__` before the module loads; it
goes through the same parser.

## Transport

`src/transport/session-channel.ts` is the typed port over
`setupSessionContract`. Screens never import an oRPC client directly.

| Adapter          | Wire                                                                                                  | Use              |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------- |
| `local-channel`  | `RPCLink` from `@orpc/client/websocket` or `@orpc/client/fetch`, inner contract                       | Local CLI bridge |
| `hosted-channel` | `RPCLink` to `setupRelayContract.session.*`, sealed `InnerRequest`/`InnerResponse`/`InnerEvent` codec | Hosted relay     |

### Hosted E2E

`envelope-codec.ts` implements the browser half of the hosted handshake with
`@deployer/setup-e2e`:

1. read `#s`/`#pair`/`#fp` once via `pairing.ts` (the fragment is stripped).
   If there is no fragment and no resume record, the code-entry screen uses
   the session id in the link path (`/s/<id>`) and the short pairing code
   printed by the CLI,
2. call relay `session.describe`; the fragment path verifies `keyMac` under
   the claim and the public fingerprint, while the code path only checks the
   session id, protocol and expiry (it has no claim),
3. generate the browser X25519 key/nonce and derive the AES-256-GCM session
   key,
4. open the relay `session.events` iterator **before** the proof call so the
   CLI's sealed `session.paired` envelope cannot be missed,
5. fragment: send `claimProof` with `session.hello`; code fallback: send
   `{ code, browserPublicKey, browserNonce, proof }` with `session.code`.
   Both wait for the sealed `paired`,
6. seal each unary call as an inner
   `{ type: 'request', requestId, procedure, input }` in
   `session.command`, and match the sealed
   `{ type: 'response', requestId, ok, output | error }` on the shared
   `session.events` iterator.

The code proof is `HMAC-SHA256(code, codeProofInput(...))`, bound to the
session id, normalized code, browser public key and nonce. The CLI also
accepts a proof keyed by its claim (a client that has both secrets), verifies
the code separately, derives the same E2E key and publishes the same sealed
`{ type: 'paired', sessionId }` event as `hello`. The claim is never returned
to the browser or sent through the relay.

`hosted-channel.ts` keeps one background event subscription for the whole
channel. Pending responses and the UI's `events()` iterator read from that one
subscription; `events()` drops already-applied sequences and replays the small
decrypted buffer when the UI reconnects with `afterSequence`. There is no
plaintext fallback and no custom SSE parser: `toAsyncIterable` is transport
glue over the oRPC event iterator, not an SSE decoder.

The CLI must seal `session.paired` and each response/event under the same
session key and publish them on `session.events`; the relay only routes the
opaque envelope. The browser rejects a mismatched `sessionId`, an expired
envelope, a reused nonce or an AAD failure.

### Reload / resume

`session-store.ts` keeps exactly the material needed to reopen a paired
session after a hard reload, when `pairing.ts` has already stripped the
fragment:

| Field               | Why                                                      |
| ------------------- | -------------------------------------------------------- |
| `sessionId`         | IndexedDB key: one record per setup session              |
| `relayOrigin`       | the relay the record belongs to (not the record key)     |
| `key`               | non-extractable AES-GCM `CryptoKey`, cloned by IndexedDB |
| `browserNonce`      | the browser nonce assigned during pairing                |
| `lastOuterSequence` | highest authenticated `SealedEnvelope.sequence`          |
| `expiresAt`         | absolute session expiry from `session.describe`          |
| `savedAt`           | last write time, for the no-pointer fallback             |

The claim token, pairing code, plaintext configuration and setup secrets are
never written. After a successful fragment or code pairing the channel writes
that session's own record; it never deletes another session's record.
`sessionStorage` holds a per-tab pointer to the active `{relayOrigin,
sessionId}`, so two tabs pairing two sessions do not overwrite each other.

On boot without a fragment, the channel resumes the session named by this
tab's pointer, or the most recently written unexpired record for the same
relay origin when the pointer is gone (a fresh tab, or sessionStorage
cleared). It calls `session.describe` to validate the session and mint a fresh
routing cookie, then opens the shared `session.events` subscription
**without** `session.hello` or waiting for `session.paired`. Envelopes at or
below `lastOuterSequence` are dropped before decryption, so the relay's
bounded replay ring cannot re-apply old events.

If the relay reports `NOT_FOUND`, `UNAUTHORIZED` or `FORBIDDEN`, only that
session's record is cleared and the call surfaces `SETUP_SESSION_MISSING`.
The record is also cleared when that session's engine reaches `succeeded`,
`failed` or `cancelled` (snapshot/state/terminal), or when the user calls
`channel.unpair()`. Other sessions' records stay intact. A `pagehide` flush and
a short write debounce keep `lastOuterSequence` current without an IndexedDB
write per log line.

The event stream uses the contract's event iterator. There is no custom SSE
parser, `EventSource`, or raw `WebSocket.onmessage` in this artifact
(`new WebSocket` only constructs the oRPC WebSocket link's socket).

`session.apply` is addressed with a scoped client (`path: ['session','apply']`)
because oRPC's recursive client intentionally reserves `apply`/`call`/`bind`
for `Function.prototype`; `client.session.apply` would call the function's
`apply`, not the procedure.

## Screens ported

- start — local vs join, host facts, optional local mesh panel
- server — role, managed dashboard, advertise address
- database — managed vs existing PostgreSQL, debounced probe
- account — username/email/password, generated password
- join — token and role
- review — the install as ordered changes
- progress — snapshot/step/log/state/terminal events, retry, pre-gate cancel
- final — local sign-in through `authProxy`, hosted hand-off, done/already-configured

Ported pure logic: `machine.ts` (reducer/step guard), `validation.ts`,
`draft.ts` (redacted `sessionStorage`), `tasks.ts` (stream fold). Visual
components (`wizard`, `steps`, `progress`, `step-rail`, `preflight`,
`mesh-panel`, shell) are adapted from the current client-only wizard.

## Static host

The artifact is just files; no server is required. A host (CDN or the local
setup image) must:

| Path                             | Cache-Control                         |
| -------------------------------- | ------------------------------------- |
| `/v<version>/assets/*`           | `public, max-age=31536000, immutable` |
| `/v<version>/index.html`         | `no-cache`                            |
| `/v<version>/manifest.json`      | `public, max-age=300`                 |
| `/v<version>/setup-runtime.json` | `no-store`                            |

Hosted response headers should include `Referrer-Policy: no-referrer`,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and a CSP with
`script-src 'self'`, `style-src 'self'`, `style-src-attr 'unsafe-inline'`,
`connect-src 'self'` plus the relay origin, `frame-ancestors 'none'`. The local
host additionally allows the CLI bridge origin (`ws://127.0.0.1:3010`,
`http://127.0.0.1:3010`). Do not add a service worker.

## Known gaps

1. **Hosted E2E has not been exercised against a clean VM.** The browser
   codec, fragment and code pairing, sealed unary calls, shared event iterator
   and sequence filtering are implemented here; `apps/cli/src/tunnel` serves
   the matching `setupTunnelContract`. The remaining validation is an
   end-to-end hosted first run across the relay, CLI and orchestrator.
2. **Resume is bounded by the relay contract and IndexedDB.** The outer
   `session.events` input exposes only `sessionId`, so the browser cannot pass
   `afterSequence`; resume relies on `lastOuterSequence` filtering plus the
   relay's bounded ring and the engine's snapshot-first event. IndexedDB is
   shared by the browser profile, so a new tab with no `sessionStorage` pointer
   falls back to the most recently written unexpired record (possibly another
   tab's session). Resuming rotates the relay routing cookie; two tabs cannot
   both hold the same live subscription. IndexedDB-disabled or private contexts
   fall back to no resume, and a crash inside the write debounce can replay at
   most the last window. A hard reload after a terminal state does not resume
   because terminal states deliberately clear that session's record.
3. **Hosted crypto requires WebCrypto X25519.** Current Chromium/Firefox/Safari
   over HTTPS or localhost are fine; an older browser fails closed with
   `SETUP_CRYPTO_UNSUPPORTED` instead of falling back to plaintext.
4. **Pairing-code entry still needs the session id.** The relay's
   `session.describe` is keyed by `sessionId`, so the fallback reads `/s/<id>`
   (or `?s=`/`?session=`) from the link and otherwise asks the operator for it
   alongside the short code. The code itself is Crockford base32 (~60 bits),
   single-use, expiry-bound and rate-limited by the relay's handshake attempts;
   the CLI does not add a second brute-force counter.
5. **Local secrets are prompted on the CLI terminal.** The UI sends
   `{ algorithm: 'cli-prompt', field: ... }` markers; the CLI bridge must prompt
   and inject the values. The password stays in memory for the local final
   sign-in, but it is not sent in `patch` or persisted. The hosted codec has the
   CLI public key, so a browser-side `x25519-hkdf-sha256-aes-256-gcm` secret
   path can be added without new crypto code; `secretsForDraft` still emits
   `cli-prompt` today.
6. **Fonts.** Barlow Condensed / Public Sans / IBM Plex Mono are not bundled;
   the CSS stacks fall back to system faces. Add self-hosted woff2 files as
   release assets; do not use a font CDN.
7. **Tests.** This package still has no Vitest script; the browser codec and
   IndexedDB store are covered by type-check and the CLI/e2e suites, not by
   component or fake-IndexedDB tests. `bun check --no-script` remains its only
   gate.
8. **Not wired into the Next host.** Per the change boundary, `apps/setup` was
   not edited. A release/local image step must copy the build to the versioned
   path (`apps/setup/public/ui/<uiVersion>/`) and serve the matching runtime
   document; until then `bun run dev` uses the local bridge directly.
9. **Bundle size.** One ~950 kB minified JS chunk (~275 kB gzip); the dashboard
   design system is source-exported. Split the progress/final screens later if
   the artifact budget requires it.
10. **Final reachability checks and hints.** The old running screen's browser
    `no-cors` API/dashboard probes, the 90-second verification deadline and the
    post-setup hint queue were not ported. The engine still reports the
    verification steps and the destination; the done screen deliberately shows
    the destination rather than re-deciding reachability in the browser.
11. **`configure` variant.** This artifact targets first-run. A configured node
    is shown the done/withdrawn screen; a prefilled configure session and its
    apply refusal are a separate engine/session feature.
