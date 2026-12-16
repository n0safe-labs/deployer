import { Context, Effect } from 'effect'

import {
    domainAppContextSchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import { FleetRuntimeAppRepository } from './runtime-app.repository'

import type z from 'zod/v4'

type DomainAppContext = z.infer<typeof domainAppContextSchema>
type DomainAppNode = {
    readonly nodeId: string
    readonly organizationId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly node: string
}

/** Typed 404: the workload's own row does not exist or belongs to another tenant. */
export class RuntimeAppNotFoundError extends Error {
    readonly code = 'NOT_FOUND' as const

    constructor(readonly reason: string) {
        super('Resource not found')
        this.name = 'RuntimeAppNotFoundError'
    }
}

/** Typed 503: the domain could not read its own storage. */
export class RuntimeAppUnavailableError extends Error {
    readonly code = 'UNAVAILABLE' as const

    constructor(readonly reason = 'domain_unavailable') {
        super('Domain app resource is unavailable')
        this.name = 'RuntimeAppUnavailableError'
    }
}

export type FleetRuntimeAppServiceShape = {
    readonly context: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<DomainAppContext>
    readonly node: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        DomainAppNode,
        RuntimeAppNotFoundError | RuntimeAppUnavailableError,
        FleetRuntimeAppRepository
    >
}

export class FleetRuntimeAppService extends Context.Service<
    FleetRuntimeAppService,
    FleetRuntimeAppServiceShape
>()('fleet/RuntimeAppService') {
    static readonly live = class FleetRuntimeAppServiceImpl implements FleetRuntimeAppServiceShape {
        context(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<DomainAppContext> {
            return Effect.succeed({
                service: 'fleet',
                audience: claims.aud,
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                deploymentId: claims.deploymentId,
                serviceId: claims.serviceId,
                workloadId: claims.sub,
                scopes: [...claims.scopes],
                requestId: claims.requestId,
                traceparent: claims.traceparent,
            })
        }

        node(claims: WorkloadAssertionClaims) {
            return Effect.gen(function* () {
                const repository = yield* FleetRuntimeAppRepository
                const row = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.node(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('node_not_found')
                    )
                }
                return {
                    nodeId: row.id,
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    deploymentId: claims.deploymentId,
                    node: row.nodeId,
                }
            })
        }
    }
}
