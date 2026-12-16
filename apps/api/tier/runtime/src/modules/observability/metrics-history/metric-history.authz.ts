import { Effect } from 'effect'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'

/** Anyone who may read the service may read its persisted metric history. */
export const METRIC_HISTORY_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const

/**
 * Resolve the service's project and assert both the caller's project role and
 * that the requested organization matches the request tenant. A cross-tenant
 * organization id is refused before any history read or project lookup leak.
 */
export function authorizeMetricHistoryRequest(input: {
    readonly requesterId: string
    readonly organizationId: string
    readonly serviceId: string
}): Effect.Effect<
    { readonly projectId: string },
    RuntimeForbidden | RuntimeNotFound | Error,
    DeploymentRepositoryPort | ProjectAccessService | ProjectAccessRepository
> {
    return Effect.gen(function* () {
        const tenant = currentOrganizationId()
        if (input.organizationId !== tenant) {
            return yield* new RuntimeForbidden({
                reason: `Organization '${input.organizationId}' does not match the request tenant`,
            })
        }
        const deployments = yield* DeploymentRepositoryPort
        const access = yield* ProjectAccessService
        const projectId = yield* attempt(() =>
            deployments.getServiceProjectId(input.serviceId)
        ).pipe(
            Effect.mapError((cause) =>
                cause instanceof Error ? cause : new Error(String(cause))
            )
        )
        if (projectId === null) {
            return yield* new RuntimeNotFound({
                reason: `Service '${input.serviceId}' not found`,
            })
        }
        const denied = yield* Effect.match(
            access.assertProjectAccess(
                projectId,
                input.requesterId,
                METRIC_HISTORY_READ_ROLES
            ),
            {
                onFailure: () => true,
                onSuccess: () => false,
            }
        )
        if (denied) {
            return yield* new RuntimeForbidden({
                reason: 'The caller may not read this service',
            })
        }
        return { projectId }
    })
}
