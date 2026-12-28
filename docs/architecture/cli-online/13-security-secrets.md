# 13 — Security model: hosted setup, CLI tunnel, relay, and secrets

|                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Agent**      | 13                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Scope**      | Threat model for hosted setup + CLI tunnel + relay; claim and pairing; secret handling; local session API security; CLI credential storage and CI tokens; relay hardening; registry/image security; security acceptance tests; dual-mode impact.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Status**     | `draft`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Date**       | 2026-12-03                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Depends on** | [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md), [`05-hosted-setup-ui.md`](./05-hosted-setup-ui.md), [`06-configurator-protocol.md`](./06-configurator-protocol.md), [`07-relay-service.md`](./07-relay-service.md), [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md), [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md), [`10-setup-decision-engine.md`](./10-setup-decision-engine.md), [`11-versioning-artifacts-registry.md`](./11-versioning-artifacts-registry.md), [`12-local-dev-env.md`](./12-local-dev-env.md), [`15-observability-testing.md`](./15-observability-testing.md) |
| **Owns**       | The security decisions the other reports must implement: trust boundaries, the E2E claim/pairing handshake, which fields are sealed, relay capabilities, local-session auth, credential storage, redaction floor, image-trust chain.                                                                                                                                                                                                                                                                                                                                                                                                                               |

---

## 2. Executive summary

- **The terminal is the trust anchor; the browser is a presentation surface.** The
  operator ran the CLI on the node, so the CLI can prompt for secrets and ask for a
  terminal confirmation. A hosted UI, a CDN, a relay, and a browser extension are all
  assumed to be able to read or alter anything that passes through the browser. The design
  must still work when all three are hostile.
- **The relay is not trusted for confidentiality or for mutation integrity.** It routes
  opaque, end-to-end authenticated envelopes. It never sees the claim token, the pairing
  secret, the admin password, the database password, the join token, the platform secret,
  or a platform API credential. It sees session metadata, versions, IPs, timing, sizes,
  command/event `kind`, and ciphertext.
- **Recommended secret path:** prompt the admin password and join token on the CLI
  terminal by default; prompt the database password separately (the UI sends only
  host/port/database/user); seal any credential the UI does hand over (a pasted database
  URL, a non-TTY/automation path) with ephemeral X25519 + HKDF-SHA256 + AES-256-GCM,
  using the crypto already in `packages/effect/infra/src/crypto/x25519.ts` and
  `apps/api/shared/src/core/modules/secrets/sealed-box.ts`.
- **One E2E session key, established at pairing, authenticates every command and event.**
  The claim token authenticates the CLI's ephemeral public key and the browser's first
  message; the resulting key encrypts and authenticates all application payloads. A
  malicious relay can drop, delay, or replay envelopes; it cannot forge a configuration
  update, an `implementation.start`, or a progress event.
- **The claim is per-run, random, single-use, and terminal-only.** The CLI (or installer,
  in the legacy compose path) generates it; it appears in the URL fragment, never a query
  string; the relay receives at most a hash/commitment for abuse control, never the value.
  The CLI requires a terminal approval of the browser (IP + fingerprint) before pairing.
- **A terminal confirmation gates the execution of `implementation.start`.** The CLI prints
  a short code and a summary hash of the revision being applied; the UI must echo the code.
  This is the control that survives a compromised hosted UI, a malicious relay, a stolen
  claim token, and a malicious browser extension.
- **The tunnel credential rides the oRPC WebSocket upgrade as `Authorization: Bearer`**,
  never a query parameter. Browser connections use an HttpOnly, `__Host-` scoped cookie,
  never a URL token. Commands are unary oRPC procedures; events are oRPC event iterators
  (SSE for the browser, WS RPC for the tunnel). No custom frames.
- **The local session API is a Unix socket at `0600` by default**, or loopback with a
  per-process 256-bit token from a `0600` file, exact `Host`/`Origin` checks, a custom
  header, and no `0.0.0.0` binding. Port `3100` belongs to the orchestrator; the CLI bridge
  uses its own port (`DEPLOYER_SESSION_BIND`, report 12 recommends `127.0.0.1:3010`).
- **Production trusts only digest-pinned, signed images from the release manifest.** It
  refuses floating tags, unsigned images, a local build, a loopback relay/registry, and
  `DEPLOYER_TLS_INSECURE`. Local mode may build the same production images, but records
  `source=local-build` and never lets that provenance become a production release.
- **Residual risks and the decision requested:** a compromised browser (malicious UI,
  extension, or XSS) sees everything typed into it, so secrets must not be typed there by
  default; a compromised node owns its platform secret and Docker socket, so containment is
  rotation, short-lived credentials, and network segmentation, not a hosted control.
  **Decision:** approve (1) the terminal as the authorization anchor, (2) local prompt as
  the default for admin/DB/join secrets with sealed fallback, (3) opaque AEAD envelopes
  plus the terminal apply code, (4) the relay as an untrusted router with no platform
  credential, and (5) the signed, digest-pinned registry chain. The open questions in §12
  are the remaining choices.

---

## 3. Current state

### 3.1 What works today

| Area                         | What exists                                                                                                                                                       | Where                                                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One-time claim edge          | `decideClaim` exchanges `?claim=` for an HttpOnly, `SameSite=strict` cookie, refuses unclaimed mutating paths, marks the link used, expires after `CLAIM_TTL_MS`. | `apps/setup/src/lib/server/claim.ts:36-73,152-233`; `apps/setup/src/proxy.ts:24-76`                                                                                      |
| Orchestrator claim check     | The trigger checks the claim **before** `gate.open()` writes `node_config` and starts the swarm; preflight checks it too.                                         | `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts:288-296,330-358`                                                                               |
| Constant-time comparison     | `claimsMatch` and `verifySetupClaim` compare lengths first and use `timingSafeEqual`.                                                                             | `apps/setup/src/lib/server/claim.ts:69-73`; `apps/api/shared/src/core/modules/setup/setup-claim.ts:62-73`                                                                |
| Draft redaction              | `toSetupDraft` drops the admin password, DB password/user, join token, and claim; only non-secret fields reach `sessionStorage`.                                  | `apps/setup/src/lib/setup/draft.ts:43-100`                                                                                                                               |
| URL redaction                | `redactUrl` removes the password from a Postgres URL; in-process provisioning redacts known secrets and URL userinfo from every message it emits.                 | `apps/api/shared/src/core/modules/setup/utils/setup-runner.utils.ts:121-133`; `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.redact.ts:16-61`         |
| Secret-at-rest basics        | `.env` is created with `umask 077`; credentials are written `0600` in a `0700` directory; `node_config` is SQLite on the node volume.                             | `scripts/install.sh:227-258`; `apps/cli/src/credentials.ts:53-64`; `packages/nest/schema/src/local/node-config.ts:80,125,142`                                            |
| Login primitives             | RFC 8628 device flow (8-char code, 30 min), API keys with a role ceiling and one-time raw value, passkey/2FA/step-up, revocable sessions.                         | `packages/auth/src/server/plugins/securityPlugins.ts:144-190`; `packages/contracts/identity/modules/api-key/schema.ts:13-25`; `packages/auth/src/server/auth.ts:398-433` |
| WebSocket hardening          | `attachMeshWebSocket` checks `Authorization: Bearer` at upgrade, sets `maxPayload` 1 MiB, caps connections, pings every 15 s, tracks in-flight calls, and drains. | `packages/mesh/server/src/mesh-websocket.ts:46-47,73-86,151-260`                                                                                                         |
| Local trust precedent        | The node agent exposes a `0660` service socket and a `0600` admin socket; `requireNodeDoor` refuses every other transport.                                        | `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:131-140,219-230`; `apps/api/tier/node-agent/src/core/orpc/node-door.guard.ts:1-17`                     |
| Join-token precedent         | Signed, bounded TTL (max 1 h, default 15 min), single-use, carries no secret, bound to a swarm/node.                                                              | `apps/api/tier/node-agent/src/local/join-token.ts:10-45,88-100`; `packages/contracts/node-agent/mesh/roster/token.ts:8-40`                                               |
| Image pin precedent          | `imagePinProblem` refuses floating tags in production and accepts a digest or a version tag.                                                                      | `packages/config/env/src/pinned-image.ts:1-125,176-230`                                                                                                                  |
| Registry credential handling | The password is an encrypted column; the read model has no password; `authForImage` is the only pull/push seam.                                                   | `apps/api/tier/fleet/src/modules/providers/registry/repositories/registries.repository.ts:15-19`; `.../services/registries.service.ts:28-31,345-380`                     |

### 3.2 What is missing

1. **No relay, tunnel, pairing, or E2E sealing exists in the tree.** `packages/configurator-protocol`
   is a set of unused schemas (`src/commands.ts`, `src/events.ts`, `src/channel.ts`); there is no
   `apps/relay`, no `attachOrpcWebSocket`, no browser session, and no sealed-field code in the
   configurator path.
2. **The protocol has no security envelope and no replay identity.** `configuration.update` is
   `z.record(z.string(), z.json())` (`packages/configurator-protocol/src/commands.ts:5`); commands
   have `revision` but no `commandId` (`:7-27`), while events have `eventId`/`sequence`
   (`src/events.ts:7-13`). The docs' §3.5 `commandId` is not in the code.
3. **The claim is process-local and not truly single-use across restarts.** `decideClaim` mutates
   an in-memory `ClaimState` (`apps/setup/src/lib/server/claim.ts:106-112,184,227-233`);
   a setup container restart re-arms the same `SETUP_CLAIM_TOKEN` from `.env`
   (`apps/setup/src/lib/server/claim-runtime.ts:32-53`). The link's single-use is best-effort.
4. **Two claim authorities disagree.** The setup app verifies `SETUP_CLAIM_TOKEN`
   (`apps/setup/src/lib/server/claim.ts:11-17`), while the orchestrator and BFF derive the expected
   token from `AUTH_SECRET` (`apps/api/shared/src/core/modules/setup/setup-claim.ts:43-51`;
   `wizard.controller.ts:330-340`). `scripts/install.sh:256-257` writes an independent random
   `SETUP_CLAIM_TOKEN`, so the proxy-injected header cannot satisfy the orchestrator's derived
   check unless something reconciles them. Report 05 §3.7 C6 and report 12 §2 C4 flag the same
   mismatch.
5. **The claim token is in a query string, not a fragment.** `scripts/install.sh:402-419` prints
   `?claim=…`; `apps/setup/src/lib/server/boot.ts:51-56` logs `/?claim=…`. This contradicts
   `15-configurator.md` §15.4 and `15-observability-testing.md` §4 item 3.
6. **The setup UI stores the claim in `sessionStorage` and attaches it to every call.**
   `apps/setup/src/lib/setup/claim.ts:36-58,80-104`. In a hosted UI this would send the claim to
   the relay on every oRPC call, which is exactly what the hosted model must never do.
7. **The setup UI's final sign-in is a same-origin `/api/auth/*` proxy** that writes a session
   cookie for `setup.<host>` (`apps/setup/src/app/api/auth/[...path]/route.ts:1-39`;
   `apps/setup/src/components/setup/running-screen.tsx:394-423`). A hosted UI on a vendor domain
   cannot set a cookie for the customer's platform domain, and must not try.
8. **No local session API exists.** The CLI is a direct-HTTP client (`apps/cli/src/api.ts:15-33`);
   it has no local HTTP/SSE/WS surface, no local token, and no host/origin checks.
9. **The CLI may store a 30-day session cookie.** `Credentials` has `token?` and `cookie?`
   (`apps/cli/src/credentials.ts:5-13`); `extractCredentials` stores the whole `Set-Cookie`
   string (`apps/cli/src/device-flow.ts:83-113`). A cookie is a browser credential, not a CLI
   bearer; it is long-lived, harder to scope, and its `Set-Cookie` attributes are lost.
10. **No central CLI redactor.** Redaction exists in the setup app, the in-process provisioning path, and the
    git/database helpers, but the CLI's console output, error rendering, and event forwarding
    have no single sink that applies all known secrets.
11. **No security audit for claim/pairing.** The setup edge logs the claim URL once
    (`apps/setup/src/lib/server/boot.ts:51-56`); there is no record of who exchanged it, from
    where, or how many times pairing failed.
12. **Image trust is partial.** `install.sh:298-317` pulls whatever tag is in `DEPLOYER_*_IMAGE`
    and only the agent/door images are checked by `productionImageProblems`
    (`packages/config/env/src/pinned-image.ts:176-230`). There is no signature verification,
    SBOM/provenance check, or digest verification after pull for the tier images.
13. **No CSP on the setup app.** It sets `X-Content-Type-Options`, `Referrer-Policy: no-referrer`,
    `X-Frame-Options: DENY`, and `Permissions-Policy` (`apps/setup/next.config.ts:71-86`) but no
    `Content-Security-Policy`, and no `Cross-Origin-Opener-Policy`/`Resource-Policy`.

### 3.3 Conflicts with the target docs and other reports

| #   | Conflict                                                                                                                                                                                     | Evidence                                                                                                                         | Resolution this report recommends                                                                                                                                                                                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `15-configurator.md` §15.7 says TLS terminates at the relay and the relay can read every frame; only credential fields need sealing. The shared brief says "the relay routes opaque frames". | `15-configurator.md:99-116`; `00-shared-brief.md:137-139`                                                                        | **Opaque application envelopes in production.** The relay validates the envelope (`kind`, sizes, sequence) and routes it; the CLI/UI validate the inner protocol. This is stronger than field-level sealing and matches "opaque frames". Keep a `structured` fallback only if the operator wants relay-side schema validation.                     |
| C2  | Report 05 §3.8 says the **relay returns the `pairSecret`** to the CLI.                                                                                                                       | `05-hosted-setup-ui.md:492-500`                                                                                                  | The relay must **not** generate or learn the pair/claim secret. The CLI generates it and puts it in the fragment. The relay may receive a hash/commitment for abuse control only. If the relay knows the secret, it can derive the E2E key and the whole "malicious relay" analysis fails.                                                         |
| C3  | Report 10's `SealedSecret` names `x25519-xsalsa20-poly1305`, `age`, and `cli-prompt`.                                                                                                        | `10-setup-decision-engine.md:396-427`                                                                                            | Use the repo's existing path: `x25519-hkdf-sha256-aes-256-gcm` (see `packages/effect/infra/src/crypto/x25519.ts`, `apps/api/shared/src/core/modules/secrets/sealed-box.ts`), plus `cli-prompt`. Adding libsodium's box is a second crypto stack; the existing one is already audited and used for sealed node secrets.                             |
| C4  | `03-configurator-protocol.md` §3.4 shows `sessionId: "ABC123"`.                                                                                                                              | `03-configurator-protocol.md:81-114`                                                                                             | `sessionId` must be at least 128 bits (this report recommends 256 bits, 43 base64url chars). The example is illustrative; the relay must not accept short IDs.                                                                                                                                                                                     |
| C5  | The brief's terminology says "Session API ... on `localhost:3100`", but `15-configurator.md` §15.1 and `14-orchestrator.md` give `3100` to the orchestrator.                                 | `00-shared-brief.md:149-161`; `15-configurator.md:16-23`; `14-orchestrator.md:1-19`                                              | `3100` is the orchestrator's port inside the compose network, not a host-published port and not the CLI bridge. The CLI bridge uses `DEPLOYER_SESSION_BIND` (report 12: `127.0.0.1:3010`). Never publish `3100` to the host.                                                                                                                       |
| C6  | The current claim is derived from `AUTH_SECRET` (long-lived, no rotation) and the installer generates a different random value.                                                              | `setup-claim.ts:43-51`; `scripts/install.sh:256-257`                                                                             | One authority: the CLI mints a per-run random claim, stores only a hash, and verifies it locally. Delete `deriveSetupClaimToken(AUTH_SECRET)` from the setup path. In legacy compose, `SETUP_CLAIM_TOKEN` must be the same value the edge and orchestrator verify, or the edge passes the claim to the CLI and the orchestrator stops checking it. |
| C7  | The setup app's `/api/auth/*` proxy writes a cookie on the setup origin; the hosted UI is on a different site.                                                                               | `apps/setup/src/app/api/auth/[...path]/route.ts`; `05-hosted-setup-ui.md:535-560`                                                | Local-only. Hosted setup hands off to the platform login (or a one-time ticket in a fragment); it never proxies auth.                                                                                                                                                                                                                              |
| C8  | Report 05 stores the browser token in `sessionStorage`; report 15's deny list includes `pairingSecret`/`tunnelCredential`.                                                                   | `05-hosted-setup-ui.md:505-515`; `15-observability-testing.md:400-406`                                                           | A relay-issued browser token may live in `sessionStorage`/memory; the **claim/pair secret** and the **E2E key** must be memory-only or `sessionStorage` with a documented short TTL, never `localStorage`, never logged, and never sent as a query parameter.                                                                                      |
| C9  | The current `joinMesh` and `issueMeshToken` procedures are not claim-checked in the orchestrator (only the setup proxy lists `/setup/mesh`).                                                 | `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts:199-220` vs `apps/setup/src/lib/server/claim.ts:46-51` | In the hosted model the CLI is the edge and must gate **every** mutating procedure, including `joinMesh`, `issueMeshToken`, and `probeDatabase`. `issueMeshToken` must never be exposed to a hosted UI: it returns a credential.                                                                                                                   |

---

## 4. Proposed design

### 4.1 The design principle: the terminal is the trust anchor

Everything below follows from one rule:

> **The browser can ask; the terminal authorizes.**

The operator has a shell on the node. That shell is the only channel that is not reachable
from the relay, the CDN, the browser, or an extension. Therefore:

1. Secrets that must never reach the relay and should not reach a compromised UI are typed on
   the terminal (admin password, join token, database password) or generated on the node.
2. The browser can submit a **sealed** copy of a secret when local prompting is impractical
   (a pasted database URL, automation). Sealing protects against the relay and the network,
   not against a compromised browser.
3. Before any destructive step, the CLI prints a code and a revision summary; the operator
   types the code back. A malicious UI cannot see the terminal, and a malicious relay cannot
   guess the code.
4. The CLI prints the authoritative progress transitions. The UI's timeline is a convenience;
   the terminal's "apply started / completed / failed" is the record.

This is deliberately asymmetric, and it is the only model that stays honest when the hosted
side is compromised. It costs two interactions: a claim approval at pairing and a code at
apply. Both can be waived with an explicit, audited flag for automation (`--yes`), but the
default in `production` is on.

### 4.2 Parties, trust boundaries, and relay capabilities

#### 4.2.1 Parties

| Party                               | Runs on                              | Trust level                                                                                     | What it must never learn                                                                         |
| ----------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Operator terminal / CLI process** | the node, as the operator's OS user  | **trust anchor** for secrets and authorization                                                  | — (it necessarily holds the node's setup secrets)                                                |
| **Orchestrator / BFF on the node**  | the node, behind the setup gate      | trusted local engine; least privilege                                                           | the relay's claim/pair secret; the operator's terminal input beyond the operation                |
| **Local session API**               | CLI ⇄ orchestrator / setup container | trusted only after socket/token + Host/Origin checks                                            | — (it carries the same setup traffic)                                                            |
| **Hosted setup UI**                 | a static CDN artifact                | **untrusted for confidentiality**; it can read anything typed into it                           | secrets typed into it before sealing; the claim secret after the handshake; platform credentials |
| **Relay**                           | hosted, separate deployment          | **untrusted for confidentiality and mutation integrity**; trusted only for availability/routing | claim/pair secret, E2E key, any plaintext payload, platform credentials                          |
| **Browser**                         | the operator's machine               | trusted to execute the UI, but not a secret store; extensions/XSS are adversaries               | — (it can act as the operator while the tab is open)                                             |
| **Registry / CDN**                  | hosted                               | **untrusted**; content must be verified                                                         | registry credentials (scoped per host)                                                           |
| **Network**                         | between all of the above             | **untrusted**                                                                                   | —                                                                                                |

#### 4.2.2 Trust boundaries at a glance

```text
 operator terminal ──(OS user/TTY, 0600 state)──► CLI process
                                                   │
                        local socket/loopback      │  outbound WSS + TLS
                        + per-process token        │  Authorization: Bearer
                                                   ▼
                                            ┌─────────────┐
                                            │   relay     │  untrusted for payloads
                                            └──────┬──────┘
                                                   │ TLS + browser cookie
                                                   ▼
                                            ┌─────────────┐
                                            │ browser UI  │  untrusted for secrets
                                            └─────────────┘
```

The browser never reaches the node's `/orchestrator/*`. The relay never reaches the node's
ports, Docker socket, `node_config`, or platform API. The only path from browser to node is
the E2E envelope that the CLI decrypts and validates.

#### 4.2.3 What the relay can and cannot do

**With the design in this report, the relay can:**

- create, expire, revoke, and route sessions; issue and revoke the CLI tunnel credential and
  the browser's relay-scoped cookie;
- see `sessionId`, UI/deployment/protocol versions, mode, timestamps, IPs/ASNs, connection
  state, byte counts, and the envelope `kind` (e.g. `configuration.update`,
  `implementation.start`; needed for rate limiting, not the payload);
