# C4 — public lane pause/resume (N-01)

`public: null` no longer exists in the update input. Stopping the lane keeps the
edge; only `teardownPublicEdge` destroys anything.

## Contract

- `entities/.../ingress/lanes.schema.ts`: `publicLaneSchema` gains
  `enabled: z.boolean().default(true)`; `public: null` now means **never
  configured**. New `publicLaneServing(lanes)` is the one reader of the flag;
  `enabledLanes()`/`ingressExposure()` use it — paused ⇒ not in the lane set,
  `reachableFromInternet: false`, `opensInboundPorts: false`, while
  `usesProviderAccount` stays `true` (the kept tunnel is still a cost).
- `entities/.../ingress/index.ts` exports `publicLaneServing`;
  `entry-points.schema.ts` makes `publicEntryHost()` null when paused and says
  "paused", not "no public lane", in the join detail.
- `fleet/modules/reachability/contracts.ts`: `updateIngressInputSchema.public` is
  `{ action:'serve', provider, domain, acknowledgedInboundPorts?, options? }
  | { action:'pause' } | { action:'resume' }`; `publicEdgeViewSchema.active` gains
  `serving: boolean`. Comments state teardown is the only destructive op.

## API

- `tier/fleet/.../reachability/services/ingress-edge.service.ts`:
  `nextPublicLane` resolves the three actions; `pause`/`resume` flip `enabled` on
  the stored lane and call **no** provider. Pause/resume with no lane is
  `FleetInvalid`. Provisioning is skipped when paused; provider switch + old-edge
  teardown are untouched. `getState` reports `edge.active.serving`, drops the
  public join path and nulls `consoleUrls.public` while paused.
- `.../lane-dns-plan.ts`: a paused lane plans no public records, so pause
  withdraws them (existing `retired` path) and resume re-adds them.
- Specs moved to the union; added pause (no provider call, records withdrawn),
  resume (provision + records re-converged) and no-lane-refusal cases.

## Web

- `apps/web/src/domains/reachability/hooks.ts` exports `PublicLaneChange`,
  `pausePublicLane`, `resumePublicLane`. No UI edited (Reachability task owns it).

## Coordinator must fix (outside my paths)

1. `build:types` — `packages/contracts/**/dist/types` still has the old shapes.
2. `enabled` is required on `PublicLane`, so these shared fixtures need
   `enabled: true` on the lane literal:
   `edge/edge-provider.registry.spec.ts`,
   `platform-ingress/services/ingress-lanes.service.spec.ts:69`,
   `platform-ingress/services/lane-traefik-config.spec.ts:31`,
   `reachability/services/reachability.service.spec.ts:32,38`,
   `supervisors/platform/traefik.supervisor.spec.ts:255,264`,
   `traefik/services/traefik-ingress-config.service.spec.ts:139,173`.
3. `shared/.../edge/edge-provider.registry.ts` `ingressPlan()` should return
   `NO_PUBLIC_EDGE` when `!lanes.public.enabled`, else a paused inbound edge keeps
   its ports published with nothing behind them. `active()` must stay ungated —
   `accountsInUse` and the connector rely on it, and pause keeps both.
4. UI: the lane matrix should send `{action:'pause'|'resume'}` from the constants
   above and render no "Turn off"; `teardownPublicEdge` keeps its confirm dialog.

Could not do: no build/tsc/tests per IMPL-RULES-2 §5, so items 2–3 are unverified
by compiler.
