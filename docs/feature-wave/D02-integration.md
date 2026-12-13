# D02 integration — public developer platform

## Status + scope

- **Bundle:** D02 (public developer platform: OpenAPI serving/snapshot, generated SDK client, reference docs portal, API-key UX proof).
- **Worktree / branch:** `/Users/mathis/.local/share/opencode/worktree/dwave`, branch `dwave`.
- **Commits:** none made by the bundle. All work is uncommitted in the shared worktree; the primary integrator commits (see Commit plan).
- **Workers:** A (BFF OpenAPI serving + snapshot), B (`packages/sdk` generation), C (docs portal, keys tests, chain test, this document).

Final-round facts (verified by C on disk): snapshot internal `contentHash`
`sha256:233f4fc8b23c5e56b574691416c277a5a719d17c6008c27d0d9720abbb9c49c7`, 826 operations;
walker (`collectOperations(bffContract)`) now counts **847 operations / 67 namespaces**
(drift explained under Feature 3 / Blockers; counts moved 815→821→826→835→847
during the final rounds as sibling bundles landed contracts — always re-run
the regeneration sequence at merge).

## Feature 1 — OpenAPI serving + snapshot (Worker A)

### Serving

- `GET /openapi.json` — the live document.
- `GET /openapi/v1.json` — the same document at the pinned publication version
  (`apps/api/tier/bff/src/modules/docs/openapi-docs.controller.ts`, routes at
  lines 53 and 72; the controller also serves the `/reference` browser page).
- “v1 stays v1”: when a v2 is published, `/openapi/v1.json` keeps serving this
  document (controller comment).

### Pin + generator

- Document pinned at **OpenAPI 3.1.0**; generator identity recorded in the
  artifact: `@orpc/openapi@2.0.0-beta.46 (OpenAPIGenerator + ZodToJsonSchemaConverter)`.
- Offline regeneration/check script: `bun scripts/generate-openapi.ts`
  (`--check` mode verified OK by A; the same builder backs the checked-in artifact).

### Security schemes (schemes-only)

Declared in `components.securitySchemes`, **not** attached per-operation
(schemes-only rationale: per-operation attachment would assert an authz
decision the contract does not carry — every procedure enforces its own
access middleware in the BFF implementation, and the document must not
guess public vs authenticated):

| Scheme          | Shape                                                  | Notes                                                                            |
| --------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `sessionCookie` | `apiKey` in `cookie`, name `better-auth.session_token` | Same cookie with `__Secure-` prefix on HTTPS deployments                         |
| `bearerAuth`    | `http` / `bearer`                                      | Session token or `dk_…` API key; the SDK sends every authenticated call this way |
| `apiKeyHeader`  | `apiKey` in header `x-api-key`                         | Spelling Better Auth's api-key plugin reads                                      |

### OperationIds

- Derivation: the OpenAPIGenerator's deterministic default
  (`operationId = procedure path joined with "."`, e.g. `access.keys.create`).
- Assertion: completeness enforcement (below) asserts emitted IDs are exactly
  the contract paths minus contract-kind exclusions, so a future generator
  derivation change fails loudly instead of silently restamping IDs.
  Verified on disk: 826 IDs, 826 unique.

### Typed errors + upstream defect

- Standard domain errors (`400/401/403/404/409/429/500` + platform `424/502`)
  are added per operation by `applyStandardErrorResponses`
  (`apps/api/tier/bff/src/orpc/openapi/errors.ts`) using the platform error
  payload schema.
- **Upstream defect (not fixed in D02, outside ownership):**
  `RouteBuilder.build()` (`packages/transport/orpc/src/builder/core/route-builder.ts`)
  never calls `.errors(...)`, so standard-built procedures carry an empty
  `errorMap` at runtime (A verified: 0 non-empty error maps when walking the
  composed contract) and the generator would emit no error responses. The
  post-process fallback fills exactly that gap per declared status and never
  overwrites a status the generator already emitted.

### Examples honesty

- **None carried, none fabricated.** The snapshot document contains no
  `example` values (verified by scanning the checked-in JSON); generators
  did not invent examples for operations whose schemas declare none.