- see ciphertext, nonces, ephemeral public keys, and (if `structured`) non-secret fields;
- drop, delay, reorder, duplicate, truncate, or close connections; refuse to pair; serve a
  malicious static UI if it also serves the artifact; correlate sessions by IP/time;
- deny service to a session or to all sessions.

**It cannot:**

- decrypt an application payload or a sealed field (it has neither the CLI private key nor
  the E2E key);
- forge a command, an event, a `session.paired`, or a progress update (the AEAD tag is
  verified end-to-end);
- read the claim/pair secret (fragment; only an HMAC proof crosses the relay);
- read the admin password, database password/URL, join token, platform secret, API keys,
  registry credentials, or TLS private keys;
- reach the node's `localhost:3100`, Docker socket, `node_config`, or platform API;
- execute a shell, arbitrary TCP, a filesystem read, or an HTTP fetch on the node;
- impersonate the CLI to the platform API (it holds no platform credential);
- recover a secret from a past session after the CLI has zeroized it, provided the E2E key
  was ephemeral and the ciphertext was not retained with the key.

**Residual relay powers:** traffic analysis (sizes/timing), denial of service, UI
substitution if it serves the artifact, and phishing. Those are handled by terminal
confirmation, local prompts, and the UI-integrity controls in §4.11, not by cryptography.

### 4.3 Assets

| Asset                                                         | Where it lives (target)                                                        | Who may see it                     | Why it matters                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Admin password**                                            | CLI terminal memory; Better Auth hash in the platform DB                       | CLI, local API during install      | creates the first super-admin; full platform control                                                   |
| **Database password / URL**                                   | CLI memory; `node_config.databaseUrl` (node-local SQLite, currently plaintext) | CLI, orchestrator                  | database takeover; may be an external managed DB                                                       |
| **Join token / mesh token**                                   | CLI terminal; `node_config.swarmConfig.joinToken`; agent store                 | CLI, orchestrator, node agent      | cluster membership; the enrollment response can carry the platform secret and DB URL                   |
| **Platform secret** (`AUTH_SECRET`/`BETTER_AUTH_SECRET` ring) | `node_config.platformSecret` (currently plaintext)                             | every platform process on the node | signs sessions/system-actor claims, derives column keys and the ingress token; fleet-wide blast radius |
| **CLI token / API key**                                       | `~/.config/deployer/credentials.json` (`0600`) or OS keychain                  | CLI, BFF                           | platform API access as the operator                                                                    |
| **Registry credentials**                                      | fleet DB, encrypted column                                                     | fleet, runtime pull path           | push/pull private images; supply-chain pivot                                                           |
| **Claim token**                                               | CLI memory + `0600` hash/state file; terminal output                           | CLI, operator terminal             | authorizes the onboarding run                                                                          |
| **Pairing secret / E2E key**                                  | CLI memory; browser memory/`sessionStorage`                                    | CLI, browser tab                   | authenticates the browser and encrypts the session                                                     |
| **Tunnel credential**                                         | CLI memory; relay session store (hash)                                         | CLI, relay                         | attaches the CLI to one session; no platform scope                                                     |
| **TLS private keys / ACME account**                           | node ingress volumes                                                           | Traefik/ACME only                  | impersonation of the node's public hostname                                                            |
| **Release signing key**                                       | offline/HSM + CI                                                               | release engineering                | authorizes every image the fleet runs                                                                  |
| **Logs / events / snapshots**                                 | node logs, CLI log, relay metadata                                             | operators, support                 | secondary leak path for any of the above                                                               |

`node_config` deserves a special note: it is a plaintext SQLite file on a shared volume
(`packages/nest/schema/src/local/node-config.ts:80,125,142`). It holds the DB URL and the
platform secret. File permissions and volume access are therefore part of the secret model,
not an implementation detail. The target is to encrypt the platform secret and the DB URL at
rest with a key file the agent creates `0600` on its data volume (the open decision in
`docs/architecture/secrets-lifecycle.md` §4.1); until then, the threat model treats a reader
of that file as a compromised node.

### 4.4 Session, pairing, and the E2E channel

#### 4.4.1 Values and lifetimes

| Value                    | Entropy / format                         | Generated by                                                                               | Lifetime                                                                                                                         | Where it travels                                                                         |
| ------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `sessionId`              | 32 bytes → 43 base64url chars (256 bits) | CLI (preferred; the relay may generate it only if omitted, and always enforces uniqueness) | session                                                                                                                          | URL path, relay metadata; **not a credential**                                           |
| `claimToken`             | 32 bytes → 43 base64url chars (256 bits) | CLI (or installer for the legacy compose path)                                             | 1 h default, 24 h max; single-use                                                                                                | URL **fragment** only; never a request, never the relay                                  |
| `claimHash`              | SHA-256 over `domain                     |                                                                                            | sessionId                                                                                                                        |                                                                                          | nodeId |     | claimToken` | CLI | until claim used or session ends | CLI memory + `0600` state file; optional relay commitment |
| `pairingCode` (fallback) | 12 chars Crockford base32 (~60 bits)     | CLI                                                                                        | 5 min; single-use; 5 attempts                                                                                                    | terminal display + browser input; never a URL                                            |
| `cliEphemeralKey`        | X25519 key pair, 32-byte scalar          | CLI, per session                                                                           | session; zeroized at end                                                                                                         | public half in `session.create`/`session.describe`; private half never leaves CLI memory |
| `browserEphemeralKey`    | X25519 key pair                          | browser, per tab/session                                                                   | session/tab                                                                                                                      | public half in `session.hello`; private half in browser memory                           |
| `e2eKey`                 | 32 bytes from X25519 + HKDF-SHA256       | both sides                                                                                 | session/tab                                                                                                                      | never; derived independently                                                             |
| `tunnelCredential`       | 32 bytes                                 | relay                                                                                      | session, max 2 h; one active connection                                                                                          | `Authorization: Bearer` **only**; JSON response over TLS; relay stores a hash            |
| `browserCookie`          | 32 bytes opaque ticket                   | relay                                                                                      | session; HttpOnly, `Secure`, `SameSite=Lax`, `__Host-` prefix, `Path=/` (the relay scopes the ticket to the session server-side) | browser cookie jar only; never JS-readable                                               |

The `sessionId` is deliberately public. It is a routing handle and an audit key. The relay
must never authorize a call on `sessionId` alone.

#### 4.4.2 Session state machine

```text
created ──CLI attach──► cli-connected ──browser hello──► claim-offered
   │                          │                              │
   │                          │                     terminal approval
   │                          │                              ▼
   │                          │                           paired
   │                          │                              │
   │                          └──────────────► active ◄──────┘
   │                                              │
   │                                     implementation.start
   │                                              ▼
   │                                        implementing
   │                                              │
   └──────────────► expired / revoked ◄───────────┴──► complete
```

The CLI owns the authoritative state (`claim-offered`, `paired`, `active`, `implementing`,
`complete`). The relay's copy is for routing and cleanup; it is not trusted for
authorization. A relay that marks a session `paired` without the CLI's AEAD `session.paired`
gets no data and no command acceptance.

#### 4.4.3 The pairing handshake

The handshake is a small set of oRPC calls (`session.describe`, `session.hello`,
`session.paired`) whose payloads are opaque to the relay. It uses the existing
X25519/HKDF/AES-GCM primitives; no new crypto library.

1. **CLI creates the session.** It generates `sessionId`, `claimToken`, `cliEphemeralKey`,
   and `cliNonce` (32 bytes). It sends `session.create` to the relay with `sessionId`,
   `uiVersion`, `protocolVersion`, `deploymentVersion`, `mode`, `claimCommitment`
   (optional; `SHA-256("deployer/claim/v1" || sessionId || nodeId || claimToken)`), and the
   public key + `cliNonce` + a `keyMac` = `HMAC-SHA256(claimToken, "cli-key" || sessionId ||
cliPublicKey || cliNonce)`. The expiry is enforced by the CLI/relay, not authenticated by
   this MAC.
   The relay returns `sessionId`, `browserUrl` (without a fragment), `tunnelUrl`,
   `tunnelCredential`, `expiresAt`.
2. **CLI dials the tunnel.** `RPCLink` over WebSocket, `Authorization: Bearer <tunnelCredential>`
   at upgrade, no query parameter, no `Origin` header (a Node client does not send one; a
   browser cannot set `Authorization`, so the relay rejects it as a CLI).
3. **CLI prints the link.** `https://<ui-origin>/<ui-version>/#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`
   (the fragment key is `pair`, matching report 05; the value is this report's `claimToken`).
   plus a QR code and the short pairing code. The fingerprint is
   `SHA-256(cliPublicKey)` truncated to 8 hex chars (displayed as four groups of two).
   The CLI never prints the token in its structured logs; the terminal line is the one
   intended exposure.
4. **Browser loads the static artifact.** It reads the fragment once, strips `pair`/`fp`
   with `history.replaceState` before any request, and keeps `claimToken` and the expected
   fingerprint in **memory only**. A reload before pairing requires reopening the link (the
   CLI can reprint it). It never puts the claim in `sessionStorage`/`localStorage`, a
   request URL, or a header; the initial fragment is its only URL occurrence.
   Before the hello, the browser calls `session.describe` and receives
   `{ sessionId, uiVersion, protocolVersion, cliPublicKey, cliNonce, keyMac, expiresAt }`.
   It verifies `keyMac = HMAC-SHA256(claimToken, "cli-key" || sessionId || cliPublicKey ||
cliNonce)` and rejects an expired `expiresAt`; it aborts if either fails. This is what
   stops the relay from substituting its own key.
5. **Browser calls `session.hello`.** It generates `browserEphemeralKey` and `browserNonce`,
   and sends `{ sessionId, uiVersion, protocolVersion, cliNonce (echoed from the relay's
session descriptor), browserNonce, browserPublicKey, claimProof }`, where
   `claimProof = HMAC-SHA256(claimToken, canonical("hello" || sessionId || cliNonce ||
browserNonce || browserPublicKey || cliPublicKey))`.
   The relay forwards this opaque blob to the CLI.
6. **CLI verifies.** It checks `claimHash`, `sessionId`, `nodeId`, expiry, single-use,
   `cliNonce`, `browserNonce` freshness, and the HMAC. It **prompts the terminal**:
   `A browser (relay-reported IP <ip>) wants to pair (fingerprint <fp>). Allow? [y/N]`.
   Only `y` continues. The IP is advisory (the relay reports it); the fingerprint and the
   HMAC are the cryptographic checks. The prompt is the second factor that a stolen claim
   token cannot satisfy.
7. **CLI accepts.** It derives
   `shared = X25519(cliPrivate, browserPublicKey)`,
   `e2eKey = HKDF-SHA256(shared, salt = SHA-256("deployer/configurator/v1" || sessionId),
info = "aead")`. It replies with `session.paired`:
   `{ sessionId, cliPublicKey, fingerprint, proof = HMAC-SHA256(claimToken,
canonical("accepted" || sessionId || cliNonce || browserNonce || browserPublicKey ||
cliPublicKey)) }`, AEAD-encrypted under `e2eKey` (the proof is inside, so the relay
   cannot forge the acceptance). It zeroizes `claimToken` and `claimHash`.
8. **Browser verifies.** It checks the proof, derives the same `e2eKey`, compares the
   fingerprint with the one from the terminal, and stores `e2eKey` in memory (a
   `sessionStorage` copy is allowed only for reload; it is cleared on tab close). It
   discards `claimToken`.
9. **Relay issues the browser cookie.** It may issue a pending cookie on connect, but the
   cookie is only a routing ticket. The relay does not need to know the E2E state: the CLI
   sends no data and accepts no command until it has verified the claim and derived the
   key, and the browser has no key until it verifies `session.paired`. The relay routes
   envelopes; the CLI gates them.

Why the relay cannot substitute keys: the `keyMac`/`claimProof` are HMACs under
`claimToken`, which the relay never sees. A malicious relay can send its own
`cliPublicKey`, but the `keyMac` will not verify; it can forward a browser's proof to a
different CLI session, but `sessionId`/`nodeId` are in the transcript and the claim is
single-use. The fingerprint is a human check, not the cryptographic root.

#### 4.4.4 Why this is safe against a malicious relay

- The relay sees HMACs (`claimProof`, `keyMac`), public keys, and ciphertext. It never sees
  `claimToken` or `e2eKey`; it cannot derive either from an HMAC or a public key.
- Every command/event is an AEAD envelope with `sessionId`, `commandId`/`eventId`,
  `seq`, `revision`, `kind`, and `expiresAt` in the AAD. Changing any metadata breaks the
  tag; replaying an old envelope is rejected by `seq`/`commandId` cache.
- The relay can drop the `session.paired` envelope, causing a DoS; it cannot make the
  browser accept a different key because the browser verifies the proof before sending any
  configuration.
- The relay can connect its own browser and send a bogus `claimProof`; the CLI rejects it
  before the prompt and rate-limits the attempt. Without the claim token it cannot produce
  a proof that reaches the approval prompt. If a real claim was stolen, the operator sees
  an unexpected IP/fingerprint and denies; if the operator is not at the terminal, the
  prompt times out and the session remains unpaired.
- The relay can serve a malicious UI if it also serves the artifact; that UI is the
  browser and can read whatever the operator types. This is the residual risk that local
  prompts and the apply code address.

#### 4.4.5 Pairing code (fallback)

The link is the primary path. A short code exists for "open on another device" or
"can't click the link":

- 12 chars from Crockford base32 (~60 bits), 5 min TTL, 5 attempts, then the session
  requires a new code from `deployer setup link`.
- The code resolves to the same `sessionId`; the CLI prints `Pairing code: ABCD-EFGH` and
  asks the operator to confirm the browser's relay-reported IP when `session.code` is
  called. It records the approved browser key, so the subsequent `session.hello` does not
  prompt again. The code never skips the terminal approval.
- The code is a lookup secret, not the E2E root. The browser generates an ephemeral key and
  calls `session.code` with `codeProof = HMAC-SHA256(code, "code" || sessionId ||
browserNonce || browserPublicKey)`. The CLI verifies the code, prompts the terminal, and
  returns the claim token **AEAD-sealed to that browser key**. The browser then runs the
  normal `session.describe`/`session.hello` steps with the claim token. The relay sees only
  the HMAC and ciphertext. Rate limits make 60 bits sufficient online; do not shorten it to
  6 digits.

#### 4.4.6 TTLs, rate limits, origin checks, revocation

| Control                        | Value / rule                                                                                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `created` → CLI attach         | 5 min                                                                                                                                                                                                                                               |
| `cli-connected` → browser pair | 10 min                                                                                                                                                                                                                                              |
| idle after paired              | 5 min without a command/event/heartbeat                                                                                                                                                                                                             |
| absolute session lifetime      | 60 min; **120 min while `implementing`** (the run must not be killed by a clock)                                                                                                                                                                    |
| claim TTL                      | 60 min default, 24 h max; expires on first successful claim or `session.apply`                                                                                                                                                                      |
| tunnel credential TTL          | session TTL; rotate on reconnect; one active connection                                                                                                                                                                                             |
| browser cookie TTL             | session TTL; `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-`, `Path=/` (relay-scoped ticket)                                                                                                                                                        |
| session create                 | 10/min/IP, 60/hour/IP; global concurrency cap                                                                                                                                                                                                       |
| claim attempts                 | 5/min/session, 20 total; 10/min/IP; exponential backoff; 15 min lock                                                                                                                                                                                |
| pairing code                   | 5 attempts total; 3/min/IP                                                                                                                                                                                                                          |
| commands                       | 60/min/session, burst 10; 600/hour                                                                                                                                                                                                                  |
| events                         | 300/min/session; 1 MiB/s; slow-consumer close after 30 s                                                                                                                                                                                            |
| connections                    | 1 CLI + 2 browser per session; 20/IP; 512/relay instance (mesh default)                                                                                                                                                                             |
| origin (browser)               | exact `Origin` for the session's `uiVersion` when present; a same-origin GET/SSE must carry `Sec-Fetch-Site: same-origin` and a same-origin `Host`/`Referer`; reject `null`, a cross-origin value, or a different host; no wildcard; `Vary: Origin` |
| origin (CLI)                   | any `Origin` header is refused; the credential is the bearer only                                                                                                                                                                                   |
| revocation                     | `session.revoke` by the CLI credential; close both sockets; invalidate cookie; zeroize keys; retire claim; audit. `Ctrl-C`, `SIGTERM`, `deployer stop` do the same. Relay expiry closes with a typed code.                                          |

Rate limits are per-process in a single relay instance; a multi-replica relay needs a shared
store (Redis) from day one, not a note for later. The auth package's per-process limiter is
already a known limitation (`packages/auth/src/server/auth.ts:411-433`, SEC-024); the relay
must not repeat it.

### 4.5 Secret handling: local terminal prompt vs sealed-to-CLI encryption

#### 4.5.1 Decision matrix

| Field                                          | Default in production                         | Fallback                                   | Why                                                                     |
| ---------------------------------------------- | --------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------- |
| Admin password                                 | **local prompt** on the CLI terminal          | sealed to CLI (non-TTY, CI)                | highest-value new credential; a compromised UI must not see it          |
| Admin email/name                               | normal UI field                               | —                                          | not secret                                                              |
| Database password (existing DB)                | **local prompt**, separate field              | sealed full URL if the operator pastes one | the UI needs host/port/db/user, not the password                        |
| Full `existingDatabaseUrl`                     | sealed to CLI                                 | local prompt "paste URL on terminal"       | may embed a password and query options                                  |
| Join token (`token`, `meshJoinToken`)          | **local prompt** on `deployer join`           | sealed to CLI                              | grants cluster membership; enrollment can carry the platform secret     |
| Mesh invite token returned by `issueMeshToken` | **CLI terminal only**                         | never hosted UI                            | it is a credential; `issueMeshToken` must not be exposed to the browser |
| Registry password/token                        | later settings screen; local prompt or sealed | sealed                                     | not part of setup, but same rule                                        |
| SSH private key / provider API key             | local prompt / sealed                         | sealed                                     | future settings                                                         |
| `serverUrl`, domain, sizes, provider names     | normal UI                                     | —                                          | non-secret; visible to the relay only in `structured` mode              |
| `swarm.advertiseAddr`, `joinAddrs`             | normal UI                                     | optional seal                              | topology metadata, not a credential                                     |

#### 4.5.2 Local prompt flow

- The CLI prompts at the moment the value is needed, not at process start. For `start`, the
  admin password prompt appears when the account step is reached or immediately before
  apply; for `join`, the join-token prompt appears at the start of the join flow.
- Prompt with echo disabled (`readline` with `terminal: false` or `read -s` equivalent); never
  put the value in argv, env, shell history, or a log.
- Store the value in a `SecretBuffer` in the CLI process: a `Buffer`, zeroized after use;
  never in a plain object that `JSON.stringify` can reach.
- The UI displays "Set on the terminal" for that field, not a password input. The UI may
  still send a `cli-prompt` marker so the engine knows the secret will be injected at apply.
- If there is no TTY (`process.stdin.isTTY !== true`), the CLI refuses to prompt and either
  requires `--sealed`/`DEPLOYER_*_FILE` or fails with `SECRET_PROMPT_REQUIRES_TTY`. It must
  not silently fall back to the UI.

#### 4.5.3 Sealed-to-CLI scheme

Use the primitives already in the repo:

- `packages/effect/infra/src/crypto/x25519.ts`: `importX25519PrivateKey`,
  `importX25519PublicKey`, `x25519SharedSecret`, `hkdfAesGcmKey`.
- `apps/api/shared/src/core/modules/secrets/sealed-box.ts`: the ECIES envelope pattern,
  AAD binding, and `sealBox`/`openBox` semantics. Do not add libsodium or `age`.

Concrete shape:

```ts
// packages/configurator-protocol/src/security/fields.ts
export type SealedSecret =
    | {
          readonly alg: 'cli-prompt'
          readonly field: SecretField
      }
    | {
          readonly alg: 'x25519-hkdf-sha256-aes-256-gcm'
          readonly v: 1
          readonly keyId: string // fingerprint of the CLI session key
          readonly ephemeralPublicKey: string // 32-byte base64url, sender's one-off key
          readonly nonce: string // 12-byte base64url
          readonly ciphertext: string // AEAD ciphertext + 16-byte tag
          readonly aad: {
              readonly sessionId: string
              readonly revision: number
              readonly field: SecretField
              readonly commandId: string
              readonly expiresAt: number
          }
      }

export type SecretField =
    | 'admin.password'
    | 'database.url'
    | 'join.token'
    | 'join.meshToken'
    | 'registry.password'
```

**Key publication.** The CLI publishes `cliPublicKey` at `session.create`; the browser reads
it (with `cliNonce` and `keyMac`) from `session.describe`. The relay may serve it, but the
browser only trusts it after verifying `keyMac` under the claim token. The key is per
session, ephemeral, and never
reused. The private half never leaves the CLI process; it is not written to disk and is
zeroized on session end.

**Encryption.** For each sealed field, the browser generates a fresh ephemeral X25519 key
pair (or reuses one page-load key; a fresh one per field is simpler to reason about), derives
`shared = X25519(browserPrivate, cliPublicKey)`, then
`key = HKDF-SHA256(shared, salt = SHA-256("deployer/configurator/v1" || sessionId),
info = "field:" || field)`, and encrypts with AES-256-GCM. The AAD is the canonical JSON of
`{ sessionId, revision, field, commandId, expiresAt }`. The CLI rejects if the AAD does not
match, if `expiresAt < now` (60 s skew allowed), or if the `(sessionId, commandId, field,
nonce)` tuple was seen.

**Fingerprint.** `fingerprint = SHA-256(cliPublicKey).slice(0, 8)` displayed as
`AB-CD-EF-12`. The CLI prints it at session creation and at the pairing prompt; the UI shows
it next to the connection status. It is a human verification of the key the browser is
sealing to, not a substitute for the HMAC. A compromised UI can display a different
fingerprint; the terminal prompt and the apply code remain the backstop.

**Replay protection.** `commandId` is a UUID generated by the browser; the CLI keeps a
bounded LRU (1024) of seen IDs and a `lastSeq` per browser. A duplicate `commandId` returns
the cached result (idempotency); a `seq <= lastSeq` that is not a duplicate is rejected. AEAD
nonces are 12 random bytes per message; the CLI keeps a nonce cache per session and refuses a
reuse. `revision` is monotonic; a stale revision is rejected with `REVISION_CONFLICT` and the
current revision in the error. The claim token is single-use, so the handshake transcript
cannot be replayed.

**What is sealed vs visible.** With `DEPLOYER_RELAY_PAYLOAD=opaque` (the production default),
the whole `configuration.update` and `implementation.*` payload is AEAD-encrypted; the relay
sees only the envelope `kind`/`seq`/`size`. With `structured`, non-secret fields are visible
and credential fields are sealed individually. Either way, the fields in §4.5.1 are never
visible in clear. The `opaque` mode is the recommendation because it also hides hostnames,
domains, and topology from the relay, and it makes the "relay cannot alter non-secret
config" property unconditional.

#### 4.5.4 Database probe and URL validation

`probeDatabase` opens a real connection from the node. In the hosted model a malicious
UI/relay could use it as an SSRF primitive against the node's private network. The CLI (not
the browser) owns the probe:

