import { Effect } from 'effect'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'

export const LOG_SEARCH_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const

export function authorizeLogSearchRequest(input: {
    readonly requesterId: string
    readonly organizationId: string
    readonly serviceId?: string | undefined
    readonly projectId?: string | undefined
}): Effect.Effect<
    void,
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
        const projectIds = new Set<string>()
        if (input.projectId !== undefined) projectIds.add(input.projectId)
        if (input.serviceId !== undefined) {
            const deployments = yield* DeploymentRepositoryPort
            const serviceId = input.serviceId
            const projectId = yield* attempt(() =>
                deployments.getServiceProjectId(serviceId)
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
            projectIds.add(projectId)
        }
        if (projectIds.size === 0) return
        const access = yield* ProjectAccessService
        for (const projectId of projectIds) {
            const denied = yield* Effect.match(
                access.assertProjectAccess(
                    projectId,
                    input.requesterId,
                    LOG_SEARCH_READ_ROLES
                ),
                {
                    onFailure: () => true,
                    onSuccess: () => false,
                }
            )
            if (denied) {
                return yield* new RuntimeForbidden({
                    reason: 'The caller may not read logs in this scope',
                })
            }
        }
    })
}
