# Auth authority: identity is the only Better Auth server

Database-per-service is mandatory, and **exactly one process constructs Better Auth:
`svc-identity`**. Every non-identity app/process — including the BFF, jobs, agent and workers —
runs remote auth, verifies short-lived session tokens minted by identity and otherwise resolves
Better Auth credentials through identity's internal introspection contract. A non-identity
service's own database has no `user`/`session`/`apikey`/`passkey` rows at all (and the DB-less
agent has no database), so a second local Better Auth instance would either refuse every request
or invent sessions.

## Configuration

| Key | Values | Meaning |
| --- | --- | --- |
| `AUTH_PROVIDER` | `local` (identity only) or `remote` (every non-identity app/process) | `local` builds Better Auth from `identity_db`; `remote` verifies identity-minted session tokens locally, falls back to identity introspection for Better Auth credentials and constructs no Better Auth instance. |
| `AUTH_SERVICE_URL` | `http(s)://…` URL | Identity's base URL (`http://svc-identity:3102`). Required when `AUTH_PROVIDER=remote`. |

Selection is explicit, never inferred, and has no mode variable. `authModeFromEnv`
(`apps/api/shared/src/core/modules/auth/auth-mode.ts`) and the `apiEnvSchema` cross-field guard
(`packages/config/env/src/index.ts`) **refuse the boot** when:

- `AUTH_PROVIDER=remote` and `AUTH_SERVICE_URL` is missing or not `http(s)://…`;
- `AUTH_PROVIDER=remote` on `DB_SERVICE=identity` (identity is the authority and always runs local auth);
- `AUTH_PROVIDER=local` (or unset) on a non-identity `DB_SERVICE` (this process's own database
  has no auth tables);
- `AUTH_PROVIDER` is any value other than `local` or `remote`;
- `AUTH_PROVIDER=remote` on a node without a usable `session` purpose key ring
  (`assertRemoteSessionKeyRing` in `AuthModule`).

Failing closed means a misconfigured process does not start and serve anonymous traffic; there is
no "try local, fall back to remote" path.

## What remote mode changes

- **No Better Auth instance.** The `AuthModule` options provider resolves to `null` via
  `resolveAuthModuleOptions(mode, buildLocal)`, which returns before node-config, SSO or Better
  Auth work. `AuthCoreService.remote` provides the transport's empty auth context and
  `requireAuth`, and throws for anything that would call Better Auth itself.
- **No `/api/auth/**` mount.** `containerHttpEdge` treats the `null` options as "not mounted"
  (`apps/api/shared/src/server/http-edge/http-edge.ts`). Better Auth's own routes (sign-in/out,
  passkey, 2FA, API keys) exist only on identity.
- **Remote `SessionResolver`.** `SessionResolver.remote`
  (`orpc/session-resolver/session-resolver.ts`) verifies session tokens locally with
  cached/derived public keys, and explicit token verification makes no introspection call. An
  explicit token from header
  `x-deployer-session-token` or cookie `deployer.session_token` is verified locally; an invalid
  explicit token never falls back to introspection (fail closed). When only the Better Auth
  credential is present, the resolver uses a short-TTL per-process introspection cache
  (default 10s) keyed by SHA-256 fingerprint of the forwarded credentials — never raw
  credentials as key, never logged. A cache miss forwards exactly `cookie`, `authorization`
  and `x-api-key` in the body of `identityInternalContract.introspect`
  (`POST /internal/identity/session/introspect`), signed with a fresh system-actor claim
  (`aud: identity`) per request. Identity verifies the caller's own credential through Better
  Auth; the claim only proves a peer asked.

If the cached introspection answer carries a token, subsequent requests verify that token
locally; otherwise the cached introspection answer is accepted only while the authz epoch
matches. The answer is validated with `identitySessionIntrospectionSchema` and then rebuilt
into the same `UserSession` shape the local resolver returns (role cap, API-key
scope/permissions, enrolled MFA facts, installed MFA policy). Unreachable, malformed, expired
or wrong-audience tokens, expired sessions, revoked/unavailable epochs and `null` answers
deny; the cookie is never trusted on its own.