- Accept only `postgresql:`/`postgres:` URLs. Reject `file:`, `http(s):`, `unix:`, `ssh:`,
  and any URL with a non-default scheme or an unparseable host.
- Resolve the host and reject loopback, link-local (including `169.254.169.254`), multicast,
  unspecified, and the node's own mesh/ingress addresses. Private RFC1918 addresses are
  legitimate for an existing database, so allow them only after a terminal confirmation
  (`Database host <host> is private. Connect? [y/N]`) or an explicit `--allow-private-db`.
- Allow only port 5432/5433 unless the operator confirms another port; 5 s timeout; one
  connection; `SELECT 1` only; no arbitrary SQL, no `COPY`, no `CREATE`.
- Rate-limit probes per session (e.g. 10/min); a failed probe returns `reachable: false` and
  a generic reason, never the URL, password, or driver stack.
- The URL is `cli-prompt` (password separate) or a sealed `database.url`; it is never a
  visible `configuration.update` field.

The engine's `SetupInitializeLocalInput` keeps `password: z.string().min(8)` and
`existingDatabaseUrl?: z.string()` (`packages/contracts/entities/src/entities/setup/index.ts:120-145`).
The CLI resolves `cli-prompt`/sealed values into those fields at apply; the orchestrator
never sees the transport envelope or the browser's ciphertext.

### 4.6 Hosted claim flow

#### 4.6.1 Who mints the claim

- **CLI-first (target):** `deployer start`/`deployer join` generates the claim token. It
  writes only `claimHash` and session metadata to a `0600` file under
  `$XDG_STATE_HOME/deployer/setup-state.json` (or the platform state directory), never to
  `node_config` (the API reads that file). The token is printed once.
- **Installer/compose (legacy path):** `scripts/install.sh` generates `SETUP_CLAIM_TOKEN`
  into `.env` (`0600`) and prints the URL. The CLI reads it, uses it as the claim for the
  first session, and after a successful pairing rotates/deletes it. The setup container's
  edge and the orchestrator must agree on this one value; the `AUTH_SECRET` derivation is
  removed from the claim path (C6).
- **Never:** the relay, the hosted UI, the CDN, or a shared platform config service mints or
  stores the claim.

#### 4.6.2 Numbered flow

1. Operator runs `deployer start` (or `install.sh` on the legacy path).
2. CLI generates `sessionId`, `claimToken`, `cliEphemeralKey`, `cliNonce`; writes `claimHash`
   to a `0600` state file; prints nothing yet.
3. CLI calls `session.create` on the relay over TLS. It sends `sessionId`, versions, mode,
   `claimCommitment` (optional), `cliPublicKey`, `cliNonce`, `keyMac`, and its requested
   TTL. It does **not** send the claim token. The relay rejects a duplicate `sessionId`.
4. Relay creates the session and returns `sessionId`, `browserUrl` (no fragment),
   `tunnelUrl`, `tunnelCredential`, `expiresAt`.
5. CLI opens the outbound WSS with `Authorization: Bearer <tunnelCredential>`, no query
   parameter, and attaches to the session. It prints:
   `Open: https://<ui>/<version>/#s=<id>&pair=<token>&fp=<fp>` and
   `Pairing code: ABCD-EFGH` (optional).
6. Operator opens the link. The static UI reads the fragment, strips it, calls
   `session.describe` to verify the CLI key, then calls `session.hello` with the claim proof
   as in §4.4.3.
7. The relay forwards the opaque hello to the CLI. The CLI verifies the claim and prompts the
   terminal: relay-reported browser IP, fingerprint, expiry. The operator approves.
8. The CLI sends `session.paired` (AEAD), derives the E2E key, zeroizes the claim token, and
   marks the claim used in the state file.
9. The UI receives the paired envelope, verifies the proof/fingerprint, and shows the
   wizard. The relay may have issued a pending `__Host-` browser cookie at `session.hello`;
   it is only a routing ticket, and the CLI gates all data until the E2E handshake
   completes. The relay never sees the claim or the key.
10. Every subsequent command/event is an AEAD envelope. The relay routes by `sessionId` and
    `kind`, enforces size/rate limits, and logs metadata only.

#### 4.6.3 How the hosted UI proves the operator owns the node

It does not, and it must not be trusted to. **The CLI proves it** by verifying the claim
proof and by requiring the terminal approval. The UI is a renderer that relays the operator's
intent; the CLI is the only party that can accept it. This inversion is what makes a stolen
claim token, a malicious relay, or a compromised CDN insufficient to take over the node:
they still need the operator's terminal (or the operator's explicit `--yes`).

#### 4.6.4 Single-use semantics

- The claim is valid for exactly one successful `session.hello` + terminal approval. A second
  hello gets `claim_already_used` (410) and an audit event.
- A wrong claim gets a generic `claim_invalid` (403) from the CLI; the relay should not
  add detail to a 403 (an unknown session still gets its own 404). Do not reveal whether
  the claim expired or whether the token was close.
- A successful `session.apply` retires the claim permanently. Before apply, a CLI restart may
  mint a new claim (the old one is invalidated); the state file records `claimUsedAt`,
  `claimRetiredAt`, and `sessionId`.
- After `complete`, the claim is deleted with the session; there is no setup credential left
  on the node.

#### 4.6.5 Recovery

| Situation                | Behavior                                                                                                                                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lost link before pairing | `deployer setup link` reprints the current URL; requires a local terminal; rotates the claim if `--rotate`; old link is refused.                                                                                                  |
| Lost claim after pairing | The browser's E2E key is in memory/`sessionStorage`. If it is gone, `deployer setup re-pair` prints a one-time recovery code; it requires the terminal, is single-use, and expires in 5 min. It is refused after `session.apply`. |
| CLI crash before apply   | Restart `deployer start`; read the state file; if the claim is unused, reuse it; if it was used, mint a new one after terminal confirmation; the orchestrator's run journal decides whether the run is resumable.                 |
| CLI crash during apply   | Provisioning runs in-process in the orchestrator and redacts its output; the CLI reconciles from the journal. Do not auto-resume a half-written `node_config`; mark `failed` and require `session.retry` (report 10 §4.2). |
| Browser refresh          | Reconnect with the `__Host-` cookie and the `sessionStorage` E2E key; the CLI replays from the last `seq`. If the key is gone, re-pair.                                                                                           |
| Claim leaked             | `deployer setup rotate-claim` revokes the old claim, mints a new one, and revokes the paired browser; terminal approval is required. Audit the old claim's attempted uses.                                                        |
| After completion         | No claim. The operator signs in at the dashboard, or uses the one-time handoff ticket (§4.7).                                                                                                                                     |

### 4.7 Dashboard handoff (optional, not baseline)

The hosted UI cannot sign the operator into `web.<customer-domain>`: cookies are host-only,
and cross-site cookies are unreliable and unsafe. Two options:

1. **Baseline: explicit sign-in.** The completion screen shows the admin email and a link to
   the dashboard; the operator signs in with the password they set (or the CLI printed). No
   cross-site credential. This is what report 05 §3.8 recommends.
2. **Optional: one-time handoff ticket.** After a successful install, the CLI (or the install
   job) asks the local BFF for a single-use ticket bound to the admin user, the setup
   `sessionId`, and a browser nonce. It returns
   `https://web.<host>/__handoff#ticket=<opaque>`; the dashboard reads the fragment, POSTs it
   to a same-origin endpoint, exchanges it for a normal session cookie, and redirects. TTL
   60 s; one use; logged as an admin sign-in; refused if the session is not `complete`.
   The ticket never goes through the relay (it is in the fragment of a top-level navigation).
   This is a convenience with a real blast radius (a stolen ticket is an admin session for
   60 s); keep it opt-in until the threat model review accepts it. If implemented, bind it to
   the browser's public key/nonce and the setup session, not just the user.

### 4.8 Local session API security

The CLI's local API is the adapter between the configurator contract and the orchestrator
(report 09 owns the final shape). It is **not** a public API and must not be reachable from
the ingress.

#### 4.8.1 Binding

| Mode                                | Binding                                                                                                       | Auth                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Preferred                           | Unix domain socket `$XDG_RUNTIME_DIR/deployer/session.sock` (host) or a mounted socket in the setup container | file mode `0600`, owner UID, `SO_PEERCRED`/`LOCAL_PEERCRED` peer check where available                     |
| Fallback (Docker Desktop, cross-OS) | `127.0.0.1:<ephemeral>` and `[::1]:<ephemeral>`                                                               | 32-byte token in a `0600` file, `Authorization: Bearer` or `x-deployer-local-token`; exact `Host`/`Origin` |
| Never                               | `0.0.0.0`, a published compose port, the public ingress, port `3100`                                          | —                                                                                                          |

The socket/token file is created `0600` with `O_EXCL`, `O_NOFOLLOW`; a stale socket is
removed only after `lstat` confirms it is a socket owned by the operator. The token is
rotated per CLI process; a consumer (setup container) gets the file via a read-only mount,
not an environment variable that `docker inspect` can show.

#### 4.8.2 Request checks (all of them, in order)

1. **Transport**: Unix socket peer UID == operator UID, or loopback source address.
2. **Host**: exactly `localhost:<port>`, `127.0.0.1:<port>`, or `[::1]:<port>`. Reject any
   DNS name, any other IP, any `X-Forwarded-Host` value. DNS rebinding fails here. The one
   exception is the Docker Desktop fallback (`host.docker.internal:<port>`), allowed only
   for the Docker bridge source, with the per-process token and the same origin check.
3. **Origin**: if present, exactly the local setup UI origin
   (`http://setup.<prefix>.deployer.localhost[:port]` or `http://localhost:<port>`). Reject
   `null`, a different host, or a different scheme/port. If absent (CLI/curl or a same-origin
   `EventSource` GET), require the bearer or the local HttpOnly cookie; for a mutating
   request also require the custom header.
4. **Token**: constant-time compare against the per-process token; reject if missing or if it
   appears in the query string. Do not accept cookies for command endpoints.
5. **CSRF**: require `x-deployer-local-session: 1` on every mutating request. A cross-origin
   form cannot set it; a preflight that asks for it fails the origin check. GET/HEAD must
   never mutate.
6. **Content type / size**: JSON only for commands, `Content-Length` <= 256 KiB, reject
   chunked bodies above the cap, no compression on requests.
7. **Method allowlist**: `POST` for commands, `GET` for state/events, `OPTIONS` only for the
   exact origin. No `TRACE`, no `CONNECT`.
8. **CORS**: reflect only the exact local setup origin; `Vary: Origin`;
   `Access-Control-Allow-Credentials: false` (the bearer is explicit); allow
   `authorization`, `content-type`, `x-deployer-local-session`; never `*`.

#### 4.8.3 SSE on the local API

- Prefer `fetch()` + `ReadableStream` with the bearer header. `EventSource` cannot set
  headers, so use it only for a **same-origin** local stream authenticated by a
  `SameSite=Strict`, `HttpOnly`, `Path=/local/session` cookie, plus the exact `Origin`
  check. A cross-origin stream uses the fetch+bearer path with an exact CORS origin and
  `Access-Control-Allow-Credentials: false`. The cookie is not a platform session; it is
  local and short-lived.
- `Cache-Control: no-store`, `X-Accel-Buffering: no`, `Content-Type: text/event-stream`;
  heartbeat every 15 s; close on session end; one stream per session per consumer.
- Never put the token in the URL. A one-time stream ticket in the URL is still a log/leak
  risk; use the cookie or the fetch stream.
- Replay is bounded to the session and the last sequence; do not serve another session's
  events, even with a guessed `Last-Event-ID`.

#### 4.8.4 Port `3100`

The orchestrator already listens on `3100` (`docs/architecture/14-orchestrator.md:1-19`;
`infra/docker/compose/common/api/docker-compose.config.services.yml:270-272`). The CLI bridge
must use `DEPLOYER_SESSION_BIND` (report 12: `127.0.0.1:3010`) or a Unix socket. The
orchestrator's port stays unpublished; a `docker port` must show nothing for it. If the CLI
needs the orchestrator's setup contract, it dials it over the compose network or a loopback
port the operator explicitly publishes; it does not expose the full `/orchestrator/*`
surface.

### 4.9 CLI credential storage and CI tokens

#### 4.9.1 The credential object

```ts
// apps/cli/src/credentials.ts (target)
export type Credentials = {
    readonly v: 2
    readonly apiUrl: string
    readonly kind: 'session' | 'api-key'
    readonly token: string // bearer only; never a cookie string
    readonly expiresAt: string // ISO; reject on read if past
    readonly actor: { readonly userId: string; readonly role: string }
    readonly keyId?: string // api-key id, for revocation/display
    readonly name?: string // api-key name
}
```

- **No `cookie` field.** The device flow should return a bearer with an explicit scope and
  expiry (or the CLI should mint an API key after approval). If the server only returns a
  session cookie today, add a CLI token exchange at the BFF; do not store the raw
  `Set-Cookie` string, which loses `HttpOnly`/`Secure`/`SameSite` semantics and is not a CLI
  credential. This is a change from `apps/cli/src/device-flow.ts:83-113`.
- **Storage:** `$XDG_CONFIG_HOME/deployer/credentials.json`, directory `0700`, file `0600`,
  atomic write (`write` to a temp file in the same directory, `fsync`, `rename`), `O_NOFOLLOW`,
  and an ownership check. On macOS prefer the Keychain; on Linux prefer
  `libsecret`/`secret-tool` when available; fall back to the file only with a one-time warning.
- **Read:** refuse if the file is group/world-readable, is a symlink, or is owned by another
  user. Do not print the token in `deployer whoami`; print `kind`, `apiUrl`, `actor`, `keyId`,
  and `expiresAt`.
- **Logout:** call the BFF to revoke the session/API key, then delete the file. Deleting the
  file alone is not revocation.
- **Expiry:** a `401` clears the file and prints `run deployer login`; a clock-skewed
  `expiresAt` in the past is treated as expired, not as "no expiry".
- **Never send the platform token to the relay.** `session.create` does not need it; the
  relay authorizes a session by its claim/pairing and the CLI's tunnel credential.
  `deployer configure` uses the same claim flow; the platform token is only for the local
  BFF/API after the config is applied. If the relay ever needs to know the platform user,
  give it a separate, audience-bound, short-lived relay token — never the API bearer.

#### 4.9.2 Device flow hardening

- Keep the RFC 8628 flow (`/device/code`, `/device/token`) and the 30 min expiry
  (`packages/auth/src/server/plugins/securityPlugins.ts:178-190`).
- The approval page shows the client name, the requesting IP/ASN, the requested scope, and
  the user code; approving an admin-scoped CLI requires a passkey/step-up.
- Rate-limit `/device/token` polling (the plugin does; add a shared-store limiter for
  multi-replica), `/device/approve` (20/min exists), and per-IP code requests.
- Bind the token to `client_id` and the device code; the device code is single-use; a
  successful grant invalidates the code. Do not issue a refresh token that outlives the
  device; use the platform's normal session/API-key expiry.
- Never print the user code and the verification URL with a token in the query; the user code
  is a short-lived, low-value code, and the approval is authenticated.

#### 4.9.3 CI tokens

- `DEPLOYER_TOKEN_FILE` (report 12) is the preferred CI input; read a `0600` file, never
  echo it. `DEPLOYER_TOKEN` is accepted for compatibility but prints a warning if the process
  environment is world-readable (best effort; Linux `/proc/<pid>/environ` is same-user/root).
- **No `--token` flag.** Do not add one; argv is visible in `ps`, shell history, and process
  listings. The existing `mesh connect <token>` positional is a join token, not a platform
  token; still prefer `--token-file`/stdin for new commands.
- Scope: use a read-only or project-scoped API key where the command allows it; admin/global
  keys are for bootstrap only. Max expiry for CI keys: 90 days (the API allows 365; the CLI
  should warn above 90).
- `deployer logout` revokes; `deployer whoami` shows the key name/expiry, not the secret.
- A `401`/`403` must not echo the token in the error. The HTTP client must redact the
  `Authorization` header before constructing an error.

### 4.10 Redaction and event/log hygiene

The redaction floor is defined in report 15 §3.2.4. This report makes it normative for the
CLI/tunnel path:

1. **One redactor.** `apps/cli/src/security/redactor.ts` exports a `SecretRegistry` with
   `add(value, label)`, `redact(text)`, `redactDeep(value)`, and `assertNoSecrets(text)`.
   Reuse `secretsOf`/`redactSecrets` from
   `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.redact.ts:16-51`.
2. **Every output boundary applies it:** console, structured logs, error messages, oRPC
   error serialization, event builders, crash handler, support bundle, and the `--json`
   renderer. A debug flag does not disable it.
3. **Event payloads are curated.** `implementation.log` carries a line, not a raw Docker
   stream; strip ANSI, cap 2 KiB/line and 500 lines/event, redact known values and URL
   userinfo, and only promote allowlisted sources (report 15 §3.2.4 item 6). Never send a
   `docker inspect`, an env dump, a command line, or a `node_config` row.
4. **Snapshots are projections.** `session.snapshot` includes the non-secret configuration,
   revision, phase, and a redacted implementation summary. It never includes
   `databaseUrl`'s userinfo, `platformSecret`, `swarmConfig.joinToken`, `peerServiceToken`,
   or an API key. `databaseUrl` is rendered as `postgres://host:port/db` (no user/password).
5. **Relay logs are metadata only.** No payloads, no headers, no cookies, no ciphertext
   bodies. Log `sessionId`, `kind`, `seq`, byte count, outcome, and IP; hash or truncate the
   session ID if retention is long. A support tool must not be able to reconstruct a secret
   from the relay.
6. **Crash/telemetry:** no core dumps by default (`ulimit -c 0` best effort); no telemetry
   payload with config; if telemetry is added, it carries counts and versions, not values.
7. **Log injection:** JSON-encode fields; replace control characters/newlines inside `msg`;
   cap lengths. A log line must not be able to forge a second JSON record.

### 4.11 Relay hardening

#### 4.11.1 Capability surface

The relay is a small oRPC router, not a tunnel:

| Allowed procedure  | Input                                                                                                   | Notes                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `session.create`   | `sessionId`, versions, mode, `claimCommitment?`, `cliPublicKey`, `cliNonce`, `keyMac`, TTL              | no claim token; duplicate ID rejected; size cap 4 KiB                                                |
| `session.describe` | `sessionId`                                                                                             | returns `uiVersion`, `protocolVersion`, `cliPublicKey`, `cliNonce`, `keyMac`, `expiresAt`; no secret |
| `session.code`     | `sessionId`, `codeProof`, `browserNonce`, `browserPublicKey`                                            | pairing-code fallback; CLI verifies, returns the claim sealed to the browser key; capped 4 KiB       |
| `session.hello`    | `sessionId`, `browserNonce`, `browserPublicKey`, `claimProof`, versions (the browser fields are opaque) | capped 8 KiB; forwarded to the CLI                                                                   |
| `session.paired`   | opaque AEAD envelope                                                                                    | the relay does not need to read it; the CLI gates data                                               |
| `session.command`  | opaque AEAD envelope + `kind`/`seq`/`size`                                                              | unary; capped 256 KiB                                                                                |
| `session.publish`  | opaque AEAD event envelope                                                                              | unary; capped 256 KiB                                                                                |
| `session.commands` | event iterator (CLI side)                                                                               | one stream per CLI session                                                                           |
| `session.events`   | event iterator (browser side)                                                                           | SSE or WS; one per browser                                                                           |
| `session.snapshot` | opaque request/response                                                                                 | bounded                                                                                              |
| `session.revoke`   | session id + CLI credential                                                                             | closes both sides                                                                                    |
| `session.health`   | none                                                                                                    | no session data                                                                                      |

