# E10 integration — delivery and reach

## Status + scope

- **Bundle:** E10 (image-update detection with remove/prune preview; delivery console for the real push channels; public health surface limited to status and version).
- **Worktree / branch:** `/Users/mathis/.local/share/opencode/worktree/dwave`, branch `dwave`.
- **Commits:** E10 is committed in three parts (`feat(images)`, `feat(delivery)`,
  `feec5fa55` public health). The primary applied snippets 1 (BFF `health`
  namespace) and 2 (dashboard health gate); this manager applied the remaining
  snippets 3–6 (CLI, MCP, platform-health footer, managed-web split) on top. No
  commit or push was made by the manager.
- **Workers:** image (runtime/BFF/dashboard), delivery (email channel), health
  (public status + authenticated roll-up), follow-ups (CLI/MCP/footer and
  managed-web). Disjoint paths; no schema/migration slots claimed.

## Tables and slots

**None.** No new table or migration; slots **0236–0238 stay unused**. The
delivery ledger is the existing `notification_deliveries` table and the channel
list the existing `notification_channels` table; no schema change was needed.

## Feature 1 — image update detection with remove / prune preview

### What the engine / registry really proved

- **Comparison** (`DeploymentImageAutoUpdate.compare`): read-only; resolves the
  configured image tag with the same `RegistryImageDigest` and stored registry
  credentials the auto-updater uses, then compares it with the digest recorded on
  the newest successful non-preview deployment. It queues no deployment and
  writes no service metadata.
    - equal digests → `current`
    - different digests → `update_available`
    - **unknown, with a reason, never a guessed digest**: repository source, no
      successful deployment, no recorded digest on the deployment in force, or a
      registry resolution failure (401/404/timeout…).
    - `source`: `registry` (manifest resolved now), `pinned_reference` (the image
      is pinned by `@sha256:`), or `none` (nothing was resolved).
    - service-not-found stays a typed 404, not an `unknown` verdict.
- **Remove unused images** (service runtime page, labelled **THIS NODE**):
  candidates are the engine-listed images with no tag; the preview sums the
  engine's own `sizeBytes`. **If any candidate has `sizeBytes === null` the
  preview is refused and no remove button is shown.** Removal runs only after
  the confirmation and the panel then prints the engine-returned `deleted` and
  `reclaimedBytes`; no freed-byte number is printed before that answer.
- **Prune builder cache**: preview is a real Docker cleanup dry run against the
  node's stored policy. It reports planned counts (`builderCache`, `images`, …)
  and states that **the engine reports reclaimed bytes only after the prune** —
  no byte promise is made. Apply requires the accepted preview plus confirmation
  and prints the engine's `reclaimedBytes`, per-scope `removed` counts,
  `diskBefore`/`diskAfter`; a non-null run `error` is rendered as a partial
  result, never as success. A disabled/dry-run policy is named from its stored
  fields.

### Files

- `apps/api/tier/runtime/src/modules/deployment/services/deployment-image-auto-update/deployment-image-auto-update.service.ts` (+ spec) — `compare()`, 15 specs including no-trigger/no-write assertions.
- `apps/api/tier/runtime/src/modules/deployment/services/registry-image-digest/registry-image-digest.service.ts` — import-path repair only (the file had been moved without its relative imports).
- `apps/api/tier/runtime/src/modules/deployment/controllers/deployment.controller.ts` — `compareImageUpdate` handler; implements the **router child** so the `/deployments` prefix is present.
- `packages/contracts/runtime/modules/deployment/image-auto-update.ts` — comparison schema/contract + standalone `deploymentImageUpdateRouter`.
- `packages/contracts/bff/modules/service-runtime.ts` — `serviceRuntime.imageUpdate` read.
- `apps/api/tier/bff/src/modules/service-runtime/**` — forwarding service/controller + specs.
- `apps/dashboard/src/app/(app)/services/[serviceId]/runtime/_components/runtime-view.tsx` — image comparison + node maintenance panels.
- `apps/dashboard/src/app/(app)/services/[serviceId]/runtime/_components/image-update-model.{ts,spec.ts}` — verdict/source wording and the unused-image preview/refusal.
- `apps/dashboard/src/domains/service-config/endpoints.ts`, `hooks/runtime-hooks.ts` — endpoint + hook (already swept into `30ee3a87a`).

### Integration snippets (primary-owned)

1. Runtime aggregate router — `packages/contracts/runtime/modules/deployment/index.ts`:

```ts
import {
    deploymentCheckImageAutoUpdateContract,
    deploymentCompareImageUpdateContract,
} from './image-auto-update'

// inside deploymentContract's router, after checkImageAutoUpdate:
checkImageAutoUpdate: deploymentCheckImageAutoUpdateContract,
compareImageUpdate: deploymentCompareImageUpdateContract,
```

2. Pre-existing mid-refactor flat imports (not E10's own change, but the runtime
   app cannot boot until they are repaired). `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`:

```ts
} from './ports/deployment.ports'
import { DeploymentImageAutoUpdate } from './services/deployment-image-auto-update/deployment-image-auto-update.service'
import { RegistryImageDigest } from './services/registry-image-digest/registry-image-digest.service'
```

The same flat-path breakage remains in `deployment.controller.ts`
(`../queue/deployment-queue-lifecycle.service`, `../services/deployment-probe.service`, …)
and is visible as the runtime whole-app type-check failure; it predates E10.

## Feature 2 — delivery console for the real channels

### What now works

- The `email` kind is part of `integrationChannelKindSchema`; the BFF no longer
  filters it or throws on create/update. Email channels list, create, update,
  test and appear in the delivery ledger (the identity adapter already existed).
- Configuration is recipients only (no URL, no sender); the sheet pre-fills
  `config.recipients` and sends top-level `recipients` on create/update.
- **Missing-setting reason:** when the platform has no SMTP transport, an email
  channel is marked `configured: false` with the visible sentence
  `Not configured: this platform has no SMTP transport (Settings → Email).`
  Other kinds are unchanged.
- Test-send still forwards the adapter's real `delivered`/`statusCode`/`error`;
  a missing SMTP transport returns `smtp_not_configured: SMTP_HOST is not set`,
  never a fake success. The delivery log already shows `row.error` in its
  Detail column.
- The Setup column now renders `notConfiguredReason` as text, not only a
  `title` tooltip.

### Files

- `packages/contracts/bff/modules/integrations.ts` — `'email'` kind.
- `apps/api/tier/bff/src/modules/integrations/{integrations.module.ts,integrations.ports.ts,services/notifications.service.ts}` (+ spec) — SMTP-aware readiness, no email filter.
- `apps/dashboard/src/domains/integrations/model.ts` (+ spec) — `Email` label.
- `apps/dashboard/src/domains/integrations/components/channel-sheet.tsx` — email option + recipients.
- `apps/dashboard/src/app/(app)/settings/integrations/notifications/page.tsx` — email in the URL schema.
- `apps/dashboard/src/domains/notifications/components/event-matrix.tsx` — visible missing-setting reason.

### Integration snippet (primary-owned, outside the dashboard notification folder)

`apps/dashboard/src/app/(app)/settings/notifications/page.tsx` enumerates the
kinds by hand. The primary's `8b85f5054` added the `email` count record, so the
whole dashboard now type-checks; the page still omits the kind from its
rendered list. Add:

```ts
const KINDS: readonly IntegrationChannelKind[] = [
    'slack',
    'discord',
    'webhook',
    'push',
    'email', // E10
    'ntfy',
    // …
]
```

and update the copy to “Shared Slack, Discord, webhook, email and push
channels.” Without the `KINDS` line an email channel is counted but never
rendered on the personal notifications screen.

## Feature 3 — public health surface limited to status and version

### Exact public fields

| Surface                                                              | Keys                                                                                                                        |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Health tier `health.check`                                           | `status: 'ok' \| 'degraded'`, `service?`, `version: string`, `commit: string \| null`, `timestamp: Date`                    |
| BFF platform status (`platformStatusContract`, `GET /health/status`) | `status: 'healthy' \| 'degraded' \| 'unreachable'`, `version`, `commit`, `checkedAt`                                        |
| Dashboard `GET /app/health`                                          | `ok: true`, `api: 'up' \| 'down' \| 'unknown'`, `status` (nullable), `version` (nullable), `commit` (nullable), `checkedAt` |

Commit is `DEPLOYER_BUILD_COMMIT ?? GIT_COMMIT`, trimmed, empty → `null`; never
fabricated. Version is `DEPLOYER_VERSION`.

### What stays authenticated

- Health tier `detailed`: `indicators`, `info/error/details`, `supervisors`,
  `uptime`, auth + `requirePlatformRole(operator+)` — unchanged.
- BFF `platform.health`: full roll-up (`state`, `convergedAt`, `services` with
  URLs/latency/reasons, `ingress`, `engine`, `mode`, `artifacts`, `generatedAt`)
  now requires a session. The dashboard platform-health page is already
  session-scoped and keeps the full view.