## Database boundary

Local-auth Better Auth runs through `AuthModule` injecting
`GLOBAL_DATABASE_CONNECTION` (`GlobalDatabase`) and wrapping it once with
`awaitableAuthDatabase` (`apps/api/shared/src/config/auth/database.ts`); `AuthDatabase`
aliases `BetterAuthDatabase` from `@deployer/auth/server`. Better Auth's Promise-facing
`drizzleAdapter` and direct hooks (audit, step-up, SSO loader, credential facts,
authz-epoch read/bump, session-token hooks) all execute queries on the same Effect
`PgClient` pool through that one thenable facade (`runPromiseUnwrapped`; `transaction`
unsupported); no dedicated node-postgres auth pool/handle or `AUTH_DATABASE_*` tokens
exist. Better Auth's Promise-facing nature is a library adapter seam, not a second
database handle.

Setup/admin provisioning (`withAuthDatabase` in
`apps/api/shared/src/core/admin-bootstrap/auth-database.ts`, called by setup local
initialization and default-admin seeding for the orchestrator's in-process provisioning/restart
bootstrap) targets `identity_db` and opens a scoped single-connection Effect `PgClient` layer +
`PgDrizzle.makeWithDefaults({ relations: globalRelations })`, wrapped by
`awaitableAuthDatabase` — same Effect driver, no `pg.Pool` /
`drizzle-orm/node-postgres`. `apps/api/shared/src/auth.ts` is type-only
(`export type { Auth }`); the eager `drizzle.mock` instance is gone.

`PermissionStore` (`@deployer/auth/permissions`) is Effect-native:
`capabilities(actor, scope): Effect.Effect<CapabilitySet, unknown>` and optional
`snapshot(): Effect.Effect<PermissionCatalogue, unknown>`. Identity serves the snapshot
through `PermissionStoreService.snapshot()`; peers use `RemotePermissionStore`. Shared
`roleTableStore`, `scopeCapabilityStore`, `actorCeilingStore`, `AuthzFilter`,
`PermissionStoreService`, `RemotePermissionStore` and `ProjectScopeCapabilitySource` are
Effect-native (the old `effect-permission-store.ts` was removed; no
`runPromiseUnwrapped` remains in `apps/api/shared/src/core/authz/**`).
`@deployer/nest-effect` `Authz`, `authzGate`, access decision/middleware and
`scopeCapabilityStore`/`ScopeCapabilitySource` consume the Effect port; `authzGate`
stays an async oRPC middleware and bridges at that single Promise edge with
`Effect.runPromise`.

Runtime auth and provisioning have no raw `pg.Pool` / `drizzle-orm/node-postgres`: the
service-release provisioner and `testing/scratch-database.ts` use the scoped Effect
`PgClient`/`SqlClient` driver. The service-release integration specs still use raw `pg.Pool`
(`packages/schema/src/codecs/codec-registry.spec.ts` is a spec, out of scope).

## Session token design

Identity remains the sole Better Auth server and the only signer of short-lived Ed25519
(`EdDSA`) session tokens: `typ: 'dc-session'`, `v: 1`, `aud: 'deployer-api'`, TTL 60s, and
`kid` = session purpose key ring generation. The primitive lives in
`packages/auth/src/server/session-token.ts` (`signSessionToken`, `verifySessionToken`,
`sessionTokenRingKeys`) and is exported from `@deployer/auth/server`.

- **Key derivation.** Each accepted `session` purpose key (`PurposeSecrets.ring('session')`,
  projection v3 per-app purpose vocabulary; legacy modes map from the root ring) derives an
  Ed25519 seed with distinct HMAC label `deployer:session-token:v1:seed`, domain-separated
  from actor-claim keys (`deployer:actor-claim:v1:seed`). The verification key set is the
  current generation plus previous generations still in the ring, keyed by `kid`. An unknown
  `kid` fails closed; rotation accepts old tokens while their generation stays in the ring.
