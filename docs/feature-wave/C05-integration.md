# C05 integration — builds ledger, log stream, artifacts, project registry

Bundle C05 (Worker 3: BFF `builds/**` + dashboard `/builds` +
`domains/builds/model.ts`). Branch `rewrite-v3`. Status: Workers 1 and 2
have landed (typed builder errors, canonical provenance mapping, log-pipeline
fix, registry access decision — see "Applied decisions" below). The BFF
module and dashboard screen are complete on disk and type-check. Still
pending are shared-file snippets 1, 2, 3 and 5 (BFF/runtime root-module
registrations, dashboard nav, docker-engine platform/target) — listed
verbatim below, none applied by this doc; the primary applies them.

**Primary applied (2026-12-13):** snippets 1, 2, 3 and 5 are now in the tree
(BFF + runtime `BuildsModule` registered; `/builds` nav with `Hammer`/key `k`

- en/de i18n; `BuildImageOptions.platform/target` forwarded in the docker
  engine and in the dockerfile/static/buildpack-family generated paths, with
  the platform/target refusals removed and specs updated). Verified by primary:
  docker types build, runtime builders scoped check clean, builder-registry +
  static-site specs 32/32 passed.

## Tables and ownership (verified ✓)

Source of truth: `packages/schema/src/ownership/table-ownership.ts` lines
244–247, all owned by **`runtime`**:

| Table                          | Schema file                                                         | Migration                                                                  |
| ------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `build_attempts`               | `packages/schema/src/global/runtime/build-attempt.ts`               | `20261213120000_0161_build_attempts`                                       |
| `build_artifacts`              | `packages/schema/src/global/runtime/build-artifact.ts`              | `20261213121000_0162_build_artifacts_log_chunks` (with `build_log_chunks`) |
| `build_log_chunks`             | `packages/schema/src/global/runtime/build-log-chunk.ts`             | same `0162`                                                                |
| `project_registry_credentials` | `packages/schema/src/global/runtime/project-registry-credential.ts` | `20261213122000_0163_project_registry_credentials`                         |

Schema barrel verified: `packages/schema/src/global/runtime/index.ts` lines
27–30 re-export all four modules. No schema edits needed (and none made —
read-only per bundle rules).

## Contracts (verified ✓, no edits)

- BFF: `packages/contracts/bff/modules/builds.ts` (`buildsContract`, 15
  procedures). Barrel `packages/contracts/bff/index.ts` already imports it
  (line 11), names it in `BffContractShape` (line 126), includes it in
  `bffContract` (line 187) and `export *`s it (line 209). Both
  `apps/api/tier/bff/src/orpc/app-contract.ts` and
  `apps/dashboard/src/lib/orpc/app-contract.ts` are `export const appContract
= bffContract` — no change needed there.
- Runtime: `packages/contracts/runtime/modules/builds.ts` (`buildsContract`:
  attempts/attempt/logs/logStream/artifacts/artifact/capabilities — no
  registry procedures, by design) exported from
  `packages/contracts/runtime/index.ts` line 15. Registry procedures live in
  `packages/contracts/runtime/modules/registry/{credentials,images}.ts`,
  composed as `projectRegistryContract` in
  `packages/contracts/runtime/modules/registry/index.ts` line 339. Shapes
  mirror the BFF ones field-for-field (verified by reading both).

## What is implemented (Worker 3, on disk)

### BFF — `apps/api/tier/bff/src/modules/builds/**`

- `controllers/builds.controller.ts` — all 15 BFF-contract procedures
  (`attempts`, `attempt`, `logs`, `logStream`, `artifacts`, `artifact`,
  `capabilities`, `registryCredentials`, `saveRegistryCredential`,
  `removeRegistryCredential`, `registryImages`, `registryImage`,
  `deleteRegistryTag`, `registryGc`, `vulnerabilities`), each
  `requireAuth()` + `accessDelegated(...)`. No `check:access-requirements`
  finding for any BFF builds procedure.
- `services/builds.service.ts` — typed forwarding to the runtime clients
  (`buildsContract` + `projectRegistryContract` via `BuildsClientsPort`).
  Tenancy re-checked with `ScreenReadService` before forwarding; tenant-wide
  attempt/artifact lists are operator-only; `logStream` proves scope before
  subscribing and bridges the observable to an Effect `Stream`
  (`toAsyncIteratorFromObservable`, resume by `seq`); `registryImage` joins
  the artifact ledger by digest and degrades to `artifact: null` with a
  warning log when the ledger does not answer. The credential password is
  forwarded verbatim to the runtime sealer and never reshaped, logged or
  returned (read model is `hasPassword` only). Typed refusals pass through
  unchanged: builder `unavailable`, `registryError`, `deleted: false`,
  scan `unavailable` + `manualCommand`.