### Streaming

- Kept, not dropped: **11 operations** carry `text/event-stream` responses in
  the snapshot (8 named `…Stream` — `releases.logStream`, `fleet.activityStream`,
  `mesh.topologyStream`, `builds.logStream`, `containers.terminalStream`,
  `databases.importExecutionStream`, `serviceObservability.logsStream`,
  `serviceObservability.metricsStream` — plus `fleet.imageScan`,
  `requests.stream`, `containers.metrics`).

### Exclusions (5)

| Procedure                          | Reason                                  | Served but undescribed?                                                                                  |
| ---------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `organizations.switch`             | `generator-unsupported-input-structure` | Yes — served by BFF, absent from document (blocker, contracts fix direction in snippets)                 |
| `organizations.memberLeave`        | `generator-unsupported-input-structure` | Yes — same                                                                                               |
| `metrics.summary`                  | `duplicate-alias`                       | Yes — alias of another procedure claiming the same path+method; described once under the surviving alias |
| `storageBuckets.rotateCredentials` | `duplicate-alias`                       | Yes — same                                                                                               |
| `apiKey.rotateScheduled`           | `peer-only`                             | N/A — not in `bffContract`; peer-service-only surface, must stay non-public                              |

### Completeness enforcement

`apps/api/tier/bff/src/orpc/openapi/completeness.ts` compares three sets
(walked contract paths, emitted operationIds, exclusion list) and generation
**fails** on: any undescribed/unclassified procedure, stale exclusions
(excluded procedure no longer exists), duplicate operationIds/paths, and
peer-only procedures leaking into the public contract. Exclusions live in
`exclusions.ts` (`EXCLUDED_PROCEDURES`).

### Snapshot artifact

- Path: `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json`
- Wrapper fields: `version` (`v1`), `openapiVersion` (`3.1.0`),
  `generatorVersion`, `contentHash`, `operationCount` (826),
  `excludedProcedures`, `document` (the OpenAPI 3.1 document: 700 paths).
- **Hashes (do not confuse):** internal canonical `contentHash` =
  `sha256:233f4fc8b23c5e56b574691416c277a5a719d17c6008c27d0d9720abbb9c49c7`
  (hash of the document object; this is the number A/B/C checks quote).
  Whole-file sha256 on disk at final round = `400c2f6dd7b5e167db65944da24bd2dfebf3f38a97d96cd1ba4142082643f41c`
  (includes wrapper formatting; expect it to move on any regeneration).

### Migration 0182 (the only D02 migration)

- File: `packages/schema/migrations/global/20261215110000_0182_openapi_snapshots/migration.sql`
- Table `openapi_snapshots`: `id` text PK, `version` text, `content_hash` text,
  `document` jsonb, `generator_version` text, `created_at` timestamptz default now.
- Unique index `openapi_snapshots_version_content_hash_idx` on `(version, content_hash)`.
- DDL idempotent (`IF NOT EXISTS`): re-applying never erases stored history.
- Schema: `packages/schema/src/global/platform/openapi-snapshot.ts`
  (`openapiSnapshots`, `OpenApiSnapshotRow`, `NewOpenApiSnapshotRow`), exported
  from the platform barrel (verified line 25: `export * from './openapi-snapshot'` — snippet (d) needs nothing).

### DB writer (OPTIONAL / future service wiring)

The delivered writer is the offline script (`scripts/generate-openapi.ts`).
No runtime service writes rows yet. When a host wants persistence, the row
builder already exists — `toSnapshotRow(artifact)` in
`apps/api/tier/bff/src/orpc/openapi/snapshot.ts:124` derives
`id = version:contentHash` — and the insert is a no-op on re-persist:

```ts
import { toSnapshotRow } from '@/orpc/openapi/snapshot' // path per BFF aliasing at wiring time

await db
    .insert(openapiSnapshots)
    .values(toSnapshotRow(artifact))
    .onConflictDoNothing()
```

## Feature 2 — SDK generation from snapshot (Worker B)

### Generator design

