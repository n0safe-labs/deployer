# C06 integration — git provider connections, PR previews, PR status checks

Bundle C06 (migrations **0164–0166**). This file lists the exact edits the primary
must apply to shared files the workers may not touch: schema barrels, ownership,
contract barrels, app modules, nav and the one runtime follow-up. Nothing here is
applied by the workers.

Status: **implemented in-tree** in the bundle's owned paths. The BFF contract and
module, the dashboard screens/models/hooks and this document exist; the fleet
`git-providers` module and its contract are Workers 1/2's paths, and the snippets
below are the wiring the primary applies.

---

## 1. Tables, owner and migration slots

| Slot | Directory                                      | Tables                     | Owner   |
| ---- | ---------------------------------------------- | -------------------------- | ------- |
| 0164 | `20261213110000_0164_git_provider_connections` | `git_provider_connections` | `fleet` |
| 0165 | `20261213111000_0165_pull_request_previews`    | `pull_request_previews`    | `fleet` |
| 0166 | `20261213112000_0166_preview_status_checks`    | `preview_status_checks`    | `fleet` |

- `git_provider_connections` is the credential-bearing record (one per provider
  account). Every credential column is `encryptedText`; no contract returns one.
- `pull_request_previews` is the durable state machine for one PR per service
  (`queued → provisioning → ready | failed → destroying → destroyed`, plus
  `skipped`). `connection_id` is a real FK; `deployment_id` points at the
  deployment that backs the preview.
- `preview_status_checks` is one row per `(preview, commit)`: the state the
  platform published, the provider-side check id (GitHub) and the typed refusal,
  if any. `refusal_reason` never contains a secret.

`preview_environments` **stays the shared legacy row** used by the existing
preview engine. The new table mirrors it through `legacy_preview_id` (no FK, on
purpose: the legacy table is drained by its own owner), so the existing
`/releases/previews` screen and the preview policy engine keep working while the
new lifecycle writes `pull_request_previews`.

All three writes belong to `fleet`. The BFF reads them through the fleet contract
and writes nothing itself; the dashboard only calls the BFF.

---

## 2. Exact shared-file snippets

### 2.1 Schema platform barrel — `packages/nest/schema/src/global/platform/index.ts`

Add three exports (the package's `./*` export already covers the deep paths, so
no `package.json` change is needed):

```ts
export * from './git-provider-connection'
export * from './preview-environment'
export * from './preview-status-check'
```

### 2.2 Table ownership — `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **fleet** block that lists the provider rows (after
`bitbucket_webhook_events`), with one line of reason each:

```ts
// C06: the connection is the credential-bearing record; the preview and its
// status check are the lifecycle state fleet writes and the BFF only reads.
git_provider_connections: 'fleet',
pull_request_previews: 'fleet',
preview_status_checks: 'fleet',
```

### 2.3 Fleet contract barrel — `packages/contracts/fleet/index.ts`

The new module already exports `gitProviderPreviewsContract` (renamed from the
colliding `previewsContract`); export it and mount the router:

```ts
export * from './modules/git-providers'

import { gitProvidersContract } from './modules/git-providers'

export const fleetServiceContract = oc.router({
    // …existing keys…
    gitProviders: gitProvidersContract,
})
```

`previews: previewsContract` stays mounted: it is the legacy
`/previews/project/:projectId`, `/previews/:id/extend` and `/previews/:id/destroy`
surface. Do **not** replace that key with `gitProvidersContract`; the two routers
serve different procedures and the old screen still calls the old one.

### 2.4 BFF contract barrel — `packages/contracts/bff/index.ts`

```ts
import { previewsBffContract } from './modules/previews'

type BffContractShape = {
    // …existing members…
    previews: typeof previewsBffContract
}

export const bffContract: BffContractShape = oc.router({
    // …existing members…
    previews: previewsBffContract,
})

export * from './modules/previews'
```

The BFF module and the dashboard hooks import the contract deeply
(`@deployer/bff-contracts/modules/previews`) until this snippet lands, so the app
compiles first; `orpc.previews.*` in the dashboard needs the router entry above.

### 2.5 Fleet app module — `apps/api/tier/fleet/src/app.module.ts`