- `builds.ports.ts` / `builds.module.ts` — port bound to the global
  `ServiceClientRegistry` with `useExisting`; `ScreenReadService` +
  `BuildsService` provided as `live` classes.
- Specs: `builds.service.spec.ts` (scope-before-forward, verbatim save body +
  non-leakage assertion, digest join, degrade-to-null, operator-only list,
  SSE bridge) and `builds.controller.spec.ts` (401 anonymous, authed read,
  verbatim save/GC bodies).

### Dashboard — `apps/dashboard/src/app/(app)/builds/**` + `src/domains/builds/**`

- `page.tsx` — tabs (Attempts / Artifacts / Registry / Capabilities), project
    - state filters in the URL (`nuqs` via `param`), manual Refresh only (no
      polling/focus refetch).
- `_components/` — `attempts-panel`, `attempt-detail-sheet` (failure stage /
  exit code / log tail, refusal vs failed kept distinct, artifact join),
  `build-log-panel` (history + live SSE via `stream-hooks`, bounded-window
  notices, redaction count), `artifacts-panel`, `artifact-sheet` (SBOM /
  provenance / signature with manual commands), `capabilities-panel`
  (builders available/unavailable with reasons, SBOM manual command,
  provenance mode, registry credential source, build server),
  `registry-panel` (credentials, images, `registryError` banner distinct
  from empty, per-digest scan on demand, delete-tag confirm),
  `registry-image-sheet` (tags, manifest digest, scan verdict +
  manual command, artifact evidence), `registry-gc-dialog` (dry-run default,
  candidates/deleted/refused, null reclaimed bytes shown as dash),
  `registry-credential-sheet` (write-only password, host normalization hint),
  `evidence-status` (status word + note; optional manual-command block).
- `domains/builds/model.ts` — the only place contract values become words or
  tones: `queued/running/succeeded/failed/cancelled/unavailable` distinct
  (`unavailable` refusal ≠ `failed` ≠ `succeeded`), `digestState: 'missing'`
  never rendered as a guessed digest, scan `unavailable` = "Not scanned"
  (never zero findings), SBOM `unavailable`/`skipped` and provenance
  `missing` carry the server's `manualCommand`. No fake images, digests or
  results anywhere (grep-verified: the only registry-looking literals are
  form placeholders).
- `domains/builds/hooks.ts` — one snapshot per read (`staleTime`, no focus
  refetch); writes invalidate exactly the scopes they move; delete-tag/GC
  mutations treat a typed refusal (`deleted: false`, `registryError`) as
  failure via `successWhen`, not success.
- `domains/builds/model.spec.ts` — 34 tests (state honesty, failure stages,
  digest missing/pending, log merge/window, scan unavailable, host
  normalization, credential states, GC summaries, evidence unavailable
  typing with manual commands).
- Worker-3 fixes this pass: `EvidenceStatus` gained an opt-in `showCommand`
  rendering the manual command; enabled in `attempt-detail-sheet` and the
  artifact panel of `registry-image-sheet` (the artifact sheet already
  renders commands in labelled blocks, so it stays off there); removed an
  unused eslint-disable directive in the BFF controller spec.

### Workers 1–2 (landed since the first revision of this doc)

- **Worker 1 — builders** (`modules/deployment/builders/**`): typed
  `BuilderUnavailable` (code `builder_unavailable`) and `BuilderToolFailed`
  (exitCode/signal/stage `build`/bounded 40-line, 2000-char redacted
  `logTail`) in `builder-unavailable.error.ts` / `builder-tool-failed.error.ts`;
  real toolchain argv for nixpacks/railpack/pack (`--platform`, build-args as
  `--env`, cache-from descriptors; pack cache refused typed since
  `--cache-image` needs `--publish`; secrets/`targetStage` refused typed on
  the toolchain path); dockerfile/static/compose typed refusals for
  platform/targetStage and dropped args/secrets (static `buildArgs` now
  rendered as ARG/ENV; compose `isAvailable` now probes the docker CLI);
  build-server label/capacity selector already on disk; attempt persistence
  via `BuildAttemptRecorder`+ledger unchanged, typed errors classified in
  `build-failure.ts`. **B1:** `builders/project-registry-credentials.port.ts`
  specifier fixed `../registry/…` → `../../registry/project-registry-credentials`
  (was silently caching `null`, so builders never used per-project creds;
  the silent-null degraded fallback is kept by design); new
  `project-registry-credentials.port.spec.ts` proves resolution (`db.use`
  called; red on the old path). **B3:** `deployment-artifact-builder.service.ts`
  local sbom/provenance/signature mappers (~130 lines) deleted — now imports
  canonical `buildSbomRecordOf`/`buildProvenanceRecordOf`/
  `buildSignatureRecordOf` from `../../builds/build-provenance`;
  `generated`+document===null now records typed `unavailable`+reason+manual
  command instead of `generated` (covered in
  `deployment-artifact-builder.attempt.spec.ts` via the real persist path).
