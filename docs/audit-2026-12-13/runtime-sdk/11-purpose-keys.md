# 11 — P0-3 per-purpose keys milestone

> **Status: implemented bounded slice (2026-12-14/15).** This page documents the
> per-purpose key milestone that follows the projection v1 slice in
> [10-p0-3-secret-projection](./10-p0-3-secret-projection.md) (§5–§6). The agent
> now derives five purpose keys per generation with HKDF-SHA256 and writes them
> in projection v2 (`node-secrets.json`); the raw platform root is never
> serialized. Reads use `PurposeSecrets` for `session`, `claim` and `column`;
> legacy `PlatformSecret` maps to the `claim` purpose in v2 for un-migrated
> consumers.
>
> **No validation commands were executed in this workstream** (host limit: no
> `bun`/tests/typecheck/lint/formatters were run). The code was read directly and
> the spec files below were added/updated but not executed here. Every claim is
> code-read; live deployment and rotation behavior is unverified.
>
> **App door stays disabled by default** (`NODE_AGENT_RUNTIME_ENABLED` unset or
> not `true`/`1`; `node-agent.env.ts`), and this milestone makes **no default
> flip**. P0-3 remains open (see §10).

## 1. Inventory of platform-root uses today

`PlatformSecret` is still the compatibility view (`auth/orpc/secrets.ts`): in
legacy `off`/`prefer` sources it returns the raw root ring; in projection v2 it
maps `get()`/`accepted()` to the `claim` purpose ring. Out-of-own consumers call
`PlatformSecret.get()` directly across `bff`, `fleet`, `identity`, `runtime`,
`authz`/role-catalogue, approval and `SessionResolver.remote`; there is no
compile-time separation between those callers and real claim signers.

| Consumer / file | What it needs from root | Current vs accepted | Compromised tier app with each |
| --- | --- | --- | --- |
| Better Auth session sign/encrypt — `shared/src/config/auth/auth.ts`, `auth.module.ts` | `session` key ring (HMAC + encryption via Better Auth `BETTER_AUTH_SECRETS`) | current signs/encrypts; accepted ring verifies/opens | Forge or decrypt sessions/cookie payloads; impersonate users |
| Column codecs — `shared/src/config/drizzle/schema-codecs.ts` | `column` key ring (AES-256-GCM) | current seals; accepted ring opens | Decrypt every sealed Postgres column; forge ciphertexts accepted by the codec |
| System-actor claims — `shared/src/core/modules/auth/orpc/middlewares/middlewares.ts`, `auth/system-actor/system-actor.ts`; out-of-own signers via `PlatformSecret.get()` (bff/fleet/identity/runtime/authz/approval, `SessionResolver.remote`) | `claim` key (HMAC-SHA256 over 60 s claim) | signers use current `get()`; verifier `requireSystemActor` tries `accepted('claim')` | Forge system-actor claims to any audience; call service internals as any service |
| Ingress provider token — `platform-ingress/services/ingress-provider-token.ts`, `supervisors/platform/traefik/traefik.supervisor.ts`, `traefik/controllers/traefik-ingress-config.controller.ts` | `ingress` key (HMAC label `deployer:traefik-http-provider:v1`) | supervisor derives token from current `platformSecret()`; controller verifies against `accepted()`; **both still read legacy `PlatformSecret`/snapshot → mapped to `claim` in v2** | Derive the ingress token; authenticate route polls |
| Runtime workload token mint — `runtime/.../workload-token/workload-token.ts`, `deployment-execution-workflow.service.ts` | `workload` key (HS256 bearer token, 7-day TTL) | mint uses `PlatformSecret.get()` → `claim` in v2 (**out of scope**) | Mint workload tokens for any service/deployment (app door gated) |
| Workload token verify — `node-agent/src/modules/runtime/services/workload-token-verifier.service.ts` | `workload` + `claim` + raw root accepted ring (agent-side, reads `NodeState` config not projection) | accepts raw root ring, derived `workload` ring, derived `claim` ring (current + previous) | (Agent, not a tier app) verifier accepts legacy raw-root and claim-mapped tokens |
| Database backup artifact sealing — `runtime/.../database/backup/backup.rules.ts` and backup services | root/claim key via `PlatformSecret.get()` + per-artifact salt, info `deployer/database-backup/v1` | current only; **un-migrated** (in v2 gets `claim`) | Open/seal backup artifacts under the claim-mapped key |
| SSO client-secret sealing — `packages/auth/src/server/sso/sealing.ts`, `sso.service.ts`, `config/auth/sso.ts` | `sha256(root + ':deployer:sso-secret:v1')` AES-256-GCM envelope | `auth.module.ts` passes `ring.value` (session purpose in v2!); **un-migrated** | Seal/open SSO client-secret envelopes under whatever value the auth module passes |
| Setup global-DB password derivation — `setup-gate.service.ts`, `handover-orchestrator.service.ts` | local orchestrator platform root | orchestrator stays local/off (phase-4 exception); **un-migrated** | Orchestrator already holds root by design |
| Setup claim env token — `setup/setup-claim.ts`, `setup-claim.service.ts` | HMAC from `process.env.AUTH_SECRET` | env-derived; **unchanged** | Depends on published `AUTH_SECRET` (now session purpose in v2 when unset) |
| Secret inventory fingerprint — `node-agent/src/modules/node/secret-inventory.ts` | keyed fingerprint of agent-held root value | agent only; **unchanged** | Agent-side inventory only |
| Node agent stored record/admin door/peer sync — `node-state.service.ts`, `roster.controller.ts`, `platform-secret-sync.service.ts` | raw root ring in `agent.db`, admin `node.state`, roster sync | agent only; **unchanged** | Tier apps with admin socket can still read/write node state (as before; catalog mounts unchanged) |
| Projection v1 legacy — `node-secrets.json` raw root + previous + DSN | raw root ring | accepted only when `allowLegacyV1` true (non-`projection` source) | Same as before while a v1 file is in use |

