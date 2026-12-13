import { orpc } from '@/lib/orpc'

/**
 * The topology domain's oRPC endpoints, flat-aliased (aggregate root: there
 * is no top-level `hooks.ts`; the hook files below all name these).
 *
 * - `composeReview*` — `compose-review-hooks.ts` (the get query; plan/apply
 *   are plain async functions the caller invalidates after, see below).
 * - `platformServices` — `internal-hooks.ts`.
 * - `servicePorts` / `servicePortProcesses` — `ports-hooks.ts`.
 * - `servicesCreate` / `servicesPatchSettings` — the create-service hooks
 *   under `components/create-service/`.
 *
 * `compose-review-server.ts` is a pure mapping model (no server-only
 * imports), so it stays a plain module imported by the client hook; nothing
 * here pulls it into a server path.
 */
export const topologyEndpoints = {
    composeReviewGet: orpc.services.composeReview.get,
    composeReviewPlan: orpc.services.composeReview.plan,
    composeReviewApply: orpc.services.composeReview.apply,
    platformServices: orpc.fleet.platformServices,
    servicePorts: orpc.services.servicePorts,
    servicePortProcesses: orpc.services.servicePortProcesses,
    servicesCreate: orpc.services.create,
    servicesPatchSettings: orpc.services.patchSettings,
} as const

export type TopologyEndpoints = typeof topologyEndpoints
