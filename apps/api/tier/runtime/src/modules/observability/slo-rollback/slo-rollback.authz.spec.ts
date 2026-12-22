import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { DeploymentRepositoryPort } from '../../deployment/ports/deployment-repository.port'

import {
    SLO_ROLLBACK_READ_ROLES,
    SLO_ROLLBACK_WRITE_ROLES,
    assertSloRollbackTenant,
    authorizeSloRollbackRequest,
} from './slo-rollback.authz'

const ORG = 'org-a'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'

function provide<A, E>(
    effect: Effect.Effect<
        A,
        E,
        | DeploymentRepositoryPort
        | ProjectAccessService
        | ProjectAccessRepository
    >,
    deps: {
        getServiceProjectId?: (id: string) => Promise<string | null>
        assertProjectAccess?: () => Effect.Effect<unknown, unknown>
    } = {}
) {
    return Effect.runPromiseExit(
        effect.pipe(
            Effect.provideService(DeploymentRepositoryPort, {
                getServiceProjectId:
                    deps.getServiceProjectId ??
                    (() => Promise.resolve(PROJECT)),
            } as never),
            Effect.provideService(ProjectAccessService, {
                assertProjectAccess:
                    deps.assertProjectAccess ??
                    (() => Effect.succeed({ id: PROJECT })),
            } as never),
            Effect.provideService(ProjectAccessRepository, {} as never)
        )
    )
}

describe('SLO rollback authz and tenant scoping', () => {
    it('refuses a cross-tenant organization before any service lookup', async () => {
        const getServiceProjectId = vi.fn(() => Promise.resolve(PROJECT))
        const exit = await runWithTenant(ORG, () =>
            provide(
                authorizeSloRollbackRequest({
                    requesterId: 'user-1',
                    organizationId: 'org-b',
                    serviceId: SERVICE,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                }),
                { getServiceProjectId }
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(exit.cause.toString()).toContain('RuntimeForbidden')
        }
        expect(getServiceProjectId).not.toHaveBeenCalled()

        const tenantExit = await runWithTenant(ORG, () =>
            Effect.runPromiseExit(assertSloRollbackTenant('org-b'))
        )
        expect(Exit.isFailure(tenantExit)).toBe(true)
        const matching = await runWithTenant(ORG, () =>
            Effect.runPromiseExit(assertSloRollbackTenant(ORG))
        )
        expect(Exit.isSuccess(matching)).toBe(true)
    })

    it('allows matching tenant project membership and denies non-members or missing services', async () => {
        const allowed = await runWithTenant(ORG, () =>
            provide(
                authorizeSloRollbackRequest({
                    requesterId: 'user-1',
                    organizationId: ORG,
                    serviceId: SERVICE,
                    roles: SLO_ROLLBACK_READ_ROLES,
                })
            )
        )
        expect(Exit.isSuccess(allowed)).toBe(true)
        if (Exit.isSuccess(allowed)) {
            expect(allowed.value).toEqual({ projectId: PROJECT })
        }

        const denied = await runWithTenant(ORG, () =>
            provide(
                authorizeSloRollbackRequest({
                    requesterId: 'outsider',
                    organizationId: ORG,
                    serviceId: SERVICE,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                }),
                {
                    assertProjectAccess: () =>
                        Effect.fail(new Error('project access denied')),
                }
            )
        )
        expect(Exit.isFailure(denied)).toBe(true)
        if (Exit.isFailure(denied)) {
            expect(denied.cause.toString()).toContain('RuntimeForbidden')
        }

        const missing = await runWithTenant(ORG, () =>
            provide(
                authorizeSloRollbackRequest({
                    requesterId: 'user-1',
                    organizationId: ORG,
                    serviceId: SERVICE,
                    roles: SLO_ROLLBACK_READ_ROLES,
                }),
                { getServiceProjectId: () => Promise.resolve(null) }
            )
        )
        expect(Exit.isFailure(missing)).toBe(true)
        if (Exit.isFailure(missing)) {
            expect(missing.cause.toString()).toContain('RuntimeNotFound')
        }
    })
})
