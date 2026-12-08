# 04 — Client Mode: Authentication, Credentials, and Typed API Access

> **Agent:** 04
> **Scope:** CLI client mode — `login`/`logout`/`whoami`, credential storage, typed API access, and the command→contract mapping.
> **Status:** draft
> **Date:** 2026-12-03

---

## Executive summary

- **Use the Better Auth RFC 8628 device grant as the only login flow.** Do not add a
  second `/auth/cli/token` endpoint (the flow sketched in
  `docs/architecture/11-cli-as-a-client.md` §11.2). Better Auth already owns device
  codes, approval, expiry, rate limiting and session creation; a parallel token
  exchange would be a second auth stack.
- **The current device flow is not usable end-to-end.** `/device/token` returns a raw
  Better Auth session token and no `Set-Cookie`; the BFF's `getSession()` accepts a
  signed session cookie (or a `dk_` API key), and the `bearer()` plugin is **not**
  registered. The CLI stores `access_token` and sends it as `Authorization: Bearer`,
  which the BFF ignores. **Register `bearer()` on the BFF**, or mint a scoped `dk_`
  API key at redemption. This report recommends `bearer()` for interactive login and
  API keys for CI.
- **The approval page is missing.** The old `apps/web/src/app/device/page.tsx` was
  deleted with `apps/web`; `apps/dashboard` has no `/device` route. The CLI can start
  a code but no browser page can approve it. Add `/device` to the dashboard (or a
  minimal BFF-rendered fallback for API-only installs).
- **Credentials become origin-scoped profiles.** A version-2 `credentials.json` holds
  `{ version, defaultProfile, profiles: { <name>: { apiUrl, token, tokenKind, ... } } }`,
  written `0600` in a `0700` directory. `--api`/`DEPLOYER_API_URL` select the API; they
  never cause a credential saved for another origin to be sent to the new one.
- **Precedence is exact:** `--api` > `DEPLOYER_API_URL` > selected profile's saved
  `apiUrl` > compiled `DEFAULT_API_URL` (online). Local compose dev sets
  `DEPLOYER_API_URL=http://api.deployer.localhost`, the loopback ingress; a native
  stack uses `http://127.0.0.1:3007`. Online builds carry the hosted origin, never
  `http://localhost:3001`.
- **Every client command uses a typed oRPC client.** `createORPCClient` over
  `OpenAPILink`, wrapped by the existing `@deployer/service-client`
  `ServiceClientRegistry`, and `createEffectClient` via `bindEffect` inside Effect
  commands. Better Auth's own endpoints (`/device/code`, `/device/token`, `/sign-out`,
  `/revoke-sessions`) are the **only** raw `fetch` calls, because they are auth
  protocol endpoints with no oRPC contract.
- **Command coverage is partial.** `releases.list/logs`, `serviceObservability.logs`,
  `serviceRuntime.restart`, `fleet.overview`, `access.users.list` and
  `access.invitations.create` already exist. `health`, `events`, `projects.list`,
  `projects.show`, `services.list` and `config *` do not; add contracts rather than
  calling raw paths or inventing CLI-only endpoints.
- **Authorization maps cleanly to exit codes:** `401` (including a step-up refusal)
  → `6`; `403` (including an approval refusal) → `1`; transport failure, timeout and
  `5xx` → `4`; success → `0`. Never delete credentials on a `401`; only `logout`
  deletes.
- **`whoami` must call the server.** The current command prints the local file and
  never validates the token. Use a new `auth.session` contract (recommended) or
  compose `access.overview` + `settings.accountGet`; add a `system.info` handshake so
  a CLI never silently calls a contract the API does not serve.

---

## Current state

### What works

| Area                        | Evidence                                                                                                                                     | Notes                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Device code start           | `apps/cli/src/device-flow.ts:38-58`                                                                                                          | `POST /api/auth/device/code`, `client_id: deployer-cli`.                                                          |
| Device code polling         | `apps/cli/src/device-flow.ts:60-81`, `119-165`                                                                                               | `authorization_pending`, `slow_down` (+5 s), `access_denied`, `expired_token`; deadline from `expires_in`.        |
| Credential persistence      | `apps/cli/src/credentials.ts:16-19`, `32-51`, `53-64`                                                                                        | `$XDG_CONFIG_HOME/deployer/credentials.json`, directory `0700`, file `0600`, `chmod` after write.                 |
| Credential tests            | `apps/cli/src/__tests__/credentials.spec.ts:9-35`                                                                                            | Round-trip and `0600` mode.                                                                                       |
| HTTP auth headers           | `apps/cli/src/api.ts:23-32`                                                                                                                  | Sends both `Authorization: Bearer` and `Cookie` when present.                                                     |
| Typed API errors (HTTP)     | `apps/cli/src/api.ts:3-12`, `35-62`                                                                                                          | `ApiError { status, body }`; extracts `message`/`error`/`reason`.                                                 |
| Better Auth device plugin   | `packages/auth/src/server/auth.ts:508`; `packages/auth/src/server/plugins/securityPlugins.ts:177-186`                                        | RFC 8628, `expiresIn: '30m'`, `userCodeLength: 8`, `verificationUri: '/device'`.                                  |
| Better Auth API keys        | `packages/auth/src/server/auth.ts:467`; `packages/auth/src/server/plugins/index.ts:85-102`                                                   | `enableSessionForAPIKeys`, `enableMetadata`, `dk_` prefix, `Bearer dk_…` accepted.                                |
| Session policy              | `packages/auth/src/server/auth.ts:398-414`                                                                                                   | 30-day absolute session, refreshed at most once a day; `freshAge` one day; cookie cache 60 s.                     |
| BFF session resolution      | `apps/api/shared/src/core/modules/auth/orpc/session-resolver.ts:46-72`, `80-97`                                                              | `auth.api.getSession({ headers })`; API-key sessions capped by `cappedApiKeyRole`.                                |
| BFF `requireAuth()`         | `apps/api/shared/src/core/modules/auth/orpc/middlewares.ts:104-115`                                                                          | Provides `CurrentActor`; `Unauthenticated` on no session.                                                         |
| Actor claims                | `packages/auth/src/server/actor-claim.ts:41-47`, `64`, `230-292`                                                                             | 30 s, audience-bound, Ed25519; credential enum includes `device_session`.                                         |
| Typed client infrastructure | `packages/service-client/src/registry/service-client.registry.ts:150-170`, `214-244`; `apps/api/shared/src/server/service-client.ts:180-202` | `bindEffect` → `createEffectClient`; `OpenAPILink` + per-request headers + deadlines + date revival.              |
| Contract surface            | `packages/contracts/bff/index.ts:72-95`                                                                                                      | `bffContract` is contract-only; dashboard already imports it (`apps/dashboard/src/lib/orpc/app-contract.ts:1-9`). |

### What is missing

1. **No working bearer credential for the device-flow token (against the shipped
   Better Auth 1.7.7 configuration).** The device token endpoint returns
   `access_token: session.token` (`packages/auth/node_modules/better-auth/dist/plugins/device-authorization/routes.mjs:455-474`)
   and no `Set-Cookie`; `ctx.context.setNewSession` is not consumed by a cookie writer
   in this version. `getSession()` reads a **signed cookie** only
   (`apps/api/shared/src/core/modules/auth/orpc/session-resolver.ts:80-97`), and
   `apiKeyFromHeaders` accepts only `dk_` keys (`packages/auth/src/server/plugins/index.ts:64-80`).
   The CLI's `token` is therefore not a usable credential. `extractCredentials`
   (`apps/cli/src/device-flow.ts:84-113`) also never receives a cookie in practice.
2. **No `/device` approval page.** `apps/dashboard` has no device route; the archived
   evaluation says the page lived at `apps/web/src/app/device/page.tsx`
   (`apps/doc/content-archive/docs-v1/dev/better-auth-plugin-evaluation.mdx:488`),
   which no longer exists. The plugin's `verificationUri: '/device'` resolves against
   the API's `baseURL` (`routes.mjs:250-258`), so the CLI prints an API-host URL, not
   a dashboard URL.
3. **No `logout` command.** Nothing calls `/api/auth/sign-out` or
   `/revoke-sessions`; `apps/cli/src/main.ts` has no `logout`.
4. **`whoami` is local-only.** `apps/cli/src/main.ts:106-114` prints
   `${apiUrl} (token: yes|cookie)` without contacting the API.
5. **No profiles or multi-API selection.** One `apiUrl` per file; no `--profile`, no
   `DEPLOYER_PROFILE`, no per-origin credential lookup.
6. **No `--api` on client commands.** The global option is read only by `login` and
   `mesh connect` (`apps/cli/src/main.ts:33-44`, `116-121`); `status`, `deploy`, etc.
   call `apiBase(credentials)` (`apps/cli/src/api.ts:14-21`).
7. **No `--json`, `--quiet`, or stable output contract.** Every command prints
   ad-hoc strings; `main.ts:167-172` maps every failure to exit `1`.
8. **No refresh or revocation.** The `token`/`cookie` are never updated after login;
   no response hook captures `set-auth-token` or a refreshed `Set-Cookie`.
9. **No API version handshake.** `/openapi.json` reports a hand-written `1.0.0`
   (`apps/api/tier/bff/src/orpc/openapi.ts:19`), not a contract version.
10. **No platform health or event-stream contract.** `healthContract.detailed`
    exists (`packages/contracts/health/modules/health/detailed.ts:74-80`) but is not
    in `bffContract`; `fleet.swarmEvents` (`packages/contracts/bff/modules/fleet.ts:1023-1043`)
    is Docker engine events, not a platform event stream.
11. **No project/service list contracts.** `projectsContract` has create/domain/
    resource-config only (`packages/contracts/bff/modules/projects.ts:126-132`);
    `servicesContract` has no `list` (`packages/contracts/bff/modules/services.ts:635-665`).
    `groups.tree` is the only tree read (`packages/contracts/project/modules/group/index.ts:381-401`).
12. **No device client validation or code/token rate limits.** `validateClient` is not
    configured (`securityPlugins.ts:177-186`), so any `client_id` is accepted; the
    plugin's rate limit covers `/device` only (`routes.mjs` plugin options), not
    `/device/code` or `/device/token`.
13. **No atomic credential write, symlink refusal, or origin binding.** `writeFile`
    follows symlinks and truncates in place (`apps/cli/src/credentials.ts:53-64`);
    `apiBase` can pair a saved token with a different `DEPLOYER_API_URL`.
14. **No e2e device-flow test.** `apps/cli/src/__tests__/device-flow.spec.ts` uses a
    fake `fetch` and asserts the cookie fixture; it does not run the real Better Auth
    plugin or the approval page.
15. **No wire-level step-up/approval codes.** `authzErrorResponse` has the
    `STEP_UP_REQUIRED` (401) and `APPROVAL_REQUIRED` (403) table
    (`packages/nest/effect/src/authz.ts:103-120`), but it is not wired into the
    transport, and neither code is in `STANDARD_DOMAIN_ERROR_DEFS`
    (`packages/transport/orpc/src/standard-errors.ts:97-133`). `mapDomainError`
    therefore collapses them to `UNAUTHORIZED`/`FORBIDDEN`. The CLI can branch on
    status today; add the two codes in Phase 0 for an exact hint.

### Conflicts with the target docs

| Conflict                                    | Target doc                                                                | Current code                                                   | Resolution                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Login endpoint                              | §11.2 says `POST /auth/cli/token` returning `{ token, expiresAt, actor }` | Better Auth `/api/auth/device/code` + `/device/token`          | Keep RFC 8628; update §11.2. A custom token endpoint is a second auth stack.                         |
| Credential carrier                          | §11.2 says `Authorization: Bearer <token>`                                | BFF accepts only a signed cookie or `dk_` API key              | Add Better Auth `bearer()` (or mint a `dk_` key).                                                    |
| `status`                                    | §11.3 lists `status` as **local**                                         | `apps/cli/src/commands.ts:44-54` calls `/projects`             | Move `status` to local (report 03); add `projects list` for the old behavior.                        |
| CLI path                                    | §11.8 says `apps/api/cli/` / `@deployer/api-cli`                          | `apps/cli` / `@deployer/cli`                                   | Keep `apps/cli` (it exists, is wired and tested); update §11.8.                                      |
| "short lifetime, with refresh"              | §11.2                                                                     | 30-day session, no refresh token; `updateAge` refreshes on use | Document session refresh, not OAuth refresh; no refresh-token endpoint.                              |
| "every command maps to existing procedures" | §11.3                                                                     | Several commands have no procedure                             | Add contracts (`system`, `auth`, `platformHealth`, `platformEvents`, project list); do not raw-path. |
| `--json`/`--quiet`                          | §11.5                                                                     | None implemented                                               | Add the output contract in §4.8.                                                                     |
| `logout`                                    | §11.3                                                                     | None                                                           | Add it.                                                                                              |
| Local default                               | §11.2/local dev                                                           | `apiBase` defaults to `http://localhost:3001`                  | Default `http://api.deployer.localhost` in compose dev (native uses `http://127.0.0.1:3007`); compiled online default otherwise. |