Forbidden: `exec`, `shell`, `docker`, `fs.*`, `http.fetch`, `tcp.*`, `udp.*`, `proxy`,
`portForward`, `eval`, `sql`, `registry.*`, `platform.*`. The relay must not import the
orchestrator's contract or the platform API client; its dependency graph is the protocol
package, the session store, and the auth primitives.

#### 4.11.2 Validation and limits

- Zod `.strict()` on every input; unknown keys are rejected, not ignored.
- Byte limits, not just character limits (UTF-8): session create 4 KiB, command 256 KiB,
  event 256 KiB, snapshot 1 MiB, log line 2 KiB. The WS `maxPayload` is 1 MiB, so a larger
  frame is closed before parsing.
- `configuration` must not be an unbounded `z.record(z.string(), z.json())` forever. Even in
  `opaque` mode, the CLI/UI validate the inner payload against a bounded schema (depth <= 8,
  keys <= 256, string <= 8 KiB, total <= 256 KiB). In `structured` mode, add per-field
  schemas and reject unknown fields.
- Sequence/revision checks: monotonic `seq` per producer; `revision` non-negative; a gap is
  a protocol error, not a silent drop; duplicates are deduped by `commandId`/`eventId`.
- Replay: the relay may not replay an envelope from a different session; the CLI keeps the
  authoritative seen-set. The relay's replay buffer is bounded (e.g. 200 events/1 MiB) and
  deleted on session end.
- Backpressure: per-connection queue cap; when full, close with `4409` or drop the oldest
  event with a `gap` marker (never silently drop a command). The CLI/UI resync via snapshot.
- No compression on authenticated setup streams (BREACH); `Content-Encoding: identity` on
  SSE; no `permessage-deflate` on the tunnel.
- Error bodies: `{ code, message, requestId }`; no stack, no internal host, no payload echo.
  `401` for a bad credential, `403` for a refused origin/claim, `404`/`410` for a missing/expired
  session; do not distinguish "wrong claim" from "expired claim" beyond a generic message.

#### 4.11.3 Rate limits, audit, isolation

- Shared-store token buckets (Redis) per IP, per session, per credential; the limits in
  §4.4.6. The edge (CDN/WAF) also enforces a coarse per-IP connection/request cap.
- Audit: `session.created`, `cli.attached`, `cli.refused`, `browser.hello`, `pair.approved`,
  `pair.refused`, `session.paired`, `command.received` (kind/size only), `event.published`
  (kind/size), `session.revoked`, `session.expired`, `frame.rejected`, `rate.limited`.
  Fields: timestamp, session ID (hashed/truncated), IP/ASN, versions, mode, outcome, byte
  count. No payload, no token, no claim, no cookie. Append-only with a hash chain if the
  store allows it; retain 30 days by default.
- Alerts: > N claim failures per session/IP; a pairing from a different ASN than the session
  creation; the same tunnel credential from two IPs; a spike in rejected frames; a session
  with a huge byte count; relay error rate.
- Isolation: separate cloud account/VPC from the platform; no egress to the platform API,
  node mesh, metadata service, or private ranges; no Docker socket; non-root, read-only
  rootfs, seccomp, no shell in the image; secrets from KMS/secret manager; immutable signed
  image; WAF/DDoS protection; TLS 1.3 preferred, 1.2 minimum, HSTS preload, OCSP stapling,
  CT monitoring; no TLS termination at a shared CDN that can read the tunnel (or accept that
  the CDN is part of the relay trust boundary).
- Persistence: session rows TTL; payloads not persisted by default; if persisted for
  reconnect, store ciphertext + metadata only, encrypt at rest, delete on expiry/revoke.
- Deployment: drain before restart (`drain(deadline)`), rolling replacement, no session
  loss beyond the TTL; a relay restart must not force re-pairing if the browser cookie and
  E2E key are still valid (the CLI reconnects and replays).
- Incident: rotate the relay's TLS key and session-store credentials, revoke all sessions,
  invalidate tunnel credentials, notify operators; no platform key rotation is needed
  because the relay never had one.

#### 4.11.4 TLS and certificate handling

- **Public endpoints:** TLS 1.3 preferred, 1.2 minimum; AEAD cipher suites only; HSTS
  `max-age=31536000; includeSubDomains; preload`; no mixed content; a certificate from a
  public CA; OCSP stapling; Certificate Transparency monitoring; automated renewal with an
  alert before expiry. HTTP redirects to HTTPS (except the loopback-only local mode).
- **CLI tunnel:** `wss://` only; `rejectUnauthorized: true`; hostname/SNI validation; never
  set `NODE_TLS_REJECT_UNAUTHORIZED=0` or pass `--insecure` in production. A failed
  certificate is `RELAY_UNREACHABLE`, not a fallback to `ws://`. For high-assurance
  deployments, an optional SPKI pin (`DEPLOYER_RELAY_SPKI_PIN`) with a backup pin for
  rotation; a pin mismatch is fatal, not a warning.
- **Browser:** `__Host-` cookies require `Secure`; the hosted UI is HTTPS-only; a
  `SameSite=None` cookie is not used. The relay and UI are same-site where possible.
- **TLS termination at a CDN:** if a CDN terminates TLS, it becomes part of the relay's
  transport boundary and can see metadata; it still cannot read the AEAD payloads. Prefer a
  relay endpoint that terminates TLS itself, or accept and document the CDN as a trusted
  relay component.
- **Local mode:** `http://` is allowed only on loopback/localhost. A non-loopback local
  relay or registry still needs TLS; a self-signed certificate requires an explicit
  `--insecure-local` flag, prints a warning, and is refused in production.
- **Certificate rotation:** the relay publishes overlapping certs during rotation; the CLI
  does not pin a leaf certificate, only an optional SPKI hash; an expired cert is a hard
  failure.

### 4.12 Registry and image security

#### 4.12.1 Trust chain

```text
release signing key (offline/HSM)
        │ signs
        ▼
release manifest { deploymentVersion, uiVersion, protocolVersion, images[], commit, sbom }
        │ pins
        ▼
image digest (repo@sha256:…) ──► registry blob ──► node image store
        │ verifies
        ▼
signature (cosign keyless or key-based) + SBOM/provenance
```

- The CLI embeds the release public key(s) and verifies the manifest before resolving any
  image. The relay may serve the manifest, but the signature is checked against the
  embedded key, not a relay-provided key.
- Every image is referenced by digest (`repo@sha256:<64 hex>`), never a floating tag.
  `docker pull repo@digest` is used; after pull, `docker image inspect` `RepoDigests` must
  contain the expected digest. Version tags are documentation only.
- Verify the image signature (cosign) and, where available, the SBOM/provenance attestation.
  Refuse on a missing/invalid signature in production. Local builds are unsigned and are
  marked `source=local-build`; production never accepts them (§4.13).
- Third-party images (Postgres, Redis, Traefik, nginx door) are mirrored into the platform
  registry with a digest and a signature; do not depend on an upstream tag that can move or
  disappear. Pin `nginx:1.27-alpine`-style version tags by digest in the manifest.
- Private registries: TLS verification on; per-host credentials; `X-Registry-Auth` only to
  the matching host; never log the header; never put a credential in an image reference;
  do not mount `~/.docker/config.json` into build containers. The fleet's encrypted column
  and `authForImage` seam are the model
  (`apps/api/tier/fleet/src/modules/providers/registry/services/registries.service.ts:28-31,345-380`).
- Scanning: Trivy/Grype in CI and on the node; fail the release on a critical CVE policy;
  record the scanner result in the manifest/SBOM. Admission on the node refuses an image
  whose digest is not in the manifest.
- Builds: production `--build` is a supply-chain bypass; it is allowed only for
  `DEPLOYER_ENV=local` (or an explicit `--allow-local-build` that marks the run unsafe).
  BuildKit secrets for tokens; no secrets in layers; `docker history` audit; non-root
  runtime; read-only rootfs where possible; drop capabilities.

#### 4.12.2 `deployer status` / `doctor` provenance

Both commands must print:

```text
env: production
image source: registry
release: 34.2.7 (manifest sha256:…, signature ok)
ui: 34-1 (sha256:…, protocol 4)
images: bff@sha256:…, web@sha256:…, orchestrator@sha256:…, node-agent@sha256:…
```

In local mode, `source: local-build`, `release: local`, `dirty: true|false`, and the
commit/build time. A local build must be visibly different from a release; an operator must
never mistake one for the other.

### 4.13 Stack alignment: oRPC, WebSocket, and SSE

This section is binding for reports 06/07/08/09, per
[`00-stack-alignment.md`](./00-stack-alignment.md). It adds only the security constraints.

#### 4.13.1 Tunnel

- The CLI is an oRPC **client** over one persistent WebSocket to the relay. Use
  `RPCLink` from `@orpc/client/websocket` and the existing
  `openWebSocketConnection`/`pooledLink` helper
  (`packages/mesh/client/src/websocket-link.ts`), not a new `WebSocket` class.
- The relay is an oRPC **server** using `RPCHandler` behind the generalized
  `attachOrpcWebSocket` extracted from `attachMeshWebSocket`
  (`packages/mesh/server/src/mesh-websocket.ts`). Keep `attachMeshWebSocket` as a thin mesh
  wrapper; do not fork the hardening.
- **The tunnel credential is `Authorization: Bearer <credential>` on the upgrade.** Never a
  query parameter, never a subprotocol, never a cookie. A Node client can set the header;
  a browser cannot, which is why a browser must never present the tunnel credential.
- Reuse: `maxPayload` 1 MiB, `maxConnections`, keepalive 15 s, `inFlight` tracking,
  `handler.close` on socket close, `drain(deadline)`, 401/503 before upgrade, no credential
  echo. Add per-session connection caps and a shared-store rate limiter on top.
- The tunnel carries unary oRPC calls (`session.command`, `session.publish`) and event
  iterators (`session.commands`). No `ws.on('message')` JSON switch, no custom frame
  envelope, no `socket.io`.

#### 4.13.2 Browser commands and events

- Commands are unary oRPC HTTP calls (or unary WS calls if the browser chooses WS). Use the
  typed contract; no `fetch()` with a hand-built body for a platform operation.
- Events are oRPC event iterators: `eventIterator`/`observable`/`streamed` in the contract,
  `StreamLinkPlugin`/`ObservableLinkPlugin` on the client. Over HTTP they travel as SSE; the
  UI never sees raw SSE framing.
- The browser's relay credential is a `__Host-` HttpOnly cookie issued by the relay, sent
  automatically on HTTP and on a WS upgrade. If the browser uses SSE, the cookie is the
  auth; if it uses WS, the cookie plus `Origin` is the auth. Never a token in the URL.
- The CLI's local session contract and the relay contract are separate routers, but they
  share the same payload schemas and `PROTOCOL_VERSION`. Do not duplicate Zod schemas.

#### 4.13.3 HTTP+SSE vs WebSocket RPC: security differences

| Concern           | HTTP + SSE                                                                                                                                        | WebSocket RPC                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Authentication    | per request; cookie or bearer; `EventSource` cannot set headers, so use a cookie or a `fetch` stream                                              | at upgrade; cookie (browser) or `Authorization` (CLI); `Origin` check mandatory because a browser sends cookies on cross-site WS |
| CSRF              | a cross-site `GET` can open an SSE stream if the cookie is `SameSite=None`; use `SameSite=Lax/Strict`, exact `Origin`, and no state change on GET | no CORS preflight; a malicious page can open a WS with the user's cookies (CSWSH). Exact `Origin` allowlist is the control.      |
| Reconnect         | `Last-Event-ID`/`sequence`; authorize the resume point against the session; do not serve another session's events                                 | oRPC reconnect; replay from the last `seq`; per-call context must be revalidated, not inherited forever from the upgrade         |
| Proxies/logs      | URLs and query strings are logged; never put a token there; disable buffering/compression                                                         | upgrade path/host is logged; headers may be logged by a proxy; do not put the credential in a query/subprotocol                  |
| Size/backpressure | per-event cap; heartbeat; idle timeout; server buffers can grow                                                                                   | `maxPayload` 1 MiB; per-connection queue; `drain`; close slow consumers                                                          |
| Compression       | SSE + secrets + attacker input can be a BREACH surface; use `identity` on authenticated streams                                                   | disable `permessage-deflate` on the tunnel                                                                                       |
| Failure semantics | a dropped stream is a reconnect; a 401/403 is terminal                                                                                            | a close code is a reconnect/do-not-reconnect signal; a 401 at upgrade is terminal                                                |

Both transports carry the same oRPC contracts and the same E2E envelopes. The security
difference is in how the browser is authenticated and how the connection is abused, not in
the payload format.

### 4.14 Dual-mode impact

The mode is a **CLI/host** fact, not a relay/UI fact. The relay and the UI may display it;
they may not set it.

| Control               | `production`                                                                                   | `local`                                                                                                                        | Rule                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Mode selection**    | `DEPLOYER_ENV=production` (default)                                                            | `DEPLOYER_ENV=local` (explicit flag/env)                                                                                       | Never inferred from `node_config`, the relay, the UI, or a URL. `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` remain `swarm                                                                                                  | compose` and are not aliased (report 12 C1). |
| **Relay**             | hosted `wss://` + TLS; no loopback/private target unless `--allow-private-relay`               | local relay or direct CLI session bridge on loopback; TLS optional only on loopback                                            | Production refuses `http://`, `ws://`, `localhost`, `127.0.0.1`, RFC1918, `.local`, or an IP with a bad certificate. Local may use `http://127.0.0.1` but never disables TLS verification for a non-loopback host. |
| **Claim**             | CLI-generated, per-run, 256-bit, fragment, single-use, terminal approval                       | **same**                                                                                                                       | Local does **not** disable the claim. The legacy compose path may keep `SETUP_CLAIM_TOKEN`, but it must be one value both the edge and orchestrator verify.                                                        |
| **Secret sealing**    | mandatory for every credential field; local prompt by default                                  | **same**                                                                                                                       | Loopback is not a trust boundary: the setup container is a separate process. A local compromise must not get plaintext. `cli-prompt` is still the default for admin/DB/join.                                       |
| **E2E payloads**      | `opaque` by default                                                                            | `opaque` by default; `structured` allowed for debugging                                                                        | A local debug mode may expose non-secret payloads to the local relay, but never credentials, and it is off in production.                                                                                          |
| **Origin checks**     | exact `https://<ui-version>.<domain>`; no wildcard                                             | exact `http://localhost:<port>`/`http://setup.<prefix>.deployer.localhost`; no wildcard                                        | Local allows `http://` only on loopback/localhost; it still rejects `null` and other hosts.                                                                                                                        |
| **Images**            | registry, digest-pinned, signed, SBOM; no `--build`                                            | locally built **production** images (prod Dockerfiles), digest-provenance, unsigned allowed only with `--allow-unsigned-local` | Production + `local-build` is refused (`DEPLOYER_MODE_CONFLICT`). Local never claims a release signature; `status`/`doctor` show `local-build`.                                                                    |
| **Registry**          | TLS verify; no `DEPLOYER_INSECURE_REGISTRY`; private auth per host                             | local registry may be `http://127.0.0.1:<port>` with `DEPLOYER_INSECURE_REGISTRY=1`                                            | Production refuses insecure registry; local records it.                                                                                                                                                            |
| **Local session API** | not exposed to the hosted UI; the CLI still uses a loopback/socket bridge for the orchestrator | Unix socket/loopback, per-process token, Host/Origin checks                                                                    | Production must not publish the bridge. A hosted UI never calls `localhost`.                                                                                                                                       |
| **TLS**               | required end-to-end; HSTS; cert validation; no `DEPLOYER_TLS_INSECURE`                         | loopback HTTP allowed; a non-loopback local relay still needs TLS                                                              | `DEPLOYER_TLS_INSECURE=true` is refused in production (report 12 error `DEPLOYER_TLS_INSECURE_REFUSED`).                                                                                                           |
| **Logging**           | redacted, no payloads                                                                          | redacted; debug may add non-secret detail                                                                                      | A debug flag never disables redaction.                                                                                                                                                                             |

#### 4.14.1 Production must not silently trust local artifacts

- `DEPLOYER_ENV=production` + `DEPLOYER_IMAGE_SOURCE=local-build` is a hard error
  (`DEPLOYER_MODE_CONFLICT`), unless the operator passes `--allow-local-build` **and** the run
  is marked `provenance=local-unsigned`; even then it is not a release and `status`/`doctor`
  say so.
- A local build has a digest (image ID / repo digest) and is recorded; it is not signed with
  the release key. Never let a local build be promoted to a release or served to another
  node.
- Production refuses a relay/registry URL that resolves to loopback/private space unless the
  operator explicitly opted into an on-prem deployment (`--allow-private-endpoints`); the
  check is on the resolved address, not just the string.
- The UI displays mode/provenance from the CLI's authenticated session, not from its own
  URL. A malicious relay can lie to the UI; the terminal is the truth.

#### 4.14.2 Local must not weaken the secret/claim model

- The claim is still required, single-use, and TTL-bound. "It's localhost" is not an
  authorization.
- Secrets are still sealed or terminal-prompted. The local setup container is another
  process with its own network namespace and a possible compromise; it must not receive
  plaintext credentials.
- The local relay/bridge still authenticates the CLI and browser, checks `Origin`/`Host`,
  enforces size/rate limits, and redacts. It may relax **TLS** (loopback only) and **image
  signatures** (local builds), not authorization.
- `DEPLOYER_ENV=local` cannot be set by the relay/UI or read from `node_config`; it is a
  process/flag fact. A session created with `mode=production` presented to a local relay is
  rejected by the relay's mode check; the reverse is rejected too. The claim token is random
  and carries no mode; the `mode` field is what the relay checks.

#### 4.14.3 Mode-specific threat cases

| Threat                   | Production case                                              | Local case                                                            | Control                                                               |
| ------------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Malicious relay          | hosted relay sees metadata/ciphertext; can DoS/substitute UI | local relay may be a developer process or a compromised local service | same E2E + terminal approval; local relay still authenticates         |
| Compromised UI/CDN       | CDN serves malicious JS; reads typed secrets                 | local static files can be modified by another local user              | local prompt + apply code; file permissions/checksum; CSP             |
| Stolen claim             | attacker pairs first                                         | attacker on the same machine pairs                                    | terminal approval; single-use; TTL; audit                             |
| Stolen tunnel credential | attacker attaches as CLI; gets ciphertext/DoS                | local process reads the loopback token                                | one connection; AEAD events; token file `0600`; short TTL             |
| Network attacker         | TLS/BGP/DNS/cert                                             | DNS rebinding to loopback; ARP on a shared host                       | TLS/HSTS/CT; Host/Origin/token checks; no `0.0.0.0`                   |
| Local hostile process    | n/a                                                          | reads `~/.config`, the loopback port, or the socket                   | `0600`/`0700`, peer UID, no world-readable logs, OS keychain          |
| Registry compromise      | tag swap/malicious image                                     | local registry tag reuse / local build substitution                   | digest+sig; local provenance; no silent promotion                     |
| Node compromise          | platform secret + Docker socket                              | same, plus dev machine malware                                        | rotation, short-lived claims, network segmentation; no hosted control |

---

## 5. Contracts and schemas

The full protocol is report 06's; the relay API is report 07's; the local session
API is report 09's. This section defines the **security-bearing** shapes those
reports must include. They live in `packages/configurator-protocol/src/security/`
and are re-exported by the contracts; do not duplicate them in `apps/cli`,
`apps/setup`, or `apps/relay`.

### 5.1 Security envelope

```ts
// packages/configurator-protocol/src/security/envelope.ts
import z from 'zod/v4'

const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/)

export const envelopeMetaSchema = z
    .object({
        v: z.literal(1),
        sessionId: z.string().min(22).max(64),
        /** Relay-visible routing/rate-limit class; never the payload. */
        kind: z.enum([
            'session.hello',
            'session.paired',
            'session.snapshot',
            'configuration.update',
            'configuration.validate',
            'configuration.accepted',
            'configuration.validation',
            'implementation.start',
            'implementation.cancel',
            'implementation.started',
            'implementation.progress',
            'implementation.log',
            'implementation.completed',
            'implementation.failed',
            'session.ping',
        ]),
        /** commandId for commands, eventId for events. UUIDv4 or 128-bit base64url. */
        id: z.string().min(16).max(64),
        /** Monotonic per producer, starting at 1. */
        seq: z.number().int().positive(),
        revision: z.number().int().nonnegative(),
        /** Epoch ms; a receiver rejects a clock skew > 60 s. */
        expiresAt: z.number().int().positive(),
    })
    .strict()

export const sealedEnvelopeSchema = z
    .object({
        meta: envelopeMetaSchema,
        /** 12-byte base64url AES-GCM nonce. */
        nonce: base64url.length(16),
        /** AES-256-GCM ciphertext + tag, base64url; the AAD is canonical(meta). */
        ciphertext: base64url.max(350_000),
    })
    .strict()

export type EnvelopeMeta = z.infer<typeof envelopeMetaSchema>
export type SealedEnvelope = z.infer<typeof sealedEnvelopeSchema>
```