```ts
import { GitProvidersModule } from './modules/git-providers/git-providers.module'
import { PreviewsModule } from './modules/git-providers/previews/previews.module'

export class FleetServiceModule extends createModuleContext({
    imports: [
        // …existing imports…
        GitProvidersModule,
        PreviewsModule,
    ],
}) {}
```

Place both beside `ProvidersModule`/`StatusChecksModule`. `GitProvidersModule`
provides the connection store, the provider client registry and the signature
service; `PreviewsModule` provides the preview lifecycle, the preview controller
and the public webhook controller.

### 2.6 BFF app module — `apps/api/tier/bff/src/bff.module.ts`

```ts
import { PreviewsModule } from './modules/previews/previews.module'

export class BffModule extends createModuleContext({
    imports: [
        // …existing imports…
        PreviewsModule,
    ],
    // …
}) {}
```

Place it beside `IntegrationsModule`/`RegistriesModule`. It needs no database:
the module binds `PreviewsClientsPort` to the existing `ServiceClientRegistry`
and declares the two services as `useClass`.

### 2.7 Only-if-needed exports — nothing is missing

The final `apps/api/tier/fleet/src/modules/git-providers/previews/previews.module.ts`
imports `ProvidersModule` and `GitProvidersModule`, and **no export change is
required**:

- `PreviewProvisioningService` is already in `ProvidersModule.exports`.
- `DeploymentTriggerGateway` is not exported there, but `PreviewsModule` provides
  it itself (`{ provide: DeploymentTriggerGateway, useClass: DeploymentTriggerGateway.live }`),
  which is the correct scope: the preview lifecycle is the only consumer.
- `GitProvidersModule` already exports `GitProviderConnectionsStore`,
  `GitProviderClientRegistry` and `GitProviderSignatureService`, which is all the
  preview module imports from it.

Do **not** add `DeploymentTriggerGateway` to `ProvidersModule.exports`: it would
create a second provider in the same graph for no caller.

### 2.8 Dashboard nav — `apps/dashboard/src/lib/nav.ts`

One entry under `deep.group.deployments`, before the existing
`/releases/previews` item. `Rocket` is already imported.

```ts
{
    groupKey: 'deep.group.deployments',
    href: '/previews',
    labelKey: 'deep.previews',
    icon: Rocket,
    keywords: [
        'pull request',
        'pr',
        'preview',
        'environment',
        'status check',
        'github',
        'gitlab',
        'bitbucket',
        'gitea',
    ],
},
```

Keep the existing `/releases/previews` entry: the legacy preview screen remains
reachable, and the new page is the provider-aware list.

### 2.9 Required follow-up (runtime owner, not C06) — typed connection failure

`apps/api/tier/runtime/src/modules/deployment/builders/deployment-artifact-builder.service.ts`
resolves a credential and then clones. When the service's
`providerConfig.providerConnectionId` names a `git_provider_connections` row
whose status is `not_configured` or `unauthorized`, the build must fail typed
instead of falling back to an anonymous clone (which turns a credential problem
into a repository 404). C06 does not edit this file; the runtime deployment
owner applies the shape below.

```ts
import { eq } from 'drizzle-orm'

import { gitProviderConnections } from '@deployer/nest-schema/global/platform/git-provider-connection'

import { RuntimeDb } from '../../../core/database/runtime-db'

/**
 * A connection the service names must be usable before a clone is attempted.
 * Reading the status is enough; the credential itself never enters the build.
 */
private connectionRefusal(providerConnectionId: string) {
    return Effect.gen(function* () {
        const db = yield* RuntimeDb
        const row = yield* db.use(async (database) => {
            const [found] = await database
                .select({
                    status: gitProviderConnections.status,
                    statusDetail: gitProviderConnections.statusDetail,
                })
                .from(gitProviderConnections)
                .where(eq(gitProviderConnections.id, providerConnectionId))
                .limit(1)
            return found ?? null
        })
        if (
            row !== null &&
            (row.status === 'not_configured' || row.status === 'unauthorized')
        ) {
            return yield* new RuntimeInvalid({
                reason: `${row.status}: ${
                    row.statusDetail ??
                    'the git provider connection cannot authenticate'
                } (connection ${providerConnectionId})`,
            })
        }
    })
}
```

Call it after `credential` is resolved and before `cloneRepository`:

```ts
const connectionId = input.providerConfig?.providerConnectionId
if (typeof connectionId === 'string' && connectionId !== '') {
    yield * this.connectionRefusal(connectionId)
}
```

The builder input currently carries `serviceId` and `sourceCheckout`, not the
service's `providerConfig`; the owner threads the id (or the resolved status)
into the build input as part of this follow-up. Threading it is the only way the
refusal can name the connection rather than a generic clone failure.

---

## 3. Status-check provider mapping and refusal vocabulary

The platform publishes one check per preview and commit under the context
`deployer/preview`. GitHub has a server-assigned check-run id and is updated in
place; the other three are addressed by `(commit, context/name)` and are re-posted
with the same context when the state changes.

| Platform state | GitHub Check Runs                                     | GitLab Commit Statuses | Bitbucket Build Status | Gitea Commit Statuses                   |
| -------------- | ----------------------------------------------------- | ---------------------- | ---------------------- | --------------------------------------- |
| `queued`       | `status: queued`                                      | `state: pending`       | `state: INPROGRESS`    | `state: pending`                        |
| `in_progress`  | `status: in_progress`                                 | `state: running`       | `state: INPROGRESS`    | `state: pending` (Gitea has no running) |
| `success`      | `conclusion: success`                                 | `state: success`       | `state: SUCCESSFUL`    | `state: success`                        |
| `failure`      | `conclusion: failure`                                 | `state: failed`        | `state: FAILED`        | `state: failure`                        |
| `error`        | `conclusion: failure` + the error in the check output | `state: failed`        | `state: FAILED`        | `state: error`                          |

| Provider  | Create                                                                   | Update                                                  | Credential need                                                                               |
| --------- | ------------------------------------------------------------------------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| GitHub    | `POST /repos/{owner}/{repo}/check-runs`                                  | `PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}` | App `checks: write` (or PAT with repo status scope). The id is stored as `external_check_id`. |
| GitLab    | `POST /projects/{id}/statuses/{sha}`                                     | re-post the same `name`                                 | token with `api`/`write_repository` status scope                                              |
| Bitbucket | `POST /repositories/{workspace}/{repo_slug}/commit/{sha}/statuses/build` | `PUT …/statuses/build/{key}`                            | app password/token with repository write                                                      |
| Gitea     | `POST /repos/{owner}/{repo}/statuses/{sha}`                              | re-post the same `context`                              | token with repository write                                                                   |

The refusal vocabulary is persisted (`preview_status_checks.refusal_reason`) and
rendered by the dashboard with these words:

| Reason                   | Screen wording                    | Meaning                                                            |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------ |
| `provider_not_connected` | “Provider not connected”          | no usable connection row for the repository                        |
| `provider_unauthorized`  | “Provider refused the credential” | the provider answered 401/403 or the token lacks status scope      |
| `provider_unsupported`   | “Provider cannot post this check” | the provider/credential kind has no status API for this repository |

An unrecognised reason is shown verbatim: it is a server sentence, and replacing
it with “refused” would hide what to fix. A refusal never changes the preview's
own lifecycle state; the preview can be `ready` with a failed check row.

---

## 4. Degraded paths

These are the honest limits of the bundle. Each is surfaced in code or copy,
never as a success.

- **No provider credentials.** A connection with no usable credential is
  `not_configured` (or `unauthorized` after a probe), and the manual path stays
  available: paste a token or a deploy key in the connection form. The runtime
  follow-up above turns that state into a typed build failure instead of an
  anonymous clone.
- **Fork pull requests are skipped.** A fork's code never receives preview
  secrets. The delivery is recorded and the preview row is `skipped` with a
  reason; the check (when one exists) says the preview was skipped, not that the
  code passed.
- **A refused status scope does not block the preview.** When the provider
  refuses `checks: write`/`statuses: write`, the preview still deploys and the
  check row persists `provider_unauthorized`; the screen says “Provider refused
  the credential” beside a preview that is otherwise `ready`.
- **Webhook registration needs a repository and a public base URL.** Without a
  public address the platform can record the secret but cannot invent the URL the
  provider must call; the registration answer is `registered: false` with a
  reason, and the copy tells the operator to configure the webhook by hand.