---

## Stack alignment

This section is the hard requirement from `00-shared-brief.md` §"Stack reuse and
transport": no parallel transport, no bespoke JSON frame protocol, no second client
layer.

### What the CLI uses

| Concern                            | Existing repo piece                                                                                                                                                          | CLI usage                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Contract source                    | `@deployer/bff-contracts` (`packages/contracts/bff/index.ts:72-95`)                                                                                                          | `import { bffContract } from '@deployer/bff-contracts'`; no server import. |
| HTTP unary client                  | `createORPCClient` + `OpenAPILink` (`packages/service-client/src/registry/service-client.registry.ts:214-244`)                                                               | `ServiceClientRegistry` bound to `bffContract`.                            |
| Effect client                      | `createEffectClient` (`packages/service-client/src/registry/service-client.registry.ts:150-170`; `apps/api/shared/src/server/service-client.ts:195-201`)                     | `registry.bindEffect('bff', bffContract)`; commands `yield*` calls.        |
| Deadlines / retries / date revival | `makeServiceFetch` (`packages/service-client/src/transport/service-fetch.ts:142-232`) + the registry's output-schema interceptor (`service-client.registry.ts:233-243`)      | Reused by the registry; no new retry or date-revival logic.                |
| Streaming                          | `streamLinkPlugin` / `ObservableLinkPlugin` (`packages/transport/orpc/src/observable/stream-plugin.ts:43-48`; `observable/link-plugin.ts:43-166`)                            | `logs -f`, `events -f` over the contract's `observable()`/event iterator.  |
| WebSocket RPC                      | `RPCLink` from `@orpc/client/websocket` (`packages/mesh/client/src/websocket-link.ts:91-104`)                                                                                | Relay/tunnel only (report 08); not BFF calls.                              |
| Domain errors                      | `ORPCError` + `standardDomainErrorPayloadSchema` (`packages/transport/orpc/src/standard-errors.ts:11-16`, `28-46`)                                                           | Map `code`/`status` to CLI exit codes.                                     |
| Auth middleware                    | `requireAuth()`, `accessRequired`, `accessDelegated` (`apps/api/shared/src/core/modules/auth/orpc/middlewares.ts:104-115`; `packages/nest/effect/src/access/index.ts:31-41`) | The CLI only sends credentials; the BFF decides.                           |
| Actor forwarding                   | `serviceAuthContextEdge` + `serviceAuthHeaders` (`apps/api/tier/bff/src/clients/service-auth-context.edge.ts:66-139`; `service-auth-context.ts:63-75`)                       | No CLI code; server-to-server only.                                        |

### The only non-oRPC surface: Better Auth's auth endpoints

`POST /api/auth/device/code`, `POST /api/auth/device/token`, `POST /api/auth/sign-out`
and (for `logout --all`) `POST /api/auth/revoke-sessions` remain raw `fetch` calls,
wrapped in one `AuthHttp` service. Reasons:

1. They are **Better Auth's own endpoints**, not platform procedures. Better Auth owns
   the device-code table, approval state machine, expiry, polling interval, session
   deletion and rate limits.
2. Wrapping them in an oRPC contract would either duplicate that state machine or
   create a second token issuer. The brief says no duplicate auth stack.
3. Better Auth's client plugin only registers path methods
   (`packages/auth/node_modules/better-auth/dist/plugins/device-authorization/client.mjs`);
   it does not type the grant/token payloads, so a typed wrapper adds no safety.
4. `logout` is a session deletion, not a platform decision. A contract wrapper would
   forward to the same endpoint and add a hop without adding an authorization rule.

Everything else — `whoami`, every client read, every client mutation, every stream —
goes through a typed oRPC client. `whoami` uses `auth.session`; `logout` uses the raw
Better Auth endpoint and then deletes the local profile.

### Why not a second client layer

`ServiceClientRegistry` already provides:

- one cached client per `(service, contract)`;
- per-request headers, so the credential can change between calls;
- a 15 s default deadline and one idempotent transport retry;
- a one-shot `401` retry when the header provider returns different credentials;
- date revival by output schema.

The CLI should not re-implement any of those. Its `PlatformClient` is a thin
`Context.Service` over the registry, not a new transport.

`BaseClient` is deliberately not used: it flattens a contract's leaves onto one object,
and the CLI binds exactly one contract (`bffContract`) and calls its namespaced
procedures (`releases.list`, `access.users.list`). Flattening would create ambiguous
short names (`list`, `get`) across the namespaces; the namespaced client is the correct
surface for a CLI command that already knows its verb.

---

## Proposed design

### 4.1 Credential model and storage

#### File format (version 2)

```ts
// apps/cli/src/client/credential-store.ts
export type StoredCredential = {
    readonly apiUrl: string // normalised origin, no trailing slash
    readonly token: string // session token or dk_ API key
    readonly tokenKind: 'session' | 'api_token'
    readonly obtainedVia: 'device' | 'migrated'
    readonly loggedInAt: string // ISO
    readonly expiresAt?: string // advisory; the server is authoritative
    readonly actor?: {
        readonly id: string
        readonly email: string
        readonly role: string
    }
}

export type CredentialFile = {
    readonly version: 2
    readonly defaultProfile: string
    readonly profiles: Record<string, StoredCredential>
}
```

- Path: `$XDG_CONFIG_HOME/deployer/credentials.json`, else
  `~/.config/deployer/credentials.json` (same as today, `apps/cli/src/credentials.ts:16-19`).
- Directory `0700`; file `0600`.
- **Atomic write:** write a temp file in the same directory with `mode: 0o600`,
  `fsync`, then `rename` over the target. Never truncate the live file in place.
- **Refuse symlinks:** `lstat` the target and the temp path; if either is a symlink,
  refuse with a security error. `writeFile` otherwise follows a symlink and could
  write a credential into an attacker-chosen file.
- **Never store `cookie` in v2.** If a server still returns one, read it for the
  current command only; do not persist it. The bearer token is host-agnostic and does
  not need a cookie jar.
- **Migration:** on read, if the file has the v1 shape
  (`{ apiUrl, token?, cookie?, loggedInAt }`, `apps/cli/src/credentials.ts:6-13`),
  wrap it under a profile derived from the host (`api-example-com`, `localhost-3007`)
  and set `defaultProfile` to it. Write v2 only after a successful command or an
  explicit `login`; a read-only command must not rewrite a file it cannot parse.

#### Why profiles

One CLI binary is used against several APIs: a local compose stack
(`http://api.deployer.localhost`), a staging platform, and production. A single `apiUrl` field
forces the operator to re-login or hand-edit the file. Profiles make the credential
explicit and prevent a local token from being sent to production.

- Profile name: `[a-z0-9][a-z0-9_-]{0,31}`; default derived from the host.
- `--profile <name>` selects a profile for one command.
- `DEPLOYER_PROFILE` selects the default for the process.
- `file.defaultProfile` is the fallback.
- `login --profile <name>` writes/overwrites that profile.
- `logout --profile <name>` removes one; `logout --all` removes every profile for the
  resolved API and revokes the account's sessions.

#### What is never stored

- Passwords, TOTP codes, passkey material, `device_code`, `user_code`.
- The `Cookie` header in v2 (read-only compatibility).
- A raw token in shell history or a command-line argument. `login --token` must not
  exist; CI uses `DEPLOYER_TOKEN` or `--token-stdin`.

### 4.2 API origin resolution and profile precedence

#### The rule

The precedence selects the **API origin**, not the credential. A credential is only
sent to the origin it was minted for.

```ts
// apps/cli/src/client/api-target.ts
export type ApiTarget = {
    readonly origin: string
    readonly profile: string | null
    readonly source: 'flag' | 'env' | 'profile' | 'default'
}

export function resolveApiTarget(input: {
    readonly flag?: string
    readonly profile?: string
    readonly env: NodeJS.ProcessEnv
    readonly file: CredentialFile | null
}): ApiTarget
```

Order:

1. `--api <url>` (per command; highest).
2. `DEPLOYER_API_URL` (process env).
3. The saved `apiUrl` of the selected profile
   (`--profile` > `DEPLOYER_PROFILE` > `file.defaultProfile`).
4. `DEFAULT_API_URL` compiled into the CLI release (online builds only).

Profile selection after the origin is known:

- an explicit `--profile`/`DEPLOYER_PROFILE` must have `apiUrl === origin`; a mismatch
  is a configuration error (exit `1`), not a silent re-login;
- otherwise, if exactly one profile has `apiUrl === origin`, use it (this is what makes
  `DEPLOYER_API_URL=http://api.deployer.localhost` find the `local` profile without
  also setting `DEPLOYER_PROFILE`);
- otherwise use `file.defaultProfile`; if that also does not match, there is no
  credential.

Then:

```ts
const profile = selectProfileForOrigin(file, target) // explicit > unique > default
const credential =
    env.DEPLOYER_TOKEN !== undefined && env.DEPLOYER_TOKEN !== ''
        ? { token: env.DEPLOYER_TOKEN, tokenKind: 'api_token' as const }
        : profile !== null && profile.credential.apiUrl === target.origin
          ? profile.credential
          : null

if (credential === null) {
    throw new CliAuthError(
        `Not logged in to ${target.origin}. Run \`deployer login --api ${target.origin}\`.`
    )
}
```

**Security consequence:** if `DEPLOYER_API_URL` points at a different origin than the
saved profile, the CLI must **not** send the saved token. It exits `6` and asks for a
login against the new origin. The current `apiBase` (`apps/cli/src/api.ts:18-20`)
violates this: it prefers the env URL and still sends the saved credential.

#### Defaults

| Mode      | `DEPLOYER_API_URL`      | Profile           | `DEFAULT_API_URL`                          |
| --------- | ----------------------- | ----------------- | ------------------------------------------ |
| Online    | unset                   | `online`          | baked into the release (hosted API origin) |
| Local dev | `http://api.deployer.localhost` | `local`           | not used                                   |
| CI        | pinned by the pipeline  | `ci` or `default` | not used                                   |
| Tests     | fake server URL         | `test`            | not used                                   |

`http://api.deployer.localhost` is the BFF's compose-dev origin through the
loopback ingress (`infra/docker/compose/docker-compose.dev.yml:15`,
`common/traefik/docker-compose.config.yml`); the BFF no longer publishes a
direct host port. A `native` Turbo stack keeps `http://127.0.0.1:3007`.
The current `http://localhost:3001` default (`apps/cli/src/api.ts:19`) is the old API
port and must be deleted.

The online default is **not a literal in source**. It is a release-manifest value
(report 11) compiled into the binary, so a hosted deployment can change the API
hostname without a CLI code change. A build with no `DEFAULT_API_URL` is a dev build
and must require `--api` or `DEPLOYER_API_URL`; it must not silently fall back to
localhost in a published binary.

### 4.3 Login: device authorization

#### Flow

```text
CLI                                      BFF / Better Auth                 Browser
 │ POST /api/auth/device/code               │                                │
 │ { client_id: "deployer-cli" }            │                                │
 │─────────────────────────────────────────▶│ create deviceCode (30m)        │
 │◀── device_code, user_code,               │                                │
 │    verification_uri(_complete),          │                                │
 │    expires_in, interval                  │                                │
 │                                          │                                │
 │ print code + URL                         │                                │
 │                                          │      GET /device?user_code=…   │
 │                                          │◀───────────────────────────────│
 │                                          │ claim code to session user     │
 │                                          │      POST /device/approve      │
 │                                          │◀───────────────────────────────│
 │                                          │ status = approved              │
 │                                          │                                │
 │ POST /api/auth/device/token              │                                │
 │ { grant_type, device_code, client_id }   │                                │
 │─────────────────────────────────────────▶│ create session                 │
 │◀── access_token (session token),         │                                │
 │    token_type: "Bearer", expires_in      │                                │
 │                                          │                                │
 │ verify with auth.session                 │                                │
 │ store profile (0600)                     │                                │
```

#### Endpoint details

- `POST {api}/api/auth/device/code` body `{ client_id: 'deployer-cli' }`.
  The plugin accepts `scope` and `user_id`, but the platform does not enforce a device
  scope: the created session has the user's role. Do not advertise scopes the server
  does not enforce.
- Poll `POST {api}/api/auth/device/token` with
  `{ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code, client_id }`.
- `authorization_pending`: keep polling at `interval`.
- `slow_down`: add 5 s and keep polling (RFC 8628).
- `access_denied`: fail; do not retry.
- `expired_token`: fail; tell the user to run `deployer login` again.
- Deadline: `grant.expires_in` seconds from the **grant response**, measured with a
  monotonic clock (`performance.now()`), not `Date.now()`. Wall-clock changes and NTP
  steps must not expire a grant early or extend it past the server's deadline. Stop
  after 5 minutes even if the grant is 30 minutes: a human who has not approved by then
  is not going to, and a 30-minute silent poll is a bad terminal experience.
- Never poll faster than `interval`. The current code uses `Math.max(interval, 1) * 1000`
  (`apps/cli/src/device-flow.ts:131`), which is correct, but it uses `now()` for the
  deadline; replace with a monotonic deadline.