`canonical(meta)` is a deterministic JSON serialization (sorted keys, no whitespace,
UTF-8). Do not rely on `JSON.stringify` object insertion order from untrusted input.
The relay validates `envelopeMetaSchema` and the ciphertext length; it cannot validate
the tag. The CLI/UI validate the tag and the inner payload.

### 5.2 Sealed field

```ts
// packages/configurator-protocol/src/security/fields.ts
export const secretFieldSchema = z.enum([
    'admin.password',
    'database.url',
    'join.token',
    'join.meshToken',
    'registry.password',
])

export const sealedSecretSchema = z.discriminatedUnion('alg', [
    z
        .object({ alg: z.literal('cli-prompt'), field: secretFieldSchema })
        .strict(),
    z
        .object({
            alg: z.literal('x25519-hkdf-sha256-aes-256-gcm'),
            v: z.literal(1),
            keyId: z.string().min(1).max(128),
            ephemeralPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
            ciphertext: z
                .string()
                .regex(/^[A-Za-z0-9_-]+$/)
                .max(22_000),
            aad: z
                .object({
                    sessionId: z.string().min(22).max(64),
                    revision: z.number().int().nonnegative(),
                    field: secretFieldSchema,
                    commandId: z.string().min(16).max(64),
                    expiresAt: z.number().int().positive(),
                })
                .strict(),
        })
        .strict(),
])
```

Report 10's `SetupConfigurationUpdate.secrets` is the right place for these; its
`SealedSecret` union should be replaced by this one (C3). `cli-prompt` means the CLI
already holds the value or will prompt at apply; the engine records
`secrets.adminPassword = 'provided'` and never sees the plaintext until the CLI calls
`session.apply`.

### 5.3 Claim and pairing

```ts
// packages/configurator-protocol/src/security/claim.ts
export const sessionCreateInputSchema = z
    .object({
        /** CLI-generated 256-bit id; the relay rejects a duplicate. */
        sessionId: z.string().min(22).max(64),
        uiVersion: z.string().min(1).max(64),
        protocolVersion: z.number().int().positive(),
        deploymentVersion: z.string().min(1).max(64),
        mode: z.enum(['production', 'local']),
        /** Optional abuse-control commitment; never the token. */
        claimCommitment: z
            .string()
            .regex(/^[A-Za-z0-9_-]{43}$/)
            .optional(),
        cliPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        cliNonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        keyMac: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        ttlMs: z
            .number()
            .int()
            .positive()
            .max(2 * 60 * 60 * 1000)
            .optional(),
    })
    .strict()

export const sessionHelloInputSchema = z
    .object({
        sessionId: z.string().min(22).max(64),
        uiVersion: z.string().min(1).max(64),
        protocolVersion: z.number().int().positive(),
        cliNonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        browserNonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        browserPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        claimProof: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    })
    .strict()

export const sessionPairedSchema = z
    .object({
        sessionId: z.string().min(22).max(64),
        cliPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        fingerprint: z.string().regex(/^[0-9A-F]{8}$/),
        proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    })
    .strict()
```

The transcript strings are constants (`"deployer/configurator/claim/v1"`, etc.) and
must be identical on both sides; put them in one exported module, not duplicated
literals. The HMAC covers the canonical concatenation, not a JSON object whose key
order can vary.

### 5.4 Relay procedures

```ts
// packages/contracts/configurator/relay.contract.ts (sketch; report 07 owns the full router)
export const relayContract = oc.router({
    session: {
        create: /* unary */,
        describe: /* unary; public key, nonce, keyMac, versions; no secret */,
        code: /* unary; codeProof + browser key; returns the claim sealed to it */,
        hello: /* unary, opaque */,
        command: /* unary, sealedEnvelope */,
        publish: /* unary, sealedEnvelope */,
        commands: /* eventIterator, CLI side */,
        events: /* eventIterator, browser side */,
        snapshot: /* unary, opaque */,
        revoke: /* unary */,
        health: /* unary */,
    },
})
```

The relay's input schemas are `sealedEnvelopeSchema` (plus a `kind`/size header it can
read). It must not import the setup contract or the entity schemas; if it needs the
`kind` enum, import the protocol package's enum only.

### 5.5 Error codes

| Code                         | HTTP/WS | Meaning                                         | Client behavior                                          |
| ---------------------------- | ------- | ----------------------------------------------- | -------------------------------------------------------- |
| `SESSION_NOT_FOUND`          | 404     | unknown/expired session                         | stop; print "run `deployer start`"                       |
| `SESSION_EXPIRED`            | 410     | idle/absolute TTL passed                        | stop; no retry with the same credential                  |
| `SESSION_REVOKED`            | 410     | CLI/operator revoked                            | stop                                                     |
| `SESSION_CONFLICT`           | 409     | another CLI/browser owns the session            | do not steal; explicit transfer only                     |
| `CREDENTIAL_INVALID`         | 401     | bad/expired tunnel credential or browser cookie | re-auth/re-pair                                          |
| `ORIGIN_REFUSED`             | 403     | `Origin`/`Host` mismatch                        | terminal; do not retry                                   |
| `CLAIM_INVALID`              | 403     | wrong/unknown claim                             | generic message; count the attempt                       |
| `CLAIM_EXPIRED`              | 410     | claim past its TTL                              | `deployer setup link --rotate`                           |
| `CLAIM_ALREADY_USED`         | 410     | single-use claim consumed                       | re-pair/rotate                                           |
| `PAIRING_RATE_LIMITED`       | 429     | too many attempts                               | back off; print the retry-after                          |
| `PROTOCOL_MISMATCH`          | 426     | UI/protocol version unsupported                 | update the UI/CLI; no fallback                           |
| `PAYLOAD_TOO_LARGE`          | 413     | envelope over the cap                           | drop; log the size, not the body                         |
| `SCHEMA_INVALID`             | 400     | envelope/metadata invalid                       | drop; no partial apply                                   |
| `REPLAY_REJECTED`            | 409     | duplicate/old `seq` or nonce                    | return the cached result for a duplicate; otherwise drop |
| `SEALED_PAYLOAD_INVALID`     | 400     | AEAD tag/AAD/expiry failed                      | re-prompt; no apply                                      |
| `SEALED_PAYLOAD_EXPIRED`     | 410     | sealed field past `expiresAt`                   | re-seal                                                  |
| `SECRET_PROMPT_REQUIRES_TTY` | 6 (CLI) | local prompt needed but no TTY                  | use `--sealed`/`*_FILE` or run interactively             |
| `TERMINAL_CONFIRM_REQUIRED`  | 6 (CLI) | apply needs the terminal code                   | print the code; do not apply                             |
| `RELAY_UNREACHABLE`          | 7 (CLI) | DNS/TLS/connection failure                      | bounded retry; never insecure fallback                   |
| `RELEASE_SIGNATURE_INVALID`  | 8 (CLI) | manifest/image signature failed                 | refuse; do not run                                       |
| `IMAGE_DIGEST_MISMATCH`      | 8 (CLI) | pulled digest != manifest                       | remove the image; refuse                                 |
| `MODE_CONFLICT`              | 2 (CLI) | production + local artifact/loopback relay      | fix the mode; do not fall back                           |

Error messages are generic at the relay; the CLI/UI add the actionable detail. Never echo
a claim, a token, a cookie, a database URL, or a payload.

### 5.6 Snapshot and event projection

```ts
export const setupSnapshotSchema = z
    .object({
        sessionId: z.string(),
        revision: z.number().int().nonnegative(),
        phase: z.enum([
            'idle',
            'editing',
            'validating',
            'implementing',
            'completed',
            'failed',
        ]),
        /** Non-secret only; `databaseUrl` is host/port/db, never userinfo. */
        configuration: setupConfigurationViewSchema,
        implementation: implementationViewSchema.nullable(),
        secrets: z
            .object({
                adminPassword: z.enum(['missing', 'provided']),
                databaseUrl: z.enum(['missing', 'provided']),
                joinToken: z.enum(['missing', 'provided']),
            })
            .strict(),
    })
    .strict()
```

`setupConfigurationViewSchema` is an allowlist projection. It must not be
`z.record(z.string(), z.json())`; adding a field to the engine's internal configuration
must not silently add it to the wire. `secrets` carries presence, never values.

### 5.7 Local session API

```ts
export const LOCAL_SESSION_HEADER = 'x-deployer-local-session'
export const LOCAL_SESSION_TOKEN_HEADER = 'authorization' // Bearer
export const localSessionAuthSchema = z
    .object({
        token: z.string().min(43),
        origin: z.string().url().optional(),
    })
    .strict()
```

The local API uses the same `sealedEnvelopeSchema`/session contract; the transport is
HTTP unary + SSE, or oRPC WS over the Unix socket/loopback. The token is not a JWT and
has no claims; it is a per-process bearer compared in constant time.

### 5.8 Release manifest

```ts
// packages/configurator-protocol/src/security/release.ts (or the versioning package, report 11)
export const releaseManifestSchema = z
    .object({
        v: z.literal(1),
        deploymentVersion: z.string().min(1),
        uiVersion: z.string().min(1),
        protocolVersion: z.number().int().positive(),
        commit: z.string().regex(/^[0-9a-f]{7,40}$/),
        builtAt: z.string().datetime(),
        source: z.enum(['registry', 'local-build']),
        images: z.record(
            z.string(),
            z
                .object({
                    ref: z.string().min(1),
                    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/i),
                    signature: z.string().optional(),
                    sbom: z.string().optional(),
                })
                .strict()
        ),
        signature: z.string().min(1),
    })
    .strict()
```

The manifest is signed as canonical bytes; the signature is detached or an enveloping
signature with a key id. The CLI embeds the public key(s) and a key-id -> key map; a
manifest signed by an unknown key is refused. `source=local-build` is only valid in
`DEPLOYER_ENV=local`.

---

## 6. Module/file layout

Exact paths are proposals; reports 06/07/09 may rename the transport files, but the
security-bearing modules belong here.