- **Enterprise/self-hosted instances need their base URL.** GitHub is
  `https://api.github.com`, GitLab `https://gitlab.com`, Bitbucket
  `https://api.bitbucket.org/2.0`; Gitea has no public host and requires the
  instance URL. The form pre-fills the public default and requires the address
  for Gitea.
- **Dashboard compile dependency.** `orpc.previews.*` and the root type imports
  only exist after §2.4. Until then the BFF app compiles (it imports the deep
  contract) but the dashboard's new hooks/pages cannot type-check.
- **Public webhook ingress dependencies.** `POST /webhooks/git-providers/:provider`
  is public, but over the public BFF proxy a Bitbucket delivery is missing its
  signature headers and a Gitea/Forgejo delivery may have no retained raw body
  (see §6). Inside the platform overlay the fleet route works directly; over the
  public API those two providers stay refused until the proxy and raw-body fixes
  land.
- **Legacy webhook endpoints still create legacy previews.** `/webhooks/github`,
  `/webhooks/gitlab`, `/webhooks/gitea` and `/webhooks/bitbucket` remain mounted
  and still create `preview_environments` rows through the legacy lifecycle. The
  new ingress is `POST /webhooks/git-providers/:provider`. A provider subscribed
  to **both** URLs produces one legacy preview plus one C06
  `pull_request_previews` preview for the same PR — and two deployments. Point
  each provider webhook at the unified URL and remove/disable the legacy hook for
  repositories that use C06 connections. The legacy endpoints stay mounted for
  existing installs until the primary retires them; C06 does not unmount them.
- **The GitHub App manifest still declares `/webhooks/github`.** The manifest
  flow in §6.3 sets `hook_attributes.url` to the legacy path, so an app created
  through it delivers to the legacy handler, not to
  `/webhooks/git-providers/github`. Re-point the app's webhook URL in GitHub's
  app settings after creation (or keep the legacy path as the only subscription)
  before expecting C06 previews. Until the manifest is updated, the unified
  route is a manual configuration.
- **GitHub App permissions.** A check-run needs `checks: write`, and commit
  statuses need `statuses: write`. An app created from the old manifest keeps its
  read-only permissions after install; the check then persists
  `provider_unsupported`/`provider_unauthorized` and the preview keeps running.
  Operators either re-approve the app with the permissions in §6.3 or use a PAT
  with repository status scope.

---

## 5. Validation and the commands after wiring

Sequential gates run fleet → BFF → dashboard (this workspace, branch
`rewrite-v3`). Results below are exact; the BFF-wide and dashboard-wide
type-checks do **not** pass — their failures are out-of-scope only, with zero
errors in C06-owned paths.

| Gate            | Command                                                                     | Result                                                                                                                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fleet contracts | `cd packages/contracts/fleet && bun run build:types`                        | pass — `ok @deployer/fleet-contracts types 1 entries -> dist/types`; re-run after the `commitSha` schema change → pass, same output                                                                                                                                                                                        |
| fleet           | `cd apps/api/tier/fleet && bun check --no-script`                           | baseline **fail** — 23 errors in 8 files (all git-providers preview paths); after fixes **pass** — `✓ No type errors in 632 files` (re-run after `bun fmt` and again after the `commitSha` change → pass, 632 files)                                                                                                       |
| fleet           | `cd apps/api/tier/fleet && bun x vitest run src/modules/git-providers`      | pass — 8 test files, 77 tests (pre/post-fmt and post-`commitSha`)                                                                                                                                                                                                                                                          |
| BFF             | `cd apps/api/tier/bff && bun x vitest run src/modules/previews`             | pass — 2 test files, 15 tests                                                                                                                                                                                                                                                                                              |
| BFF contracts   | `cd packages/contracts/bff && bun run build:types && bun check --no-script` | pass — `ok … types 6 entries`, `✓ No type errors in 92 files` (run early after the stale-types contingency, then the BFF check re-run)                                                                                                                                                                                     |
| BFF             | `cd apps/api/tier/bff && bun check --no-script`                             | **FAIL** — 3 errors in 906–907 checked files, all pre-existing out-of-scope in `src/modules/schedules/**`, zero previews/`commitSha` errors: `schedules.controller.ts:130` TS2345, `schedules.service.ts:194` TS2353, `schedules.service.ts:220` TS2353. Identical before/after the BFF contracts rebuild — not C06-caused |
| dashboard       | `cd apps/dashboard && bun x vitest run src/domains/previews`                | pass — 3 files, 33 tests (earlier scoped model specs: 2 files, 17 tests pass)                                                                                                                                                                                                                                              |
| dashboard       | `cd apps/dashboard && bun check --no-script`                                | **FAIL** dashboard-wide — first run 41 errors in 10 files including 1 owned error, `previews/[previewId]/page.tsx:106` TS2339 (fixed via retry capture at `:52-54`, used at `:94` and `:106`, no cast); re-run → 43 errors in 12 files, 0 in owned previews/domains/git-integration paths                                  |