Anything else not in this table still gets the root in `off`/`prefer` (legacy)
or the `claim`-mapped key in projection v2 through `PlatformSecret`.

## 2. Threat delta

**Before (projection v1):** a compromised tier app read the raw platform root
(and previous generations) from `/run/deployer-secrets/node-secrets.json`. From
that root it could derive every purpose key, decrypt all sealed columns, mint
any workload token, forge system-actor claims, derive the ingress token and
forge/decrypt sessions. Lives in the shared DB `node_config` were also readable
while `/app/data` was mounted.

**After (projection v2):** the raw root stays in `agent.db` and agent memory.
The projection carries only HKDF-derived keys for the five purposes (`session`,
`column`, `claim`, `ingress`, `workload`); there is no `platformSecret` /
`platformSecretPrevious` field and no raw root value. Holding one purpose key
does not let an attacker derive the root or another purpose key (HKDF-SHA256
with distinct `info` values).

**Honest limit:** every tier app still mounts the **same** projection file, so a
compromised tier app can read **all five purpose keys** from that file and use
them for their respective purposes. This milestone removes the root and
cryptographically separates purposes (a leaked key is scoped to its purpose and
cannot be expanded); it does **not** provide per-app/role segmentation. Apps
with the admin socket can still call admin `node.state`/write paths
(`fleet`/`runtime`/orchestrator as before; catalog mounts unchanged) and read
the raw root in `agent.db`; that is out of scope here. Local SQLite fallback
(`off`/`prefer`) still holds the raw root for legacy compatibility.

## 3. Key hierarchy

Root is the platform-secret ring: generation `N` current plus `previous`
generations still accepted (newest first). Per-purpose keys are derived with
`derivePurposeKey` / `derivePurposeKeyRing` / `derivePurposeKeys`
(`shared/src/core/modules/node-state/purpose-keys.ts`):

- HKDF-SHA256, salt `deployer/key-ring/v1`, info `${purpose}:${generation}`,
  32 bytes, output lowercase 64-hex.