- **Worker 2 — runtime builds + registry** (`modules/builds/**`,
  `modules/registry/`): log-pipeline `enqueue()` flush bug fixed (failed
  chunk write reported via `onWriteError`+dropped; `flush()`/`close()` no
  longer re-throw); canonical `builds/build-provenance.ts` record mapping
  (`generated` only with a non-image-inspect document, else
  `unavailable`+manual `syft <image> -o spdx-json`; provenance
  missing/invalid digest → `missing`+cosign manual command, never
  fabricated); `builds.service.spec.ts` persisted-history paging
  (`afterSeq`/`limit`/`hasMore`/`truncated`/`totalLines`); credential-shape
  redaction + no-password-in-capabilities tests. Access items in "Applied
  decisions" above are Worker 2's.

## Remaining snippets (apply to shared files — NOT applied)

### 1. BFF root module — `apps/api/tier/bff/src/bff.module.ts`

The `BuildsModule` is not yet imported, so all 15 endpoints 404. Add the
import next to the other module imports (e.g. after `BuildServersModule`,
line 40):

```ts
import { BuildsModule } from './modules/builds/builds.module'
```

and add `BuildsModule,` to the `imports` array (e.g. after
`BuildServersModule,` at line 203):

```ts
        BuildServersModule,
        BuildsModule,
```

### 2. Runtime root module — `apps/api/tier/runtime/src/app.module.ts`

`BuildsModule` (runtime builds ledger) is not yet imported; its own doc
comment says "Register in `apps/api/tier/runtime/src/app.module.ts`". The
project-registry controller needs nothing: it lives in
`RegistryDomainModule`, already imported at line 130.

```ts
import { BuildsModule } from './modules/builds/builds.module'
```

```ts
        BuildServersModule,
        BuildsModule,
        DeploymentDomainModule,
```

(adjust to the file's import order; naming the import `BuildsModule` does
not collide in this file.)

### 3. Dashboard nav — `apps/dashboard/src/lib/nav.ts` + i18n

No `/builds` entry exists in `WORK`/`ADMIN`, so the screen is reachable only
by URL. Add the `Hammer` icon to the `lucide-react` import (line 1) and this
item in `WORK` after the `/releases` item (lines 107–113):

```ts
    {
        href: '/builds',
        labelKey: 'nav.builds',
        icon: Hammer,
        key: 'i',
        descriptionKey: 'nav.builds.description',
    },
```

and in `apps/dashboard/src/i18n/messages/en.ts` (next to the other `nav.*`
keys, lines 16+):

```ts
    'nav.builds': 'Builds',
    'nav.builds.description': 'Builder runs, artifacts and the project registry',
```

(`key: 'i'` is free: used keys are b g m h t l r f q n a o e c d u s p j.
Drop the key if the shortcut ladder is being kept minimal.)

### 5. Docker engine platform/target — `packages/docker/src/engine/images/build.ts` (NOT applied)

Engine builds cannot carry a platform or Dockerfile stage yet, so the
dockerfile/static builders (and the generated-Dockerfile path of the
buildpack-family strategy) refuse `platform`/`targetStage` typed today.
dockerode's `ImageBuildOptions` already supports both (verified by Worker
1). Add to `BuildImageOptions` (line 20) and forward in the `engineOptions`
construction (line 178):

```ts
export type BuildImageOptions = {
    // ...existing fields...
    readonly platform?: string  // C05: forwarded to daemon `platform`
    readonly target?: string    // C05: Dockerfile stage, forwarded to daemon `target`
}
// in BuildImpl.image engineOptions construction:
...(options.platform ? { platform: options.platform } : {}),
...(options.target ? { target: options.target } : {}),
```