- Entry: `packages/sdk/src/generate-client.ts`; CLI:
  `packages/sdk/scripts/generate-sdk.ts` (flags `--from <openapi.json>`,
  `--check`, `--allow-refusals`); root wrapper `scripts/generate-sdk.ts`
  (spawns the CLI with `--bun`, args pass through).
- Input: unwraps the snapshot artifact (`document` field) rather than
  consuming a bare OpenAPI file.
- Refusal rules (deterministic, never silent): operations whose schemas are
  boolean/free-form, missing, typeless, or use structural keywords the
  generator refuses to guess at are **refused** with a named reason; strict
  mode throws listing every refusal; `--allow-refusals` emits the refused
  list into the generated header manifest instead of failing.
- Naming: per-operation `<Namespace><Op>Request` / `<Namespace><Op>Response`
  types derived from the operationId.
- Streaming: `…Stream`/SSE operations generate as `AsyncIterable` returns.
- Auth: union of `apiKey` / `sessionCookie` credentials per the document's
  security schemes; client sends Bearer (`dk_…` also as `x-api-key`, via the
  existing SDK `http` helpers).
- Timeout: 30 s unary deadline (existing SDK `DEFAULT_TIMEOUT_MS`), streams unbounded.
- No-retry rationale: the generated client does not retry — retries belong to
  callers (a blind retry of a non-idempotent write is worse than a loud error).

### Generated output + counts

- `packages/sdk/src/generated/client.ts` + `types.ts` — **825 operations generated**.
- Sole refusal, verbatim from the generated header manifest:

    > `uploads.create (POST /uploads/archives): uploads.create (POST /uploads/archives) has no application/json request body schema (content types: multipart/form-data)`

### CLI + package scripts

```bash
bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals   # write
bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals --check
bun scripts/generate-sdk.ts --allow-refusals                      # root wrapper
```

- `packages/sdk/package.json` already defines `sdk:generate`
  (`bun --bun scripts/generate-sdk.ts`) and `sdk:check`
  (`bun --bun scripts/generate-sdk.ts --check` — **without** `--allow-refusals`, so it exits
  non-zero while the multipart refusal stands; use the root
  `sdk:check` snippet below as the gate until multipart support lands).
- `--allow-refusals` rationale: the refusal is a generator limitation, not
  contract drift; the flag makes the one known refusal explicit and checked
  rather than hidden or gate-breaking.

### Smoke test

`packages/sdk/src/generated-client.smoke.spec.ts` starts a real `node:http`
fake server on port 0 and exercises the committed generated client against it.
It deliberately does **not** use `@orpc/openapi`'s `OpenAPIHandler` like the
runtime-sdk spec, because `@orpc/server` is not a dev dependency of the SDK
package (adding it just for the fake was judged not worth it). If the primary
wants the handler-based fake later, the optional snippet in Integration
snippets (e) is the dependency to add.

## Feature 3 — Reference portal + API keys (Worker C)

### Reference portal

- Generator: `apps/doc/scripts/generate-reference.ts` (bun, offline,
  deterministic, GENERATED banner, `--check` mirroring the SDK pattern).
  Run: `bun apps/doc/scripts/generate-reference.ts [--check]`.
- Source: **walker** — `collectOperations(bffContract)` via relative import
  of `packages/sdk/src/api-reference.ts` (read-only). Same source as
  `api.mdx`. The snapshot was not present when the generator was written and
  remains non-primary by design (walker carries zod input/output schemas);
  the generator logs if a snapshot file appears.
- Output: one MDX page per namespace under
  `apps/doc/content/docs/reference/api/<namespace>.mdx`, registered via
  `api/meta.json`; `reference/meta.json` already lists `api` first (unchanged).
  `api.mdx` remains the index and carries the namespace-links block between
  BEGIN/END markers.
- **Counts:** 63 namespace pages (826 ops) at C round 1 → **67 pages / 847 ops
  final round**. New since the 821-op baseline: `devSessions` (5),
  `diagnostics` (5), `onboarding` (4), `savedViews` (11), `search` (1) —
  sibling-bundle contracts landed post-snapshot, hence walker (847) > snapshot (826).