- **Claims.** `sub` (user id), `role`, `sid` (Better Auth session id), `sidExpiresAt`
  (session-row expiry checked on every verify), strict `iat`/`exp`, `epoch` (authz epoch at
  mint), `twoFactorEnabled`, `banned`, `impersonatedBy`, `mfa: { totp, passkey }`, and the
  API-key credential ceiling `apiKey: { role, scope, permissions } | null` so a key token
  cannot elevate above the key's owner. No password, session secret or email in the token.
- **Emission.** A Better Auth plugin appended last (`sessionTokenPlugin` in
  `packages/auth/src/server/auth/session-token-hook.ts`, wired by `betterAuthFactory` in
  `packages/auth/src/server/auth/auth.ts` and `createBetterAuth` in
  `apps/api/shared/src/config/auth/auth.ts`) mints the 60s token on successful responses that
  create or refresh a session: session `newSession` paths and maintained-session paths
  `/get-session`, `/change-password`, `/device/approve`, `/device/token`,
  `/passkey/verify-authentication`, `/passkey/verify-registration`,
  `/passkey/delete-passkey`, and `/two-factor/verify-*`. It reads the global epoch (missing
  row = 0) and DB credential facts (MFA and API-key ceiling); an API-key credential request
  carries the key ceiling or is omitted. Success sets response header
  `x-deployer-session-token` and cookie `deployer.session_token` (`HttpOnly`,
  `SameSite=Lax`, `Path=/`, `Secure` when HTTPS, `Max-Age=60`). Successful `/sign-out`,
  `/revoke-session`, `/revoke-sessions`, `/revoke-other-sessions`, `/reset-password`, and
  `/delete-user` clear the cookie (`Max-Age=0`). Failed responses never mint, clear or bump;
  a mint failure (missing ring, epoch or facts, or signing error) omits header and cookie and
  never fails the auth response. The plugin runs last so a 2FA-pending sign-in that clears
  `newSession` cannot mint.
- **Introspection contract.** `identityInternalContract.introspect` adds optional additive
  fields `epoch` and `accessToken: { token, expiresAt } | null`. Identity mints the token in
  `IdentityInternalService` when `PurposeSecrets.ring('session')` and the epoch are readable;
  anonymous or unreadable-epoch answers carry no token.
- **BFF propagation.** `service-auth-context.edge` captures the inbound explicit
  `x-deployer-session-token` header (string or first repeated value, trimmed, blank ignored),
  stores it in the auth context alongside cookie, authorization and API key for both
  authenticated and anonymous requests, and an explicit header alone can resolve a session and
  mint a claim. `serviceAuthHeaders` adds the header to outbound peer calls only when the
  caller actually presented it; the inbound `cookie` (including `deployer.session_token` when
  the browser sent it) is forwarded unchanged, and a cookie token is never promoted to the
  explicit header (avoiding a stale cookie token failing closed beside a valid Better Auth
  cookie). Raw preview-wake and webhook handlers run before this edge and are unchanged.
