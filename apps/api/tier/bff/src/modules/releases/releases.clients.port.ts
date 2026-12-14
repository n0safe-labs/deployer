import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { Context } from 'effect'

import { deploymentScalePreviewContract } from '@deployer/runtime-contracts/modules/deployment/scale'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the releases screens fan out to, as one Effect key.
 *
 * ── WHY A PORT AND NOT THE REGISTRY ─────────────────────────────────────────
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member the reads and writes use (`effectFor`) and the
 * module binds it to the ONE registry with `useExisting`.
 */
export class ReleasesClientsPort extends Context.Service<
    ReleasesClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ReleasesClientsPort') {}

/**
 * The runtime's scale preview as its own one-procedure router, mirroring
 * `deploymentReleaseActionsRouter` in the runtime passport contract.
 *
 * `scalePreview` is not on the aggregate `deploymentContract` the BFF binds
 * everywhere else (its wiring lands with the D01 integration — see
 * `docs/feature-wave/D01-integration.md`), so the preview is bound through
 * this router instead of widening the aggregate client. The contract object
 * is the runtime's own (`deploymentScalePreviewContract`), so the path,
 * inputs and output schema cannot drift from what the runtime serves; only
 * the `/deployments` prefix is stated here, exactly as the passport router
 * states it.
 */
export const runtimeScalePreviewRouter = oc
    .meta(openapi({ tags: ['Deployment'], prefix: '/deployments' }))
    .router({
        scalePreview: deploymentScalePreviewContract,
    })