#### Browser approval page

Add `apps/dashboard/src/app/device/page.tsx` (or a route in the hosted setup UI) with:

1. A `user_code` field prefilled from `?user_code=`.
2. The **signed-in account** shown above the form (email + role). A short code is
   phishable; showing the acting identity is what lets a person notice the wrong
   session.
3. The `client_id` and requested scope shown. For now the only allowed client is
   `deployer-cli`; show "Deployer CLI".
4. On load, `GET /api/auth/device?user_code=…` **while signed in** to claim the code to
   the current user (the plugin refuses approval otherwise:
   `DEVICE_CODE_NOT_CLAIMED`).
5. `POST /api/auth/device/approve` body `{ userCode }` (camelCase) or
   `POST /api/auth/device/deny` body `{ userCode }`.
6. If not signed in, redirect to `/signin?redirect=/device?user_code=…`; after sign-in,
   return to the device page.
7. Handle `invalid_request`, `expired_token`, `device_code_already_processed`,
   `unauthorized`, `access_denied` with the server's message; do not guess client-side.

The CLI prints `verification_uri_complete` when present; otherwise
`verification_uri` plus the code. It should **not** print the API host `/device` URL.
Fix the plugin configuration to build an absolute URL from the web origin. Extend
`useDeviceAuthorization` with `appUrl`/`clientId` (keep the explicit
`deviceAuthorization<undefined>` call; do not inline a second plugin):

```ts
// packages/auth/src/server/plugins/securityPlugins.ts
deviceAuthorization({
    // Absolute, because the approval page is the DASHBOARD, not the API.
    verificationUri: `${appUrl}/device`,
    expiresIn: '30m',
    userCodeLength: 8,
    validateClient: (id) => id === 'deployer-cli',
})
```

`appUrl` comes from `APP_URL`/`NEXT_PUBLIC_APP_URL` (`packages/auth/src/server/auth.ts:49-62`),
not `BASE_URL` (the API origin). For an API-only install with no dashboard, the BFF
must serve a minimal `/device` page; otherwise login is impossible. That is an open
question (see §12).

#### After approval: what to store

- `token = access_token` (Better Auth session token).
- `tokenKind = 'session'`.
- `expiresAt = now + expires_in` (advisory; the session can refresh server-side).
- `actor` from the verification call (`auth.session`).
- Do **not** store `cookie` in v2.

#### Verification before writing

Call `auth.session` (or `access.overview`) with the new token before writing the
profile. If it returns `401`, delete the temp credential and fail with exit `6`; do not
leave a broken login that every later command will retry.

### 4.4 Token vs cookie, refresh, revocation, logout

#### Token vs cookie

| Property          | Bearer session token                | Session cookie                                            |
| ----------------- | ----------------------------------- | --------------------------------------------------------- |
| Accepted today    | **No** — no `bearer()` plugin       | Yes, if the server sets it (the device endpoint does not) |
| Host binding      | None                                | Bound to the API host                                     |
| Storage           | One string, profile-scoped          | Cookie jar / string; domain/path rules                    |
| Refresh           | `set-auth-token` / new `Set-Cookie` | New `Set-Cookie`                                          |
| Browser auto-send | No (no CSRF)                        | Yes (CSRF surface)                                        |
| CI friendly       | Yes (`DEPLOYER_TOKEN`)              | Awkward                                                   |

**Recommendation:** bearer as the primary credential; cookie only as a read-only
compatibility fallback for a server that predates the bearer plugin. The fallback is a
rollout aid, not a permanent path: delete it when the minimum supported API version
includes `bearer()` (Phase 5).

#### The server change

Register Better Auth's `bearer()` plugin in `packages/auth/src/server/auth.ts`:

```ts
import { bearer } from 'better-auth/plugins'

plugins: [
    // ...existing plugins
    bearer(),
]
```

The plugin's before-hook turns `Authorization: Bearer <token>` into the signed session
cookie that `getSession()` already reads; its after-hook exposes
`set-auth-token` (the refreshed signed value) and the CORS expose header. It composes
with `useApiKey()`: `dk_…` keys still resolve through the API-key plugin.

Alternative (not recommended for interactive login): add a `grant` to
`deviceAuthorization` that mints a `dk_` API key and returns it as `access_token`.
That gives scoped, expiring, revocable keys, but it duplicates the plugin's session
creation and makes the device grant non-standard. Use API keys for CI instead, minted
through `access.keys.create` (`packages/contracts/bff/modules/access.ts:580-595`).

#### Refresh

Better Auth refreshes a session when it is older than `updateAge` (one day,
`packages/auth/src/server/auth.ts:404-406`). With `bearer()`, the response carries
`set-auth-token`; the CLI must capture it on **every** response and rewrite the
profile atomically:

```ts
// inside the OpenAPILink fetch wrapper / ServiceClientRegistry headers hook
const refreshed = response.headers.get('set-auth-token')
if (refreshed !== null) await credentials.updateToken(refreshed)
```

If a `Set-Cookie` is present and no `set-auth-token`, parse the session cookie's first
pair and store it only for the current process (do not persist in v2).

There is no OAuth refresh token in this configuration. Do not invent one. A session
that is unused for 30 days expires; the next command gets `401` and asks for `login`.

#### Revocation and logout

- `deployer logout`:
    1. Resolve the profile (or `--all`).
    2. `POST {api}/api/auth/sign-out` with the bearer token. Better Auth deletes the
       current session and expires the cookie.
    3. Delete the profile from `credentials.json` (atomic write; if it was the last
       profile, remove the file).
    4. If the server call fails (network/5xx), still delete locally and print a warning:
       the local credential is gone, but the server session remains valid until expiry.
       `--require-revoke` makes that a non-zero exit (`4`).
- `deployer logout --all`:
    1. `POST {api}/api/auth/revoke-sessions` (all sessions for the user).
    2. Delete every profile whose `apiUrl` matches the resolved origin.
    3. If the session is already expired, the revoke call cannot authenticate; delete
       locally and warn that the server session expires on its own.
- **`DEPLOYER_TOKEN` is not a session.** `logout` cannot revoke a `dk_` API key; it
  only stops using it for the process. Revoke the key in Access → API keys. Print that
  instruction instead of claiming the key was revoked.
- `logout` is idempotent: no credential → exit `0` with
  `{ loggedOut: false, reason: 'no credentials' }` in JSON mode.
- `login` overwrites the profile only after verification; a failed login never
  destroys the previous credential.

#### Revocation by an administrator

`access.users.revokeSession` (`packages/contracts/bff/modules/access.ts:446-456`) and
`access.users.setSuspension` already exist for the dashboard. The CLI's next call gets
`401` and exits `6`; it must not cache a "logged in" answer across processes.

### 4.5 Typed platform client

#### Contract source

```ts
// apps/cli/src/client/app-contract.ts
export { bffContract as appContract } from '@deployer/bff-contracts'
export type AppContract = typeof appContract
```

`@deployer/bff-contracts` is a pure contract package: it imports
`@deployer/contracts-entities`, `@deployer/orpc-utils`, `@deployer/project-contracts`,
`@orpc/*` and `zod` (`packages/contracts/bff/package.json:32-45`). It does **not**
import Nest, the BFF app, or `apps/api/**`. The CLI must never import
`apps/api/tier/bff/src/orpc/app-contract.ts` or any server module.

#### The client service

```ts
// apps/cli/src/client/platform-client.ts
import { Context } from 'effect'
import { type ContractRouterClient } from '@orpc/contract'
import { type EffectClient } from '@orpc/effect'
import {
    ServiceClientRegistry,
    type ServiceClient,
} from '@deployer/service-client'

import { appContract } from './app-contract'
import { authHeaders } from './auth-headers'
import { CredentialStore } from './credential-store'

export type PlatformClientShape = {
    readonly bff: ServiceClient<typeof appContract>
    readonly bffEffect: EffectClient<ContractRouterClient<typeof appContract>>
}

export class PlatformClient extends Context.Service<
    PlatformClient,
    PlatformClientShape
>()('cli/PlatformClient') {
    static readonly live = class PlatformClientImpl implements PlatformClientShape {
        private readonly registry: ServiceClientRegistry

        constructor(private readonly credentials: CredentialStore) {
            this.registry = new ServiceClientRegistry({
                // One API, one origin. The registry appends each procedure's path.
                resolveOrigin: () => credentials.current().apiUrl,
                // Per request, not at construction: a login/refresh changes the token.
                headers: () => authHeaders(credentials.current()),
                timeoutMs: 30_000,
                // The registry replays a transport failure only for idempotent methods.
                retries: 1,
            })
        }

        get bff() {
            return this.registry.bind('bff', appContract)
        }

        get bffEffect() {
            return this.registry.bindEffect('bff', appContract)
        }
    }
}
```

- `ServiceClientRegistry` uses `OpenAPILink` internally
  (`packages/service-client/src/registry/service-client.registry.ts:214-244`), which is
  the correct transport for the BFF's `@Implement`/OpenAPI routes.
- `bindEffect` wraps the same client with `createEffectClient`
  (`service-client.registry.ts:150-170`), so `yield*` keeps interruption and the typed
  error channel.
- `makeServiceFetch` supplies the 15 s default deadline, one idempotent retry and a
  401 re-mint retry when headers change; the registry's interceptor revives dates by
  output schema. The CLI sets 30 s because a release/log read can be slower; do not
  build a second timeout.
- `resolveOrigin` must return the origin **without** a trailing slash. `OpenAPILink`
  joins procedure paths; a base path (reverse proxy prefix) is allowed and must be
  documented.
- **Resolve the credential before the first RPC.** `makeServiceFetch` wraps a throwing
  header provider as `ServiceUnreachable`
  (`packages/service-client/src/transport/service-fetch.ts:60-77`), which the exit map
  would read as `4`. "Not logged in" must be a `CliAuthError` raised at the command
  boundary (exit `6`), not an exception thrown inside `authHeaders`. Build one
  `PlatformClient` per command/profile; do not switch profiles mid-process, because
  the registry caches the origin when the client is bound.

What the registry wraps (shown for clarity; commands use the registry, not this
construction directly):

```ts
import { createORPCClient } from '@orpc/client'
import { createEffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { makeServiceFetch } from '@deployer/service-client'
import type { ContractRouterClient } from '@orpc/contract'

const origin = credentials.current().apiUrl
const link = new OpenAPILink(appContract, {
    origin,
    fetch: makeServiceFetch({
        service: 'bff',
        origin,
        headers: () => authHeaders(credentials.current()),
        timeoutMs: 30_000,
        retries: 1,
    }),
})
const client = createORPCClient<ContractRouterClient<typeof appContract>>(link)
const effectClient = createEffectClient(client)
```

#### What a command looks like

```ts
// apps/cli/src/commands/client/releases.command.ts
import { Effect } from 'effect'
import { PlatformClient } from '../../client/platform-client'

export const listReleases = (query: {
    status?: ReleaseStatus
    limit?: number
}) =>
    Effect.gen(function* () {
        const platform = yield* PlatformClient
        return yield* platform.bffEffect.releases.list({
            query: { status: query.status, limit: query.limit ?? 20 },
        })
    })
```

`platform.bffEffect` is the `EffectClient`; the call returns an `Effect`, not a
Promise. The command action hands that Effect to the CLI runtime from report 02; it
must not `await` inside the generator.

#### Streaming

`serviceObservability.logsStream` and `releases.logStream` are `observable()` outputs
(`packages/contracts/bff/modules/service-observability.ts:171-182`;
`packages/contracts/bff/modules/releases.ts:342-360`). The registry's plain
`OpenAPILink` decodes them to `AsyncIterable`; for an Effect command, install
`streamLinkPlugin` so the output is an Effect `Stream`:

```ts
import { withLinkPlugins, streamLinkPlugin } from '@deployer/orpc-utils'

const link = withLinkPlugins(
    new OpenAPILink(appContract, { origin, fetch: makeServiceFetch(...) }),
    [streamLinkPlugin(appContract)]
)
```

If the CLI does not extend the registry, it can do:

```ts
const lines =
    yield *
    Effect.tryPromise(() =>
        platform.bff.serviceObservability.logsStream({ params: { serviceId } })
    )
yield * Stream.runForEach(Stream.fromAsyncIterable(lines), output.line)
```

The first form is preferred: it keeps interruption and backpressure in one place.
Recommend adding a `plugins` option to `ServiceClientOptions` (or a `bindStream`
method) rather than building a second link in the CLI; that is a small extension of
the existing client layer, not a parallel one.

#### Error handling

`OpenAPILink` throws `ORPCError` with `code`, `status`, `message` and `data`. The CLI
maps it once:

```ts
// apps/cli/src/client/error-map.ts
import { ORPCError } from '@orpc/client'

export type CliFailure = {
    readonly code: string
    readonly message: string
    readonly status?: number
    readonly hint?: string
    readonly exitCode: number
}

export function toCliFailure(error: unknown): CliFailure {
    if (error instanceof ORPCError) {
        if (error.code === 'STEP_UP_REQUIRED') {
            return {
                code: error.code,
                message: 'This action needs a fresh passkey proof.',
                hint: 'Open Settings → Account in the dashboard, verify, then retry.',
                status: error.status,
                exitCode: 6,
            }
        }
        if (error.code === 'APPROVAL_REQUIRED') {
            return {
                code: error.code,
                message: 'This action needs a second approver.',
                hint: 'Open the release in the dashboard and ask an approver to decide.',
                status: error.status,
                exitCode: 1,
            }
        }
        if (/approv/i.test(error.message)) {
            return {
                code: 'APPROVAL_REQUIRED',
                message: error.message,
                hint: 'Open the release in the dashboard and ask an approver to decide.',
                status: error.status,
                exitCode: 1,
            }
        }
        // Until STEP_UP_REQUIRED is a declared contract code, a step-up refusal can
        // arrive as 401 or 403; keep the message, do not send the user to login.
        if (/step[-\s]?up|passkey/i.test(error.message)) {
            return {
                code: 'STEP_UP_REQUIRED',
                message: error.message,
                hint: 'Open Settings → Account in the dashboard, verify with your passkey, then retry.',
                status: error.status,
                exitCode: 6,
            }
        }
        if (error.status === 401) {
            return {
                code: 'AUTH_REQUIRED',
                message: 'Your session is missing or expired.',
                hint: 'Run `deployer login` (or set DEPLOYER_TOKEN for CI).',
                status: 401,
                exitCode: 6,
            }
        }
        if (error.status === 403) {
            return {
                code: error.code,
                message: error.message,
                hint: 'Your role does not grant this action.',
                status: 403,
                exitCode: 1,
            }
        }
        if (error.status !== undefined && error.status >= 500) {
            return {
                code: error.code,
                message: error.message,
                hint: 'The platform is unhealthy; retry when it is ready.',
                status: error.status,
                exitCode: 4,
            }
        }
        return {
            code: error.code,
            message: error.message,
            status: error.status,
            exitCode: 1,
        }
    }
    if (isTransportError(error)) {
        return {
            code: 'PLATFORM_UNREACHABLE',
            message: 'The platform API could not be reached.',
            hint: 'Check the API URL and that the platform is running.',
            exitCode: 4,
        }
    }
    return {
        code: 'UNEXPECTED',
        message: error instanceof Error ? error.message : String(error),
        exitCode: 1,
    }
}
```

Do not parse the error body by hand; `standardDomainErrorPayloadSchema`
(`packages/transport/orpc/src/standard-errors.ts:11-16`) already gives
`statusCode`, `code`, `message`, `orpcCode`.

### 4.6 `whoami`, token introspection, API version handshake

#### `whoami`

`whoami` must validate the credential against the API and print the server's answer.
The current local-only output (`apps/cli/src/main.ts:106-114`) is misleading: a stale
token prints "token: yes".

Recommended contract: `auth.session` (new `@deployer/bff-contracts/modules/auth.ts`):

```ts
export const authSessionSchema = z.object({
    user: z.object({
        id: z.string(),
        name: z.string(),
        email: z.string(),
        role: z.string().nullable(),
    }),
    session: z.object({
        id: z.string(),
        createdAt: z.string(),
        expiresAt: z.string(),
        ipAddress: z.string().nullable(),
        userAgent: z.string().nullable(),
        impersonatedBy: z.string().nullable(),
    }),
    credential: z.enum(['session', 'api_token', 'device_session']),
    assurance: z.object({
        aal: z.number().int().min(0).max(3),
        stepUp: z.boolean(),
        critical: z.boolean(),
        verifiedAt: z.string().nullable(),
    }),
    capabilities: z.array(z.string()),
})
```

Implementation: `requireAuth()` + `accessSelf('the caller reads their own session', ({ context }) => context.auth.user.id)`.
The handler reads `context.auth` (session + user), `apiKeyFromHeaders` to label the
credential, and the access overview's capabilities (or the role catalogue). It returns
ISO strings, not `Date`.

Why a new contract instead of composing:

- `access.overview` (`packages/contracts/bff/modules/access.ts:73-88`) has
  `viewer.userId/role/rank/capabilities` and `stepUp`, but not email/name, session id
  or expiry.
- `settings.accountGet` (`packages/contracts/bff/modules/settings.ts:62-69`,
  `362-368`) has profile + stepUp, but not session id/expiry/capabilities.
- Two screen reads merged in the CLI is exactly the "CLI re-implements the screen"
  smell the architecture forbids. One `auth.session` is smaller and also useful to
  the dashboard.

If the operator rejects a new contract, the fallback is: call `access.overview` and
`settings.accountGet` in parallel and merge; omit `expiresAt`/`sessionId` and say
"not reported". Do not fake them.

#### Token introspection rules

- Opaque tokens are never decoded client-side. The server is the only authority.
- `whoami` sends the credential through the normal `PlatformClient`; a `401` means
  invalid/expired, a `200` is the introspection answer.
- For a `dk_` API key, `credential` is `api_token`; the role shown is the **capped**
  role, not the owner's role (`packages/auth/src/authz/api-key-ceiling.ts:16-21`).
- Do not print the token, its prefix beyond the first 8 characters, or its length.

#### API version handshake

Add `system.info` to the BFF contract (public):

```ts
export const systemInfoSchema = z.object({
    service: z.literal('bff'),
    apiVersion: z.literal(1),
    contractVersion: z.string(), // semver of @deployer/bff-contracts
    buildVersion: z.string(), // release manifest / git sha
    protocolVersion: z.number().int(),
    startedAt: z.string(),
    serverTime: z.string(), // for clock-skew detection
})
```

- `contractVersion` comes from a new `BFF_CONTRACT_VERSION` constant exported by
  `@deployer/bff-contracts` and bumped with any breaking procedure change. The CLI
  imports the same constant; this is one source of truth, not a duplicate schema.
- `protocolVersion` is `PROTOCOL_VERSION` from `@deployer/configurator-protocol`
  (`packages/configurator-protocol/src/version.ts:1`). It is reported for `configure`,
  not enforced for client commands.
- `serverTime` lets the CLI warn about clock skew without changing its own clock.

Handshake behavior:

1. On `login`, call `system.info` before starting the device flow. If the major
   `contractVersion` differs from the CLI's supported major, exit `1` with
   `API_VERSION_UNSUPPORTED` and the two versions.
2. On a client command, call `system.info` once per process (cache it). If it fails
   with a network error, report `PLATFORM_UNREACHABLE` (exit `4`); if it succeeds with
   an incompatible version, refuse before calling a procedure that may 404.
3. `--no-version-check` is an emergency escape hatch; it still prints a warning.
4. `deployer version` prints CLI build, supported contract major, configurator
   protocol, and (if logged in) the API's `system.info`.

Do **not** use `/openapi.json`'s `info.version`: it is the literal `1.0.0` in
`apps/api/tier/bff/src/orpc/openapi.ts:19`, not tied to the contract.

### 4.7 Authorization model and exit codes

#### How the BFF resolves the actor

1. `requireAuth()` calls `SessionResolver.resolve(headers)`
   (`apps/api/shared/src/core/modules/auth/orpc/middlewares.ts:104-115`).
2. `SessionResolver` calls `auth.api.getSession({ headers })`
   (`session-resolver.ts:80-97`). With `bearer()`, the bearer hook has already turned
   `Authorization: Bearer` into the signed session cookie.
3. For an API key, `apiKeyFromHeaders` detects `x-api-key`/`Bearer dk_…`, and the
   session's user role is capped to `metadata.credentialRole`
   (`session-resolver.ts:51-67`; `api-key-ceiling.ts:16-21`).
4. `requireAuth()` provides `CurrentActor` (`Actor.user(id, role, sessionId)`).
5. Access is declared per procedure: `accessRequired(...)`, `accessSelf(...)`,
   `accessDelegated(...)` (`packages/nest/effect/src/access/index.ts:31-41`). The BFF's
   screens mostly use `requireAuth()` + `accessDelegated(...)` because the owning
   service decides; e.g. `FleetController.overview`
   (`apps/api/tier/bff/src/modules/fleet/controllers/fleet.controller.ts:23-33`).
6. For fan-out, the BFF edge resolves the session once and mints a 30 s,
   audience-bound `x-actor-claim` per service
   (`apps/api/tier/bff/src/clients/service-auth-context.edge.ts:66-139`;
   `packages/auth/src/server/actor-claim.ts:41-47`).

**Gap:** the edge only resolves/mints a claim when a `cookie` is present
(`service-auth-context.edge.ts:93-97`). A CLI using a `dk_` API key gets its
`authorization`/`x-api-key` forwarded (`service-auth-context.ts:63-75`) but no claim.
That is a different trust path from a browser session. Before relying on API keys for
CI, either:

- resolve the API key in the edge too (`SessionResolver.resolve` already handles it)
  and mint a claim with `credential: 'api_token'`, or
- accept that services authenticate the key on the forwarded leg until `AUTH-060`
  removes the transitional forwarding.

Recommend the first: it makes API-key and session callers reach services through the
same signed-claim path.

#### Scopes

- There is no per-command OAuth scope. A CLI session has the user's platform role and
  the owning services apply project/environment/service scope.
- `access.overview.viewer.capabilities` (`packages/contracts/bff/modules/access.ts:41-49`)
  is what `whoami` reports; it is informational, not a client-side gate.
- API keys carry a role ceiling and a permission set
  (`apps/api/tier/identity/src/modules/api-key/api-key.service.ts:88-120`), so a CI key
  can be least-privilege. The key's role is what the BFF sees after the cap. Today the
  authz gate resolves capabilities from the role table; the key's `permissions`
  statement is not yet intersected by that path, so the **role cap** is the effective
  ceiling. Do not claim per-key permission scopes until the gate reads them.
- Do not add a `--scope` flag to `login` until the server enforces device scopes. A
  flag that only changes a string is security theater.

#### Exit codes

| Condition                                        | Exit  | Message / hint                                |
| ------------------------------------------------ | ----- | --------------------------------------------- |
| Success                                          | `0`   | —                                             |
| Invalid usage (Commander)                        | `2`   | usage text                                    |
| Configuration required (local only)              | `3`   | `deployer start` (report 03)                  |
| Platform unhealthy/unreachable, timeout, `5xx`   | `4`   | `PLATFORM_UNREACHABLE` / `PLATFORM_UNHEALTHY` |
| Engine unavailable (local only)                  | `5`   | report 03                                     |
| No credential, `401`, `STEP_UP_REQUIRED`         | `6`   | `deployer login`; step-up hint                |
| `403`, `404`, `409`, `429`, other domain refusal | `1`   | server message + hint                         |
| Interrupted stream (Ctrl-C)                      | `130` | standard shell convention                     |

`STEP_UP_REQUIRED` is intended as `401` (`packages/nest/effect/src/authz.ts:103-113`)
but is **not** an expired session. Today the transport may deliver the refusal as
`401` or `403` (the two step-up error classes use different kinds, and the specific
code is not yet declared). Handle both and keep the credential; do not start a new
device flow. Print:

```text
This action needs a fresh passkey proof.
Open Settings → Account in the dashboard, verify with your passkey, then retry.
```

`APPROVAL_REQUIRED` is `403` (`authz.ts:109`) and means a second approver is needed;
print the release/approval link and exit `1`.

**Current gap:** `authzErrorResponse` is not wired into the transport, and
`STEP_UP_REQUIRED`/`APPROVAL_REQUIRED` are not in `STANDARD_DOMAIN_ERROR_DEFS`
(`packages/transport/orpc/src/standard-errors.ts:97-133`). Today `mapDomainError`
collapses them to `UNAUTHORIZED` (401) or `FORBIDDEN` (403), so the CLI sees the right
**status** but not the specific code. Handle both forms now; add the two codes to the
standard error defs and the affected contracts in Phase 0 so the passkey/approver hint
is exact.

`NOT_FOUND` may mean the resource is gone **or** the CLI called a procedure the API
does not serve. Include the procedure path in the debug log and, if the version
handshake was skipped, suggest `deployer version`.

### 4.8 Output contract

#### Modes

| Flag             | stdout                                  | stderr                       | Exit     |
| ---------------- | --------------------------------------- | ---------------------------- | -------- |
| default          | human tables/text                       | warnings/errors              | contract |
| `--json`         | one JSON document (raw contract output) | errors as `{ "error": ... }` | contract |
| `--json` + `-f`  | NDJSON, one object per line             | stream errors                | contract |
| `--quiet`        | nothing                                 | fatal error only             | contract |
| `--quiet --json` | nothing                                 | nothing                      | contract |

- **`--json` emits the contract output unchanged**, not an envelope. This is what makes
  `deployer health --json | jq '.services[]'` work (the example in
  `docs/architecture/11-cli-as-a-client.md` §11.5). Do not wrap it in
  `{ data, meta }`; scripts would need to unwrap every command.
