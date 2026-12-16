import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    domainAppContextSchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import { IdentityRuntimeAppRepository } from './runtime-app.repository'

import type z from 'zod/v4'

type DomainAppContext = z.infer<typeof domainAppContextSchema>
type DomainAppOrganization = {
    readonly organizationId: string
    readonly name: string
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

export type IdentityRuntimeAppServiceShape = {
    readonly context: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<DomainAppContext>
    readonly organization: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        DomainAppOrganization,
        RuntimeAppNotFoundError | RuntimeAppUnavailableError,
        IdentityRuntimeAppRepository
    >
}

export class IdentityRuntimeAppService extends Context.Service<
    IdentityRuntimeAppService,
    IdentityRuntimeAppServiceShape
>()('identity/RuntimeAppService') {
    static readonly live = class IdentityRuntimeAppServiceImpl implements IdentityRuntimeAppServiceShape {
        context(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<DomainAppContext> {
            return Effect.succeed({
                service: 'identity',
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

        organization(claims: WorkloadAssertionClaims) {
            return Effect.gen(function* () {
                const repository = yield* IdentityRuntimeAppRepository
                const row = yield* fromAbortable(
                    async (signal) => {
                        // The repository method takes no signal; check before
                        // and after so an aborted fiber stops here.
                        signal.throwIfAborted()
                        const found = await repository.organization(claims)
                        signal.throwIfAborted()
                        return found
                    },
                    () => new RuntimeAppUnavailableError('domain_unavailable')
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppNotFoundError('organization_not_found')
                    )
                }
                return {
                    organizationId: row.id,
                    name: row.name,
                }
            })
        }
    }
}
