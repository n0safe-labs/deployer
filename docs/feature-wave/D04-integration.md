# D04 integration — development environments (dashboard lane)

What the primary must wire after the parallel backend lanes land. Every
snippet below is copied from a pattern inspected in this worktree; anything
whose final name belongs to a parallel worker is marked **TODO-verify**.

## What this lane shipped (no wiring needed)

- `apps/dashboard/src/domains/dev-sessions/types.ts` — the shared-spec shapes (`DevSession` public view with no token, `DevSessionCapability`, `StartDevSessionResult`, inputs).
- `apps/dashboard/src/domains/dev-sessions/format.ts` — pure helpers: state marks, age/expiry/heartbeat formatting against an injected `now`, capability attribution, the typed-refusal map (incl. `dev_sessions_unsupported` reason passthrough), and `buildDevSessionCommands` (takes no token; heartbeat uses literal `<token>`).
- `apps/dashboard/src/domains/dev-sessions/reveal.ts` — the one-time-token reveal as pure transitions (install on `start`, clear on dismiss/session-change; nothing here can persist).
- `apps/dashboard/src/domains/dev-sessions/endpoints.ts` — flat leaves `current/start/stop/heartbeat/setCapability` in the sibling TanStack-utils shape (`call`/`queryOptions`/`key`).
- `apps/dashboard/src/domains/dev-sessions/invalidations.ts` — every write invalidates `current` only; no polling anywhere.
- `apps/dashboard/src/domains/dev-sessions/hooks.ts` — `useCurrentDevSession`, `useStartDevSession`, `useStopDevSession`, `useHeartbeatDevSession`, `useSetDevSessionCapability`.
- Specs: `format.spec.ts`, `reveal.spec.ts` (pure helpers only; the services `_components` have no lightweight component-test harness — their only spec is the pure `manifest-plan.spec.ts` — so helpers + typecheck carry this lane).
- `apps/dashboard/src/app/(app)/services/[serviceId]/_components/dev-session-panel.tsx` — `DevSessionPanel({ serviceId })`, modelled on the deploy-hook panel in the same folder (ConfirmDialog consequences, skeleton/read-error states, one-time reveal banner).

## 1. Dashboard mount point (verbatim)

In `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx`, next to the
other `_components` imports:

```tsx
import { DevSessionPanel } from './_components/dev-session-panel'
```

JSX, after the dependencies block and before the "Latest deployment" panel
(same `id` + `scroll-mt-4` wrapper pattern the page uses for placement and
dependencies):

```tsx
<div id="dev-session" className="scroll-mt-4">
    <DevSessionPanel serviceId={serviceId} />
</div>
```

No shell/nav/layout change. Domain folders in this app have no barrel
`index.ts` (imports are direct, e.g. `@/domains/services/hooks`), so none is
needed; if the primary prefers one for `dev-sessions`, it is a new file in
the lane-owned folder, not a shared edit.

## 2. BFF contract swap for `endpoints.ts` (one block)

The BFF contract module landed in this worktree during the lane:
`devSessionsBffContract` in `packages/contracts/bff/modules/dev-sessions.ts`
(`start`/`stop`/`heartbeat`/`setCapability` take a body, `current` takes a
query; each is single-source, so the domain's flat inputs match the client
call shape) and the runtime schemas in
`packages/contracts/runtime/modules/dev-sessions/`. Domain types in
`types.ts` already re-export from `@deployer/bff-contracts/modules/dev-sessions`.
The BFF contract namespace is **`devSessions`** — `devSessionsBffContract`
registered as `devSessions:` in the `bffContract` barrel (§3). Until that
registration lands, `endpoints.ts` reaches the client through one cast typed
from that contract. Once registered, replace the `DevSessionsRouterClient`
cast block in `apps/dashboard/src/domains/dev-sessions/endpoints.ts` with:

```ts
import { orpc } from '@/lib/orpc'

export const devSessionsEndpoints = {
    current: orpc.devSessions.current,
    start: orpc.devSessions.start,
    stop: orpc.devSessions.stop,
    heartbeat: orpc.devSessions.heartbeat,
    setCapability: orpc.devSessions.setCapability,
} as const
```

Hooks and invalidations need no change: they only use the leaf shape.
Output shapes were aligned to the landed contract while this lane ran:
`stop`/`heartbeat` return `{ session }`, `setCapability` returns
`{ capability }`, and `heartbeat` is strict `{ sessionId, token }` — the
caller presents the one-time token, hashed at rest, never logged or
persisted. The panel itself does not call heartbeat.

## 3. Contracts barrel — `packages/contracts/bff/index.ts`

The backend lane added `packages/contracts/bff/modules/dev-sessions.ts`
exporting `devSessionsBffContract`. Register it following the alphabetical
import block, e.g. after `declarative` / before `docker-cleanup`:

```ts
import { devSessionsBffContract } from './modules/dev-sessions'
```

In `BffContractShape`:

```ts
devSessions: typeof devSessionsBffContract
```

In the `bffContract` router:

```ts
    devSessions: devSessionsBffContract,
```

And the type re-export block at the bottom:

```ts
export * from './modules/dev-sessions'
```

## 4. Schema barrel — `packages/schema` (imports are `@deployer/schema/...`)