| Path                                                                    | Responsibility                                                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/configurator-protocol/src/security/envelope.ts`               | `EnvelopeMeta`, `SealedEnvelope`, canonicalization, AEAD helpers (pure)                            |
| `packages/configurator-protocol/src/security/claim.ts`                  | `sessionCreateInput`, `sessionHelloInput`, `sessionPaired`, transcript constants, fingerprint      |
| `packages/configurator-protocol/src/security/fields.ts`                 | `SecretField`, `SealedSecret`, `cli-prompt`                                                        |
| `packages/configurator-protocol/src/security/release.ts`                | release-manifest schema and signature verification helpers (report 11 may own the file)            |
| `packages/contracts/configurator/relay.contract.ts`                     | relay oRPC router; opaque envelopes; `standardDomainErrorContracts`                                |
| `packages/contracts/configurator/local.contract.ts`                     | local session API router (report 09 may own the name)                                              |
| `apps/cli/src/security/claim.ts`                                        | claim generation/hash, `0600` state file, terminal approval, single-use                            |
| `apps/cli/src/security/session-key.ts`                                  | ephemeral X25519, HKDF/AES-GCM, nonce/command replay cache, zeroization                            |
| `apps/cli/src/security/redactor.ts`                                     | `SecretRegistry`, `redactSecrets`, `redactDeep`, log-injection guard                               |
| `apps/cli/src/security/credential-store.ts`                             | `0600`/keychain credential store, `O_NOFOLLOW`, atomic write, no cookies                           |
| `apps/cli/src/security/local-session-auth.ts`                           | Host/Origin/token/custom-header checks for the local API                                           |
| `apps/cli/src/tunnel/*`                                                 | oRPC WS client, `Authorization` upgrade header, reconnect/backpressure (report 08)                 |
| `apps/relay/src/security/upgrade-auth.ts`                               | Bearer parsing at upgrade, constant-time hash lookup, one-connection rule                          |
| `apps/relay/src/security/origin-policy.ts`                              | exact UI origin per `uiVersion`; reject `null`/cross-origin; same-origin GET uses `Sec-Fetch-Site` |
| `apps/relay/src/security/rate-limit.ts`                                 | shared-store token buckets per IP/session/credential                                               |
| `apps/relay/src/security/audit.ts`                                      | metadata-only audit events, hash chain                                                             |
| `apps/relay/src/security/session-store.ts`                              | TTL, ciphertext-only persistence, revocation, no payloads                                          |
| `apps/relay/src/security/tls.ts`                                        | TLS config, HSTS, cookie attributes                                                                |
| `apps/setup/src/lib/security/fragment.ts`                               | read/strip `#s`/`#pair`/`#fp`, no analytics, no service worker                                     |
| `apps/setup/src/lib/security/seal.ts`                                   | browser WebCrypto X25519 + HKDF + AES-GCM, claim proof                                             |
| `apps/setup/src/lib/security/fingerprint.ts`                            | display/compare the CLI key fingerprint                                                            |
| `apps/setup/src/lib/server/claim.ts`                                    | **change**: derived browser cookie, hash-only state, no token in the cookie (legacy local path)    |
| `apps/setup/src/proxy.ts`                                               | **change**: legacy local edge only; hosted UI has no claim guard                                   |
| `apps/api/shared/src/core/modules/setup/setup-claim.ts`                 | **change**: per-run random claim/hash, not `AUTH_SECRET`; or delete the derivation                 |
| `apps/api/shared/src/core/modules/setup/handoff-ticket.ts`              | optional one-time dashboard ticket (new)                                                           |
| `apps/api/tier/bff/src/modules/setup/controllers/handoff.controller.ts` | optional ticket exchange (new)                                                                     |
| `packages/config/env/src/deployer.ts`                                   | CLI env schema (report 12); add the security keys from §7                                          |
| `packages/config/env/src/index.ts`                                      | API env schema; add `DEPLOYER_ENV`/`IMAGE_SOURCE`/release keys (report 12)                         |

The setup app's `apps/setup/AGENTS.md` says it holds no state and no Docker socket. The
hosted artifact must contain **no** claim guard, no proxy, and no auth route; those are
local-mode/legacy only. The security modules above are pure or browser-side; the CLI and
relay own the enforcement.

---

## 7. Configuration/env

Report 12 owns the full `deployerEnvSchema` and the precedence rules. This table lists the
security keys that schema must include; defaults are recommendations, not a second
contract. The rule is: **CLI flag > process env > state file > derived default**, and a
security key is never read from `node_config`, the relay, or the UI.

| Variable                                | Default                                                     | `production`                            | `local`                                                              | Notes                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_ENV`                          | `production`                                                | `production`                            | `local`                                                              | The only mode switch. Never aliased to `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` (report 12 C1).               |
| `DEPLOYER_IMAGE_SOURCE`                 | derived: `registry` for production, `local-build` for local | `registry` only                         | `local-build` allowed                                                | `production` + `local-build` is `DEPLOYER_MODE_CONFLICT` unless `--allow-local-build` and marked unsafe. |
| `DEPLOYER_RELAY_URL`                    | `manifest.relayUrl`                                         | `wss://…` with TLS                      | unset (direct) or `ws://127.0.0.1:<port>`                            | Production refuses loopback/private/`http` unless `--allow-private-relay`.                               |
| `DEPLOYER_SETUP_URL`                    | `manifest.setupUrl`                                         | hosted static UI origin                 | `http://setup.<prefix>.deployer.localhost` / `http://127.0.0.1:3016` | Browser URL; not the CLI's contract URL.                                                                 |
| `DEPLOYER_SETUP_CONTRACT_URL`           | local orchestrator/setup proxy                              | `http://127.0.0.1:3100` (loopback only) | `http://setup.<host>` or `http://127.0.0.1:3100`                     | The CLI's local setup contract; never the CDN.                                                           |
| `DEPLOYER_SESSION_BIND`                 | `127.0.0.1:3010`                                            | loopback only                           | `127.0.0.1:3010` or a Unix socket                                    | The CLI bridge. Never `0.0.0.0`, never `3100`.                                                           |
| `DEPLOYER_SESSION_URL`                  | `http://127.0.0.1:3010`                                     | loopback only                           | loopback                                                             | A consumer URL, not a public endpoint.                                                                   |
| `DEPLOYER_LOCAL_SESSION_SOCKET`         | `$XDG_RUNTIME_DIR/deployer/session.sock`                    | unset (no bridge)                       | optional socket path                                                 | Preferred over TCP. `0600`.                                                                              |
| `DEPLOYER_LOCAL_SESSION_TOKEN_FILE`     | `$XDG_RUNTIME_DIR/deployer/session.token`                   | unset                                   | optional                                                             | `0600`; read once; rotate per process.                                                                   |
| `DEPLOYER_CLAIM_TTL_MS`                 | `3_600_000`                                                 | <= `86_400_000`                         | <= `86_400_000`                                                      | Single-use; expires on first claim/apply.                                                                |
| `DEPLOYER_SESSION_IDLE_MS`              | `300_000`                                                   | same                                    | same                                                                 | No command/event/heartbeat.                                                                              |
| `DEPLOYER_SESSION_MAX_MS`               | `3_600_000`                                                 | same; `7_200_000` while implementing    | same                                                                 | Absolute; implementation extends to 2 h.                                                                 |
| `DEPLOYER_PAIRING_MAX_ATTEMPTS`         | `5`                                                         | same                                    | same                                                                 | Per session; then a new code/link is required.                                                           |
| `DEPLOYER_REQUIRE_TERMINAL_CONFIRM`     | `true`                                                      | `true`                                  | `true` (may `--yes`)                                                 | The apply code. A production `--yes` is audited.                                                         |
| `DEPLOYER_RELEASE_PUBLIC_KEY` / `_FILE` | embedded key id(s)                                          | required                                | optional                                                             | Manifest/image signature verification. `_FILE` wins.                                                     |
| `DEPLOYER_ALLOW_UNSIGNED_IMAGES`        | `false`                                                     | refused                                 | allowed with a warning                                               | Production refuses; local records `local-unsigned`.                                                      |
| `DEPLOYER_INSECURE_REGISTRY`            | `false`                                                     | refused                                 | allowed for `127.0.0.1` only                                         | Production refuses; local records it.                                                                    |
| `DEPLOYER_TLS_INSECURE`                 | `false`                                                     | refused                                 | allowed only for loopback                                            | Report 12 error `DEPLOYER_TLS_INSECURE_REFUSED`.                                                         |
| `DEPLOYER_TOKEN`                        | unset                                                       | CI only                                 | CI only                                                              | Prefer `DEPLOYER_TOKEN_FILE`; never argv; warn if the env is world-readable.                             |
| `DEPLOYER_TOKEN_FILE`                   | unset                                                       | CI                                      | CI                                                                   | `0600` file; read once.                                                                                  |
| `DEPLOYER_RELAY_PAYLOAD`                | `opaque`                                                    | `opaque`                                | `opaque` or `structured`                                             | `structured` is a debug mode; never credentials.                                                         |
| `SETUP_CLAIM_TOKEN`                     | installer/CLI minted                                        | legacy compose only                     | legacy compose only                                                  | Not read by the hosted relay; rotate/delete after pairing.                                               |
| `AUTH_SECRET`                           | generated on the node                                       | platform secret                         | platform secret                                                      | Never in the relay; no longer the claim derivation.                                                      |

**Precedence and refusal rules**

1. A CLI flag wins for one run; it is printed in `status`/`doctor` with its source
   (`flag`, `env`, `state`, `default`).
2. `DEPLOYER_ENV` is resolved before anything else. It is never changed by
   `DEPLOYER_IMAGE_SOURCE`, a relay URL, a UI field, or `node_config`.
3. `DEPLOYER_ENV=production` refuses: `local-build` (unless explicitly allowed and marked),
   `http://`/`ws://` relay or registry, loopback/private resolved endpoints (unless
   `--allow-private-endpoints`), `DEPLOYER_TLS_INSECURE=true`, unsigned images,
   `DEPLOYER_INSECURE_REGISTRY=true`, and a missing release public key.
4. `DEPLOYER_ENV=local` does not read the hosted release manifest by default; it may use
   `manifest.local.json`/the local build. It still requires the claim, sealing, origin
   checks, and the local token.
5. `*_FILE` wins over the inline value; a declared but unreadable file is a boot failure,
   not an empty secret (the `withSecretFiles` pattern in
   `docs/architecture/secrets-lifecycle.md` §7).
6. Local-only switches are refused in production by construction, not by convention; the
   error names the variable and the reason.

---

## 8. End-to-end flows

Each flow names the security checkpoints. The UI/CLI message names follow reports 06/10;
the security envelope is the one in §5.

### 8.1 First run — production, hosted UI

```text
operator terminal                 CLI                         relay                    browser/UI
      │                            │                            │                          │
      │  deployer start            │                            │                          │
      │───────────────────────────►│                            │                          │
      │                            │ generate sessionId, claim,  │                          │
      │                            │ X25519, nonce; hash 0600   │                          │
      │                            │ session.create (no claim)  │                          │
      │                            │───────────────────────────►│                          │
      │                            │<── sessionId, tunnelUrl, ──│                          │
      │                            │    tunnelCredential, exp   │                          │
      │                            │ WSS Authorization: Bearer  │                          │
      │                            │───────────────────────────►│                          │
      │  print URL#pair=…&fp=…     │                            │                          │
      │<───────────────────────────│                            │                          │
      │                            │                            │<── GET static UI ────────│
      │                            │                            │<── session.hello ────────│
      │                            │<── opaque hello ───────────│                          │
      │  "browser <ip> wants to    │                            │                          │
      │   pair (fp …). Allow?"     │                            │                          │
      │───────────────────────────►│                            │                          │
      │                            │ verify claim/proof;        │                          │
      │                            │ derive E2E; zeroize claim  │                          │
      │                            │──── session.paired (AEAD) ►│─────────────────────────►│
      │                            │                            │  __Host- cookie issued   │
      │                            │<── sealed config.update ───│<── sealed config.update ─│
      │                            │ validate locally           │                          │
      │                            │<── sealed apply ───────────│<── sealed apply ─────────│
      │  "apply revision 3? code   │                            │                          │
      │   4821, hash a1b2c3d4"     │                            │                          │
      │───────────────────────────►│                            │                          │
      │                            │ check code + revision;     │                          │
      │                            │ call local orchestrator    │                          │
      │                            │──── AEAD progress ────────►│─────────────────────────►│
      │                            │ write node_config; complete│                          │
      │                            │ revoke/expire session      │                          │
      │  print dashboard URL       │                            │                          │
```

Checkpoints: (a) claim never crosses the relay; (b) the CLI verifies the browser's HMAC
before sending a snapshot; (c) the terminal approves pairing; (d) the apply code gates
execution of `implementation.start`; (e) every payload is AEAD; (f) the session is
revoked/expired and the claim is deleted.

### 8.2 Join — remote node

1. The operator gets a join token from the fleet UI (or another node's terminal). The
   token is a credential: it is single-use, TTL-bound, and carries no secret
   (`packages/contracts/node-agent/mesh/roster/token.ts:8-40`).
2. `deployer join <url>` prompts for the token on the terminal (or reads
   `--join-token-file`); it never sends the token to the relay.
3. The CLI creates the session/claim and pairs the browser exactly as §8.1. The browser
   selects the `remote` strategy and non-secret role; the join token is `cli-prompt` or
   sealed.
4. On apply, the CLI calls the local orchestrator's remote initialization. The node agent
   redeems the token; the enrollment response carries the platform secret and DB URL
   (`apps/api/shared/src/core/modules/setup/services/remote-initialization.service.ts:480-520`).
   Those values stay on the node; the CLI must not put them in an event or a snapshot.
5. The browser sees only `joined`, the swarm id, the agent addresses, and a redacted
   reason. The relay sees only the AEAD envelope.

### 8.3 Restart — configured node

1. `deployer start` reads `node_config` (local SQLite) and the CLI state file.
2. If `setupState=setup_done`, the CLI starts the tier/orchestrator and prints status; it
   creates **no** session and **no** claim. There is no wizard on a configured node
   (`14-orchestrator.md` §14.5; `apps/setup/src/instrumentation.ts` exits 0).
3. If `setup_in_progress`, the CLI reads the run journal, starts a new session, mints a new
   claim (the old one is invalid), and resumes the run idempotently (report 10 §4.2). The
   old browser cannot re-pair without the terminal approval.
4. If the state file is missing/corrupt, the CLI treats the claim as unused only if
   `node_config` says `not_started`; otherwise it refuses to mint and asks the operator to
   inspect the node.

### 8.4 Upgrade — registry path

1. `deployer upgrade` resolves the release manifest, verifies its signature against the
   embedded key, and checks `deploymentVersion`/`uiVersion`/`protocolVersion`.
2. It pulls every image by digest, verifies `RepoDigests`, cosign signature, and SBOM policy.
   A failure is terminal; no fallback to a local build or a tag.
3. It runs preflight, takes a backup, drains the relay session (if any), replaces services
   in order, waits for `/health/ready`, and rolls back on failure.
4. The relay is not involved unless the upgrade re-opens `deployer configure`; that session
   uses the same claim/E2E flow, and the terminal confirmation gates the apply.
5. `status`/`doctor` print the new release/digests and the old ones; `node_config` records
   `deployerVersion` and `upgradedAtVersion`.

### 8.5 Reconnect

1. The CLI's tunnel drops. It reconnects with the same tunnel credential while valid; the
   relay allows one active socket. If the credential expired/revoked, the CLI creates a new
   session and re-pairs (terminal approval).
2. The browser reconnects with the `__Host-` cookie and the `sessionStorage` E2E key; it
   calls `session.snapshot` and resumes the event iterator from the last `seq`.
3. The CLI replays from its bounded buffer; a gap forces a snapshot. A duplicate
   `commandId` returns the cached result; an in-flight implementation is **not** restarted.
4. If the E2E key is lost (tab closed, `sessionStorage` cleared), the browser must re-pair.
   Before apply, `deployer setup re-pair` prints a one-time code; after apply, it is
   refused and the CLI continues locally.
5. A relay restart with a persistent session store keeps the session; the CLI/browser
   reconnect and replay. A relay restart with an in-memory store expires the session; the
   CLI continues the local implementation and prints the terminal status, and the operator
   re-pairs only if the run is still editable.

### 8.6 Local development

1. `DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build deployer start`.
2. The CLI builds/loads the same **production** images from the prod Dockerfiles, records
   `source=local-build`, commit, dirty flag, and digest; it does not use a reduced dev image.
3. The setup container serves the same static UI; `setup-runtime.json` says
   `mode: 'local'`, `transport: { kind: 'orpc-ws', url: 'ws://127.0.0.1:3010/rpc' }`,
   `authProxy: '/api/auth'`, `legacyProxy: true` (report 05 §3.3).
4. The CLI generates the claim and prints the local URL
   `http://setup.<prefix>.deployer.localhost/#s=…&pair=…&fp=…`; the browser pairs through
   the local bridge/socket. The local bridge checks `Host`/`Origin`/token; the setup
   container reaches it over the mounted Unix socket (preferred) or a loopback port with
   the per-process token and an explicit host allowlist.
5. The same E2E sealing applies. The local relay/bridge never receives plaintext
   credentials. TLS is optional only on loopback; a non-loopback local relay still needs
   TLS.
6. `deployer status` prints `env: local`, `image source: local-build`, `release: local`,
   `dirty: true|false`, and the local endpoint; it must be visibly different from a
   production release.

---

## 9. Failure modes

| #   | Symptom                                        | Security behavior                                                                                  | Operator action                                 |
| --- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| F1  | Claim expired                                  | `CLAIM_INVALID`/`CLAIM_EXPIRED`; no pairing; no partial config                                     | `deployer setup link --rotate`                  |
| F2  | Claim already used                             | 410; the first browser keeps the session; no second pair                                           | re-pair only via terminal recovery              |
| F3  | Wrong claim / brute force                      | generic 403; 5/min, 20 total; 15 min lock; audit                                                   | check the terminal/link; wait                   |
| F4  | Relay down before pairing                      | CLI retries with bounded backoff; no insecure fallback; session `created` until TTL                | check `DEPLOYER_RELAY_URL`/TLS; retry           |
| F5  | Relay down after pairing                       | CLI keeps the local implementation; browser shows "waiting"; reconnect/replay; no duplicate apply  | wait/reconnect; check terminal                  |
| F6  | CLI killed before apply                        | session expires; no `node_config` write; no container                                              | `deployer start`; new claim                     |
| F7  | CLI killed during apply                        | in-process provisioning aborts with the orchestrator; journal says `failed`; no auto-resume       | `deployer start`; `session.retry`               |
| F8  | Browser refresh                                | cookie + `sessionStorage` key; snapshot + `seq` replay; no re-pair                                 | none                                            |
| F9  | E2E key lost                                   | `SEALED_PAYLOAD_INVALID`/`pairing required`; no plaintext fallback                                 | re-pair before apply; after apply, sign in      |
| F10 | Session expired mid-implementation             | CLI continues locally; browser gets 410; terminal prints status; no new apply                      | sign in when done; re-pair only if editable     |
| F11 | Duplicate `commandId`/event                    | cached result/idempotent; one apply; duplicate event ignored by `(producer,eventId)`               | none                                            |
| F12 | Replayed old envelope                          | `REPLAY_REJECTED`; no state change; audit                                                          | none                                            |
| F13 | Protocol/UI version mismatch                   | relay 426; CLI exits with versions; no fallback                                                    | update CLI/UI                                   |
| F14 | Relay key substitution                         | browser `keyMac`/proof fails; no seal; terminal shows no pair                                      | deny/retry; report                              |
| F15 | Tunnel credential leaked                       | second connection refused/audited; events are AEAD so no forgery; DoS possible                     | `deployer setup revoke`; new session            |
| F16 | Claim leaked                                   | terminal approval blocks silent pairing; rotate; audit                                             | rotate; check terminal                          |
| F17 | Image signature/digest failure                 | `RELEASE_SIGNATURE_INVALID`/`IMAGE_DIGEST_MISMATCH`; remove image; no run                          | fix the release; do not bypass                  |
| F18 | Registry auth failure                          | 401 from registry; no fallback; no credential in the error                                         | fix the registry credential                     |
| F19 | Clock skew                                     | token/sealed field `expiresAt` fails closed; 60 s tolerance                                        | fix the clock; re-pair                          |
| F20 | Local API `Host`/`Origin` mismatch             | 400/403 before any handler; DNS rebinding fails                                                    | use the local URL; check the socket             |
| F21 | Local token missing/world-readable             | 401/refuse to start; `0600` enforced                                                               | fix permissions; restart                        |
| F22 | SSE proxy buffers/compresses                   | heartbeat/timeout; `X-Accel-Buffering: no`; no compression; client resyncs                         | fix the proxy; no secret in the URL             |
| F23 | WS frame > 1 MiB                               | `ws` closes 1009 before parse; no partial state                                                    | fix the producer; do not raise the cap silently |
| F24 | Slow consumer                                  | backpressure; commands never silently dropped; events coalesced with a gap; snapshot resync        | none                                            |
| F25 | Node compromised                               | rotate platform secret/sessions/DB/join tokens; remove from swarm; re-seal; audit                  | incident response                               |
| F26 | Relay compromised                              | revoke all sessions/tunnel credentials; rotate relay TLS; no platform key needed; notify operators | incident response                               |
| F27 | Mode confusion (`production` + local artifact) | `MODE_CONFLICT`; refuse; no fallback                                                               | fix `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`      |
| F28 | `DEPLOYER_TLS_INSECURE` in production          | boot refusal; no insecure fallback                                                                 | fix the certificate/trust store                 |

---

## 10. Security

### 10.1 Method and assumptions

The threat model assumes an **active** adversary, not just a passive one. TLS is not a
trust boundary against the relay because the relay terminates TLS; a malicious relay can
read, modify, drop, and replay anything it can see. The model also assumes the hosted UI
is a **static artifact served by a third party** and may be replaced; the browser may run
extensions; the operator's machine may be compromised after the fact; and the node may be
compromised. The only party assumed honest is the CLI process the operator started, and
even it is least-privilege.

The design goal is **containment, not prevention**: a compromised relay, UI, or browser
should not be able to read the node's secrets or provision the node without the operator's
terminal. A compromised node is game over for that node's secrets; the goal there is blast
radius and rotation.

### 10.2 Adversaries

| #   | Adversary                               | Capability                                                                                                                          | Assets at risk                                                                                   | Mitigation in this design                                                                                                                             | Residual risk                                                                                                                 |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A1  | **Malicious relay**                     | Sees all traffic it routes; can read/modify/drop/replay; can serve a malicious UI if it also serves the artifact; can correlate IPs | all plaintext payloads, claim, E2E key, config integrity, availability                           | E2E X25519+AEAD; claim never sent; terminal approval; apply code; opaque envelopes; relay has no node route/platform credential; audit                | DoS; traffic analysis; UI substitution if it serves the UI; a relay that is also the UI can phish the operator                |
| A2  | **Compromised hosted UI / CDN**         | Arbitrary JS in the operator's browser; reads DOM/form values/fragment/storage; can send any command the browser can                | anything typed into the UI before sealing; claim secret; E2E key; the operator's browser session | local prompt for admin/DB/join; seal before send; terminal approval; apply code + terminal summary; CSP/SRI/immutable artifact; no platform cookie    | It can read sealed plaintext if the operator typed it there; it can display fake progress; only the terminal is authoritative |
| A3  | **Malicious browser extension**         | Reads DOM, `sessionStorage`, network, cookies (with permission), can click/type; survives navigation                                | same as A2 plus cookies it can read                                                              | local prompt; apply code; HttpOnly cookies; no long-lived platform token in the page; CSP; short TTL                                                  | Cannot be fully defeated from a web page; the operator's browser is assumed untrusted for secrets                             |
| A4  | **Network attacker**                    | MITM/DNS/BGP/TLS stripping; sees IPs/SNI; can block/delay                                                                           | credentials in transit, config integrity, availability                                           | TLS 1.2+/WSS, HSTS, cert validation, no insecure fallback; E2E sealing for credentials; no token in URL; local Host/Origin checks                     | TLS misissuance/CA compromise; traffic analysis; local DNS rebinding if the API is misbound                                   |
| A5  | **Stolen CLI credential**               | Attaches as the CLI or calls the platform API as the operator                                                                       | session ciphertext, ability to send fake events, platform API access                             | tunnel credential single-session/short TTL/one connection; AEAD events (no forgery); platform token scoped/expiring/revocable; `0600`/keychain; audit | DoS; can read ciphertext; if the platform token is stolen, platform access until revoked                                      |
| A6  | **Stolen pairing code**                 | Pairs a browser if it also has the session ID                                                                                       | session control, config submission                                                               | single-use, 5 min, 12 chars, 5 attempts, rate limits; terminal approval; apply code; claim/E2E proof                                                  | If the operator approves an unexpected browser, it is paired; the terminal prompt shows the IP                                |
| A7  | **Stolen claim token**                  | Attempts to pair first; can submit a malicious config if it wins                                                                    | onboarding control, admin identity, DB choice                                                    | 256-bit, single-use, 1 h TTL, fragment only, terminal approval, rate limits, audit; apply code + terminal summary                                     | If the operator is socially engineered to approve, the attacker can pair; the terminal shows the IP/fingerprint               |
| A8  | **Compromised node**                    | Root on the node: `node_config`, platform secret, Docker socket, env, CLI memory                                                    | everything on the node; fleet trust if the platform secret is shared                             | encrypt at rest; `0600`; short-lived claims; per-node scoping where possible; rotation/revocation; network segmentation; audit                        | Full containment is impossible; a shared platform secret compromises every node until rotated                                 |
| A9  | **Registry compromise**                 | Serves a different image/tag; steals push creds; deletes an image                                                                   | image integrity, supply chain                                                                    | digest pinning, manifest signature, cosign, SBOM, private per-host auth, mirror, no floating tags                                                     | A compromised release signing key compromises all; a malicious image with a valid signature is trusted                        |
| A10 | **Malicious local process** (dual-mode) | Reads `~/.config`, the loopback port, the socket, env; can bind first                                                               | CLI token, local session, claim                                                                  | `0600`/`0700`, Unix socket + peer UID, per-process token, Host/Origin/custom header, no `0.0.0.0`; keychain                                           | Same-user malware can read memory/keychain; the OS user is the boundary                                                       |
| A11 | **Insider / operator error**            | Runs the wrong command, pastes a token in chat, approves the wrong browser                                                          | any secret; misconfiguration                                                                     | typed confirmation, redaction, `status`/`doctor` provenance, audit, rotation, no secret in argv                                                       | Human error is not preventable; detection/rotation is                                                                         |
| A12 | **Supply chain (build/deps)**           | Compromises a dependency, CI token, or build cache                                                                                  | release images, signing key                                                                      | pinned deps, SBOM, signed images, BuildKit secrets, no secrets in layers, least-privilege CI, provenance                                              | A compromised build host can produce a signed malicious image; separate signing from building                                 |
| A13 | **DoS**                                 | Floods session create/pairing/commands/WS; slow consumer                                                                            | availability                                                                                     | per-IP/session/credential rate limits, connection caps, 1 MiB frames, bounded queues, backpressure, WAF/DDoS                                          | A global volumetric attack is an edge/provider concern                                                                        |

### 10.3 Trust boundaries and what each party can see

| Party                 | Can see                                                                                                                                     | Cannot see                                                                           | Can do                                                                              | Cannot do                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **CLI on the node**   | everything it needs: claim, E2E key, admin/DB/join secrets, `node_config`, Docker, orchestrator                                             | nothing is hidden from the node's own process (by design)                            | prompt, decrypt, validate, apply, revoke                                            | be trusted by the relay/UI beyond the E2E proof                                  |
| **Orchestrator/BFF**  | the non-secret config, the secrets at apply, `node_config`, DB                                                                              | the claim/E2E key (unless the CLI passes them; it must not)                          | provision, migrate, write `node_config`, hand over                                  | reach the relay as a platform service; expose `/orchestrator/*` publicly         |
| **Local session API** | the same setup traffic after socket/token auth                                                                                              | anything outside the setup contract                                                  | serve the CLI/setup container on loopback/socket                                    | bind `0.0.0.0`, accept a public origin, expose `exec`/Docker                     |
| **Hosted UI**         | the DOM, form values, fragment, `sessionStorage`, the browser's cookies; ciphertext; non-secret config                                      | the CLI private key, claim after handshake, platform secret, `node_config`, terminal | render, submit, display events                                                      | read sealed plaintext after sealing; forge an AEAD tag; access the node directly |
| **Relay**             | session metadata, versions, IPs, timing, sizes, `kind`, ciphertext, claim proof HMAC, tunnel credential it issued, browser cookie it issued | claim/pair secret, E2E key, plaintext payloads, platform credentials, node ports     | create/route/expire/revoke sessions; drop/delay/replay; serve the UI if it hosts it | decrypt, forge, execute, reach the node/platform, read `node_config`             |
| **Browser**           | what the UI shows; its own storage/cookies; the terminal is outside it                                                                      | the terminal; the CLI private key; other sessions                                    | act as the operator in that tab                                                     | read the CLI's memory/disk or the terminal                                       |
| **Registry/CDN**      | pulls, image refs, credentials scoped to its host                                                                                           | other registries' credentials, platform secrets                                      | serve images/artifacts                                                              | change a digest without detection; forge a signature                             |
| **Network**           | IPs, SNI, timing, TLS ciphertext                                                                                                            | TLS plaintext; E2E plaintext                                                         | block/delay/MITM if TLS fails                                                       | break TLS + E2E + claim without a compromised endpoint                           |

**Explicit relay statement.** The relay is a **router with a session store**, not a
platform service. It holds no long-lived platform credential, has no network route to
`/orchestrator/*`, no Docker socket, no `node_config`, and no database of the customer's
platform. A total relay compromise exposes: session metadata, ciphertext, claim proofs
(HMACs), the tunnel credentials it issued, and the browser cookies it issued. It does not
expose the admin password, DB password, join token, platform secret, API keys, registry
credentials, or TLS private keys. It can deny service and phish the operator; it cannot
provision the node without the terminal.

### 10.4 Asset exposure matrix

| Asset               | Relay                                         | Hosted UI                                                              | Browser extension                        | Network                    | Node compromise           | Registry                             |
| ------------------- | --------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------- | -------------------------- | ------------------------- | ------------------------------------ |
| Admin password      | ciphertext only (or absent with `cli-prompt`) | plaintext only if typed there (default: not)                           | same as UI                               | TLS/E2E                    | yes                       | no                                   |
| DB password/URL     | ciphertext only                               | plaintext only if typed there (default: password prompted on terminal) | same                                     | TLS/E2E                    | yes (`node_config`)       | no                                   |
| Join token          | ciphertext only                               | plaintext only if typed there (default: terminal)                      | same                                     | TLS/E2E                    | yes (`node_config`/agent) | no                                   |
| Platform secret     | never                                         | never                                                                  | never                                    | TLS (node↔platform)        | yes (`node_config`)       | no                                   |
| CLI token/API key   | never                                         | never                                                                  | only if the page stores it (it must not) | TLS                        | yes (file)                | no                                   |
| Registry creds      | never                                         | never                                                                  | never                                    | TLS to registry            | yes (fleet DB)            | the registry host sees its own creds |
| Claim token         | never (HMAC proof only)                       | fragment, in memory; stripped before requests                          | yes (fragment/memory)                    | TLS (fragment is not sent) | yes (state file)          | no                                   |
| E2E key             | never                                         | memory/`sessionStorage`                                                | yes                                      | never (derived)            | yes (CLI memory)          | no                                   |
| Tunnel credential   | yes (it issued it)                            | never                                                                  | never                                    | TLS                        | yes (CLI memory)          | no                                   |
| TLS private key     | no                                            | no                                                                     | no                                       | no                         | yes (ingress volume)      | no                                   |
| Release signing key | no                                            | no                                                                     | no                                       | no                         | no                        | no (offline/HSM)                     |

### 10.5 Residual risks and non-goals

1. **A compromised browser is the operator.** If the hosted UI or an extension is
   malicious, it can read anything typed into it, click anything, and display anything.
   Local prompting and the terminal apply code reduce the blast radius, but they do not
   make the browser a trusted terminal. The operator must not type the admin password or a
   join token into an untrusted page; the default flow does not ask them to.
2. **A compromised node owns its secrets.** The platform secret, DB URL, and Docker socket
   are on the node. Hosted controls cannot protect them from root. Encrypt at rest, rotate,
   and segment; do not pretend the relay can revoke a local root.
3. **The relay can always deny service and correlate metadata.** E2E encryption does not
   hide timing/size/IP. If metadata privacy matters, add padding/batching or host the relay
   yourself; do not claim it is anonymous.
4. **The hosted UI's integrity depends on TLS/CDN.** A compromised CDN can serve malicious
   JS; CSP/SRI/immutable artifacts reduce but do not eliminate that. The terminal is the
   backstop. For high-assurance installs, serve the UI locally (local mode) and verify the
   artifact hash against the release manifest.
5. **The release signing key is the supply-chain root.** If it is stolen, every image is
   suspect. Keep it offline/HSM, require two-person approval, publish a transparency log,
   and support key rotation/revocation. A node cannot verify a signature against a key it
   fetched from the same compromised relay.
6. **The claim is a bearer secret until used.** Terminal approval is the second factor, but
   a social-engineered operator can still approve an attacker. The prompt must show the
   browser IP, fingerprint, and a clear "if you did not open this, deny" message.
7. **Local mode is not a security boundary.** `localhost` is reachable by other local
   processes and by DNS rebinding; the setup container is a separate process. The same
   claim/sealing/origin rules apply.
8. **Non-goals:** protecting against a malicious kernel/hypervisor, a compromised OS user
   account with memory access, a compromised Docker daemon, or a physical attacker at the
   node. Those are outside the setup protocol.

### 10.6 Security acceptance tests

These are the tests that prove the security properties. They complement report 15's
failure-injection matrix; run them in CI for the pure/unit cases and in the nightly/e2e
suite for the transport cases. Do not ship a phase without its tests.

| ID     | Test                                                                                                                            | Expected                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| SEC-01 | Capture every relay frame during a full install; grep for the sentinel admin password, DB password, join token, platform secret | No plaintext; only ciphertext/envelope metadata                                                                                        |
| SEC-02 | Replace the CLI public key in `session.describe` with the relay's key                                                           | Browser `keyMac`/proof verification fails; no seal; no pairing                                                                         |
| SEC-03 | Modify one byte of a sealed `configuration.update` / `implementation.start`                                                     | CLI AEAD verification fails; no state change; `SEALED_PAYLOAD_INVALID`                                                                 |
| SEC-04 | Replay a captured `configuration.update` with the same `commandId`/`seq`                                                        | CLI returns the cached result or `REPLAY_REJECTED`; one revision change                                                                |
| SEC-05 | Replay a captured `implementation.start` after apply                                                                            | No second apply; `REPLAY_REJECTED`; audit                                                                                              |
| SEC-06 | Second browser presents the used claim                                                                                          | 410 `CLAIM_ALREADY_USED`; first browser unaffected                                                                                     |
| SEC-07 | Five wrong claims, then a correct one                                                                                           | 429/lock after the limit; correct one still refused until the window; audit                                                            |
| SEC-08 | Claim appears in a URL query/`Referer`/relay log                                                                                | Test fails; the design requires fragment + `Referrer-Policy: no-referrer`                                                              |
| SEC-09 | Open the tunnel with `?credential=` instead of `Authorization`                                                                  | 401 at upgrade; no socket; no credential in logs                                                                                       |
| SEC-10 | Second CLI connection with the same tunnel credential                                                                           | 409/close; one active tunnel; audit                                                                                                    |
| SEC-11 | Browser WS/HTTP from `https://evil.example` or `Origin: null`                                                                   | 403 before any handler; no CORS credentials; no data                                                                                   |
| SEC-12 | Local API from a page on `http://attacker.test` resolving to `127.0.0.1`                                                        | Host/Origin/custom-header check fails; no read/write; DNS rebinding blocked                                                            |
| SEC-13 | Local API with a missing/world-readable token; socket mode `0666`                                                               | Refuses to start or 401; `0600` enforced                                                                                               |
| SEC-14 | Local API bound to `0.0.0.0` or port `3100`                                                                                     | Startup refusal; `docker port` shows no orchestrator publish                                                                           |
| SEC-15 | Sentinel secrets in a crash/support bundle/`--verbose` log                                                                      | Redactor removes them; no secret in `cli.log`, events, or `--json`                                                                     |
| SEC-16 | `node_config`/snapshot/event contains `databaseUrl` with userinfo or `platformSecret`                                           | Test fails; projection is host/port/db + presence only                                                                                 |
| SEC-17 | Move a tag between manifest and pull; serve a different digest                                                                  | `IMAGE_DIGEST_MISMATCH`; image removed; no run                                                                                         |
| SEC-18 | Unsigned/invalid-signature image in production                                                                                  | `RELEASE_SIGNATURE_INVALID`; no run; no local fallback                                                                                 |
| SEC-19 | Production with `DEPLOYER_IMAGE_SOURCE=local-build`, loopback relay, `http://` relay, or `DEPLOYER_TLS_INSECURE=true`           | `MODE_CONFLICT`/refusal; no fallback                                                                                                   |
| SEC-20 | Local mode with the same claim/sealing/origin tests                                                                             | Same pass as production; only TLS/image-signature relaxations                                                                          |
| SEC-21 | `--token` flag / token in argv                                                                                                  | Command rejects; token never in `ps`/history                                                                                           |
| SEC-22 | CI `DEPLOYER_TOKEN_FILE` + a 401 response                                                                                       | Token read from the file; error redacts it; no echo                                                                                    |
| SEC-23 | WS frame 1 MiB + 1 byte; 2 MiB HTTP body                                                                                        | Close 1009/413 before parse; no partial state; audit                                                                                   |
| SEC-24 | SSE response with `Cache-Control`, proxy buffering, and a reconnect                                                             | `no-store`, `no-transform`, heartbeat; `Last-Event-ID` scoped to the session; no cross-session replay                                  |
| SEC-25 | Relay restart with a persistent store; with an in-memory store                                                                  | Persistent: CLI/browser reconnect and replay; in-memory: 410, CLI continues locally, no duplicate apply                                |
| SEC-26 | Node compromise drill: rotate platform secret, revoke sessions/API keys, re-seal, remove node                                   | Old generations/sessions stop working; new values work; audit shows the rotation                                                       |
| SEC-27 | Relay compromise drill: revoke all sessions/tunnel credentials, rotate TLS, check platform API access                           | No platform credential to rotate; no node access; operators notified; sessions gone                                                    |
| SEC-28 | Secret canary in every sink (stdout, stderr, JSON, SSE, relay audit, support bundle, crash)                                     | Zero hits for the sentinel; redaction is applied at the sink, not only at the producer                                                 |
| SEC-29 | Apply without the terminal code (or with a wrong code)                                                                          | `TERMINAL_CONFIRM_REQUIRED`; no `implementation.start` execution; no `node_config` write                                               |
| SEC-30 | Two browsers pair / two CLI sessions on one node                                                                                | Explicit conflict/transfer only; one active browser/CLI; no two applies                                                                |
| SEC-31 | Pairing-code fallback: 5 wrong codes, then a correct one; capture the relay frames                                              | 429/lock; the correct code returns the claim sealed to the browser key; the relay sees only an HMAC/ciphertext; the code is single-use |
| SEC-32 | `probeDatabase` with `http://169.254.169.254/`, a `file:` URL, and a private host without confirmation                          | Refused before connecting; a private host requires terminal confirmation; no password/URL in the error                                 |

---

## 11. Migration/rollout

The migration order is report 14's; this is the security workstream and the deletion
conditions. No compatibility shims in `v3/`; a path is deleted when its replacement is
proven, not when the new path merely exists.

### 11.1 Phases

| Phase                           | Deliverable                                                                                                                                 | Security gate                                                                                                     | What is still old                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **S0 — contracts + primitives** | `packages/configurator-protocol/src/security/*`, `SealedSecret`, envelope/claim schemas, X25519/HKDF/AES-GCM tests, redactor tests          | Unit tests SEC-01/03/04/06/15/16 pass with a fake transport                                                       | no runtime change                                 |
| **S1 — local mode, no relay**   | CLI local session bridge (Unix socket/loopback), claim generation/hash, terminal prompt, sealing, local setup container adapter             | SEC-12/13/14/20/28/29/32 pass on a dev machine; a full local install has no plaintext secret in the bridge log    | legacy `/setup/*` proxy still works               |
| **S2 — relay staging**          | relay oRPC router, tunnel credential, session store, origin/rate limits, audit, browser pairing, opaque envelopes                           | SEC-02/07/09/10/11/23/24/25/31 pass; relay cannot read the sentinel; penetration test                             | production still uses the legacy setup            |
| **S3 — production opt-in**      | hosted UI + relay behind `DEPLOYER_HOSTED_SETUP=1`; signed manifest + digest pulls; dashboard sign-in (no cross-site cookie)                | SEC-17/18/19/21/22/26/27/30 pass; an operator install with a sentinel succeeds; a relay compromise drill is clean | `apps/setup` still serves the legacy compose path |
| **S4 — cutover**                | hosted setup is the default; `apps/setup` becomes the local presentation only; legacy claim/proxy/auth route removed                        | SEC-01..32 in CI/nightly; upgrade from the previous release proven; no secret in any log                          | old compose claim env is the only residue         |
| **S5 — cleanup**                | delete the old claim derivation, query claim URLs, sessionStorage claim plugin, `/api/auth/*` proxy, cookie credential field, tag-pull path | deletion checklist + a final secret scan                                                                          | —                                                 |

### 11.2 What is deleted, when, and what proves the replacement

| Deleted                                                                                                                                 | When                                                                              | Replacement proves it                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `deriveSetupClaimToken(AUTH_SECRET)` / `SETUP_CLAIM_TOKEN` as a long-lived claim (`setup-claim.ts:43-51`, `scripts/install.sh:256-257`) | S3/S4                                                                             | SEC-06/07/08: per-run claim, single-use, fragment only; the orchestrator no longer derives from `AUTH_SECRET` |
| `apps/setup/src/lib/setup/claim.ts` sessionStorage claim + header plugin (`:36-58,80-104`)                                              | S4                                                                                | SEC-08/28: hosted UI reads the fragment once and never sends the claim; the E2E handshake replaces it         |
| `apps/setup/src/proxy.ts` claim guard and `lib/server/claim.ts` cookie (`:24-76`, `:152-233`)                                           | S4 (local legacy may keep a single-authority edge until the container is retired) | SEC-06/12: the CLI/local bridge enforces the claim; no token in a cookie                                      |
| `apps/setup/src/app/api/auth/[...path]/route.ts` + `lib/setup/auth.ts` auto sign-in                                                     | S4                                                                                | SEC-19/20: hosted setup signs in on the platform origin; local mode keeps a first-party proxy only            |
| `apps/setup/src/app/setup/[[...path]]/route.ts` byte-for-byte proxy                                                                     | S4/S5                                                                             | report 09's local session contract; the proxy is legacy-only                                                  |
| `apps/cli/src/credentials.ts` `cookie` field and `extractCredentials` cookie storage (`:5-13`; `device-flow.ts:83-113`)                 | S1/S4                                                                             | SEC-21/22: bearer/API key, `0600`/keychain, remote revoke                                                     |
| `scripts/install.sh:298-317` tag pulls (`docker pull "$ref"`)                                                                           | S3                                                                                | SEC-17/18: manifest digest pulls, signature/SBOM verification, no floating tag                                |
| `masterTokenPlugin`/`ENABLE_MASTER_TOKEN` in any production profile                                                                     | S3                                                                                | no static platform-wide token; device flow/API keys only                                                      |
| The "session API on `localhost:3100`" assumption                                                                                        | S1                                                                                | `DEPLOYER_SESSION_BIND=127.0.0.1:3010`/Unix socket; `3100` stays the orchestrator's internal port             |

### 11.3 Feature flags

| Flag                                | Default                                      | Purpose                                          | Removal condition                                                |
| ----------------------------------- | -------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| `DEPLOYER_HOSTED_SETUP`             | `1` in production after S4; `0` during S2/S3 | select hosted UI + relay vs legacy compose setup | delete after S4 + one release                                    |
| `DEPLOYER_RELAY_PAYLOAD`            | `opaque`                                     | `opaque` vs `structured` envelopes               | keep `opaque`; delete `structured` after debugging needs are met |
| `DEPLOYER_REQUIRE_TERMINAL_CONFIRM` | `true`                                       | apply code                                       | keep; `--yes` is the per-run override                            |
| `DEPLOYER_ALLOW_UNSIGNED_IMAGES`    | `false`                                      | local builds only                                | never in production                                              |
| `DEPLOYER_TLS_INSECURE`             | `false`                                      | loopback/local only                              | never in production                                              |
| `DEPLOYER_SETUP_LEGACY_PROXY`       | `1` during migration                         | local `apps/setup` proxy                         | delete at S5                                                     |

### 11.4 Acceptance gates

- **Gate A (architecture):** this report approved; the claim/E2E/relay decisions are
  accepted; reports 05/06/07/09/10/12 align their interfaces.
- **Gate B (local-first):** S1 passes SEC-12/13/14/20/28/29/32; a local install completes
  with no plaintext secret in the bridge/relay logs.
- **Gate C (hosted):** S2/S3 pass SEC-01..11, 15..19, 23..25, 30, 31; a relay compromise
  drill shows no platform credential and no node route.
- **Gate D (registry):** S3 passes SEC-17/18; production refuses local/unsigned/floating
  artifacts; `status`/`doctor` show provenance.
- **Gate E (deletion):** S4/S5 pass the full SEC matrix; an upgrade from the previous
  release is proven; the old claim/proxy/auth paths are gone; a final secret scan of the
  repository and the logs is clean.

---

## 12. Open questions

| #   | Question                                                                                                                | Recommendation                                                                                                                                          | Why                                                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Is the relay trusted for **integrity** (can it alter non-secret config) or only for **confidentiality** of credentials? | Treat it as untrusted for both: AEAD every command/event (`opaque`).                                                                                    | A relay that can change a domain or a DB host can take over the node without ever seeing a password.                                                    |
| Q2  | Local prompt vs sealed as the default for the admin password and join token?                                            | **Local prompt** in a TTY; sealed only for non-TTY/automation.                                                                                          | The only defense against a compromised hosted UI/extension; the CLI already has the terminal.                                                           |
| Q3  | Is the terminal apply code mandatory in production?                                                                     | **Yes**, with `--yes` as an explicit audited override.                                                                                                  | It is the one control that survives a stolen claim, a malicious relay, and a compromised UI.                                                            |
| Q4  | Where does the CLI persist the claim hash/session state?                                                                | A `0600` file under the CLI state dir, **not** `node_config`.                                                                                           | `node_config` is read by the API and is plaintext SQLite; the claim is a setup-only secret.                                                             |
| Q5  | Should the platform secret be per-node or fleet-wide?                                                                   | Keep the fleet-wide ring for now (it is the current model), but encrypt it at rest and plan per-node wrapping/derivation.                               | A fleet-wide secret means one compromised node can impersonate every node; the current `secrets-lifecycle.md` open decision is the place to resolve it. |
| Q6  | Hosted UI and relay on the same registrable domain?                                                                     | **Yes** (e.g. `v34-1.config.example.com` and `relay.config.example.com` under one site) with exact origins; otherwise no cookies and a one-time ticket. | `SameSite`/cookie behavior and origin allowlists are simpler and safer on one site.                                                                     |
| Q7  | Browser storage of the E2E key: memory only or `sessionStorage`?                                                        | `sessionStorage` for reload, cleared on tab close, with CSP and no third-party scripts; never `localStorage`.                                           | A reload is common; the tab is already the trust boundary. Document the extension risk.                                                                 |
| Q8  | Relay persistence: Redis vs Postgres, and payload retention?                                                            | Redis/Postgres for session metadata with TTL; **no payloads** by default; ciphertext only if reconnect needs a buffer.                                  | The relay should not become a secret store or a log of customer config.                                                                                 |
| Q9  | Claim token source: CLI-generated or installer-generated?                                                               | CLI-generated for the target; installer `SETUP_CLAIM_TOKEN` only for the legacy compose path, with one authority and rotation after pairing.            | Avoids the current two-authority mismatch (C6) and the long-lived derived token.                                                                        |
| Q10 | Dashboard handoff: one-time ticket or explicit sign-in?                                                                 | **Explicit sign-in baseline**; ticket opt-in with 60 s TTL, single-use, bound to the setup session/browser.                                             | A ticket is a 60 s admin credential; do not make it the default until the threat model accepts it.                                                      |
| Q11 | Do we expose the relay's `kind` metadata or encrypt everything?                                                         | Keep `kind` for rate limiting/audit; encrypt the payload. If metadata privacy is required, pad/batch or self-host.                                      | It is the minimum the relay needs to route and protect itself.                                                                                          |
| Q12 | Can local mode skip TLS and image signatures?                                                                           | Loopback TLS may be HTTP; local builds may be unsigned only with `--allow-unsigned-local` and `source=local-build`. Never skip claim/sealing/origin.    | Local is a development convenience, not a security boundary.                                                                                            |

---

## 13. Cross-report reconciliation (13 vs 05/08/10)

This section is the resolution record for the three reports that landed after the
security model was drafted. It does not change the threat model above; it fixes the
interfaces where the reports disagree. The rule is:

> **13 owns the security boundary; 05 owns the UI; 08 owns the tunnel; 10 owns the
> engine.** Where they conflict, the security boundary wins and the other report
> changes.

The inner `setupSessionContract` payloads, revisions, apply semantics, and the
orchestrator's single setup state machine do **not** change. The CLI remains the
oRPC server on the tunnel socket and the relay remains the oRPC client; what changes
is which contract is served on that socket.

### 13.1 Pairing ownership: CLI-generated claim/pair secret

**Decision.** The CLI generates the `claimToken`/pair secret (32 random bytes,
256 bits), stores only `claimHash` (and, optionally, a `claimCommitment`), and puts
the secret in the URL fragment as `#pair=<claimToken>`. The relay never receives the
secret. It may receive:

- `claimCommitment = SHA-256("deployer/claim/v1" || sessionId || nodeId || claimToken)`
  for abuse control (a retry of the same create carries the same commitment; the relay
  cannot link different sessions);
- `cliPublicKey`, `cliNonce`, and `keyMac = HMAC-SHA256(claimToken, "cli-key" ||
sessionId || cliPublicKey || cliNonce)` to bind the CLI's ephemeral key.

The relay cannot verify either value without the claim token, and neither value lets
it derive the token or the E2E key. The browser verifies `keyMac` with the claim
token from the fragment; the CLI verifies the browser's `claimProof`; the terminal
approves the browser. The relay only rate-limits and forwards.

**What report 05 must change.**

| 05 location      | Current                                                                     | Change to                                                                                                                                                                                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §3.8 step 2      | "Relay returns ... a single-use `pairSecret`"                               | Relay returns `sessionId`, `browserUrl` (no fragment), `tunnelUrl`, `tunnelCredential`, `expiresAt`. The CLI appends `#pair=<claimToken>&fp=<fingerprint>`.                                                                                                                                        |
| §3.8 steps 3–5   | UI calls `session.pair({ sessionId, pairSecret, ... })`; relay validates it | UI calls `session.describe`, then `session.hello` with the E2E `claimProof`; the CLI validates. The short-code fallback uses `session.code`. The relay does not validate the secret.                                                                                                               |
| §3.8 step 6      | Relay returns a browser token after validating pairing                      | The relay may issue a pending `__Host-` routing cookie or a session-scoped browser token after the CLI's `session.paired` (or pending on connect). Either is routing-only; the CLI gates all data until `session.paired`, and the browser credential is not an authorization for the setup engine. |
| §3.3             | `#s=ABC123&pair=<secret>`                                                   | Same fragment key, but the secret is CLI-generated; the session ID is 256-bit (not `ABC123`).                                                                                                                                                                                                      |
| §5 / contract    | Any `pairSecret` field in the relay contract                                | Replace with the CLI-generated `claimToken` in the fragment and the `session.describe`/`session.hello`/`session.code` proofs.                                                                                                                                                                      |
| §3.8 `configure` | "createSession authenticated by the CLI credential"                         | The CLI's platform token is never sent to the relay; `createSession` is rate-limited and anonymous, and the claim/pairing is the authorization. If a relay token is needed, use a separate audience-bound token (13 §4.9.1).                                                                       |

**What report 08 must change.**

| 08 location                                                                 | Current                                                                       | Change to                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §3.5 `createSetupSessionOutputSchema`                                       | Relay returns `pairingCode`                                                   | Remove `pairingCode` from the relay response by default. The CLI generates the short code locally and prints it; the relay only routes `session.code` proofs. If a relay-generated code is kept for compatibility, it must not be the pair secret and the CLI must still require the terminal approval. |
| §3.5 `createSetupSessionInputSchema`                                        | `uiVersion`, `protocolVersion`, `deploymentVersion`, `mode`, `idempotencyKey` | Add `sessionId` (CLI-generated), `claimCommitment?`, `cliPublicKey`, `cliNonce`, `keyMac`.                                                                                                                                                                                                              |
| §9.4 Pairing "pairing code is generated by the relay"                       | Relay-owned code                                                              | CLI-owned code/hash; the relay sees only the `codeProof` HMAC and the sealed claim.                                                                                                                                                                                                                     |
| §3.6/§3.7 "CLI serves `setupSessionContract`; relay calls `session.update`" | Relay decodes typed session calls                                             | CLI serves the **outer** tunnel contract (13.3); the relay forwards sealed envelopes.                                                                                                                                                                                                                   |
| §3.10 local transport                                                       | `RPCLink` to `127.0.0.1:3100`                                                 | The CLI's **upstream** orchestrator client uses `DEPLOYER_ORCHESTRATOR_URL`/`DEPLOYER_ORCHESTRATOR_SOCKET`; the **downstream** browser bridge uses `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (13.4).                                                                                                       |

### 13.2 Sealed-secret algorithms: one crypto path

**Decision.** The only sealed-secret algorithm is the repo's existing
`x25519-hkdf-sha256-aes-256-gcm` path (`packages/effect/infra/src/crypto/x25519.ts`,
`apps/api/shared/src/core/modules/secrets/sealed-box.ts`), plus `cli-prompt`.
There is no `x25519-xsalsa20-poly1305`, no `age`, no libsodium, and no second
dependency. The exact wire shape is §5.2:

```ts
type SealedSecret =
    | { alg: 'cli-prompt'; field: SecretField }
    | {
          alg: 'x25519-hkdf-sha256-aes-256-gcm'
          v: 1
          keyId: string
          ephemeralPublicKey: string // 32-byte base64url
          nonce: string // 12-byte base64url
          ciphertext: string
          aad: { sessionId; revision; field; commandId; expiresAt }
      }
```

**What report 10 must change.**

- §4.3.1 `SealedSecret` currently names `x25519-xsalsa20-poly1305` and `age`. Replace
  it with the shape above. The engine's `SetupSecretInput` should become:
  `{ kind: 'provided' } | { kind: 'value'; value: string }` at the
  CLI→orchestrator boundary, because the CLI decrypts the browser's sealed field and
  sends the plaintext only over loopback/UDS. If report 10 keeps a `SealedSecret` at
  the engine boundary, it must use the same shape and never persist it.
- `session.update.secrets` keeps `adminPassword`, `databaseUrl`, `joinToken`,
  `meshJoinToken`; the values are sealed on the browser→CLI hop and decrypted before
  the local call. The engine never receives an `age`/libsodium blob.
- `cli-prompt` keeps its meaning: the CLI already has the value or prompts at apply;
  the engine records `provided` and never sees it until the CLI injects it.

**What reports 05 and 08 must change.**

- 05: any `SealedSecret` in the UI contract uses the shape above; the UI seals to the
  CLI public key from `session.describe`, never to a relay key.
- 08: `provideSecret` is CLI-local (it must not forward the sealed envelope to the
  relay or orchestrator); the CLI decrypts into a `SecretVault` and zeroizes after
  apply. The tunnel's redaction list already includes `ciphertext`, `password`,
  `token`, and `secret`.

### 13.3 Typed oRPC relay vs E2E opaque envelopes: the two-layer contract

**Decision: outer envelope, inner typed contract.** This preserves both the stack
requirement (oRPC everywhere) and the security requirement (the relay cannot read or
alter application payloads).

```text
browser UI
  │  setupSessionContract call (typed: session.update / session.apply / ...)
  │  sealed with the E2E key from session.describe/hello
  ▼
setupRelayContract (outer, the ONLY contract the relay imports)
  │  session.command({ sessionId, kind, sequence, nonce, ciphertext })
  │  session.events() -> eventIterator(sealed event)
  │  session.describe / session.hello / session.code / session.paired
  ▼
relay: validates kind/sequence/size/session; routes; never decodes ciphertext
  ▼
CLI TunnelRouter
  │  decrypts/verifies with the E2E key
  │  dispatches the inner setupSessionContract call
  ▼
LocalSessionClient -> orchestrator setupEngineContract (loopback/UDS)
```

```ts
// packages/contracts/setup/modules/relay/envelope.ts
export const sealedCallSchema = z
    .object({
        sessionId: z.string().min(22).max(64),
        /** Inner procedure name, relay-visible for rate limiting only. */
        kind: z.enum([
            'session.snapshot',
            'session.update',
            'session.validate',
            'session.apply',
            'session.cancel',
            'session.retry',
            'session.provideSecret',
            'session.preflight',
            'session.probeDatabase',
            'session.mesh.status',
            'session.mesh.join',
            'session.mesh.token',
        ]),
        sequence: z.number().int().positive(),
        /** Epoch ms; the receiver rejects a clock skew > 60 s. */
        expiresAt: z.number().int().positive(),
        /** 12-byte AES-GCM nonce. */
        nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
        /** AEAD body; AAD binds sessionId/kind/sequence/expiresAt. */
        ciphertext: z
            .string()
            .regex(/^[A-Za-z0-9_-]+$/)
            .max(350_000),
    })
    .strict()