- Errors in `--json` mode go to **stderr** as
  `{ "error": { "code", "message", "status?", "hint?" } }`; stdout stays empty. A
  script that captures stdout can still parse the failure from stderr and the exit
  code.
- `--quiet` suppresses stdout and warnings. A fatal error still writes one line to
  stderr: "suppresses everything but the exit code" is the docs' wording
  (`11-cli-as-a-client.md:165-167`), but a silent fatal error is un-debuggable. State
  this deviation explicitly.
- `NO_COLOR` and `DEPLOYER_OUTPUT=human|json` are supported; the flag wins over the
  env.
- `login` rejects `--quiet`: the user must see the code to approve it. Use `--json`
  (NDJSON events) for a scripted login.
- Human output goes to stdout; progress/spinners/warnings go to stderr, so
  `deployer projects list > file` is clean.

#### Shapes

| Command            | `--json` output                                                            |
| ------------------ | -------------------------------------------------------------------------- |
| `whoami`           | `auth.session` output + `{ apiUrl, profile }`                              |
| `projects list`    | `groups.tree` output (or `projects.list` output if that read is added)     |
| `services list`    | `{ groups, services, ... }` from `groups.tree`                             |
| `deployments list` | `releases.list` output                                                     |
| `nodes list`       | `fleet.overview` output                                                    |
| `users list`       | `access.users.list` output                                                 |
| `health`           | `platformHealth` output                                                    |
| `logs`             | array of log lines, or NDJSON with `-f`                                    |
| `events`           | array, or NDJSON with `-f`                                                 |
| `login --json`     | NDJSON: `{ event: "device_code", ... }` then `{ event: "logged_in", ... }` |
| `logout --json`    | `{ loggedOut, profile, revoked }`                                          |

`login --json` is the one command where a single document is impossible: the user must
see the code before the final result. Use two NDJSON events and document it.

#### Human output

- Lists: one row per item, aligned columns; no boxes/colors when not a TTY.
- `whoami`: `email (role) @ apiUrl`, then `session expires …`, `capabilities …`.
- `health`: status line, then services, then ingress/engine, matching §11.5.
- Errors: `deployer: <message>` plus `hint:` line; no stack trace unless
  `DEPLOYER_DEBUG=1`.

### 4.9 Offline and degraded behavior

| Situation                                           | Behavior                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API unreachable (ECONNREFUSED, DNS, TLS)            | Fail fast; one retry for an idempotent method (GET/HEAD/PUT/DELETE); exit `4` with `PLATFORM_UNREACHABLE` and the origin. Never fall back to a local cache for a client command.                                                                                                          |
| API returns `503`                                   | The registry already retries once for reads; then exit `4`. Do not retry a mutation.                                                                                                                                                                                                      |
| Token expired (`401`)                               | Exit `6`; keep the credential file; tell the user to `login`. Do not auto-delete: a transient 401 (step-up, cookie/bearer mismatch) must not destroy a working profile.                                                                                                                   |
| Token near expiry                                   | If `expiresAt` is in the past locally, still try the call once; the server is authoritative. If it fails with `401`, exit `6`.                                                                                                                                                            |
| Clock skew                                          | Compare `system.info.serverTime` (or the HTTP `Date` header) with local time. Warn at > 5 min; at > 30 min print a clock warning and, for `login`, exit `1` (device codes are time-bound server-side). Never adjust the system clock.                                                     |
| API version mismatch                                | Exit `1` with `API_VERSION_UNSUPPORTED`; do not call procedures.                                                                                                                                                                                                                          |
| Procedure missing (`404` on a path the CLI expects) | Exit `1` with `CONTRACT_MISMATCH`; suggest upgrading the CLI/platform.                                                                                                                                                                                                                    |
| Stream idle/drop                                    | `logs -f`/`events -f` reconnect with exponential backoff (1 s, 2 s, 4 s, max 30 s) and resume from the last id when the contract supports it (`releases.logStream` has `afterId`; `serviceObservability.logsStream` has no resume, so restart the tail). Exit `4` after the retry budget. |
| Browser approval page unavailable                   | The CLI cannot see the browser's 404; it polls until `expires_in` and then tells the user to check the approval URL. A deployment health check should catch a missing `/device` route before login is offered; the root cause is a configuration error, not a CLI retry.                  |
| Credentials file corrupt                            | Exit `1` with `CREDENTIALS_CORRUPT`; do not overwrite it automatically. `login` can replace it after a confirmation or `--force`.                                                                                                                                                         |
| Profile missing                                     | Exit `6`; list the known profiles in the hint.                                                                                                                                                                                                                                            |
| `DEPLOYER_API_URL` changes origin                   | Exit `6`; never send the old profile's token.                                                                                                                                                                                                                                             |

### 4.10 Command → contract mapping

This is the client command list from `docs/architecture/11-cli-as-a-client.md` §11.3.
“Exists” means the procedure is in `bffContract` today. “Missing” means no procedure;
add it to a contract, never to a CLI-only HTTP path.

| CLI command                                       | Contract procedure                                                                | Status                                | Notes                                                                                                                                                                                                                                             |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `login`                                           | `POST /api/auth/device/code`, `POST /api/auth/device/token`                       | **Exists (Better Auth)**, CLI partial | The only raw auth call for login; see Stack alignment for sign-out. Fix bearer + approval page.                                                                                                                                                   |
| `logout`                                          | `POST /api/auth/sign-out`, `POST /api/auth/revoke-sessions`                       | **Missing CLI**                       | Better Auth owns it; no contract needed.                                                                                                                                                                                                          |
| `configure`                                       | Configurator protocol `configuration.update` → `implementation.start`             | **Missing CLI**                       | Not a BFF command; report 06/09.                                                                                                                                                                                                                  |
| `config get <key>`                                | Configurator `session.snapshot`                                                   | **Missing**                           | No BFF config contract; report 06.                                                                                                                                                                                                                |
| `config set <key> <value>`                        | Configurator `configuration.update` + validate/start                              | **Missing**                           | Same validation/apply as the UI; do not add a CLI-only setter.                                                                                                                                                                                    |
| `config export [--out]`                           | `session.snapshot` (redacted)                                                     | **Missing**                           | Needs a redaction rule; report 06/09.                                                                                                                                                                                                             |
| `config diff`                                     | No contract                                                                       | **Missing**                           | The protocol has revisions but no diff payload; add it to the configurator protocol, not the CLI.                                                                                                                                                 |
| `projects list`                                   | No `projects.list`; `groups.tree` has groups/services                             | **Missing**                           | Add `projects.list` if project rows are still a first-class concept; otherwise map `projects` to groups and document it.                                                                                                                          |
| `projects show <id>`                              | No `projects.get`; `groups.tree` filter                                           | **Missing/partial**                   | A tree filter is not a project detail (no domains, members, quotas). Add a read.                                                                                                                                                                  |
| `projects logs <id>`                              | No project logs; `serviceObservability.logs` if a service id                      | **Missing/ambiguous**                 | Define whether `<id>` is a project or service; if service, use `serviceObservability.logs`.                                                                                                                                                       |
| `services list`                                   | No `services.list`; `groups.tree`                                                 | **Partial**                           | `groups.tree` returns `GroupServiceView` (`packages/contracts/project/modules/group/index.ts:102-115`). Flatten it; no new contract unless a flat, paginated list is required.                                                                    |
| `services redeploy <id>`                          | `releases.trigger` (build+deploy) or `serviceRuntime.restart` (last image)        | **Exists**                            | `redeploy` = `releases.trigger`; `restart` = `serviceRuntime.restart`. Do not conflate. `releases.trigger` takes `environmentId` (a UUID), not the `-e production` name; resolve the name through `services.environments` or `groups.tree` first. |
| `deployments list [--state running]`              | `releases.list`                                                                   | **Exists**, filter partial            | `releaseStatusSchema` has `queued/building/deploying/...` but no `running`; `--state running` needs a multi-state filter (see §5).                                                                                                                |
| `deployments logs <id>`                           | `releases.logs`                                                                   | **Exists**                            | `id` is the release id; `releases.logStream` for `-f`.                                                                                                                                                                                            |
| `nodes list`                                      | `fleet.overview`                                                                  | **Exists**                            | `fleet.overview.nodes` has health/labels; mesh addresses are in `fleet.membership.members` (`fleet.ts:218-243`), join by `nodeId` in the CLI or add `meshAddress` to the node row.                                                                |
| `users list`                                      | `access.users.list`                                                               | **Exists**                            | `packages/contracts/bff/modules/access.ts:394-400`.                                                                                                                                                                                               |
| `users invite <email>`                            | `access.invitations.create`                                                       | **Exists**                            | Body `{ email, role }`; default `--role user`, or require it. `mayInvite` refuses a role at/above the caller.                                                                                                                                     |
| `health`                                          | No `platformHealth`; `health.detailed` exists but is not mounted in `bffContract` | **Missing**                           | Add a BFF roll-up; do not call internal service ports from the CLI.                                                                                                                                                                               |
| `logs <service> [-f]`                             | `serviceObservability.logs` / `logsStream`                                        | **Exists**                            | `packages/contracts/bff/modules/service-observability.ts:159-182`.                                                                                                                                                                                |
| `restart <service>`                               | `serviceRuntime.restart`                                                          | **Exists**                            | Queues a new release from the last successful image (`service-runtime.ts:521-563`).                                                                                                                                                               |
| `events [-f]`                                     | `fleet.swarmEvents` (Docker engine events)                                        | **Partial**                           | `fleet.swarmEvents` is paginated, not a stream; `-f` would have to poll, which is a hack. Add a `platformEvents` event-iterator contract.                                                                                                         |
| `whoami`                                          | `access.overview` + `settings.accountGet`, or new `auth.session`                  | **Composable/missing expiry**         | Recommend `auth.session` for session id/expiry/credential/assurance.                                                                                                                                                                              |
| `version`                                         | Local; `system.info` for API                                                      | **Missing handshake**                 | Add `system.info`; `version` is a local command.                                                                                                                                                                                                  |
| `status`                                          | Local (per §11.3); current CLI calls `/projects`                                  | **Conflict**                          | Move to local (report 03); add `projects list` for the old behavior.                                                                                                                                                                              |
| `deploy`, `rollback`, `exec`, `env set`, `mesh *` | Not in §11.3; raw paths not in `bffContract`                                      | **Out of target surface**             | Remove or rehome. `mesh *` is a separate membership surface; `exec` is `container.exec` if it returns; `env set` should use `services.createVariable/updateVariable`, not replace the whole layer.                                                |

**Rule:** a missing capability is added to `@deployer/bff-contracts` (or the
configurator protocol) and both the dashboard and CLI get it. A CLI-only HTTP path is
a bug.

---

## Contracts and schemas

### New: `system.info`

`packages/contracts/bff/modules/system.ts`, composed into
`packages/contracts/bff/index.ts`.

```ts
export const systemInfoSchema = z.object({
    service: z.literal('bff'),
    apiVersion: z.literal(1),
    contractVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    buildVersion: z.string().min(1),
    protocolVersion: z.number().int().positive(),
    startedAt: z.string(),
    serverTime: z.string(),
})

export const systemInfoContract = oc
    .meta(openapi({ method: 'GET', path: '/system/info' }))
    .output(systemInfoSchema)
```

- Public (`accessPublic('the CLI and dashboard need the API version before login')`).
- `contractVersion` from `BFF_CONTRACT_VERSION` in `@deployer/bff-contracts`.
- `protocolVersion` from `@deployer/configurator-protocol`.
- `serverTime` is `new Date().toISOString()`.

### New: `auth.session`

`packages/contracts/bff/modules/auth.ts`.

```ts
export const authSessionSchema = z.object({
    user: z.object({
        id: z.string(),
        name: z.string(),
        email: z.string(),
        role: z.string().nullable(),
    }),
    session: z.object({
        id: z.string(),
        createdAt: z.string(),
        expiresAt: z.string(),
        ipAddress: z.string().nullable(),
        userAgent: z.string().nullable(),
        impersonatedBy: z.string().nullable(),
    }),
    credential: z.enum(['session', 'api_token', 'device_session']),
    assurance: z.object({
        aal: z.number().int().min(0).max(3),
        stepUp: z.boolean(),
        critical: z.boolean(),
        verifiedAt: z.string().nullable(),
    }),
    capabilities: z.array(z.string()),
})
```

- `requireAuth()` + `accessSelf(...)`.
- `credential` from `apiKeyFromHeaders(headers) !== null ? 'api_token' : 'session'`.
- `assurance.aal`: 1 for a password session, 2 for TOTP, 3 for a passkey user
  verification (`packages/auth/src/authz/actor.ts:35-44`); `stepUp`/`critical` come
  from the existing step-up service, not a new table. The BFF does not currently
  carry AAL on `context.auth` (the claim edge hardcodes `aal: 1` at
  `service-auth-context.edge.ts:136`). If no factor state is available, report `1`
  for a normal session and do **not** claim `2`/`3`; do not guess.
- `capabilities` from the role catalogue (`access.overview` already computes this).

### New: `platformHealth.get`

`packages/contracts/bff/modules/platform-health.ts`.