- Same derivation the `@deployer/effect-infra` `KeyRing` / sync secret box
  uses, so `column` purpose keys are byte-identical to existing column
  ciphertext keys (verified by schema-codecs specs; not run here).
- Purposes/labels: `session`, `column`, `claim`, `ingress`, `workload`.

Rules:

- Root never projected.
- Each generation's purpose keys are derived from that generation's root; a
  rotated ring's previous entries each get their own derived key with their own
  generation.
- Current + previous preserved newest-first; previous generation numbers are
  lower than the top-level generation and unique in v2.
- Retirement drops a previous generation from the root ring; its derived purpose
  keys disappear with it.
- No independent per-purpose rotation yet: rotating the root rotates all
  purpose keys together.
- Writer derives purpose keys and writes v2 atomically **before** the agent
  store (`agent.db`) and its verifier switch to the new generation
  (`node-state.service.ts` `applyPatch`; if projection write fails, the mutation
  fails and the store keeps the previous record).
- Reader clears its cached projection on **any** read failure (missing,
  symlink/stat/read error, parse/schema failure, identity mismatch, lower
  generation); `lastGeneration` stays monotonic and `hasSeenProjection()`
  reports whether a valid projection was ever seen so column binding can fail
  closed after one disappears or turns invalid.
- No secret values in errors or logs (`LocalDatabaseError` reasons name paths
  fields at most; projection writer errors carry no path/value).

## 4. Projection v2 contract

Writer (`node-agent/src/local/projection/node-secrets-projection.ts`,
`buildNodeSecretsProjection` / `writeNodeSecretsProjection`):

```json
{
  "v": 2,
  "generation": 1,
  "writtenAt": "<ISO>",
  "nodeId": "<node id>",
  "purposes": {
    "session": { "current": "<64 hex>", "previous": [{ "generation": 1, "key": "<64 hex>" }] },
    "column": { "current": "<64 hex>", "previous": [] },
    "claim": { "current": "<64 hex>", "previous": [] },
    "ingress": { "current": "<64 hex>", "previous": [] },
    "workload": { "current": "<64 hex>", "previous": [] }
  },
  "databaseUrl": "<sealed or null>",
  "node": { "...public subset minus joinToken..." }
}
```

- `purposes` is `null` when the agent record carries no platform secret.
- Strict zod schema (`nodeSecretsProjectionV2Schema`): all five purpose rings
  required when `purposes` is non-null; keys must match `/^[0-9a-f]{64}$/`;
  previous generations lower than top-level and unique; unknown keys rejected;
  `node` public subset strips `swarmConfig.joinToken`; `platformSecret` /
  `platformSecretPrevious` are rejected.
- Writer sanitizes previous generations before deriving: keeps only positive
  integer generation `< current`, non-blank value, first occurrence per
  generation, preserving newest-first order. Invalid current generation or
  derivation errors inside `writeNodeSecretsProjection` map to
  `NodeSecretsProjectionWriteFailed` via `Effect.try` (no synchronous throw,
  no file or store change).
- Writer writes `${dir}/node-secrets.json` atomically (`tmp` + fsync + rename;
  directory `0700`, file `0600`, symlink refused); a missing record or one
  without `nodeId` is skipped, not invented.
- Reader (`shared/src/core/modules/node-state/node-secrets-projection.ts`,
  `parseNodeSecretsProjection(raw, { allowLegacyV1 })`,
  `NodeSecretsProjectionReader`): v2 only by default; v1 accepted only when
  `allowLegacyV1: true` (set for `NODE_CONFIG_SOURCE !== 'projection'`).
  `projection` source rejects v1 fail-closed. Reader validates node identity
  (`requireIdentity` true in `projection` source), monotonic generation, and
  clears its cache on every read failure; `hasSeenProjection()` gates fail-closed
  column binding in `prefer` once a seen projection disappears or becomes
  invalid (never derives column keys from a stale v2 claim-mapped snapshot row).
