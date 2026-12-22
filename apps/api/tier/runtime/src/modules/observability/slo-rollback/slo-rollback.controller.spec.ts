import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { DeploymentRepositoryPort } from '../../deployment/ports/deployment-repository.port'

import { SloRollbackController } from './slo-rollback.controller'
import { sloRollbackRefused } from './slo-rollback.errors'
import { SloRollbackExecutor } from './slo-rollback.executor'
import { SloRollbackDeploymentPort } from './slo-rollback.ports'
import { SloRollbackService } from './slo-rollback.service'

const ORG = 'org-a'
const OTHER_ORG = 'org-b'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const POLICY = '33333333-3333-4333-8333-333333333333'

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    id: POLICY,
    organizationId: ORG,
    serviceId: SERVICE,
    environment: 'production',
    enabled: true,
    objective: {
        metric: 'http.request.good',
        comparator: 'gte',
        threshold: 1,
        target: 0.999,
    },
    windows: [{ windowSeconds: 3_600, burnRateThreshold: 14.4 }],
    cooldownSeconds: 1_800,
    minRequests: 50,
    maxRollbacksPerDeployment: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

const accessPolicy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const controller = new SloRollbackController()

function call<T>(
    implementation: unknown,
    input: unknown,
    service: Record<string, unknown>
) {
    return callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'user-1', role: 'user' },
        },
        request: { headers: {} },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, accessPolicy as never),
                Context.add(CurrentActor, Actor.user('user-1', 'user', 's1')),
                Context.add(SloRollbackService, service as never),
                Context.add(DeploymentRepositoryPort, {
                    getServiceProjectId: () => Promise.resolve(PROJECT),
                } as never),
                Context.add(ProjectAccessService, {
                    assertProjectAccess: () => Effect.succeed({ id: PROJECT }),
                } as never),
                Context.add(ProjectAccessRepository, {} as never),
                Context.add(
                    SloRollbackExecutor,
                    new SloRollbackExecutor.live()
                ),
                Context.add(SloRollbackDeploymentPort, {
                    rollbackDeployment: () => Effect.succeed({ id: policy.id }),
                } as never)
            )
        ),
    })
}

describe('SloRollbackController contract bindings', () => {
    it('lists policies after tenant and project access checks', async () => {
        const listPolicies = vi.fn(() => Effect.succeed([policy]))
        const result = await runWithTenant(ORG, () =>
            call<{ policies: unknown[] }>(
                controller.policyList(),
                { query: { organizationId: ORG, serviceId: SERVICE } },
                { listPolicies }
            )
        )
        expect(result.policies).toHaveLength(1)
        expect(listPolicies).toHaveBeenCalledWith({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: undefined,
        })
    })

    it('refuses a cross-tenant organization before touching the service', async () => {
        const listPolicies = vi.fn(() => Effect.succeed([policy]))
        await expect(
            runWithTenant(ORG, () =>
                call(
                    controller.policyList(),
                    {
                        query: {
                            organizationId: OTHER_ORG,
                            serviceId: SERVICE,
                        },
                    },
                    { listPolicies }
                )
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(listPolicies).not.toHaveBeenCalled()
    })

    it('maps typed refusals to the declared SLO_ROLLBACK_REFUSED error and forwards actor id', async () => {
        const createPolicy = vi.fn(() =>
            Effect.fail(sloRollbackRefused('policy_exists', 'already exists'))
        )
        await expect(
            runWithTenant(ORG, () =>
                call(
                    controller.policyCreate(),
                    {
                        organizationId: ORG,
                        serviceId: SERVICE,
                        environment: 'production',
                        enabled: true,
                        objective: policy.objective,
                        windows: policy.windows,
                        cooldownSeconds: 1_800,
                        minRequests: 50,
                        maxRollbacksPerDeployment: 1,
                    },
                    { createPolicy }
                )
            )
        ).rejects.toMatchObject({
            code: 'SLO_ROLLBACK_REFUSED',
            data: {
                code: 'policy_exists',
                reason: 'already exists',
            },
        })
        expect(createPolicy).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: ORG,
                serviceId: SERVICE,
                actorId: 'user-1',
            })
        )
    })

    it('evaluates manually with the authenticated actor and trigger manual', async () => {
        const getPolicy = vi.fn(() => Effect.succeed(policy))
        const evaluate = vi.fn(() =>
            Effect.succeed({
                organizationId: ORG,
                policyId: POLICY,
                serviceId: SERVICE,
                environment: 'production',
                status: 'insufficient_data',
                objective: policy.objective,
                windows: [],
                evaluatedAt: '2026-12-16T12:00:00.000Z',
                actionId: null,
                fromDeploymentId: null,
                targetDeploymentId: null,
                rollbackDeploymentId: null,
                reason: 'no samples',
            })
        )
        const result = await runWithTenant(ORG, () =>
            call<{ status: string }>(
                controller.evaluate(),
                { params: { id: POLICY }, body: { organizationId: ORG } },
                { getPolicy, evaluate }
            )
        )
        expect(result.status).toBe('insufficient_data')
        expect(evaluate).toHaveBeenCalledWith({
            organizationId: ORG,
            policyId: POLICY,
            actorId: 'user-1',
            trigger: 'manual',
        })
    })
})