```ts
import { networkLaneKeySchema, networkLaneStateSchema } from './network'

export const platformHealthSchema = z.object({
    status: z.enum(['healthy', 'degraded', 'failed', 'unknown']),
    services: z.array(
        z.object({
            name: z.string(),
            healthy: z.boolean().nullable(), // null = not checked, never false
            state: z.string().nullable(),
            reason: z.string().nullable(),
            attempt: z.number().int().nullable(),
        })
    ),
    ingress: z
        .object({
            publicUrl: z.string().nullable(),
            privateUrl: z.string().nullable(),
            // Reuse the network contract's vocabulary; do not redeclare lane keys/states.
            lanes: z.array(
                z.object({
                    key: networkLaneKeySchema,
                    state: networkLaneStateSchema,
                })
            ),
        })
        .nullable(),
    engine: z
        .object({
            mode: z.enum(['swarm', 'compose', 'none']),
            managers: z.number().int().nullable(),
            nodes: z.number().int().nullable(),
            writable: z.boolean().nullable(),
        })
        .nullable(),
    notChecked: z.array(z.enum(['health', 'fleet', 'ingress'])),
    generatedAt: z.string(),
})
```

Compose from `healthContract.detailed` (svc-health), `fleet.overview` and
`network.overview` in the BFF. Do not make the CLI call the services.

### New: `platformEvents.subscribe`

`packages/contracts/bff/modules/platform-events.ts`.

```ts
export const platformEventSchema = z.object({
    id: z.string(),
    at: z.string(),
    kind: z.string(),
    severity: z.enum(['info', 'warning', 'error']),
    source: z.string(),
    subject: z.string().nullable(),
    message: z.string().nullable(),
    data: z.record(z.string(), z.unknown()).optional(),
})

export const platformEventsContract = standard
    .zod(platformEventSchema, 'platformEvent')
    .list()
    .path('/events')
    .input((b) =>
        b.query(z.object({ kinds: z.array(z.string()).max(32).optional() }))
    )
    .output((b) => b.observable(platformEventSchema))
```

Use the existing event-iterator/observable builders; the dashboard can subscribe to
the same stream. If a platform event bus does not exist yet, this contract is the
forcing function; do not implement `-f` by polling `fleet.swarmEvents`.

### Extend: `releaseListInputSchema`

`packages/contracts/bff/modules/releases.ts:90-100` currently accepts one `status`.
Add:

```ts
states: z.array(releaseStatusSchema).min(1).max(8).optional(),
```

so `--state running` maps to `['queued','building','deploying','awaiting_approval']`
without four round trips. Keep `status` for compatibility; reject both at once.

### Optional: project reads

If `projects` remains a first-class CLI noun, add:

```ts
projectListContract // GET /projects?limit&offset&q
projectGetContract // GET /projects/{projectId}
```

If the target model is groups, do not add them: map `projects` to `groups.tree` and
say so in `--help`. Decide before implementing the command.

### Device-flow types

No platform contract. Keep `DeviceCodeGrant` and `DeviceTokenResult` local to
`apps/cli/src/client/auth-http.ts`; they mirror RFC 8628 and Better Auth's
response. Do not add them to `@deployer/contracts-entities` (that package is for
platform entities, not OAuth wire types).

### Error codes

Reuse the existing wire codes:

| Code                  | Status | CLI meaning                        |
| --------------------- | ------ | ---------------------------------- |
| `UNAUTHORIZED`        | 401    | exit 6                             |
| `STEP_UP_REQUIRED`    | 401    | exit 6, passkey hint               |
| `FORBIDDEN`           | 403    | exit 1                             |
| `APPROVAL_REQUIRED`   | 403    | exit 1, second-approver hint       |
| `NOT_FOUND`           | 404    | exit 1; possible contract mismatch |
| `CONFLICT`            | 409    | exit 1                             |
| `TOO_MANY_REQUESTS`   | 429    | exit 1; honor `Retry-After`        |
| `SERVICE_UNAVAILABLE` | 503    | exit 4                             |
| `BAD_GATEWAY`         | 502    | exit 4                             |

CLI-local codes (not on the wire): `AUTH_REQUIRED`, `PLATFORM_UNREACHABLE`,
`API_VERSION_UNSUPPORTED`, `CONTRACT_MISMATCH`, `CREDENTIALS_CORRUPT`.

`STEP_UP_REQUIRED` and `APPROVAL_REQUIRED` are **proposed** wire codes: the table in
`packages/nest/effect/src/authz.ts:103-120` maps them, but they are not yet in
`STANDARD_DOMAIN_ERROR_DEFS`/contract declarations, so today they collapse to
`UNAUTHORIZED`/`FORBIDDEN`. Add them in Phase 0; until then, branch on status plus the
server message.

---

## Module/file layout

### CLI

```text
apps/cli/src/
  main.ts                         Commander wiring; exit-code mapping
  commands/
    local/                        status, start, stop, join, upgrade, doctor, version
    client/
      login.command.ts
      logout.command.ts
      whoami.command.ts
      configure.command.ts        configurator, not BFF
      config.command.ts           configurator, not BFF
      projects.command.ts
      services.command.ts
      deployments.command.ts
      nodes.command.ts
      users.command.ts
      health.command.ts
      logs.command.ts
      restart.command.ts
      events.command.ts
  client/
    app-contract.ts               export { bffContract as appContract }
    platform-client.ts            Context.Service over ServiceClientRegistry
    auth-http.ts                  the only raw fetch: /device/code, /device/token, /sign-out, /revoke-sessions
    auth-headers.ts               token -> Authorization; legacy cookie -> Cookie
    credential-store.ts           v2 profile map, 0600, atomic, symlink-safe
    api-target.ts                 --api > env > profile > default; origin binding
    error-map.ts                  ORPCError/transport -> CliFailure + exit code
    output.ts                     human/json/quiet/NDJSON
    version-check.ts              system.info + contract major
  runtime/                        Effect host/runtime (report 02)
```

The existing `apps/cli/src/{api,commands,device-flow,credentials}.ts` are replaced by
this layout. `api.ts`'s raw `request`/`publicRequest` are deleted; `device-flow.ts`
moves under `client/auth-http.ts` and keeps only the Better Auth endpoints;
`commands.ts` is split per command. No compatibility shims.

### BFF / contracts

```text
packages/contracts/bff/modules/system.ts
packages/contracts/bff/modules/auth.ts
packages/contracts/bff/modules/platform-health.ts
packages/contracts/bff/modules/platform-events.ts
packages/contracts/bff/index.ts                 compose the four; export BFF_CONTRACT_VERSION
apps/api/tier/bff/src/modules/system/           controller + service
apps/api/tier/bff/src/modules/auth/             session controller
apps/api/tier/bff/src/modules/platform-health/  composer over health/fleet/network
apps/api/tier/bff/src/modules/platform-events/  event-iterator controller
```

### Auth / dashboard

```text
packages/auth/src/server/auth.ts                 add bearer()
packages/auth/src/server/plugins/securityPlugins.ts
                                                  absolute APP_URL/device URI,
                                                  validateClient, rate limits
apps/dashboard/src/app/device/page.tsx            approval page (CLI login + agent auth)
```

For API-only installs, add a minimal `/device` handler in the BFF (or the hosted setup
UI) so login does not depend on the dashboard being enabled. That is a decision for
§12.

---

## Configuration/env

| Variable                          | Default                                      | Local dev                   | Online                   | Precedence / notes                                                                                                    |
| --------------------------------- | -------------------------------------------- | --------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_API_URL`                | unset                                        | `http://api.deployer.localhost` | unset (compiled default) | #2 after `--api`; selects the origin, never reuses another origin's token.                                            |
| `DEPLOYER_PROFILE`                | unset (`file.defaultProfile`)                | `local`                     | `online`                 | Profile selector after `--profile`; if unset, the unique profile for the resolved origin, else `file.defaultProfile`. |
| `DEPLOYER_TOKEN`                  | unset                                        | —                           | —                        | CI API key (`dk_…`). Wins over the stored token for the resolved origin; never persisted, never logged.               |
| `DEPLOYER_CREDENTIALS_PATH`       | `$XDG_CONFIG_HOME/deployer/credentials.json` | same                        | same                     | Tests/CI only; still `0600`; symlink refused.                                                                         |
| `DEPLOYER_CLIENT_ID`              | `deployer-cli`                               | same                        | same                     | Must match `validateClient`.                                                                                          |
| `DEPLOYER_HTTP_TIMEOUT_MS`        | `30000`                                      | `30000`                     | `30000`                  | Unary calls; streams use the idle timeout.                                                                            |
| `DEPLOYER_STREAM_IDLE_TIMEOUT_MS` | `300000`                                     | `300000`                    | `300000`                 | `logs -f`/`events -f`; a silent stream is not a healthy stream, but a quiet service must not reconnect every minute.  |
| `DEPLOYER_ALLOW_INSECURE`         | `0`                                          | `0` (loopback HTTP allowed) | `0`                      | Refuse `http://` for non-loopback origins unless set.                                                                 |
| `DEPLOYER_API_CONTRACT`           | unset                                        | unset                       | `1.x`                    | Optional pin; a mismatch exits `1`.                                                                                   |
| `DEPLOYER_OUTPUT`                 | `human`                                      | `human`                     | `human`                  | `--json`/`--quiet` override.                                                                                          |
| `DEPLOYER_DEBUG`                  | `0`                                          | `0`                         | `0`                      | Stack traces + redacted request logs.                                                                                 |
| `NO_COLOR`                        | unset                                        | —                           | —                        | Standard.                                                                                                             |

### Exact precedence

```text
API origin:
  1. --api <url>
  2. DEPLOYER_API_URL
  3. selected profile's saved apiUrl
     (profile = --profile > DEPLOYER_PROFILE > unique profile for that origin > file.defaultProfile)
  4. DEFAULT_API_URL compiled into the release (online only)

Credential for that origin:
  1. DEPLOYER_TOKEN (API key)
  2. the selected profile, only if profile.apiUrl === resolved origin
  3. none -> exit 6
```

### Local dev

```bash
DEPLOYER_API_URL=http://api.deployer.localhost \
DEPLOYER_PROFILE=local \
  deployer login --api http://api.deployer.localhost
```

or, after one login:

```bash
deployer login --profile local --api http://api.deployer.localhost
DEPLOYER_PROFILE=local deployer projects list
```

`http://api.deployer.localhost` is the BFF's compose-dev origin through the
loopback ingress (`infra/docker/compose/docker-compose.dev.yml:15`,
`common/traefik/docker-compose.config.yml`). The BFF publishes no direct host
port, so the browser and the CLI use the same origin. A `native` Turbo stack
keeps `http://127.0.0.1:3007`.

### Online

```bash
deployer login --profile online
# uses DEFAULT_API_URL compiled into the release
deployer whoami --profile online
```

A published binary must not default to `http://localhost:3001` or any loopback URL.
If `DEFAULT_API_URL` is absent (dev build), `login` requires `--api` or
`DEPLOYER_API_URL`.

---

## End-to-end flows

### 1. First-run login (online)

1. `deployer login --profile online`.
2. Resolve origin: `--api` absent → `DEPLOYER_API_URL` absent → no saved profile →
   `DEFAULT_API_URL`.
3. `system.info`: if contract major is incompatible, exit `1`; do not start the device
   flow.
4. `POST /api/auth/device/code` `{ client_id: 'deployer-cli' }`.
5. Print `verification_uri_complete` (dashboard `/device?user_code=…`) and the grouped
   code; optionally open the browser if stdout is a TTY and `--no-browser` is absent.
6. Poll `/api/auth/device/token` at `interval`; `slow_down` adds 5 s; deadline is
   monotonic.
7. Browser is already signed in; `/device` claims the code and approves it.
8. Token endpoint returns `access_token` (session token) and `expires_in`.
9. `auth.session` with the new token; if `401`, delete the temp credential and exit
   `6`.
10. Write profile `online` atomically, `0600`; print `Logged in as … to …`.

### 2. Returning client command

1. `deployer projects list` (or any client command).
2. Resolve origin: saved profile `online`; read its token.
3. `system.info` (cached per process); check contract major.
4. `PlatformClient.bffEffect.groups.tree({})` via `OpenAPILink`.
5. Render human or `--json`.
6. Any `set-auth-token` response header updates the profile atomically.

### 3. Token refresh during a command

1. Command calls a procedure.
2. Server's `getSession()` refreshes the session (`updateAge` 1 day) and sets
   `set-auth-token` / `Set-Cookie`.
3. The link's fetch wrapper sees the header and calls
   `credentialStore.updateToken(profile, value)`.
4. The command continues with the same response; the next command reads the new token.
5. If the response is `401` and the header provider returns a different token (because
   another process logged in), the registry retries once.

### 4. Logout / revocation

1. `deployer logout --profile online`.
2. Resolve profile; `POST /api/auth/sign-out` with bearer.
3. Delete the profile atomically; if no profiles remain, remove the file.
4. If the server call fails, delete locally and warn; `--require-revoke` exits `4`.
5. `deployer logout --all` calls `/revoke-sessions`, then deletes every profile for the
   origin.