- Plain HTTP probe routes (`GET /health/platform`, `/health/status`,
  `/health/platform/ready`) return only the public status shape; `/ready` stays
  public and answers 503 when not healthy.

### Proof (specs)

- `apps/api/tier/health/src/modules/health/controllers/health.access.spec.ts`:
  anonymous `check` keys equal exactly `['commit','service','status','timestamp','version']`
  and the payload has no `indicators`, `detail`, `info`, `error`, `details`,
  `supervisors`; `detailed` still refuses anonymous/non-role and still carries
  `indicators`.
- `apps/api/tier/bff/src/modules/health/controllers/platform-health.controller.spec.ts`:
  anonymous public status keys are exactly `checkedAt,commit,status,version`;
  a fake roll-up containing `services/ingress/engine/mode/artifacts` cannot leak
  them; anonymous `platform.health` is refused with 401 and `getHealth` is not
  called; the plain probe routes go through the same projection.
- `apps/dashboard/src/app/health/route.spec.ts`: an upstream body containing
  roll-up fields is reduced to the six declared dashboard keys.

### Files

- `packages/contracts/health/modules/health/check.ts` — narrowed public output.
- `apps/api/tier/health/src/modules/health/controllers/health.controller.ts` (+ specs) — public projection + `readBuildCommit`.
- `apps/api/tier/health/src/modules/health/testing/health.fixtures.ts`.
- `packages/contracts/bff/modules/health.ts` (new) — `platformStatusSchema`, `platformStatusContract`, `bffHealthContract`.
- `apps/api/tier/bff/src/modules/health/controllers/platform-status.controller.ts` (new), `platform-health.controller.ts` (+ spec), `services/platform-health.service.ts`, `platform-health.module.ts`.
- `apps/dashboard/src/app/health/route.ts`, `route.info.ts`, `route.spec.ts` (new).
- `apps/api/tier/bff/src/orpc/http-surface.spec.ts` — `GET /health/status` listed as a plain route until the barrel wiring lands (inert afterwards).

### Integration snippets (primary-owned)

1. BFF barrel — `packages/contracts/bff/index.ts`:

```ts
import { bffHealthContract } from './modules/health'

// BffContractShape
health: typeof bffHealthContract

// bffContract router
health: bffHealthContract,

// exports
export * from './modules/health'
```

2. Dashboard health gate — `apps/dashboard/src/middlewares/gates/WithHealthCheck.ts`:

```ts
const response = await fetch(`${base}/health/status`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(2_000),
})
// …read `status` instead of `state`:
'status' in body &&
    typeof (body as { status: unknown }).status === 'string' &&
    (body as { status: string }).status !== ''
return { kind: 'ok', state: (body as { status: string }).status }
```

Update the comment's path/field names; `decideHealthGate`'s
`state === 'unreachable'` comparison is unchanged.

3. CLI — **APPLIED** in `apps/cli/src/commands/client/ops.commands.ts`.
   `platform.health` now needs a credential. Without one, the command GETs
   `${apiUrl}/health/status` with a 5 s abort, validates with
   `platformStatusSchema`, and maps `healthy`→0, `degraded`→4,
   `unreachable`→5. A network/non-2xx/invalid-body failure is
   `CliUnavailableError` (exit 5) naming the endpoint. `bff-client.ts` comments
   now list `health.status` as public and `platform.health` as
   credential-required. Spec: `apps/cli/src/__tests__/client-commands.spec.ts`.

4. MCP — **APPLIED** in `apps/mcp/src/tools/system.ts` and
   `apps/mcp/src/resources.ts`: the full roll-up when the token is accepted,
   `bff.getJson('/health/status')` otherwise. `server.spec.ts` covers the 401 →
   public-status fallback and still expects `/health/platform` first on success.

5. Dashboard platform-health footer — **APPLIED**: the page now says this is
   the authenticated roll-up and anonymous probes use `/health/status`.

6. **Managed-web split — APPLIED.**

`packages/contracts/fleet/modules/platform/platform.contract.ts` now has
`managedWebPublicStateOutputSchema` = `{enabled, external, supervisorState, healthy}`,
`managedWebAccessOutputSchema` = `{webHostname, customOrigin, tunnel, detail}`,
and `getManagedWebAccessContract` (read, `/platform/managed-web/access`).
`getManagedWebStateContract` outputs the public schema; the mutations keep the
full `managedWebStateOutputSchema`. `platformContract` registers
`getManagedWebAccess`.

