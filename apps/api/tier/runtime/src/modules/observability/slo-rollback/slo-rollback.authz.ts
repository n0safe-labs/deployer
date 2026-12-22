import { Effect } from 'effect'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'

/** Project roles that may read rollback policies/status/history. */
export const SLO_ROLLBACK_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const

/** Project roles that may configure policies or trigger evaluation/rollback. */
export const SLO_ROLLBACK_WRITE_ROLES = [
    'owner',
    'maintainer',
    'deployer',
] as const

/**
 * Refuse a caller-supplied organization before any policy/service read. The
 * repository also scopes every row by organization; this gate keeps a
 * cross-tenant id from even being looked up.
 */
export function assertSloRollbackTenant(
    organizationId: string
): Effect.Effect<void, RuntimeForbidden> {
    return Effect.gen(function* () {
        if (organizationId !== currentOrganizationId()) {
            return yield* new RuntimeForbidden({
                reason: `Organization '${organizationId}' does not match the request tenant`,
            })
        }
    })
}

/**
 * Verify the request organization matches the tenant context, resolve the
 * service's project (in that tenant) and assert the caller's project role.
 * A cross-tenant organization is refused before any service lookup.
 */
export function authorizeSloRollbackRequest(input: {
    readonly requesterId: string
    readonly organizationId: string
    readonly serviceId: string
    readonly roles: readonly ('owner' | 'maintainer' | 'deployer' | 'member')[]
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
                input.roles
            ),
            {
                onFailure: () => true,
                onSuccess: () => false,
            }
        )
        if (denied) {
            return yield* new RuntimeForbidden({
                reason: 'The caller may not manage SLO rollback policies for this service',
            })
        }
        return { projectId }
    })
}