### 5. CI with `DEPLOYER_TOKEN`

1. Pipeline sets `DEPLOYER_API_URL=https://api.example.com` and
   `DEPLOYER_TOKEN=dk_…` (a least-privilege key minted in Access → API keys).
2. `deployer releases list --json` resolves the env token, skips the file, calls the
   contract.
3. No browser, no device flow, no write to disk.
4. A `401` exits `6`; a `403` exits `1`; a revoked key fails the same way.
5. The key's role cap (`credentialRole`) is what the BFF sees; the CLI shows it in
   `whoami`.

### 6. Local dev

1. Compose publishes the ingress on `127.0.0.1:80`; the BFF is reached as `api.deployer.localhost`.
2. `DEPLOYER_API_URL=http://api.deployer.localhost deployer login --profile local`.
3. Device flow hits the local BFF; the approval page is the local dashboard
   (`http://web.deployer.localhost/device`) or the hosted UI in local mode.
4. Subsequent commands use the `local` profile; the online profile is untouched.
5. `DEPLOYER_ALLOW_INSECURE=1` is only needed if the origin is not loopback; loopback
   HTTP is allowed by default in dev builds.

### 7. Multiple profiles

1. `deployer login --profile local --api http://api.deployer.localhost`.
2. `deployer login --profile staging --api https://staging.example.com`.
3. `deployer projects list --profile staging` uses staging; `--profile local` uses
   local.
4. `deployer whoami` with no flag uses `DEPLOYER_PROFILE` or `defaultProfile`; prints
   the profile name so the operator knows which one.
5. A profile's token is never sent to another profile's origin.

### 8. Step-up

1. `deployer users set-role …` or a destructive action returns a step-up refusal
   (today 401 or 403; `STEP_UP_REQUIRED` once the code is declared).
2. CLI prints: "This action needs a fresh passkey proof. Open Settings → Account …".
3. Operator verifies with a passkey in the dashboard; the session's step-up is
   recorded.
4. CLI retries the same command; the session now satisfies the guard.
5. Do not delete the credential; do not start a new device flow.

### 9. API version mismatch

1. CLI calls `system.info`.
2. `contractVersion` major > CLI supported major.
3. CLI prints `CLI supports API contract 1.x; this API serves 2.0. Upgrade the CLI or
the platform.` and exits `1`.
4. `--no-version-check` proceeds with a warning; a missing procedure then exits `1`
   with `CONTRACT_MISMATCH`.

### 10. Stream reconnect (`logs -f`)

1. `deployer logs <service> -f` opens `serviceObservability.logsStream`.
2. The SSE connection drops.
3. CLI reconnects with backoff; `serviceObservability.logsStream` has no resume cursor,
   so it restarts the tail (duplicates are possible; the CLI de-duplicates by
   `containerId:at:text` for the session).
4. `releases.logStream` supports `afterId`; the CLI resumes from the last id.
5. After the retry budget, exit `4` with `STREAM_LOST`.

### 11. Join (local; client mode not involved)

1. `deployer join <url>` reads `node_config` and the local engine (report 03).
2. The CLI opens a configurator session and dials the relay (report 06/08).
3. No `login`, no API credential, no BFF call is required.
4. After the handover, the platform exists; a later `deployer login` is a separate
   client-mode flow.

### 12. Restart (client mode)

1. `deployer restart <service>` resolves the `service` profile and calls `system.info`.
2. `serviceRuntime.restart({ params: { serviceId }, body: {} })`.
3. The BFF queues a new release from the last successful image; it returns
   `{ releaseId, status, message }`.
4. The CLI prints the release id and (with `--follow`) subscribes to
   `releases.logStream`.
5. `403` → exit `1`; `401` → exit `6`; transport → exit `4`.

### 13. Upgrade (local; credential survives)

1. `deployer upgrade` is a local CLI/node upgrade (report 03/11).
2. The client credential file is in `$XDG_CONFIG_HOME`, not the node's data
   directory, so the upgrade does not delete it.
3. After the upgrade, `deployer version` prints the new CLI/build/protocol versions and
   the API's `system.info`.
4. If the new CLI's supported contract major differs, client commands exit `1` until
   the API is upgraded or the CLI is pinned.

### 14. Reconnect (relay/tunnel; report 08)

1. The relay connection drops; the CLI tunnel reconnects with backoff (report 08).
2. Client mode has no persistent connection except an open log/event stream; flow 10
   covers that reconnect.
3. A reconnect never reuses a stale API token; each RPC resolves the current profile.
4. If the platform was upgraded during the outage, the next `system.info` check
   refuses an incompatible contract before a procedure call.

---

## Failure modes

| Failure              | Detection                                            | Behavior                                                                       | Exit    |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ | ------- |
| API down / DNS / TLS | `TypeError`, `ECONNREFUSED`, `ENOTFOUND`, TLS error  | One retry for an idempotent method; message with origin; no local fallback     | `4`     |
| API `503`            | `ORPCError` status 503                               | Registry retries a read once; then fail                                        | `4`     |
| Token expired        | `401`                                                | Keep credential; print login hint                                              | `6`     |
| Step-up required     | `401`/`403`, message or `STEP_UP_REQUIRED`           | Passkey hint; keep credential                                                  | `6`     |
| Forbidden            | `403`                                                | Print server message + role hint; no retry                                     | `1`     |
| Approval required    | `403` + `APPROVAL_REQUIRED`                          | Print release/approval link; no retry                                          | `1`     |
| Not found            | `404`                                                | If the procedure is expected, `CONTRACT_MISMATCH`; else resource hint          | `1`     |
| Conflict             | `409`                                                | Print server message; no automatic retry                                       | `1`     |
| Rate limited         | `429`                                                | Honor `Retry-After`; no automatic retry of a mutation                          | `1`     |
| Server error         | `5xx`                                                | One read retry; then `PLATFORM_UNHEALTHY`                                      | `4`     |
| Timeout              | Abort/timeout                                        | No retry for a mutation; one for a read                                        | `4`     |
| Stream idle          | No frame within 5 min                                | Reconnect/backoff; then `STREAM_LOST`                                          | `4`     |
| Clock skew           | `system.info.serverTime` vs local                    | Warn > 5 min; login refuses > 30 min                                           | `1`/`0` |
| Version mismatch     | `system.info.contractVersion`                        | Refuse before procedures                                                       | `1`     |
| Credentials corrupt  | JSON parse/shape error                               | Do not overwrite; tell the user to re-login or `--force`                       | `1`     |
| Profile missing      | No matching profile                                  | List known profiles in the hint                                                | `6`     |
| Origin mismatch      | `profile.apiUrl !== target.origin`                   | Do not send the token; ask for login                                           | `6`     |
| Device denied        | `access_denied`                                      | Stop polling; no retry                                                         | `1`     |
| Device expired       | `expired_token`                                      | Ask for a new login                                                            | `1`     |
| Device slow down     | `slow_down`                                          | Add 5 s; keep polling                                                          | —       |
| Browser page missing | Operator reports 404, or login polls to `expires_in` | "Device approval is not configured on this deployment"; check `APP_URL/device` | `1`     |
| Logout revoke fails  | Network/5xx                                          | Delete locally; warn; `--require-revoke` fails                                 | `0`/`4` |

---

## Security

### Threat model

| Threat                                     | Mitigation                                                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Credential file read by another local user | `0700` dir, `0600` file, atomic write, no world-readable temp.                                                                                               |
| Symlink attack on the credential path      | `lstat` and refuse symlinks; write temp + `rename`.                                                                                                          |
| Token leaked in logs/telemetry             | Redact `authorization`, `cookie`, `set-cookie`, `x-api-key`, `token`, `access_token`, `device_code`, `user_code`; never log request headers.                 |
| Token leaked in shell history/process list | No `--token` argument; `DEPLOYER_TOKEN` env or `--token-stdin`; document `HISTCONTROL`/CI secret masking.                                                    |
| Token sent to the wrong API                | Origin-scoped profiles; never reuse a credential when `--api`/env changes the origin.                                                                        |
| Redirect to an attacker origin             | `redirect: 'error'` (or manual redirect with origin check) for API calls; `Authorization` must not follow a cross-origin redirect.                           |
| Device-code phishing                       | Allowlist `client_id=deployer-cli`; show the signed-in account, client and scope on `/device`; rate-limit `/device/code` and `/device/token`; 30 min expiry. |
| Stolen device code                         | Single-use, 30 min, bound to the approving user; `device/token` consumes it atomically (`redeemDeviceCode`).                                                 |
| Over-privileged CI key                     | Mint a role below the owner (`ApiKeyService.create`), least-privilege role, expiry, revoke in Access; the BFF caps the session to `credentialRole`.          |
| Relay sees credentials                     | Client mode talks **directly** to the API over HTTPS; the relay is only for setup/configurator and never carries API credentials.                            |
| Plaintext HTTP on a LAN                    | Refuse `http://` for non-loopback unless `DEPLOYER_ALLOW_INSECURE=1`; loopback is allowed in dev.                                                            |
| Stale session after logout                 | `logout` calls `/sign-out`; `logout --all` calls `/revoke-sessions`; local deletion is authoritative for the CLI.                                            |
| Malicious local dashboard/approval page    | The approval page is same-origin with the API's trusted origins; Better Auth checks the origin; the page never receives the device code.                     |

### Storage rules

- Path: `$XDG_CONFIG_HOME/deployer/credentials.json` (or `~/.config/...`).
- Directory `0700`; file `0600`; temp file `0600`; `rename` within the same directory.
- Refuse symlinks on the target and the temp path.
- Do not store `cookie` in v2.
- Do not store the token in the mesh profile (`mesh.json`) or any world-readable file;
  the mesh admission is a different credential and already `0600`
  (`apps/cli/src/commands.ts:360-372`).
- Optional future: OS keychain (`security`/`secret-tool`/Windows Credential Manager).
  The file remains the fallback for headless/CI; do not block the design on it.

### Env and CI

- `DEPLOYER_TOKEN` is an API key, not a session token. It is read from the environment,
  never written to disk, and never echoed.
- `DEPLOYER_API_URL` must be pinned in CI; a default is a footgun.
- CI should use `--json`/`--quiet` and a least-privilege key; no `login`.
- The key's role must be strictly below the owner's (`ApiKeyService.create` enforces
  this); rotate/revoke in Access → API keys.
- `--token-stdin` reads one line from stdin for a pipeline that cannot use env; it is
  ephemeral like `DEPLOYER_TOKEN`, never writes a profile, and must not echo the value
  or put it in the process title.

### Logging

- The CLI logger writes to stderr; stdout is the data channel.
- Redact header names case-insensitively; redact query parameters named `token`,
  `access_token`, `device_code`, `user_code`.
- Never log the full `ORPCError` request config; log `code`, `status`, `path` and the
  correlation id only.
- `DEPLOYER_DEBUG=1` may log the procedure path and status, never headers/bodies with
  credentials.

### Authorization

- The CLI never decides authorization locally. It may hide a command if
  `whoami.capabilities` lacks the permission, but the BFF/service still refuses.
- A `403` is not retried. A `401` is retried once only if the header provider returns
  different credentials (the registry already does this).
- `STEP_UP_REQUIRED` is an authentication condition; exit `6` and keep the credential.
- Impersonated sessions are read-only by construction
  (`packages/effect/orpc/src/request-context.ts:63-90`; the impersonation plugin
  refuses a write without a passkey proof); the CLI does not need a special case.

---

## Migration/rollout

### Phase 0 — Contracts first

1. Add `BFF_CONTRACT_VERSION` and `system.info`.
2. Add `auth.session`.
3. Add `platformHealth.get`.
4. Add `platformEvents.subscribe`.
5. Extend `releaseListInputSchema` with `states`.
6. Decide project reads: add `projects.list/get` or map `projects` to `groups.tree`.
7. Declare `STEP_UP_REQUIRED`/`APPROVAL_REQUIRED` in
   `STANDARD_DOMAIN_ERROR_DEFS` and the affected contracts (or wire
   `authzErrorResponse` into the transport) so the CLI can give the right hint.

No CLI behavior changes yet. The dashboard can adopt the new reads in parallel.

### Phase 1 — Server auth fixes

1. Register `bearer()` in `packages/auth/src/server/auth.ts`.
2. Set the device `verificationUri` to `${APP_URL}/device` (absolute).
3. Add `validateClient` (`deployer-cli`) and rate limits for `/device/code` and
   `/device/token`.
4. Add `apps/dashboard/src/app/device/page.tsx` (claim + approve/deny + identity
   display + sign-in redirect).
5. Add a minimal `/device` fallback for API-only installs.
6. Make the BFF edge mint actor claims for API-key sessions too (or document the
   transitional path).

Gate: a real `deployer login` against a dev BFF completes; a direct `auth.session` call
with the stored token returns the signed-in user. The CLI `whoami` switch lands in
Phase 2.

### Phase 2 — Credential store and commands