- `NodeConfigRow` compatibility: in v2 `platformSecret` /
  `platformSecretPrevious` fields of the row map to the `claim` purpose ring
  (legacy mapping); `ProjectionPlatformSecret` maps `get()`/`accepted()` to
  `claim`; v1 keeps raw-root behavior. `projectionPurposeRing` and
  `columnKeyRingOfProjection` expose per-purpose rings (v1: legacy raw root for
  purposes; v1 column = HKDF-derived column ring).
- `PurposeSecrets` tag shape (`purpose-secrets.ts`): `get(purpose)` +
  `accepted(purpose)` + `ring(purpose)`.
- `NodeStatePurposeSecrets` (`node-state-purpose-secrets.ts`) modes:
  - `off`: legacy mode. `column` returns the column key ring derived from the
    root (matching the codec); every other purpose returns the raw root ring as
    keys.
  - `prefer`: projection first; missing projection falls back to legacy mode
    (column derived, others raw root); unreadable/invalid projection or
    found-with-null-purposes fails closed to no key (never falls back).
  - `projection`: projection only; missing or unreadable returns null/[].
  - Legacy v1 projection behaves like legacy mode: raw root ring, except
    `column` which derives the column ring from root.
  - `PlatformSecret` remains the raw root in legacy modes.

## 5. Consumer mapping — what each owns now

- **session**: `auth.module.ts` requests `PurposeSecrets.ring('session')` for
  Better Auth's `AuthSecretRing` (`BETTER_AUTH_SECRET`/`BETTER_AUTH_SECRETS`
  from `createBetterAuth`). Legacy modes still call `ensurePlatformSecret()`
  first, then `PurposeSecrets` returns the legacy root ring; in v2 no raw root
  is needed. `process.env.AUTH_SECRET` / `BETTER_AUTH_SECRET` are published from
  `ring.value` (`??=`, operator env wins).
- **column**: `schema-codecs.ts` owns `directColumnSealer` over a final
  `column` purpose ring: AES-256-GCM, kid `column:<gen>`, AAD
  `encodeAad(kid, COLUMN_CODEC_AAD)`, same sealed text format as
  `makeSyncSecretBox`. `resolveSealer`/`bindEncryptionRoot` derive column keys
  from the root ring; `resolveColumnSealer`/`bindColumnKeySource` accept a
  pre-derived column ring; `deriveColumnKeyRing` is exported and validates
  roots via `validateRootSecret` (weak roots refused), and `NodeStateModule`
  root-column paths use it. `NodeStateModule` binds the v2 projection column
  ring, or in `prefer` fails closed (null) once a seen projection disappears or
  becomes invalid instead of deriving from a stale claim-mapped snapshot row;
  `projection` mode has no boot-ring fallback. No fallback key in any
  environment.
- **claim/system-actor**: `requireSystemActor` now requires `PurposeSecrets` and
  verifies against `accepted('claim')` (current first, then previous; no
  secret ⇒ 403). `SessionResolver.remote` signs introspection claims with
  `PurposeSecrets.get('claim')` via `AuthModule`'s provider. Legacy
  `PlatformSecret` in projection v2 maps to `claim` current/previous, so
  un-migrated signers across bff/fleet/identity/runtime/authz/approval stay
  consistent with verifiers.
- **ingress**: the `ingress` purpose key is derived and projected, but
  `traefik.supervisor.ts` and `traefik-ingress-config.controller.ts` are outside
  this workstream and still consume legacy `PlatformSecret`/snapshot mapped to
  `claim`. The current ingress token is therefore derived from `claim`
  compatibility material. Switching those two files to
  `PurposeSecrets('ingress')` is an out-of-scope follow-up.
- **workload**: node-agent `WorkloadTokenVerifier` accepts the `workload`
  purpose ring, the `claim` purpose ring (legacy runtime mint via
  `PlatformSecret` mapping) and the raw root ring (pre-upgrade tokens), current
  + previous generations, timing-safe; retired/unknown ⇒ 401, missing current ⇒
  500. A whitespace-only current root is rejected; whitespace/malformed/
  duplicate/non-lower previous entries are skipped for both raw and purpose
  derivation. Runtime mint (`workload-token.ts` + execution workflow) is outside
  this workstream and still calls `PlatformSecret.get()` (→ `claim` in v2).