Once landed, remove the platform/target refusals in the dockerfile and
static builders and `refuseEngineOnlyOptions` in the buildpack-family
strategy, passing `context.platform`/`context.targetStage` through instead
(the toolchain path already honours `--platform`).

Optional Worker-1 item (no contract change needed now):
`builds/build-capabilities.service.ts`'s static `BUILDER_TOOLS` could later
use the registry's `toolName()`/`installHint()` instead of its own literals.

## Applied decisions (Workers 1+2 landed — no snippets needed)

### 4. Runtime capabilities access declaration — APPLIED (Worker 2)

`capabilities()` in
`apps/api/tier/runtime/src/modules/builds/controllers/builds.controller.ts`
(lines 154–161) now declares
`.use(accessDeferred(BUILDS_CAPABILITIES_SCOPE_REASON))` (constant at line
25: node fact, no project scope, no secret). Verified by reading. The
previous `[missing]` finding for `@buildsContract.capabilities` is gone.

### Registry access ambiguity — APPLIED (primary decision, Worker 2)

`deleteTag`/`gc` in
`apps/api/tier/runtime/src/modules/registry/controllers/project-registry.controller.ts`
previously stacked `accessRequired(Registry.can('write'))` +
`accessDelegated(...)`, ambiguous under the C01 exactly-one rule. Primary
decision, applied: **removed** `accessRequired(...)` from both; **kept**
`requirePlatformRole([...REGISTRY_OPERATOR_ROLES])` (destructive ops are
platform-operator-only), `accessDelegated(DELETE_SCOPE_REASON)`, and the
in-effect `assertWriteAccess`, matching the sibling procedures. The
now-unused `accessRequired` and `Registry` imports were also removed
(verified: line 6 imports only `accessDelegated, procedure`; `deleteTag`
lines 160–165, `gc` lines 176–181). Validation: runtime
`bun --bun scripts/check-access-requirements.ts` after the change reports
builds+registry findings **gone**; the sole non-legacy finding left is the
pre-existing schedules `validate()` `[missing]` (other bundle) plus 49
legacy-ledger procedures.

## Integration points between workers (as observed)

- **Worker 1** (`apps/api/tier/runtime/src/modules/deployment/builders/**`,
  read-only for C05): the real builder strategies, now with typed
  `BuilderUnavailable`/`BuilderToolFailed` errors classified into the
  attempt ledger's failure shape (`build-failure.ts`). The runtime
  capabilities probe assembles the real `BuilderRegistry` from these
  strategies, so the dashboard's Capabilities tab and the deploy path
  enforce the same `isAvailable()`/reason. Attempts/artifacts/log chunks
  are written by the deployment path through the runtime builds ledger;
  C05 only reads them. B1 (per-project credential resolution) and B3
  (canonical provenance mappers) are applied — see "Workers 1–2" above.
  Pending from Worker 1's side: snippet 5 (docker-engine platform/target)
  would let the engine builders stop refusing platform/targetStage.
- **Worker 2** (`apps/api/tier/runtime/src/modules/builds/**` +
  `modules/registry/` project surface, read-only for C05): runtime builds
  controller + service (membership re-check beside the data, SEC-010),
  `ProjectRegistryController` (credentials/Images/OCI client/GC policy/scan
  store) already registered via `RegistryDomainModule`. Landed: canonical
  `build-provenance.ts` mapping, log-pipeline flush fix, capabilities access
  declaration, registry access decision (see "Applied decisions"). Still
  pending: snippet 2 only (root registration of the runtime `BuildsModule`).
  The BFF calls agree with both contracts field-for-field; the one
  deliberate asymmetry — runtime registry inspect always answers
  `artifact: null` — is closed by the BFF digest join.
- **Worker 3** (this bundle): BFF forwarding + tenancy, dashboard screen.
  Until snippet 1 lands the BFF procedures are not served (the contract is
  in the barrel, so the dashboard type-checks against them; calls 404 at
  runtime). Until snippet 3 lands the screen is URL-only.

## Contract mismatches and degraded paths

- **Delete-tag params wart.** The BFF delete contract carries the tag in
  `query` only, but the frozen `.delete()` builder types an `id` param; the
  dashboard hook passes `params: { id: '' }` (commented in
  `domains/builds/hooks.ts`) and the BFF service passes `params: {}` to the
  runtime contract (which declares `params(z.object({}))`). Consistent
  today; revisit if either contract's delete shape changes.
- **Artifact join is bounded.** `registryImage` scans the newest 100
  artifacts of the project to join by digest; a digest older than that page
  joins as `null` (honest "not recorded here"), never guessed. Same bound
  in the dashboard's `useAttemptArtifact`.