The public route answers **exactly** `enabled`, `external`, `healthy`,
`supervisorState` (sorted). `webHostname`, `customOrigin`, `tunnel` and `detail`
are unreachable anonymously; the admin route requires
`requireAuth + accessRequired(Settings.can('manage')) + requirePlatformRole(['superAdmin','admin'])`.

The BFF `settings.nodeGet` now reads the public state, then the admin access
read only when the public read succeeded, and merges `{...publicState, ...access}`
only when both succeed. A refused access read leaves `managedWeb: null` and
lands in `denied`; no reach point is invented for a non-admin.

Proof: `apps/api/tier/fleet/src/modules/platform/controllers/platform-managed-web.controller.spec.ts`
asserts the anonymous key set exactly and the 401/403/admin cases;
`apps/api/tier/fleet/src/e2e/authenticated-workflows/authenticated-routes.e2e-spec.ts`
asserts the same key set over HTTP and the admin-only access route;
`apps/api/tier/bff/src/modules/settings/services/node.service.spec.ts` proves the
admin merge and the non-admin `managedWeb: null` + `denied` case.

## Degraded paths accepted

- **Image comparison** is `unknown` when there is no successful deployment, no
  recorded digest, no prebuilt image, or the registry cannot answer. The UI
  shows the runtime's reason; it never guesses “current” or “newer”.
- **Builder-cache bytes** cannot be previewed: the Docker API reports
  `SpaceReclaimed` only after a prune. The panel refuses to promise a number and
  shows the engine's answer after the confirmed run.
- **Unused-image preview** uses engine-listed sizes; a null size refuses the
  whole preview rather than summing a guessed zero.
- **Runtime whole-app type-check** is red from the pre-existing mid-refactor flat
  imports in `deployment.module.ts`/`deployment.controller.ts` and the
  `deployment.service.ts` cascade (197 errors). The E10 compare code itself has
  no error after an explicit `Effect.gen` cast; its 15 specs pass.
- **Dashboard whole-app type-check** was red on one unowned file,
  `apps/dashboard/src/app/(app)/settings/notifications/page.tsx`; the primary's
  `8b85f5054` added the `email` count record and the dashboard is green. The
  page's `KINDS` list still needs the `email` line so the channel is rendered
  there too (snippet above).
- **Design-token guard** is red on four findings in the E03 environment
  clone/diff panels (`text-red-600`, `text-amber-700`); no E10 file adds a
  finding.

## Commands actually run (manager + workers)