- **other root consumers not migrated**:
  - backup sealing: reads `PlatformSecret.get()` → `claim` in v2; new backups
    sealed under claim-mapped material; old artifacts sealed under raw root
    break (see §6 blockers);
  - SSO sealing: `auth.module.ts` passes `ring.value` (now `session` purpose in
    v2), so envelopes sealed under the old root cannot be opened (see §6);
  - setup global-DB password derivation: orchestrator still uses its local root
    path (`SetupGateService` ensures local platform secret; phase-4 exception),
    compatible while orchestrator stays local/`off`; if it ever moves to
    projection v2 it needs a `global-db` purpose key;
  - setup claim env token: still HMAC from env `AUTH_SECRET`; note
    `auth.module.ts` now publishes `AUTH_SECRET` from the session key when env
    unset (content differs from old root in v2), but setup env behavior is
    unchanged in this slice;
  - secret inventory fingerprint: agent-side fingerprint of root value;
  - node-agent stored record/admin door/peer sync: raw root remains in
    `agent.db`, returned by admin `node.state`, synced by
    `platform-secret-sync.service.ts`; unchanged.

## 6. Compatibility & migration

- **Column ciphertext: fully compatible.** Same HKDF key bytes, AEAD format, kid
  and AAD. Old rows open under the derived column ring; new writes use the same
  format; mixed versions interoperate. Specs assert round-trip interop with
  `makeSyncSecretBox` and bound column ring (not run).
- **Better Auth sessions:** key changes from raw root to `session` purpose key
  on projection v2, so existing session cookies/payloads are invalidated
  (re-login). Documented acceptable short-lived rotation; no persistent break.
- **System-actor claims:** 60 s TTL. v2 verifies with `claim` purpose key while
  old signers used raw root; during a mixed-version rollout old claims may be
  rejected for up to the 60 s window. No persistent break; all in-repo signers
  using `PlatformSecret` in v2 already map to `claim`.
- **Workload tokens:** verifier accepts raw-root (pre-upgrade), `claim` (legacy
  mint in v2) and `workload` purpose rings, current + previous, so existing
  7-day tokens stay valid across upgrade and rotation. Retired/unknown remain
  401; missing current remains 500. Cutover break only happens if cleanup drops
  raw/claim acceptance before the runtime mint migrates and old tokens expire.
- **Ingress token:** supervisor and controller both read the claim-compat key
  from `NodeConfigSnapshot`/`PlatformSecret` in a v2 deployment, so they agree;
  legacy `off`/`prefer` remain root. Tokens derived under the old root become
  invalid after switching (polling token; transient until both sides restart).
- **Stored-data blockers:**
  - old database backup artifacts sealed with
    `HKDF(root, per-artifact salt, info 'deployer/database-backup/v1')` cannot be
    opened without root ⇒ runtime restore of pre-v2 artifacts is a migration
    blocker. New backups use the current mapping (in v2, runtime's
    `PlatformSecret` maps to `claim`), sealed under the claim key; a future
    migration should move backup sealing to a dedicated purpose.
  - old SSO client-secret envelopes sealed with
    `sha256(root + ':deployer:sso-secret:v1')` cannot be opened once
    `AUTH_SECRET`/`ring.value` becomes the session key; `loadSsoProviders` skips
    unreadable secrets (providers disappear) ⇒ migration blocker. Re-enter/
    re-seal secrets or add dual-read via the agent-held root.
  - setup DB password: orchestrator local root path stays compatible while
    orchestrator keeps local DB/`off` (phase-4 exception). If orchestrator
    ever moves to projection v2, it needs a purpose key for `global-db`
    password derivation.
  - setup claim/env `AUTH_SECRET` compatibility not changed in this slice.