```

- `session.command` is a unary oRPC call carrying one sealed inner call and returning
  one sealed reply. `session.events` is an oRPC event iterator carrying sealed
  `SetupSessionEvent` payloads; the CLI subscribes to the local `session.events` and
  seals each event. The relay forwards the iterator without decoding.
- `kind` is the inner procedure name (`session.snapshot`, `session.update`,
  `session.validate`, `session.apply`, `session.cancel`, `session.retry`,
  `session.provideSecret`, `session.preflight`, `session.probeDatabase`,
  `session.mesh.*`). It is relay-visible for rate limiting/audit, never the payload.
- `sequence` is monotonic per producer; `nonce` is the 12-byte AES-GCM nonce;
  `ciphertext` is the AEAD body; the AAD binds `sessionId`, `kind`, `sequence`,
  `expiresAt`. The inner call still carries `commandId`/`revision` inside the
  ciphertext, so the relay cannot reorder or replay a revision.
- This is **not** a custom frame: `session.command` is a typed oRPC procedure with a
  Zod input (`sealedCallSchema`); the inner payload is a typed `setupSessionContract`
  call. No `ws.on('message')` switch, no stringly-typed path.

**What report 08 must change.**

- §3.6/§3.7: the CLI serves `setupRelayContract` (outer), not `setupSessionContract`
  directly. The relay imports only the outer contract and the envelope schemas. The
  CLI's `TunnelRouter` decrypts to `setupSessionContract` and forwards to
  `LocalSessionClient`.
- The relay no longer calls `session.update`/`session.apply`; it calls
  `session.command({kind:'session.update', ...})`. The browser's UI adapter does the
  seal/unseal; the inner schemas are unchanged.
- Report 08's `setupSessionContract` remains the inner contract; `setupEngineContract`
  remains the orchestrator-facing contract. The outer contract is the only new
  surface.
- Report 08's "one contract, two hops" becomes "one inner contract, one outer
  envelope, two hops": the browser and CLI share the inner contract; the browser and
  relay share the outer contract; the relay never sees the inner payload.

**Exact trust downgrade if the relay decodes (the alternative).** If report 08 keeps
the current design where the relay calls typed `session.update`/`session.apply`, then:

- the relay sees every non-secret field: domain, DB host/port/database, admin email,
  swarm addresses, managed-web choice, progress/log text;
- the relay can alter any of those fields before forwarding; sealed credentials stay
  confidential, but redirecting the domain or DB host is a node takeover without
  reading a password;
- the relay can replay or drop a call; the engine's revision/`commandId` checks stop
  duplicates, not a maliciously altered first call;
- the terminal apply code and config summary only help if the operator checks every
  displayed field; the relay can change a field the summary omits.

If the operator accepts that downgrade, report 08 must add an end-to-end MAC over the
**entire** `session.update`/`session.apply` (not just sealed fields) and the UI must
display the CLI-authenticated config hash; otherwise the claim "the relay cannot alter
configuration" in this report is false. The recommendation is the outer envelope, so
no downgrade is needed.

**What reports 06/07 must change.**

- 06: add `sealedCallSchema`/`sealedEventSchema` and the outer `setupRelayContract`
  to `@deployer/setup-contracts`; keep `setupSessionContract` as the inner payload;
  `PROTOCOL_VERSION` covers both.
- 07: the relay imports the outer contract only; its session store persists
  ciphertext/metadata, not decoded fields; its audit logs `kind`/`sequence`/size, not
  configuration. `session.describe`/`hello`/`code` are the only pre-pairing calls.

### 13.4 One CLI bridge port and the orchestrator's internal `3100`

**Decision: two distinct endpoints, never conflated.**

| Endpoint                                                                            | Who binds             | Who dials                                    | Purpose                                                                 |
| ----------------------------------------------------------------------------------- | --------------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or `DEPLOYER_SESSION_SOCKET`)               | CLI                   | local setup UI / local relay adapter         | the CLI's **downstream** session bridge (browser-facing in local mode)  |
| `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:3100` or `DEPLOYER_ORCHESTRATOR_SOCKET` | orchestrator          | CLI `LocalSessionClient`                     | the CLI's **upstream** setup engine client                              |
| `DEPLOYER_SETUP_CONTRACT_URL`                                                       | setup container/proxy | CLI (optional)                               | the legacy setup proxy, not the browser bridge                          |
| `3100`                                                                              | orchestrator only     | CLI over loopback/UDS or the compose network | the orchestrator's internal port; **never** a browser or relay endpoint |

- `DEPLOYER_SESSION_BIND` is report 12's variable (default `127.0.0.1:3010`). It is
  loopback-only, or a Unix socket; never `0.0.0.0`, never `3100`. Report 05 §3.3's
  `ws://127.0.0.1:3110/rpc` is a placeholder: the single bridge value is
  `DEPLOYER_SESSION_BIND` (or `DEPLOYER_SESSION_URL` for the consumer), not a
  hard-coded 3110.