| Command                                                                                                                                                                    | Result                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `bun --bun vitest run src/modules/integrations/services/notifications.service.spec.ts src/modules/integrations/integrations.module.spec.ts` (BFF)                          | 2 files, **11 passed**                                                                  |
| `bun --bun vitest run src/domains/integrations/model.spec.ts` (dashboard)                                                                                                  | 1 file, **16 passed**                                                                   |
| `bun --bun vitest run src/modules/health/controllers/health.controller.spec.ts src/modules/health/controllers/health.access.spec.ts` (health)                              | 2 files, **17 passed**                                                                  |
| `bun --bun vitest run src/modules/health/controllers/health.contract.spec.ts src/modules/health/services/health.service.spec.ts` (health)                                  | 2 files, **6 passed**                                                                   |
| `bun --bun vitest run src/modules/health/controllers/platform-health.controller.spec.ts src/modules/health/services/platform-health.service.spec.ts` (BFF)                 | 2 files, **10 passed**                                                                  |
| `bun --bun vitest run src/app/health/route.spec.ts` (dashboard)                                                                                                            | 1 file, **3 passed**                                                                    |
| `bun --bun vitest run src/modules/deployment/services/deployment-image-auto-update/deployment-image-auto-update.service.spec.ts` (runtime)                                 | 1 file, **15 passed**                                                                   |
| `bun --bun vitest run src/modules/service-runtime/services/service-runtime.service.spec.ts src/modules/service-runtime/service-runtime.contract.spec.ts` (BFF)             | 2 files, **43 passed**                                                                  |
| `bun --bun vitest run 'src/app/(app)/services/[serviceId]/runtime/_components/image-update-model.spec.ts'` (dashboard)                                                     | 1 file, **7 passed**                                                                    |
| `bun check --no-script` (BFF)                                                                                                                                              | **no type errors in 1,065 files**                                                       |
| `bun check --no-script` (health tier)                                                                                                                                      | **no type errors in 181 files**                                                         |
| `bun check --no-script` (contracts/health)                                                                                                                                 | **no type errors in 5 files**                                                           |
| `bun check --no-script` (contracts/bff)                                                                                                                                    | **no type errors in 97 files**                                                          |
| `bun check --no-script <owned dashboard files>`                                                                                                                            | **no type errors in 292 files**                                                         |
| `bun check --no-script` (dashboard, whole app)                                                                                                                             | **no type errors in 1,916 files** (after the primary's `8b85f5054` count record)        |
| `bun check --no-script <runtime compare/controller>`                                                                                                                       | 197 pre-existing cascading errors from the mid-refactor; **0 in the new compare lines** |
| `bun --bun scripts/check-access-requirements.ts`                                                                                                                           | **OK** (every served procedure declares exactly one access middleware)                  |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                                                             | **PASS**                                                                                |
| `bun --bun scripts/check-package-subpath-imports.ts`                                                                                                                       | **ok — 8,086 imports**                                                                  |
| `bun --bun scripts/check-a11y-audit.ts`                                                                                                                                    | **PASS**                                                                                |
| `bun --bun scripts/check-abort-signal.ts`                                                                                                                                  | **OK**                                                                                  |
| `bun --bun scripts/check-contract-errors.ts`                                                                                                                               | **OK — 1,749 procedures**                                                               |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                                                      | **OK — 1,721 procedures, 1 deferred**                                                   |
| `bun --bun vitest run src/modules/platform/services/platform-managed-web.service.spec.ts src/modules/platform/controllers/platform-managed-web.controller.spec.ts` (fleet) | 2 files, **14 passed** (anonymous key set, 401/403/admin)                               |
| `bun --bun vitest run src/modules/settings/services/node.service.spec.ts` (BFF)                                                                                            | 1 file, **9 passed** (admin merge, non-admin denied)                                    |
| `bun --bun vitest run src/__tests__/client-commands.spec.ts` (CLI)                                                                                                         | 1 file, **9 passed** (public status, exit 4/5, unavailable)                             |
| `bun --bun vitest run src/server.spec.ts` (MCP)                                                                                                                            | 1 file, **20 passed** (401 → public fallback)                                           |
| `bun check --no-script` (contracts/fleet)                                                                                                                                  | **no type errors in 50 files**                                                          |
| `bun check --no-script` (CLI)                                                                                                                                              | **no type errors in 191 files**                                                         |
| `bun check --no-script` (MCP)                                                                                                                                              | **no type errors in 32 files**                                                          |
| `bun check --no-script` (fleet owned platform/e2e paths)                                                                                                                   | **0 errors in owned files**; 10 foreign errors in cluster/reachability files            |
| `bun --bun scripts/check-design-tokens.ts`                                                                                                                                 | **FAIL — 4 findings, all in E03 environment clone/diff files**                          |
| `bun fmt` on all E10 files                                                                                                                                                 | **0 changed, 15 unchanged** (follow-up set)                                             |

## Commit plan (primary)

1. `feat(runtime): compare a service image with the registry and preview node cleanup`
   — runtime image-auto-update service/spec, registry import repair,
   deployment controller, runtime `image-auto-update.ts` contract,
   `service-runtime.ts` + BFF service-runtime files, dashboard runtime page +
   `image-update-model.*`.
2. `feat(integrations): deliver email channels with an honest SMTP readiness`
   — integrations contract/module/ports/service/spec, dashboard integrations
   model/sheet/spec, notifications page schema, event-matrix reason.
3. `feat(health): publish only status and build identity, keep indicators operator-only`
   — health contract/controller/specs/fixtures, BFF `modules/health.ts` +
   controller/service/module/specs, dashboard `app/health/**`,
   `http-surface.spec.ts`.
4. `feat(platform): publish only the managed-web status, keep reach points admin-only`
   — fleet platform contract/index/controller/service + controller spec/e2e,
   BFF settings node service/spec.
5. `feat(clients): read the public status when no credential is available`
   — CLI health fallback + spec/comment, MCP tool/resource fallback + spec,
   platform-health page footer.
6. `docs(feature-wave): record E10 integration, snippets and degraded paths`
   — this file.
7. Remaining primary wiring (same merge, not a bundle commit): runtime
   deployment router entry, and the unowned notifications page `KINDS` email
   line.

Do **not** commit the gitignored `dist/types` rebuilds; rebuild them in the
primary's type pass.