- **v1 projection legacy:** accepted only when `allowLegacyV1` true
  (`NODE_CONFIG_SOURCE` not `projection`); preserves old raw-root behavior.
  Strict `projection` requires v2. Deploy order: agent first (writes v2), then
  apps. Rollback: set `NODE_CONFIG_SOURCE=prefer`/`off` or redeploy previous
  version; old agent rollback would write v1 and strict `projection` rejects v1
  until source changed. No columns dropped.
- **Prefer/off local SQLite behavior:** in legacy modes `PurposeSecrets`
  returns the raw root ring for every purpose **except `column`**, which
  derives the column key ring from root (matching the codec); `PlatformSecret`
  returns the raw root; codecs derive column from root = same bytes; legacy
  behavior preserved. After a seen v2 projection disappears/becomes invalid in
  `prefer`, column binding fails closed instead of falling back to the stale
  snapshot row.

## 7. Rollback

- App-only rollback: set `NODE_CONFIG_SOURCE=prefer` or `off` and restart. The
  agent's v2 file is ignored for legacy modes (prefer reads it first though —
  note prefer over a v2 file still uses its purpose keys; to get old root
  behavior use `off`, or roll back to previous agent that writes v1, which
  `prefer` accepts via `allowLegacyV1`).
- Strict `projection` + v1 file fails closed by design; either update the agent
  to write v2 or change the source.
- Agent rollback: previous agent writes v1; v2 readers in non-`projection`
  sources accept it, strict `projection` fails readiness until reverted. No DB
  columns or stored data are dropped, so rollback is config/redeploy only.
- Projection write failure fails the agent mutation and leaves the store
  unchanged; the old generation stays active.

## 8. Tests added/updated (not executed)

- `apps/api/shared/src/core/modules/node-state/purpose-keys.spec.ts`
- `apps/api/shared/src/core/modules/node-state/node-state-purpose-secrets.spec.ts`
- `apps/api/shared/src/core/modules/node-state/node-secrets-projection.spec.ts`
- `apps/api/tier/node-agent/src/local/projection/node-secrets-projection.spec.ts`
- `apps/api/tier/node-agent/src/boot/node-secrets-projection.spec.ts`
- `apps/api/shared/src/core/modules/node-state/node-state.module.spec.ts`
- `apps/api/shared/src/config/drizzle/schema-codecs.spec.ts`
- `apps/api/tier/node-agent/src/modules/node/services/node-state/node-state.service.spec.ts`
- `apps/api/tier/node-agent/src/modules/runtime/services/workload-token-verifier.service.spec.ts`
- `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.spec.ts`
- `apps/api/shared/src/core/modules/auth/orpc/session-resolver/remote-session-resolver.spec.ts`

Hardening coverage added to these specs: writer invalid-generation mapping and
previous-entry sanitization; weak-root validation via `deriveColumnKeyRing`;
reader cache-clear on failure + `hasSeenProjection`; `prefer`/`projection`
column-binding fail-closed after a seen projection disappears/invalidates;
workload verifier whitespace-only current and malformed/duplicate/non-lower
previous entries. None were run in this workstream; no validation commands run.

## 9. What remains open (updated 2026-12-15, per-app segmentation slice)

**Closed or bounded in the follow-up slice (code-read only, no validation run):**

- **Per-app projection segmentation (was item 1):** the agent now writes
  projection **v3** per-app files at `apps/<app>/node-secrets.json` in addition
  to the legacy combined v2 `node-secrets.json`. Each tier app mounts only its
  own named volume `deployer-node-secrets-<app>` RO at `/run/deployer-secrets`
  and sets `NODE_CONFIG_PROJECTION_APP=<app>`; the reader rejects missing or
  cross-purpose keys and an app mismatch. Explicit map:
  `health`/`project`/`fleet` = `session,column,claim`;
  `identity` = `session,column,claim,sso,sso-legacy`;
  `bff` = `session,column,claim,sso,sso-legacy,ingress`;
  `runtime` = `session,column,claim,workload,backup`.
  Legacy single-file v1/v2 is accepted only when no explicit app role is set
  (`allowLegacyV1`/`allowLegacyV2` gated, warning once); new compose and the
  provisioner set the app env. Provisioner ensures the per-app volumes; agent
  container, Swarm spec and compose mount all six into the agent;
  `check:tier-mounts` asserts each app mounts only its own volume. The
  orchestrator stays the phase-4 `/app/data` exception (no projection mount).