- Per operation: endpoint (method+path), auth line, parameters table
  (location/name/required/type from zod schemas), response field summary,
  copy-ready curl **and** TypeScript examples shaped to the real SDK surface
  (`deployer.<ns>.<op>({params|query|body})`, flat vs detailed inputs
  distinguished; placeholders labelled, no fabricated field values).
- **Auth honesty:** contract meta has no security field, so the default is
  “session cookie or API key (`Authorization: Bearer dk_…` / `x-api-key`)”,
  with a verified-public allowlist of 12 operations sourced from BFF
  controllers' `accessPublic(...)` sites (`platform.health`, `system.info`,
  `mesh.describe`, `identitySso.publicProviders`, `organizations.invitationPreview`,
  `statusPage.get/subscribe/confirmSubscription/unsubscribe`,
  `access.invitations.preview/accept`, `workloadIdentity.exchange`). Nothing
  else is labelled public.
- Wiring: no app/routing code changes needed — `src/app/docs/[[...slug]]/page.tsx`
  catch-all + `src/lib/source.ts` `defineDocs(content/docs)` pick new MDX up
  as routes (static export; `generateStaticParams` enumerates them).
- **Idempotency (final round):** C re-ran the generator twice (835-op and
  847-op walker states); `api.mdx` sha256 was byte-identical before/after
  each time (`5e5ad0c8…`, then `6e0f4df2…`), confirming B's
  `renderApiReference` namespace block matches C's `withNamespaceLinks`
  replacement. `docs:api:check` passes standalone (exit 0).
- **Caveat:** docs production build was **not** run by the bundle (heavy
  static export, per brief). The `api.mdx` file + `api/` folder coexistence
  is unverified by a build; integrator should confirm at merge build.
  `next typegen` + type-check passes (below).

### API keys UX — already existed, C additions only

Already present before D02 (not rebuilt): create sheet with discriminated
`platform|project|environment` scope + `expiresInDays` 1–365, once-only
`SecretDialog` (dismissal blocked, Done gated on the copied checkbox,
copy via `CodeBlock`), last-used column, revoke + rotate (24 h overlap),
expiry presets including capped “Never”. Scope copy stays honest: scope is a
label/ceiling, the key's role still caps capabilities.

C additions:

- `buildCreateKeyPayload` pure extraction into
  `apps/dashboard/src/domains/access/models/key-model.ts` (behavior-identical;
  used by `create-key-sheet.tsx` submit).
- **Import fixes:** `create-key-sheet.tsx` and `keys/page.tsx` imported
  `@/domains/access/key-model`, a path that does not exist (actual:
  `@/domains/access/models/key-model`). Fixed both.
- Tests: dashboard component spec `test/components/access-keys.spec.tsx`
  (SecretDialog gating/dismissal refusal; CreateKeySheet narrowest-scope +
  lowest-rank-role defaults, presets, submit payload, Never→cap warning) and
  node payload tests in `key-model.spec.ts`. No schema changes (audit +
  tests found contract/service already implements scope/expiry).

### Created-key-authenticates chain test

- Level achieved: **identity-level mint → `apiTokenVerifier`** in
  `apps/api/tier/identity/src/modules/api-key/api-key-authenticates.spec.ts`:
  mints through the real `ApiKeyService` (in-memory fake Better Auth store +
  repository fakes), authenticates the raw `dk_…` key via **both**
  `x-api-key` and `Authorization: Bearer`, asserts credential ceiling
  (role/scope/permissions) and AAL0, asserts refusal for wrong key, after
  revoke, and after expiry, and asserts the raw key never appears in actor
  or issued-row JSON. Resolver bridge uses production helpers
  (`apiKeyCredential`, `permissionsOfStatement`).