- The CLI's `LocalSessionClient` dials `DEPLOYER_ORCHESTRATOR_URL`/`SOCKET`, not
  `DEPLOYER_SESSION_BIND`. The two are different processes and different trust
  boundaries: `3010` is the CLI's local API; `3100` is the orchestrator's engine API.
- In compose/swarm the orchestrator has no host-published port
  (`docker-compose.prod.yml:187-346`, no `ports:`). The CLI therefore reaches it by
  one of:
    1. a Unix socket mounted from the orchestrator to the CLI (`DEPLOYER_ORCHESTRATOR_SOCKET`);
    2. the local setup container's narrow `/setup/session` proxy, which forwards to
       `http://svc-orchestrator:3100`;
    3. a loopback-only publish (`127.0.0.1:3100`) that report 09 owns for local mode;
    4. running the CLI inside the compose network as a one-shot job.
       The CLI must not rewrite the compose files; the choice is report 09/12's.
- In hosted mode the browser never calls either endpoint. It calls the relay; the CLI
  calls the orchestrator over the local endpoint. In local mode the browser calls the
  CLI bridge `3010`; the CLI calls the orchestrator `3100`/UDS.

**What report 08 must change.** §3.10 currently says "`RPCLink` over HTTP to
`127.0.0.1:3100`". Change it to: the CLI bridge listens on `DEPLOYER_SESSION_BIND`
(report 12); the CLI's `LocalSessionClient` dials `DEPLOYER_ORCHESTRATOR_URL` or
`DEPLOYER_ORCHESTRATOR_SOCKET` (report 08's own env table already has both). Do not
use `3100` as the browser-facing bridge and do not publish it in production.

**What report 12 must change.** Keep `DEPLOYER_SESSION_BIND` as the only CLI bridge
bind; add/keep `DEPLOYER_ORCHESTRATOR_URL`, `DEPLOYER_ORCHESTRATOR_SOCKET`, and
`DEPLOYER_ORCHESTRATOR_TOKEN_FILE` for the upstream client; document the precedence
and that `DEPLOYER_SESSION_URL` is the consumer URL, not the orchestrator URL.

**What report 09 must change.** Own the orchestrator's `/setup/session` listener and
the UDS/loopback publish; bind loopback or a `0600` UDS, never `0.0.0.0`; issue the
per-boot token file. The CLI bridge is a separate listener and does not proxy
`/orchestrator/*`.

### 13.5 Change matrix

| Report | Must change                                                                                                                                                                                                                                                                           | Must not change                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **05** | Relay-issued `pairSecret` → CLI-generated claim; `session.pair` → `session.describe`/`hello`/`code`; relay token is routing only; no claim storage; `#pair` fragment; local transport reads `DEPLOYER_SESSION_BIND`/`DEPLOYER_SESSION_URL` (3010), not a hard-coded 3110              | UI rendering, screen map, runtime config shape, inner `setupSessionContract` payloads                |
| **08** | `createSession` input adds `sessionId`/`claimCommitment`/`cliPublicKey`/`cliNonce`/`keyMac`; output removes relay `pairingCode` by default; serve outer `setupRelayContract`; relay imports outer only; `DEPLOYER_ORCHESTRATOR_URL` vs `DEPLOYER_SESSION_BIND`; `provideSecret` local | CLI-as-oRPC-server role reversal, reconnect/backoff, `setupEngineContract` forwarding, inner schemas |
| **10** | `SealedSecret` algorithms → X25519/HKDF-SHA256/AES-GCM; engine boundary `provided`/plaintext; no `age`/libsodium; sealed values are browser→CLI only                                                                                                                                  | Revisions, state machine, apply/cancel/retry, snapshot/event semantics, `session.update` field names |
| **06** | Add outer envelope schemas + `setupRelayContract`; keep inner `setupSessionContract`; `PROTOCOL_VERSION` covers both                                                                                                                                                                  | Command/event semantics, revision rules, SSE/WS transport rules                                      |
| **07** | Relay imports outer contract only; no payload decode; session store ciphertext/metadata; audit `kind`/size                                                                                                                                                                            | Session lifecycle, pairing rate limits, connection caps, TLS                                         |
| **09** | Orchestrator `/setup/session` listener; loopback/UDS; per-boot token; never `0.0.0.0`                                                                                                                                                                                                 | Engine ownership, setup state machine, apply semantics                                               |
| **12** | `DEPLOYER_SESSION_BIND` (3010) vs `DEPLOYER_ORCHESTRATOR_URL`/`SOCKET`; precedence                                                                                                                                                                                                    | Mode contract, artifact source, TLS rules                                                            |

**What does not change.** The inner `setupSessionContract` procedures and payloads
(report 10), the browser's screen map (report 05), the CLI's reconnect/backoff and
oRPC-server role (report 08), and the orchestrator's single setup state machine. The
reconciliation changes the transport contract and the secret/claim ownership, not the
setup semantics.

## 14. References

### Docs inspected

- `docs/architecture/15-configurator.md` §15.1–§15.9 (split, topology, session lifecycle, pairing, capabilities, versions, secrets, protocol, what setup is).
- `docs/architecture/03-configurator-protocol.md` §3.1–§3.12 (shape, relay role, session creation, messages, revisions, delivery, snapshot, lifecycle, capabilities, threat model).
- `docs/architecture/02-cli-onboarding.md` §2.3–§2.7 (first run, stop, surface, deletions).
- `docs/architecture/11-cli-as-a-client.md` §11.2–§11.4 (client auth, commands, configure).
- `docs/architecture/14-orchestrator.md` §14.1–§14.7 (port 3100, no auth import, gate, phases).
- `docs/architecture/secrets-lifecycle.md` §2–§8 (platform secret, ring, sealed node secrets, `_FILE`, signing).
- `docs/architecture/cli-online/00-shared-brief.md` (deployment modes, stack reuse, hard constraints, report format).
- `docs/architecture/cli-online/00-stack-alignment.md` (oRPC/WS/SSE binding).
- `docs/architecture/cli-online/00-index.md` (report map, gates).
- `docs/architecture/cli-online/05-hosted-setup-ui.md` §3.2–§3.8 (topology, runtime config, Channel, auth/claim; C1/C6/C10).
- `docs/architecture/cli-online/08-cli-tunnel-client.md` §3.5, §3.10, §9.4 (session creation, local transport, pairing).
- `docs/architecture/cli-online/10-setup-decision-engine.md` §4.2–§4.3 (`session.update`/`apply`, sealed secrets, state machine).
- `docs/architecture/cli-online/12-local-dev-env.md` (mode contract, env, local session bind, C1/C4).
- `docs/architecture/cli-online/15-observability-testing.md` §3.2.4, §4, §6 (redaction, failure matrix, acceptance).
- `docs/architecture/secrets-lifecycle.md` §7 (Docker secret files), §8 (ECIES sealed box).

### Code inspected

- `apps/setup/src/proxy.ts:1-81`; `apps/setup/src/lib/server/claim.ts:1-233`; `apps/setup/src/lib/server/claim-runtime.ts:1-53`; `apps/setup/src/lib/server/boot.ts:1-62`; `apps/setup/src/lib/server/forward.ts:1-150`; `apps/setup/src/lib/env.ts:1-110`; `apps/setup/src/lib/setup/claim.ts:1-105`; `apps/setup/src/lib/setup/draft.ts:1-133`; `apps/setup/src/lib/setup/auth.ts:1-30`; `apps/setup/next.config.ts:71-86`; `apps/setup/src/app/api/auth/[...path]/route.ts:1-39`; `apps/setup/src/app/setup/[[...path]]/route.ts:1-50`; `apps/setup/src/components/setup/running-screen.tsx:394-445`.
- `apps/api/shared/src/core/modules/setup/setup-claim.ts:1-93`; `setup-claim.service.ts:1-50`; `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts:150-360`; `setup-gate.service.ts:88-103,386-459`; `apps/api/tier/bff/src/modules/setup/controllers/setup.controller.ts:1-120`; `apps/api/tier/bff/src/modules/setup/services/post-setup-destination.service.ts:1-120`.
- `packages/contracts/entities/src/entities/setup/index.ts:120-185,583-588`; `packages/contracts/bff/modules/setup/app.contract.ts:96-260`; `packages/contracts/identity/modules/api-key/{schema,crud}.ts`.
- `packages/auth/src/server/auth.ts:250-330,390-520`; `packages/auth/src/server/origins.ts:1-180`; `packages/auth/src/server/plugins/securityPlugins.ts:130-190`; `packages/auth/src/server/plugins/masterTokenAuth.ts:1-140`; `apps/api/shared/src/core/modules/auth/orpc/secrets.ts:1-25`; `apps/api/shared/src/core/utils/cors.utils.ts:110-165`; `apps/api/shared/src/server/bootstrap.ts:30-145`; `apps/api/shared/src/server/http-edge.ts:90-160`.
- `apps/cli/src/credentials.ts:1-64`; `apps/cli/src/device-flow.ts:1-165`; `apps/cli/src/api.ts:1-120`; `apps/cli/src/main.ts:1-160`.
- `packages/configurator-protocol/src/{commands,events,channel,version}.ts`.
- `packages/mesh/server/src/mesh-websocket.ts:1-270`; `packages/mesh/client/src/websocket-link.ts:1-150`.
- `packages/config/env/src/pinned-image.ts:1-230`; `packages/config/env/src/index.ts:360-430`; `packages/nest/schema/src/local/node-config.ts:70-150`.
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.service.ts:110-200`; `install-job.redact.ts:1-62`; `apps/api/tier/orchestrator/src/modules/setup-install/install-job/install-job.payload.ts:1-60`.
- `apps/api/shared/src/core/modules/setup/services/remote-initialization.service.ts:470-560`; `apps/api/tier/node-agent/src/local/join-token.ts:1-140`; `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:115-240`; `apps/api/tier/node-agent/src/core/orpc/node-door.guard.ts:1-20`; `apps/api/tier/node-agent/src/transport/service-door.ts:1-40`.
- `apps/api/tier/fleet/src/modules/providers/registry/repositories/registries.repository.ts:1-120`; `.../services/registries.service.ts:1-390`.
- `packages/docker/src/engine/images/images.ts:40-110`; `packages/docker/src/engine/images/registry-auth.ts:60-120`.
- `scripts/install.sh:185-270,298-317,380-430`.
- `packages/effect/infra/src/crypto/x25519.ts:1-100`; `apps/api/shared/src/core/modules/secrets/sealed-box.ts:1-200`.