- **Traefik ingress purpose:** supervisor (`ingressSecret`) and controller
  (`PurposeSecrets.accepted('ingress')`) now use the `ingress` purpose key; the
  orchestrator derives the same key from its local root (legacy/phase-4 path).
  Old raw-root/claim-derived Traefik tokens are invalid after the ingress
  reconfigure (transient poll restart documented).
- **Runtime workload mint:** workflow mints from
  `PurposeSecrets.get('workload')`; verifier order is now `workload` ring,
  then `claim` ring, then raw root (all current+previous, deduped), keeping
  pre-migration 7-day tokens valid; remove claim/raw-root acceptance after TTL
  and rotation drain.
- **Backup sealing purpose + compat:** new artifacts seal with the current
  `backup` purpose key; opening tries `backup` ring, then `claim` ring (v2-era
  artifacts sealed through the legacy PlatformSecret->claim mapping), then the
  bounded admin-only `LegacyBackupRoot` raw-root ring (pre-v2 artifacts; only
  mounted/admin-socket apps, runtime only) and fails closed if none opens.
- **SSO sealing purpose + compat:** new envelopes seal with the `sso` purpose
  key; opening tries `sso` ring, then `session` ring (v2 envelopes),
  then the documented `sso-legacy` compatibility purpose key =
  `sha256(root + ':deployer:sso-secret:v1')` (exact pre-v2 envelope key, never
  used for new sealing). A failed open still skips only that provider.
- **Projection-mode admin root reads (bounded):** `ProjectionNodeConfigRepository`
  uses the admin adapter with `omitPlatformSecret`, so tier code does not map
  or write the raw root through `NodeConfigRepository`; only
  `LegacyBackupRoot` consumes the admin root for backup decrypt compat.
- **Verifier helper/API:** `PURPOSE_NAMES` now has eight entries; projection
  schema types/schemas are exported (`nodeSecretsProjectionV3Schema`).

**Still open:**

1. **Admin-door raw root surface:** direct admin `node.state` (and peer
   `roster.platformSecret`) still returns the raw root ring to any process with
   the admin/peer socket; `LegacyBackupRoot` relies on the admin socket for
   old-backup decrypt. Closing it needs a contract/admin-door split (redacted
   or purpose-scoped admin projection) and is **not** done here. The
   orchestrator setup writer keeps its `/app/data` + raw-root exception.
2. **`session` / `sso` breadth:** all scheduled apps still need `session`
   (and `bff`/`identity` need `sso`/`sso-legacy`) while `AUTH_PROVIDER` defaults
   to `local` on shared databases; narrowing those needs non-identity apps on
   `AUTH_PROVIDER=remote`, which is config work outside this slice.
3. **Setup DB password derivation:** still orchestrator local root path; if a
   projection-mode orchestrator is ever introduced it needs a `global-db`
   purpose key.
4. **Agent-side root surfaces:** raw root remains in `agent.db`/local SQLite
   fallback, admin door, peer sync; local `off`/`prefer` fallback still holds
   raw root.
5. **Rotation/retirement is root-wide**, not per-purpose; no per-purpose
   rotation API yet.
6. **Legacy gates removal:** `allowLegacyV1`/`allowLegacyV2` single-file paths
   and legacy v2 backup/SSO fallbacks remain until upgrades finish; v3 per-app
   files are the target. Old pre-v2 backup artifacts still depend on
   `LegacyBackupRoot` admin root until re-sealed.
7. **Verifier cleanup:** remove raw-root and `claim` acceptance after mint moved
   to `workload` and TTLs/rotation drain.
8. **No validation commands run:** unit/type/lint gates still to be executed by
   integration; live deployment, rotation, rollback and stored-data migration
   tests are still needed.
