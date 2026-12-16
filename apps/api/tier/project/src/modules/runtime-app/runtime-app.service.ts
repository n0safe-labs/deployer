import { Context, Effect } from 'effect'

import {
    domainAppContextSchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import { ProjectRuntimeAppRepository } from './runtime-app.repository'

import type z from 'zod/v4'

type DomainAppContext = z.infer<typeof domainAppContextSchema>
type DomainAppEnvironment = {
    readonly organizationId: string
    readonly projectId: string
    readonly environmentId: string
    readonly name: string
    readonly slug: string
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

export type ProjectRuntimeAppServiceShape = {
    readonly context: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<DomainAppContext>
    readonly environment: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        DomainAppEnvironment,
        RuntimeAppNotFoundError | RuntimeAppUnavailableError,
        ProjectRuntimeAppRepository
    >
}

export class ProjectRuntimeAppService extends Context.Service<
    ProjectRuntimeAppService,
    ProjectRuntimeAppServiceShape
>()('project/RuntimeAppService') {
    static readonly live = class ProjectRuntimeAppServiceImpl implements ProjectRuntimeAppServiceShape {
        context(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<DomainAppContext> {
            return Effect.succeed({
                service: 'project',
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

        environment(claims: WorkloadAssertionClaims) {
            return Effect.gen(function* () {
                const repository = yield* ProjectRuntimeAppRepository
                const row = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.environment(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('environment_not_found')
                    )
                }
                return {
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.id,
                    name: row.name,
                    slug: row.slug,
                }
            })
        }
    }
}