- **Production wiring truth (blocker context):** `apiTokenVerifier` has
  **no production caller**; real authentication is Better Auth's
  `useApiKey()` (`packages/auth/src/server/auth.ts:520`, `enableSessionForAPIKeys`,
  custom getter reading both header spellings) → `SessionResolver.live`
  (`apps/api/shared/src/core/modules/auth/orpc/session-resolver.ts`) →
  credential reader (`apps/api/shared/src/core/modules/auth/auth.module.ts:118`)
  → capped session → BFF edge actor claim
  (`apps/api/tier/bff/src/clients/service-auth-context.edge.ts`).
  Production mint→authenticate already works through that path.
- **Blocker snippet — only if the primary chooses the verifier-host path**
  (not needed for the Better Auth path above): supply an
  `ApiTokenResolver` mapping presented key → apikey row →
  `ApiTokenRecord` (exactly the bridge in the chain spec: disabled/revoked →
  `null`; `constraints.expiresAt` from the row;
  `credential: apiKeyCredential({metadata, permissions})`) and register
  `apiTokenVerifier({resolve})` in that host's `authenticate()` verifier list.
  Do not edit `packages/auth` for this; registration belongs to the host.

### Dashboard → docs link: NOT added

No docs-origin config/convention exists in the dashboard (docs are a
different origin in dev), so a relative `/docs/...` link would be dishonest.
Spot when config exists: the keys-page toolbar copy at
`apps/dashboard/src/app/(app)/access/keys/page.tsx` (~line 301), e.g.
`<a href={docsOrigin + '/docs/reference/api/access'}>API reference: access</a>`
after adding a `NEXT_PUBLIC_DOCS_URL`-style env (outside C ownership this round).

## Tables — migrations, schema, ownership

### Migrations used by D02

| Migration                               | Used for                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `20261215110000_0182_openapi_snapshots` | `openapi_snapshots` table (Feature 1)                                                     |
| 0183, 0184                              | **Unused/reserved** — do not reuse for other tables without checking the migration ledger |

### Schema

| Table               | File                                                      | Key points                                                                                                            |
| ------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `openapi_snapshots` | `packages/schema/src/global/platform/openapi-snapshot.ts` | `id` writer-derived `version:contentHash`; unique `(version, content_hash)`; `document` jsonb; barrel export verified |

### Files by worker (ownership)

| Worker | Owned surfaces                                                                                                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A      | `apps/api/tier/bff/**` (OpenAPI serving, snapshot generator/types/exclusions/completeness/errors, `openapi.spec.ts`), `apps/api/tier/bff/scripts/generate-openapi.ts`, snapshot artifact, migration 0182 + `openapi-snapshot.ts` schema + platform barrel line |
| B      | `packages/sdk/**` (`generate-client.ts`, `scripts/generate-sdk.ts`, `src/generated/*`, smoke spec, `api-reference.ts` namespace block, regenerated `api.mdx`/manifest via `docs:api`)                                                                          |
| C      | `apps/doc/**` (generator script, namespace pages, meta, generated `api.mdx` links), dashboard access tests + `key-model` extraction + import fixes, identity chain spec, this document                                                                         |

### Shared files deliberately NOT edited

