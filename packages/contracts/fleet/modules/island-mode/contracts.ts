import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    ISLAND_MODE_REFUSED_CODE,
    ISLAND_MODE_REFUSED_STATUS,
    islandLastGoodIngressCacheInputSchema,
    islandLastGoodIngressQuerySchema,
    islandLastGoodIngressReadSchema,
    islandLastGoodIngressStatusSchema,
    islandModeNodeParamsSchema,
    islandModeStatusViewSchema,
    islandModeSwarmGuardInputSchema,
    islandSwarmMutationGuardResultSchema,
    islandSwarmMutationRefusalSchema,
} from './schemas'

export function islandModeRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(ISLAND_MODE_REFUSED_CODE)
        .message('Island mode refused the Swarm mutation')
        .status(ISLAND_MODE_REFUSED_STATUS)
        .data(islandSwarmMutationRefusalSchema)
}

const islandModeErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    islandModeRefusedError(e),
]

const statusOps = standard.zod(islandModeStatusViewSchema, 'islandModeStatus')
const lastGoodOps = standard.zod(
    islandLastGoodIngressReadSchema,
    'islandModeLastGoodIngress'
)
const lastGoodStatusOps = standard.zod(
    islandLastGoodIngressStatusSchema,
    'islandModeLastGoodIngressStatus'
)
const cacheLastGoodOps = standard.zod(
    islandLastGoodIngressReadSchema,
    'islandModeCacheLastGoodIngress'
)
const swarmGuardOps = standard.zod(
    islandSwarmMutationGuardResultSchema,
    'islandModeSwarmGuard'
)

/** Current island state, transition ledger tail and last-good ingress metadata. */
export const islandModeStatusContract = statusOps
    .read()
    .path('/{nodeId}/status')
    .input((b) => b.params(islandModeNodeParamsSchema))
    .output(islandModeStatusViewSchema)
    .errors(islandModeErrors)
    .build()

/** Readable last-good ingress config + freshness for one lane. */
export const islandModeLastGoodIngressContract = lastGoodOps
    .read()
    .path('/{nodeId}/last-good-ingress')
    .input((b) =>
        b
            .params(islandModeNodeParamsSchema)
            .query(islandLastGoodIngressQuerySchema)
    )
    .output(islandLastGoodIngressReadSchema)
    .errors(islandModeErrors)
    .build()

/** Last-good ingress cache metadata only (never returns config content). */
export const islandModeLastGoodIngressStatusContract = lastGoodStatusOps
    .read()
    .path('/{nodeId}/last-good-ingress/status')
    .input((b) =>
        b
            .params(islandModeNodeParamsSchema)
            .query(islandLastGoodIngressQuerySchema)
    )
    .output(islandLastGoodIngressStatusSchema)
    .errors(islandModeErrors)
    .build()

/** Cache a validated non-empty ingress config as the last-good document. */
export const islandModeCacheLastGoodIngressContract = cacheLastGoodOps
    .create({ bodySchema: islandLastGoodIngressCacheInputSchema })
    .path('/{nodeId}/last-good-ingress')
    .input((b) =>
        b
            .params(islandModeNodeParamsSchema)
            .body(islandLastGoodIngressCacheInputSchema)
    )
    .output(islandLastGoodIngressReadSchema)
    .errors(islandModeErrors)
    .build()

/** Preview whether a Swarm mutation would be allowed or refused in this state. */
export const islandModeSwarmGuardContract = swarmGuardOps
    .create({ bodySchema: islandModeSwarmGuardInputSchema })
    .path('/{nodeId}/swarm-guard')
    .input((b) =>
        b
            .params(islandModeNodeParamsSchema)
            .body(islandModeSwarmGuardInputSchema)
    )
    .output(islandSwarmMutationGuardResultSchema)
    .errors(islandModeErrors)
    .build()

export const islandModeContract = oc
    .meta(openapi({ tags: ['Island mode'], prefix: '/island-mode' }))
    .router({
        status: islandModeStatusContract,
        lastGoodIngress: islandModeLastGoodIngressContract,
        lastGoodIngressStatus: islandModeLastGoodIngressStatusContract,
        cacheLastGoodIngress: islandModeCacheLastGoodIngressContract,
        swarmGuard: islandModeSwarmGuardContract,
    })

export type IslandModeContract = typeof islandModeContract