- **Revocation.** `authz_epoch` is the revocation clock: one global row (`id: 'global'`,
  missing reads as 0, so the first bump to 1 invalidates implicit-0 tokens). Admin
  `setPasswordAndRevokeCredentials` writes the password, deletes sessions/API keys and bumps
  in one transaction; `revokeSession` bumps in the same transaction only when a session row
  was deleted; `revokeCredentials` deletes sessions/API keys and bumps in the same
  transaction unconditionally. Role changes and bans (`banned === true`) bump
  atomically with session/API-key deletion; unban, profile-only and role-unrelated edits do
  not bump; anonymization bumps.
  Self-service Better Auth `/change-password` and `/reset-password` await an epoch bump after
  the successful password write (not transactional with Better Auth; bump failure is logged
  and the password is already committed); `/change-password` bumps before token mint so its
  returned token carries the new epoch, and
  `emailAndPassword.revokeSessionsOnPasswordReset: true` revokes sessions on reset. Sign-out
  and self-service session revocation do not bump the global epoch (one user's sign-out would
  invalidate every user's live tokens); session-row deletion, cookie clear and the 60s token
  TTL bound replay. Remote resolvers read `identityInternalContract.authzEpoch` (peer-only
  `POST /internal/identity/authz/epoch`, signed system-actor claim `aud: 'identity'`, same
  delegated policy) with a 5s process cache, plus a 10s introspection cache. Token
  verification fails closed on epoch missing, unavailable or mismatch; a global bump
  invalidates every user's live tokens within the epoch cache and token TTL.
- **Fail-closed.** Existing `AUTH_PROVIDER`/`AUTH_SERVICE_URL` boot rules stay; `AuthModule`
  additionally refuses remote boot without a usable `session` purpose key ring
  (`assertRemoteSessionKeyRing`). Missing config, unknown key, tampered/expired token, wrong
  audience, expired session, revoked epoch and unavailable epoch all deny.

### Smallest secure path

Existing Better Auth session cookies are still issued, rotated and stored by identity and
were not replaced; replacing them remains out of scope. Identity now also emits the
short-lived token on successful Better Auth session creation/refresh responses through
`sessionTokenPlugin` (header plus `HttpOnly` cookie) and alongside introspection; remote
resolvers cache/verify it locally, and the BFF forwards only an explicit caller-presented
token header (never synthesized from the cookie). Sensitive/step-up actions can still require
introspection/identity (existing gates unchanged).

### Residual limits

- Admin password/credential revocations, role changes, bans and anonymization bump the global
  `authz_epoch`, so they also invalidate other users' live tokens within the 5s epoch cache
  and 60s token TTL (documented collateral tradeoff).
- Self-service `/change-password` and `/reset-password` bump after Better Auth commits the
  password, outside its transaction: a bump failure is logged, the password stays committed,
  and old tokens remain valid only up to the 60s TTL (reset also revokes sessions via
  `revokeSessionsOnPasswordReset`).
- Sign-out and self-service session revocation do not bump the global epoch; session-row
  deletion, cookie clearing and the 60s token TTL bound replay.
- Remote resolvers cache introspection answers for 10s and the epoch for 5s. An invalid or
  expired explicit token fails closed with no introspection fallback, so a stale forwarded
  explicit header can deny until cleared or expired; the BFF never promotes the cookie token
  into that header.
- Better Auth cookie semantics are not replaced. The `deployer.session_token` cookie
  (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS, `Max-Age=60`) is emitted/cleared
  only on identity's Better Auth responses; raw preview-wake and webhook handlers bypass the
  BFF auth-context edge.

## Cutover: `api.<domain>/api/auth/**` must reach identity

Today the public API host routes to the BFF, and setup's sign-in proxy dials "the full API". The
files that encode this:

- `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts`
  — `apiBackend()` and the `platform-api` route point the api host (and its `/api` prefix) at the
  BFF.
- `infra/docker/compose/common/setup/docker-compose.config.dev.yml` — `SETUP_API_URL` behind
  `/api/auth/*` is `bff:3007`.
- `infra/docker/compose/common/setup/docker-compose.config.prod.yml` — same key defaults to
  `svc-bff`.
- `apps/setup/src/app/api/auth/[...path]/route.ts` — the wizard's same-origin sign-in proxy that
  uses `SETUP_API_URL`.

In the mandatory split topology, a path rule for `/api/auth/**` (and `/internal/identity/**` only on the internal
network) must route to identity. A remote app that receives `/api/auth/**` has no handler:
`/api/auth` is not mounted there, so a missing identity route is a startup-time configuration
error (`AUTH_SERVICE_URL` is part of the boot contract), not a silent 404 that reads like a wrong
password.

## Fleet's app-instance registration

`apps/api/tier/fleet/src/modules/platform/controllers/platform.controller.ts`
(`registerAppInstance`) verifies the account through identity's internal
credential-verification procedure, never through a local Better Auth instance:
`identityInternalContract.verifyCredential`
(`POST /internal/identity/credential/verify`). Fleet mints a **fresh
system-actor claim per call** (`aud: identity`, source `svc-fleet`, never
cached — `identityInternalToken` in
`apps/api/shared/src/core/authz/identity-internal-token.ts`) and presents it on
the internal client, so the endpoint runs with `AUTH_PROVIDER=remote`.

Identity owns the limits on the verifying side: 5 attempts/min per email and
60/min per source. No session, cookie or token is minted — the answer is
`{ valid, userId, role }` and nothing more. The refusal is identical for an
unknown email, a wrong password and a rate-limited attempt (`UNAUTHORIZED`,
"Invalid account credentials"); the account's id and role never reach it, so
the surface cannot be used to enumerate accounts. A valid credential is the
anti-abuse boundary: only a real account holder can register a web instance.
Fleet keeps its own per-IP registration rate limit in front of the call.

## Verification

- `packages/auth/src/server/session-token.spec.ts` pins signing/verification, key derivation
  and `kid` selection, claims, key rotation, and fail-closed unknown `kid`/expiry/audience/epoch.
- `apps/api/shared/src/core/modules/auth/orpc/session-resolver/remote-session-resolver.spec.ts`
  pins local explicit-token header/cookie verification, invalid explicit token never falling
  back to introspection, fingerprint-keyed cache TTL, local verification of cached tokens,
  epoch-bound introspection fallback, API-key cap and permission filter, and
  expiry/null/malformed/unreachable/epoch-mismatch answers, missing platform secret, and that
  no token/secret appears in a failure message.
- Identity `identity-internal.service.spec.ts` / `internal-contract.spec.ts` pin the additive
  `epoch`/`accessToken` introspection fields, token mint only with readable session ring and
  epoch, missing epoch row as 0, and the authz epoch endpoint with its signed claim.
- `packages/auth/src/server/auth/session-token-hook.spec.ts` pins header/`HttpOnly` cookie
  emission and HTTPS `Secure`, 302 session creation, refresh paths and anonymous/2FA-pending
  no-mint, cookie clearing on sign-out/revocation/reset/delete without epoch bump, bump before
  mint on `/change-password`, bump plus clear on `/reset-password`, failed-response no-op,
  API-key ceiling/omission, and fail-closed missing ring/epoch/facts.
- `apps/api/tier/identity/src/modules/user/repositories/user.repository.spec.ts` pins
  transactional epoch bumps for password-plus-revoke, single-session revoke (only when a row
  was deleted), all-credential revoke, role change, ban and combined role+ban once; no bump
  on unban or profile-only edit; and rollback when the bump fails.
- `apps/api/tier/bff/src/clients/service-auth-context.edge.spec.ts` pins explicit header
  capture (first repeated value, trim, blank ignored), forwarding only a caller-presented
  header, unchanged cookie without synthesizing a token header, explicit-token-only session
  resolution and claim minting, and forwarding the explicit token when resolution yields no
  session.
- `auth-mode.spec.ts` pins selection, each refusal (including missing session key ring), and
  that remote mode never calls the local builder.
- `apps/api/shared/src/server/http-edge/http-edge.spec.ts` covers the "no module options → no
  mount" edge; `null` (remote) takes the same branch.

## Related

- `packages/contracts/identity/modules/identity/internal.ts` — the introspection contract.
- `docs/architecture/database-per-service.md` — why a split service has no auth tables.
- `packages/auth/AGENTS.md` — the credential model (`AUTH-054`, `AUTH-056`, `AUTH-064`).

## Tier provisioning

Database-per-service is mandatory: auth tables live only in `identity_db`, and the five
services in `DB_SERVICES` (`identity`, `project`, `runtime`, `fleet`, `health`) each have
their own database. The BFF is stateless (no `DB_SERVICE`, no database). The tier provisioner's
`tierAuthEnvironment` (`services-tier-provisioner.service.ts`) always stamps
`AUTH_PROVIDER=local` on `identity` and `AUTH_PROVIDER=remote` plus
`AUTH_SERVICE_URL=http://svc-identity:3102` on every other tier app — BFF, jobs, agent and
workers included. With `DEPLOYER_PREFIX=<prefix>`, identity's URL is built from
`apiServiceName('identity', prefix)` and its catalog port (`3102`):
`http://svc-identity-<prefix>:3102`. Unprefixed, it is `http://svc-identity:3102`. There is no
mode gate or shared-database branch.

## Remote auth on every non-identity app

`identity_db` is the only database holding the auth tables (`user`, `session`, `account`,
`apikey`, `passkey`, ...). Identity is the sole Better Auth server and always runs with
`AUTH_PROVIDER=local`. Every non-identity app — `health`, `project`, `fleet`, `runtime`,
the stateless BFF (no `DB_SERVICE`, no database), plus jobs, agent and
all workers — must run with:

- `AUTH_PROVIDER=remote`
- `AUTH_SERVICE_URL=http://svc-identity:3102`, or
  `AUTH_SERVICE_URL=http://svc-identity-<prefix>:3102` when `DEPLOYER_PREFIX=<prefix>` is set (the
  naming convention is `svc-<name>` without a prefix and `svc-<name>-<prefix>` with one).

There is no shared-database mode or local-auth fallback: a non-identity service's own database has no
auth tables, and the DB-less BFF and agent have no database at all. The Swarm provisioner stamps these
variables automatically through `tierAuthEnvironment`; static compose/dev deployments wire the same
values explicitly (see below). Env validation fails closed:

- `AUTH_PROVIDER=remote` without `AUTH_SERVICE_URL` is refused at boot (`apiEnvSchema` and
  `authModeFromEnv`); `authModeFromEnv` also rejects a non-`http(s)://` URL.
- `AUTH_PROVIDER=remote` on `DB_SERVICE=identity` is refused.
- `AUTH_PROVIDER=local` (or unset) on a non-identity `DB_SERVICE` is refused.
- Any `AUTH_PROVIDER` other than `local` or `remote` is refused.
- `AUTH_PROVIDER=remote` without a usable `session` purpose key ring is refused
  (`assertRemoteSessionKeyRing` in `AuthModule`).

## Static compose wiring

The static dev compose stack wires auth through the `x-service-auth` anchor in
`infra/docker/compose/docker-compose.services.dev.yml`, merged into the environment of
`svc-health`, `svc-project`, `svc-runtime`, `svc-fleet`, `svc-agent`, `svc-jobs` and the
non-identity workers. The anchor defaults to `AUTH_PROVIDER: ${AUTH_PROVIDER:-remote}` and
`AUTH_SERVICE_URL: ${AUTH_SERVICE_URL:-http://svc-identity:3102}`. The BFF extends the common
`svc-health` definition rather than the dev anchor, so `docker-compose.dev.yml` declares the same
remote defaults explicitly in `bff.environment`. `svc-identity` is forced to
`AUTH_PROVIDER: local` in its environment (and the identity-scope delivery worker also sets
`AUTH_PROVIDER: local`) so a global operator `AUTH_PROVIDER=remote` cannot flip it.

There is no shared-mode default or conditional: static compose always runs identity local and every
non-identity app/worker remote, with `AUTH_SERVICE_URL` defaulting to `http://svc-identity:3102`.
Static compose service names remain unprefixed (`svc-identity`) even when `DEPLOYER_PREFIX` is set.
The BFF service registry uses prefixed `svc-<name>[-<prefix>]` origins via `serviceOrigin` /
`apiServiceName`.