- **Registry list without `_catalog`.** The runtime lists tags for
  repositories the project actually built; when the registry cannot be
  listed, `registryError` is set and rows are ledger-known with
  `resolved: false`. The UI renders that banner distinctly from an empty
  registry. No rows are invented.
- **Unavailable is typed everywhere it must be:** builder attempt
  `state: 'unavailable'` (refusal, `exitCode: null`), SBOM
  `status: 'unavailable'` + `manualCommand`, provenance `status: 'missing'`
    - `manualCommand`, scan `status: 'unavailable'` ("Not scanned", never 0
      findings), digest `digestState: 'missing'` (succeeded attempt without a
      digest is shown as Missing, not rebuilt), GC `dryRun` default true and
      `reclaimedBytes: null` shown as a dash.
- **Push/pull status** is exposed as `lastUsedAt` on the credential read
  model and the capabilities `registry.credentialSource`
  (platform/project/none); there is no per-push status procedure in either
  contract, and none was invented.

## Validation (host-side, scoped; Docker down, nothing started)

Consolidated across workers:

- **Worker 3 (BFF/dashboard):** `bun fmt` on touched dashboard files: 1
  reformatted (`model.spec.ts`), 3 unchanged; BFF spec directive removal: 0
  changed. BFF workspace `bun check --no-script`: 3 errors, all in
  `src/modules/schedules/**` (another bundle); **zero in
  `src/modules/builds/**`** (907 files checked). BFF targeted tests
  (`vitest run src/modules/builds`): **2 files, 10 tests passed**. Dashboard
  workspace `bun check --no-script`: 39 errors in 11 files
  (storage/schedules/ai/assistant/inbox/previews); **zero in builds**
  (1,407 files checked). Dashboard targeted tests: **1 file, 34 tests
  passed** (incl. 4 new evidence-typing tests). Scoped `bun lint` on touched
  files (4 dashboard + 6 BFF): clean after removing the unused directive.
- **Worker 1 (builders):** runtime `bun check --no-script
src/modules/deployment/builders` ✓ (70 files); builders vitest **14
  files / 201 tests passed** (host has no nixpacks/railpack/pack → honestly
  `unavailable`, as asserted).
- **Worker 2 (runtime builds/registry):** builds vitest **6 files / 42
  passed**; builds+registry-credentials **7 files / 49 passed**;
  `bun check` on builds ✓. Runtime
  `bun --bun scripts/check-access-requirements.ts` after the applied access
  changes: builds+registry findings **gone**; sole non-legacy finding is
  the pre-existing schedules `validate()` `[missing]` (other bundle) + 49
  legacy-ledger procedures. All 15 BFF builds procedures declare
  `accessDelegated`.

## Known pre-existing findings (not C05 regressions — primary to scope)

- Runtime `bun --bun scripts/check-contract-implementations.ts` exits 1:
  "contract constants declared twice (cannot map implementations)" listing
  C05 builds constants (`buildArtifactContract`, `buildsContract`, …) in
  both the runtime and BFF contract packages, plus declarative C07/C08
  constants. No contracts were touched by C05 workers this pass; needs
  script-scoping or a naming decision by the primary.
- Runtime `check-module-claims.ts` exits 1: 2 pre-existing
  `RuntimeTransportNestModule` findings (`apps/examples/nest-runtime`,
  `apps/api/tier/node-agent`); grep for builds/registry → no matches.
- Runtime access check: only the schedules `validate()` `[missing]` above
  remains non-legacy.

## Unverified / pending

Still pending (primary applies; see snippets above):

- Snippet 1 (BFF `BuildsModule` in `bff.module.ts`), snippet 2 (runtime
  `BuildsModule` in runtime `app.module.ts`), snippet 3 (dashboard nav +
  i18n), snippet 5 (docker-engine platform/target in
  `packages/docker/src/engine/images/build.ts`). Check before claiming the
  screen is reachable end-to-end.
- Live behaviour (real builder run → attempt/log/artifact rows → SSE tail →
  registry push/inspect/GC) needs the Docker dev stack, which is down;
  verification here is type-level + unit-level only.
- Full-workspace gates were not run (scoped checks only, per bundle rules);
  the full runtime-workspace `bun check` was not run from Worker 3's side
  (Worker 2 ran scoped builds checks — see Validation).
- `packages/schema/src/` appears as untracked in `git status` in this tree;
  ownership/barrel/migrations were verified by reading the files as they
  stand, not from a committed state.