Root `package.json`, `bun.lock`, CI/workflows, shared barrels/nav/app
modules (other than A's one-line platform barrel export), `packages/contracts/**`
barrels, `packages/auth/**`, `apps/api/tier/bff/src/modules/access/**`,
`http-surface.spec.ts` (snippet below is for the primary to apply).

## Integration snippets

### REQUIRED

**(a) `apps/api/tier/bff/src/orpc/http-surface.spec.ts`** — add the v1 route
after `GET /openapi.json` in `NON_CONTRACT_ROUTES`:

```ts
const NON_CONTRACT_ROUTES: readonly string[] = [
    // The spec itself, and its browser.
    'GET /openapi.json',
    'GET /openapi/v1.json',
    'GET /reference',
    // …
```

Note: other bundles' routes are also pending in this list; apply all at merge
in one edit.

**(b) Root `.prettierignore`** — keep the generated snapshot out of fmt
churn (recommended; verified absent today):

```gitignore
apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json
```

**(c) Root `package.json` scripts** — add (verified absent today):

```json
"sdk:check": "bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals --check"
```

Drop `--allow-refusals` once multipart (`uploads.create`) generation is supported.
Ordering note: `docs:api:check` now passes standalone (B's namespace block is
byte-identical to C's generator output — verified final round, exit 0), so no
special ordering vs `generate-reference.ts` is required; still run the full
sequence below at merge because contracts drift.

### OPTIONAL

**(e) `@orpc/server` devDependency for the SDK smoke fake** — only if the
primary wants the handler-based fake instead of `node:http`:

```json
// packages/sdk/package.json devDependencies
"@orpc/server": "catalog:orpc"
```

**(f) `organizations.switch` / `organizations.memberLeave` contract fix
direction (owner: contracts, unverified)** — both declare detailed input
structure whose schema is not the `{params?, query?, headers?, body?}` object
the OpenAPIGenerator requires. Align their contract inputs to that detailed
shape (or drop the detailed declaration) in
`packages/contracts/bff/modules/organizations.ts`, then remove both entries
from `exclusions.ts` and regenerate (sequence below). Until then they remain
served-but-undescribed.

### Verified present — no snippet needed

**(d)** Platform schema barrel already exports the snapshot table
(`packages/schema/src/global/platform/index.ts:25`:
`export * from './openapi-snapshot'`, added by A).

## Ordered regeneration sequence (integrator, at merge)

Contracts drift between bundles, so regenerate in this order and re-check:

```bash
# 1. OpenAPI snapshot (A) — from current composed contract (repo-root script)
bun scripts/generate-openapi.ts
bun scripts/generate-openapi.ts --check

# 2. SDK client from snapshot (B)
bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals
bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals --check

# 3. API index + manifest (B)
bun --cwd packages/sdk run docs:api
bun --cwd packages/sdk run docs:api:check

# 4. Namespace portal pages (C)
bun apps/doc/scripts/generate-reference.ts
bun apps/doc/scripts/generate-reference.ts --check

# 5. All --check modes + targeted tests (below)
```

**Walker(847) vs snapshot(826) divergence causes:** (i) the 5 excluded
procedures are still walked by `collectOperations` (contract-kind exclusions
are served-but-undescribed; `apiKey.rotateScheduled` is peer-only and not in
`bffContract`); (ii) duplicate-alias procedures (`metrics.summary`,
`storageBuckets.rotateCredentials`) are walked but described once in the
snapshot; (iii) post-snapshot sibling-bundle contract drift
(`devSessions`, `diagnostics`, `onboarding`, `savedViews`, `search`
namespaces). The portal
intentionally reflects the walker (same source as `api.mdx`); the SDK reflects
the snapshot. Neither is stale — they answer different questions.

## Validation table

| Command                                                                   | Workspace                                | Result                                                                                                                                                                                            |
| ------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun scripts/generate-openapi.ts --check`                                 | BFF (A reported)                         | OK; hash `sha256:233f…49c7`, 826 ops                                                                                                                                                              |
| `openapi.spec` (vitest)                                                   | BFF (A reported)                         | **15 passed**                                                                                                                                                                                     |
| SDK generator + tests (B reported)                                        | `packages/sdk`                           | check + **23 tests pass**; 433 files in check scope (B reported)                                                                                                                                  |
| `bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals --check` | root (C final round)                     | **exit 0**; sole refusal `uploads.create` printed                                                                                                                                                 |
| `bun --cwd packages/sdk run docs:api:check`                               | `packages/sdk` (C final round)           | **exit 0** (standalone; B's block idempotent)                                                                                                                                                     |
| `bun apps/doc/scripts/generate-reference.ts` (write)                      | root (C final round)                     | 847 ops / 67 namespaces; `api.mdx` sha256 unchanged across the step (`6e0f4df2…`; earlier 835-op run `5e5ad0c8…`). SDK `docs:api` write+check (exit 0) run first per drift exception              |
| `bun apps/doc/scripts/generate-reference.ts --check`                      | root (C final round)                     | **PASS**                                                                                                                                                                                          |
| `bun run type-check` (`next typegen && bun check --no-script`)            | `apps/doc` (C final round)               | **PASS** — 0 errors, 31 files                                                                                                                                                                     |
| `bun check --no-script` (plain)                                           | `apps/doc`                               | Passes once gitignored typegen artifacts exist; on a fresh tree without typegen it fails pre-existing on missing `LayoutProps`/`RouteContext` names in untouched layout files (6 errors, 5 files) |
| Component spec `access-keys.spec.tsx`                                     | `apps/dashboard` (C final round)         | **4/4 pass**                                                                                                                                                                                      |
| Node specs `key-model.spec.ts` + `access-extras/model.spec.ts`            | `apps/dashboard` (C final round)         | **34/34 pass**                                                                                                                                                                                    |
| `vitest run src/modules/api-key`                                          | `apps/api/tier/identity` (C final round) | **5 files, 32/32 pass**                                                                                                                                                                           |
| Docs production build                                                     | `apps/doc`                               | **Not run by bundle** (heavy static export; per brief)                                                                                                                                            |

## Blockers / degraded paths

- **Pre-existing red root guards (4)** — untouched by D02; counts unchanged.
- **BFF `bun check` pre-existing errors in other files** — A reports 0 errors
  in D02-owned BFF files; errors elsewhere pre-date the bundle.
- **`http-surface.spec.ts` red pending snippet (a)** — plus other bundles'
  routes pending in the same list; apply (a) at merge.
- **RouteBuilder errorMap defect** — `.errors()` never called by
  `RouteBuilder.build()`; D02 works around it in the generator
  (`applyStandardErrorResponses`). Fix upstream in `packages/transport/orpc`
  when that package is in scope, then the fallback becomes redundant.
- **`uploads.create` multipart refusal** — SDK generator refuses it
  (no `application/json` body schema); portal still documents it (walker).
  Multipart generation is future work; drop `--allow-refusals` then.
- **2 generator-unsupported organization procedures** — snippet (f).
- **Duplicate-alias procedures** (`metrics.summary`,
  `storageBuckets.rotateCredentials`) — described once; walked twice.
- **Docs production build not run by bundle** — portal pages are
  type-checked and generator-checked, but fumadocs build-time loading
  (including `api.mdx` + `api/` coexistence) is unverified until merge build.
- **Smoke fake is `node:http`, not `OpenAPIHandler`** — deliberate (missing
  `@orpc/server` devDep in SDK); optional snippet (e) upgrades it.
- **CLI in-memory fallback:** invoking the SDK generator CLI in its
  in-memory mode can fail to resolve `@orpc/zod` from `packages/sdk`
  (exit 2 with usage guidance) — use the documented commands above
  (`--bun`, from repo root / package scripts) which resolve correctly.

## Commit plan (for the primary — bundle made no commits)

1. **OpenAPI serving + snapshot + migration 0182 + generator script**
   (`apps/api/tier/bff/src/orpc/openapi/**`, `openapi-docs.controller.ts`,
   `scripts/generate-openapi.ts`, snapshot artifact,
   `packages/schema/.../0182_openapi_snapshots`, `openapi-snapshot.ts`,
   platform barrel line).
2. **SDK generator + generated client + smoke test**
   (`packages/sdk/src/generate-client.ts`, `packages/sdk/scripts/generate-sdk.ts`,
   `scripts/generate-sdk.ts`, `packages/sdk/src/generated/*`,
   `generated-client.smoke.spec.ts`, `generate-client.spec.ts`,
   `packages/sdk/package.json` scripts).
3. **Docs portal**
   (`apps/doc/scripts/generate-reference.ts`, `content/docs/reference/api/**`,
   regenerated `api.mdx` + `api-manifest.json`, `api-reference.ts` namespace
   block in `packages/sdk`, `apps/doc/.prettierignore`).
4. **Keys tests + import fixes + payload extraction**
   (`key-model.ts`, `key-model.spec.ts`, `create-key-sheet.tsx`, `keys/page.tsx`,
   `test/components/access-keys.spec.tsx`,
   `api-key-authenticates.spec.ts`).
5. **Integration snippets applied by primary** (`http-surface.spec.ts` route,
   root `.prettierignore`, root `package.json` `sdk:check`, this document).