The `commitSha` check↔commit linkage landed fleet-side:
`previewStatusCheckViewSchema` gains `commitSha: z.string()` at
`packages/contracts/fleet/modules/git-providers/schema.ts:124`; the summary
type/mapping at `pull-request-previews.repository.ts:35,168`; the controller
DTO at `previews.controller.ts:66`. BFF pass-through verified (fixture
`previews.service.spec.ts:139`, assertion `:156`; contract re-export
`packages/contracts/bff/modules/previews.ts:13,50,123,314`). The dashboard
Commit row landed at
`apps/dashboard/src/app/(app)/previews/[previewId]/page.tsx:311-318`
(`check.commitSha` at `:316`) — that degraded path is **resolved**.
Nav/orpc re-verified: `apps/dashboard/src/lib/nav.ts:368` (`/previews`),
`apps/dashboard/src/lib/orpc/app-contract.ts:1,9`,
`packages/contracts/bff/index.ts:41,128,190,213`.

Out-of-scope blockers behind the two wide-check failures (owners noted as
remaining snippets, not C06): the BFF `schedules` errors above, and the
dashboard-wide 43 errors in unrelated concurrent/pre-existing files (inbox
postmortem-document, settings/integrations/chatops, settings/status-page,
status subscribe/token, domains/chatops, domains/schedules,
domains/status-page, domains/storage).

After wiring, run:

```bash
cd packages/contracts/fleet && bun run build:types
cd packages/contracts/bff && bun run build:types && bun check --no-script
cd apps/api/tier/fleet && bun check --no-script
cd apps/api/tier/bff && bun check --no-script
cd apps/dashboard && bun check --no-script
```

Targeted tests after wiring:

```bash
cd apps/api/tier/fleet && bun x vitest run src/modules/git-providers
cd apps/api/tier/bff && bun x vitest run src/modules/previews
cd apps/dashboard && bun x vitest run src/domains/previews
```

Do not run turbo or the whole repo for this bundle; the fleet gate is the
primary's.

---

## 6. Out-of-scope wiring C06 depends on

The C06 audit found five blockers outside every worker-owned path. Each is listed
with the exact file and the minimal change; none is applied by this bundle.

### 6.1 The BFF public webhook proxy drops Bitbucket headers

`apps/api/tier/bff/src/clients/webhook-proxy.edge.ts` forwards a fixed header
allowlist. It has `x-github-*`, `x-gitlab-*`, `x-gitea-*`, `x-forgejo-*`,
`idempotency-key` and `user-agent`, but **not** the Bitbucket delivery headers.
Over the public API a Bitbucket delivery therefore cannot reach
`POST /webhooks/git-providers/bitbucket` with a verifiable signature. Add the
four names to the allowlist (the raw body forwarding is already correct):

```ts
'x-event-key',
'x-hub-signature',
'x-hook-uuid',
'x-request-uuid',
```

The fleet route remains directly reachable inside the platform overlay; this is a
public-proxy gap, not a route gap. The same proxy already forwards `/webhooks/*`
unchanged, so no new mount is needed.

### 6.2 Raw-body retention misses Gitea/Forgejo signatures

`apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts` retains
`rawBody` only for `x-hub-signature-256`, `x-hub-signature` and
`stripe-signature`. A Gitea instance that signs with `x-gitea-signature` (and
Forgejo with `x-forgejo-signature`) but does not also send
`x-hub-signature-256` leaves the new endpoint with no bytes to verify. Extend the
condition:

```ts
req.headers['x-hub-signature-256'] !== undefined ||
    req.headers['x-hub-signature'] !== undefined ||
    req.headers['x-gitea-signature'] !== undefined ||
    req.headers['x-forgejo-signature'] !== undefined ||
    req.headers['stripe-signature'] !== undefined
```