Schema sources live in `packages/schema/src/global/...`; migrations in
`packages/schema/migrations/global/<timestamp>_<slot>_<name>/migration.sql`
with D04 slots **0188–0190**. The tables landed in this worktree at
`packages/schema/src/global/runtime/dev-session.ts` (`devSessions`,
`serviceEnvironmentCapabilities`, `devSessionEvents`). Register the barrel
in `packages/schema/src/global/runtime/index.ts`:

```ts
export * from './dev-session'
```

(`packages/schema/src/global/index.ts` already re-exports
`./runtime/index`, so no second barrel edit.) Consumers then import, e.g.:

```ts
import { devSessions } from '@deployer/schema/global/runtime/dev-session'
```

## 5. Table ownership — `packages/schema/src/ownership/table-ownership.ts`

Pattern requires every exported table to be claimed exactly once
(`table-ownership.spec.ts` fails otherwise). Add each D04 table to
`TABLE_OWNERSHIP` with its single writer. Table names verified against
`packages/schema/src/global/runtime/dev-session.ts`; **TODO-verify** the
owner column matches the lane that wrote the tables (all three are defined
in the runtime home):

```ts
    // ── D04: development sessions ──
    dev_sessions: 'runtime',
    service_environment_capabilities: 'runtime',
    dev_session_events: 'runtime',
```

If the BFF needs direct reads rather than composing through the runtime
client, use a `SHARED_TABLES` entry (one `writer`, named `readers`) instead
of a second ownership claim; the dashboard lane assumes the BFF composes via
its client and needs no table access.

## 6. App-module registration

BFF — in `apps/api/tier/bff/src/bff.module.ts`, import (alphabetical, after
`DeclarativeModule`):

```ts
import { DevSessionsModule } from './modules/dev-sessions/dev-sessions.module'
```

and add `DevSessionsModule,` to the SCREENS imports list in `BffModule`
(e.g. after `DeclarativeModule,`). Note the BFF root module file is
`bff.module.ts` (not `app.module.ts`).

Runtime — class also `DevSessionsModule`, in
`apps/api/tier/runtime/src/app.module.ts`, import:

```ts
import { DevSessionsModule } from './modules/dev-sessions/dev-sessions.module'
```

and add `DevSessionsModule,` to the `RuntimeServiceModule` imports list
(e.g. after `DeploymentDomainModule,`).

### Production bindings primary must swap

The runtime lane's service runs against ports; the primary binds the
production adapters when registering `DevSessionsModule`:

- `DevSessionRepositoryPort` → DB repo over `packages/schema` `dev-session.ts` (migrations 0188–0190).
- `DevSessionWorkloadProvisionerPort` → Docker isolated provisioner (`getLogTail` defaults to `[]` where the provisioner has no log source yet).
- `DevSessionServiceResolverPort` → `DeploymentRepository` resolution.
- `DevSessionAccessPort` → `ProjectAccessService.assertProjectAccess` (schedules read/write roles).
- Runner probe bound from runner facts.

Snippet only — **not made by this lane**: add the optional capabilities to
`DeploymentRuntimeRunner` in `runtime-runner.interface.ts`
(`apps/api/tier/runtime/src/modules/runners/runtime-runner.interface.ts`):

```ts
export interface DeploymentRuntimeRunner {
    // …existing members…
    capabilities?: {
        execSupported?: boolean
        isolationSupported?: boolean
        devSessionsSupported?: boolean
    }
}
```

Warning: verify Swarm exec semantics before claiming Docker facts — a
runner fact must be measured/proven by that runner, never asserted from a
different runtime's behaviour.

### Deployment guard

Add `DevSessionsModule` to `DeploymentDomainModule`'s imports, and guard
dispatch with the dev-sessions service before it runs:

```ts
yield * devSessions.assertCanDeploy(serviceId, environment)
```

## 7. i18n

The inspected services components (the `[serviceId]` page and the deploy-hook
panel it sits beside) use hardcoded English strings, not `t()` keys, so this
lane followed that pattern and edited no catalog. If the primary later
internationalises, the keys this panel would need are:
`devSession.title`, `devSession.description`, `devSession.start`,
`devSession.stop`, `devSession.startTitle`, `devSession.stopTitle`,
`devSession.startConsequence`, `devSession.stopConsequence`,
`devSession.tokenBanner`, `devSession.alreadyRunning`,
`devSession.enableToggle`, `devSession.enableConsequence`,
`devSession.disableConsequence`, `devSession.noSession`,
`devSession.logEmpty`, `devSession.commands` (plus each refusal string in
`DEV_SESSION_REFUSAL_COPY`, which is the single source today).

## 8. Known baseline (do not chase in D04)

At the branch base tip the four root guard scripts are already red from
pre-existing work — `check:access-requirements`, `check:abort-signal`,
`check:dashboard-polling`, `check:design-tokens` — and the relay fails root
`build:types` pre-existing. This lane adds no interval-based polling, no
literal style values, and no un-abortable data code; per-workspace
`bun check --no-script` in `apps/dashboard` plus the targeted vitest specs
gate D04's dashboard work. Root `build:types` must not be run for this lane.

## 9. Honest degradation before integration

Until §2–§6 land, the mounted panel's `current` read fails and it renders
its read-error state — no fake session, no green badge. Once the contract
lands without the runtime exec path, `start` refuses with
`dev_sessions_unsupported`, which the panel renders inline with the server
reason and the code (retained for support).