1. Implement `CredentialStore` v2 (profiles, atomic write, symlink refusal, v1
   migration).
2. Implement `resolveApiTarget` and origin binding.
3. Add `logout`, `whoami` (server call), `login --profile`.
4. Add `--json`/`--quiet` and the error map.
5. Add `system.info` handshake.

Gate: credential precedence tests; no cross-origin token; `whoami` fails with exit `6`
for a stale token.

### Phase 3 — Typed client replacement

1. Add `PlatformClient` over `ServiceClientRegistry` + `bffContract`.
2. Convert commands with existing procedures: `releases.list/logs`,
   `serviceObservability.logs/logsStream`, `serviceRuntime.restart`,
   `fleet.overview`, `access.users.list`, `access.invitations.create`,
   `groups.tree`.
3. Add stream support (`streamLinkPlugin`) for `logs -f`/`events -f`.
4. Delete `apps/cli/src/api.ts` raw `request`/`publicRequest` for platform calls;
   keep only the device-flow/auth fetch in `auth-http.ts`.

Gate: no `fetch(` outside `auth-http.ts`; every client command calls a contract;
`rg "fetch\\(" apps/cli/src` lists only `auth-http.ts`.

### Phase 4 — Missing commands

1. `health` via `platformHealth`.
2. `events -f` via `platformEvents`.
3. `projects list/show` via the chosen project read.
4. `services list` via `groups.tree` flattening (or a new list contract).
5. `config *`/`configure` via the configurator protocol (report 06/09).

Gate: every command in §11.3 has a contract or an explicit "not a BFF command" note.

### Phase 5 — Cleanup

Delete:

- `apps/cli/src/api.ts` (platform raw fetch).
- `apps/cli/src/commands.ts` monolith (split).
- Old raw paths: `/projects`, `/deployments/*`, `/terminal/*`, `/mesh/*` if no
  contract replaces them.
- The `http://localhost:3001` default.
- The v1 credential migration and the cookie fallback once the minimum supported API
  version includes `bearer()` and credential v2.
- Any CLI-only endpoint or stringly-typed path.

No compatibility shims. A command either has a contract or it does not ship.

### Acceptance gates

1. `deployer login` → browser approval → `whoami` shows the user; no cookie is
   required.
2. `deployer logout` revokes the session; a subsequent `whoami` exits `6`.
3. `DEPLOYER_API_URL` pointing at a second origin never sends the first profile's
   token.
4. `--json` output is valid JSON on stdout; errors are JSON on stderr; `--quiet` is
   silent on success.
5. `401`/step-up → `6`; `403` → `1`; API down → `4`.
6. `logs -f` streams and reconnects; `events -f` is a contract stream, not a poll.
7. `health` is a BFF roll-up, not a direct service call.
8. `system.info` mismatch refuses before a procedure call.
9. Credential file is `0600`; symlink refused; no token in logs.
10. `rg "fetch\\(" apps/cli/src` shows only `auth-http.ts`.

---

## Open questions

1. **What is the online `DEFAULT_API_URL`?** Recommendation: a release-manifest value,
   not a source literal. The operator must name the hosted API origin before the first
   published CLI; dev builds require `--api`/`DEPLOYER_API_URL`.
2. **`bearer()` vs API-key exchange?** Recommendation: `bearer()` for interactive
   login (standard RFC 8628, no new issuer); API keys for CI. Revisit only if
   interactive tokens need per-command scopes.
3. **`apps/cli` or `apps/api/cli`?** Recommendation: keep `apps/cli`; update §11.8.
   Moving it would break the existing `bin`, tests and scripts for no architectural
   gain.
4. **`whoami` as a new contract or two existing reads?** Recommendation: `auth.session`.
   It is smaller, gives session expiry/credential/assurance, and avoids CLI-side
   merging. If rejected, compose `access.overview` + `settings.accountGet` and omit
   expiry.
5. **`config` ownership.** Recommendation: configurator protocol (report 06), not a
   BFF contract. `config get/set/export/diff` are snapshots/revisions of the same
   configuration the wizard edits; a second BFF config model would drift.
6. **`events` scope.** Recommendation: add `platformEvents` as an event iterator. If
   the platform event bus is not ready, ship `events --source engine` over
   `fleet.swarmEvents` and do not call it `-f` until the stream exists.
7. **`health` shape/ownership.** Recommendation: BFF `platformHealth` composing
   svc-health/fleet/network. Do not expose `/health/ready` as the platform health.
8. **API-only installs.** Recommendation: the BFF serves a minimal `/device` page when
   the dashboard is disabled; otherwise login is impossible on a valid deployment.
9. **Cookie fallback.** Recommendation: read it for compatibility, never write it in
   v2. If a deployment cannot enable `bearer()`, keep the cookie path behind a
   `legacyCookie` flag and document the host-binding limits.
10. **Exit code 7?** Recommendation: do not add one now. `1` covers forbidden/domain
    failures, `4` platform, `6` auth. If scripts need to distinguish version mismatch,
    use the JSON `code`, not a new exit code.
11. **Keychain.** Recommendation: defer; the file is the baseline. Add keychain as an
    opt-in after the file path is stable.
12. **API-key scopes.** Recommendation: use the key's role ceiling and permissions;
    do not add device `scope` enforcement until the server has a scope model.
13. **Should `logout`/`revoke-sessions` be BFF contracts?** Recommendation: no;
    Better Auth owns them, and a wrapper adds a hop without a decision. If the
    operator wants every CLI call on one typed client, add thin `auth.logout` /
    `auth.revokeAll` procedures that call Better Auth; do not reimplement session
    deletion.

---

## References

### Docs

- `docs/architecture/cli-online/00-shared-brief.md` — mission, stack alignment,
  non-negotiables.
- `docs/architecture/11-cli-as-a-client.md` — §11.2 auth, §11.3 commands, §11.5
  output, §11.6 exit codes, §11.8 file layout.
- `docs/architecture/04-services-and-bff.md` — BFF/session ownership, actor forwarding
  (§4.2, §4.6).
- `docs/architecture/02-cli-onboarding.md` — CLI-first onboarding.
- `docs/architecture/03-configurator-protocol.md` — configurator commands/events.
- `apps/doc/content-archive/docs-v1/dev/better-auth-plugin-evaluation.mdx` — device
  flow design and the lost `/device` page (§4.3, §4.3.1).
- `docs/architecture/13-readiness-and-preflight.md` — `/health/ready` semantics.
- `docs/architecture/cli-online/06-configurator-protocol.md` — config commands
  (assigned to agent 06; not yet written).
- `docs/architecture/cli-online/08-cli-tunnel-client.md` — WebSocket/RPC transport
  (assigned to agent 08; not yet written).

### CLI

- `apps/cli/src/main.ts` — Commander wiring; `--api` global (27-30); login (33-44);
  whoami (106-114); all errors exit 1 (167-172).
- `apps/cli/src/api.ts` — `ApiError` (3-12); `apiBase` env/saved/localhost:3001
  (14-21); auth headers (23-32); raw `request` (35-62); `publicRequest` (68-93).
- `apps/cli/src/device-flow.ts` — device code (38-58); poll (60-81); cookie/token
  extraction (84-113); loop (119-165).
- `apps/cli/src/credentials.ts` — path (16-19); read (32-51); write 0600 (53-64).
- `apps/cli/src/commands.ts` — `requireCredentials` (10-18); `login` (21-37); `status`
  calls `/projects` (39-54); `deploy` (62-73); `logs` (79-88); `rollback` (90-117);
  `mesh` commands (120-439).
- `apps/cli/src/__tests__/device-flow.spec.ts` — fake fetch, cookie fixture (19-94);
  `request` header test (96-133).
- `apps/cli/src/__tests__/credentials.spec.ts` — 0600/round-trip (9-35).

### Auth

- `packages/auth/src/server/auth.ts` — session policy (398-414); API key (467);
  device authorization (508); plugin list (436-512).
- `packages/auth/src/server/plugins/securityPlugins.ts` — device options (143-190).
- `packages/auth/src/server/plugins/index.ts` — `apiKeyFromHeaders` (64-80);
  `useApiKey` (85-102).
- `packages/auth/src/server/actor-claim.ts` — TTL/skew (41-47); credential enum (64);
  sign/verify (230-371).
- `packages/auth/src/authz/api-key-ceiling.ts` — key role cap (16-21).
- `packages/auth/src/authz/definition.ts` — service/deployment permissions (284-320);
  role bundles (340-418).
- `packages/auth/node_modules/better-auth/dist/plugins/device-authorization/routes.mjs`
  — device code (110-267), token (269-475), verify/approve/deny (479-680).
- `packages/auth/node_modules/better-auth/dist/plugins/bearer/index.mjs` — bearer →
  session cookie (the plugin to register).

### BFF / shared

- `apps/api/tier/bff/src/main.ts` — BFF port 3007 (26).
- `apps/api/tier/bff/src/bff.module.ts` — AuthModule/ServiceClientModule/effect host
  (85-190).
- `apps/api/tier/bff/src/clients/service-auth-context.edge.ts` — session/claim (66-139);
  cookie-only claim gate (93-97).
- `apps/api/tier/bff/src/clients/service-auth-context.ts` — forwarded headers (63-75).
- `apps/api/shared/src/core/modules/auth/auth.module.ts` — Better Auth factory,
  SessionResolver (41-149).
- `apps/api/shared/src/core/modules/auth/orpc/session-resolver.ts` — `getSession`
  (76-97); API-key cap (51-67).
- `apps/api/shared/src/core/modules/auth/orpc/middlewares.ts` — `requireAuth`
  (104-115); `requireSystemActor` (147-184).
- `apps/api/shared/src/core/modules/auth/orpc/types.ts` — auth context (40-74).
- `apps/api/shared/src/server/http-edge.ts` — `/api/auth` mount (95-150).
- `apps/api/shared/src/server/service-health.ts` — `/health/ready` (96-131).
- `apps/api/shared/src/server/service-client.ts` — `ServiceClient` / `createEffectClient`
  (125-266).
- `packages/nest/effect/src/authz.ts` — error→status table (103-120); authz gate
  (439-593).
- `packages/nest/effect/src/access/middleware.ts` — `accessSelf` (465-500),
  `accessDelegated` (515-535).

### Contracts

- `packages/contracts/bff/index.ts` — composed `bffContract` (72-95); module exports
  (99-127).
- `packages/contracts/bff/modules/access.ts` — users list (394-400); invitations
  (526-534); API keys (580-603); router (635-668).
- `packages/contracts/bff/modules/releases.ts` — list input (90-100); list (121-127);
  logs (318-333); stream (342-360); trigger (386-426).
- `packages/contracts/bff/modules/service-observability.ts` — logs (159-182).
- `packages/contracts/bff/modules/service-runtime.ts` — restart (521-563).
- `packages/contracts/bff/modules/fleet.ts` — overview (803-810); membership
  (218-277); swarm events (1023-1043); router (1276-1311).
- `packages/contracts/bff/modules/settings.ts` — account (62-69, 362-368); node
  (400-416).
- `packages/contracts/bff/modules/projects.ts` — no list (126-132).
- `packages/contracts/bff/modules/services.ts` — no list (635-665).
- `packages/contracts/project/modules/group/index.ts` — tree (188-200, 248-270);
  service row (102-115); router (381-401).
- `packages/contracts/health/modules/health/detailed.ts` — health detailed (74-80).
- `packages/configurator-protocol/src/{commands,events,version}.ts` — config
  update/validate/start, snapshot/progress, `PROTOCOL_VERSION`.
- `packages/transport/orpc/src/standard-errors.ts` — domain error payload (11-16),
  codes/status (28-46), `standardDomainErrorContracts` (208-248).

### Client / transport

- `packages/service-client/src/registry/service-client.registry.ts` — `bindEffect`
  (150-170); `OpenAPILink`/`makeServiceFetch` (214-244).
- `packages/service-client/src/client/base-client.ts` — flattened client (38-124).
- `packages/service-client/src/transport/service-fetch.ts` — deadline/retry/401
  (142-232).
- `packages/mesh/client/src/websocket-link.ts` — `RPCLink` (91-104).
- `packages/transport/orpc/src/observable/link-plugin.ts` — Observable link (43-166).
- `packages/transport/orpc/src/observable/stream-plugin.ts` — `streamLinkPlugin`
  (43-48).
- `apps/dashboard/src/lib/orpc/index.ts` — `OpenAPILink` + `createORPCClient` (24-35).
- `apps/dashboard/src/lib/orpc/app-contract.ts` — imports `bffContract` (1-9).
- `apps/api/tier/bff/src/orpc/openapi.ts` — static `1.0.0` (19).
- `apps/api/tier/bff/src/modules/fleet/controllers/fleet.controller.ts` —
  `requireAuth` + `accessDelegated` (23-33).
- `infra/docker/compose/docker-compose.dev.yml` — loopback ingress; no BFF host port.
- `apps/api/tier/node-agent/src/boot/service-clients.spec.ts` — fake `OpenAPIHandler`
    - `ServiceClientRegistry` pattern (20-120).