### 6.3 GitHub App manifest permissions are read-only for statuses/checks

`apps/api/tier/fleet/src/modules/providers/code/github/controllers/github-account.controller.ts`
(the `default_permissions` block around lines 391–417) declares `statuses: read`,
`checks: read`, `pull_requests: read`, `issues: read`. C06 posts check-runs and
commit statuses, so a newly created app needs write permissions:

```ts
default_permissions: {
    contents: 'read',
    metadata: 'read',
    pull_requests: 'write',
    checks: 'write',
    statuses: 'write',
    // `issues: 'write'` is only needed while the preview posts a PR comment;
    // drop to `read` when the comment is removed.
    issues: 'write',
    repository_hooks: 'write',
},
```

An app created from the old manifest persists its old permissions after install;
its status writes are then refused and stored as `provider_unauthorized` /
`provider_unsupported`. Operators must re-approve the app with the new
permissions or use a PAT with repository status scope. This is a required
follow-up, not a C06 edit.

### 6.4 Fleet contract-surface and authz declaration specs

After §2.3 and §2.5, two explicit specs fail until they list the new namespace.

`apps/api/tier/fleet/src/contract-surface.spec.ts` — import the router and add it
to the composed contract:

```ts
// The package's `./*` export maps to files, so a directory module is imported
// through its `index` (the same path the fleet controllers use).
import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'

const contract = oc.router({
    // …existing members…
    gitProviders: gitProvidersContract,
})
```

`apps/api/tier/fleet/src/authz-declarations.spec.ts` — import the three
controllers and append one converted namespace (append at the end to keep the
existing count/public-surface order intact):

```ts
import { GitProviderConnectionsController } from './modules/git-providers/controllers/git-provider-connections.controller'
import { PreviewsController } from './modules/git-providers/previews/controllers/previews.controller'
import { GitProviderWebhooksController } from './modules/git-providers/previews/controllers/git-provider-webhooks.controller'

const converted = new Map<string, AccessAudit>([
    // …existing entries…
    [
        'gitProviders',
        merge(
            auditController(
                new GitProviderConnectionsController(),
                'gitProviders'
            ),
            auditController(new PreviewsController(), 'gitProviders'),
            auditController(new GitProviderWebhooksController(), 'gitProviders')
        ),
    ],
])
```

Then update the three expectations that enumerate the surface:

```ts
// "covers every converted namespace with a real declaration"
expect(
    [...converted].flatMap(([name, audit]) =>
        audit.publicSurface.map((entry) => `${name}:${entry.path}`)
    )
).toEqual([
    'platform:platform.register',
    'platform:platform.heartbeat',
    'platform:platform.state',
    'providers:providers.receive',
    'providers:providers.receiveGitlab',
    'statusChecks:statusChecks.publicView',
    // appended: the webhook is called by the provider, not by a session
    'gitProviders:gitProviders.webhook',
])

// "keeps the converted surface whole"
expect(
    [...converted].map(([name, audit]) => [name, audit.declared.length])
).toEqual([
    // …existing rows…
    ['statusChecks', 4],
    // 9 connections + 3 previews + 1 webhook
    ['gitProviders', 13],
])
```

The declarations themselves are already in the controllers: the connection
procedures use `requireAuth` + `accessRequired(Registry.can('read'|'write'))` +
`requirePlatformRole`, the preview procedures use `requireAuth` +
`accessDelegated` (the BFF scopes the project), and the webhook uses
`accessPublic` with a non-empty reason. The snippet above matches those bodies;
do not declare anything the controllers do not.

### 6.5 Fleet contracts barrel symbol collision

`packages/contracts/fleet/modules/previews/index.ts` (legacy) exports
`previewsContract`, and the new `modules/git-providers/previews.ts` used to
export the same name. Worker 1 renamed it to `gitProviderPreviewsContract`; the
new module's index re-exports it. Therefore:

- `export * from './modules/git-providers'` is safe, and
- the new router is mounted as `gitProviders: gitProvidersContract`, **not** as
  `previews`, which is already taken by the legacy router.

If the rename is reverted, the fleet barrel fails with a duplicate export before
any runtime code runs.
