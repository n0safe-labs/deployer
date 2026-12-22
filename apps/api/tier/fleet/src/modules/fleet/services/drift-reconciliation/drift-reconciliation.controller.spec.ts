import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    DriftReconciliationConflictError,
    DriftReconciliationRefusedError,
} from './drift-reconciliation.errors'
import { DriftReconcileService } from './drift-reconcile.service'
import { DriftReconciliationController } from './drift-reconciliation.controller'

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
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const controller = new DriftReconciliationController()

const POLICY_VIEW = {
    id: '33333333-3333-4333-8333-333333333333',
    persisted: true,
    organizationId: 'org-a',
    environment: 'production',
    environmentId: null,
    mode: 'alert',
    cooldownSeconds: 300,
    pausedUntil: null,
    pauseLeaseOwner: null,
    pauseReason: null,
    cooldownUntil: null,
    rowVersion: 1,
    createdBy: 'actor-a',
    updatedBy: 'actor-a',
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z',
} as const

const REPORT_VIEW = {
    id: '44444444-4444-4444-8444-444444444444',
    organizationId: 'org-a',
    environment: 'production',
    environmentId: null,
    projectId: null,
    mode: 'alert',
    trigger: 'manual',
    status: 'clean',
    totalServices: 1,
    driftedCount: 0,
    cleanCount: 1,
    reconciledCount: 0,
    refusedCount: 0,
    report: {},
    refusal: null,
    createdBy: 'actor-a',
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z',
} as const

const REPORT_DETAIL = { ...REPORT_VIEW, actions: [] } as const

function makeService(over: Record<string, unknown> = {}) {
    return {
        getPolicy: vi.fn(() => Effect.succeed(POLICY_VIEW)),
        listPolicies: vi.fn(() => Effect.succeed([POLICY_VIEW])),
        setPolicy: vi.fn(() => Effect.succeed(POLICY_VIEW)),
        pausePolicy: vi.fn(() => Effect.succeed(POLICY_VIEW)),
        resumePolicy: vi.fn(() => Effect.succeed(POLICY_VIEW)),
        scan: vi.fn(() => Effect.succeed(REPORT_DETAIL)),
        listReports: vi.fn(() => Effect.succeed([REPORT_VIEW])),
        getReport: vi.fn(() => Effect.succeed(REPORT_DETAIL)),
        listActions: vi.fn(() => Effect.succeed([])),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(DriftReconcileService, service as never).pipe(
                Context.add(CurrentActor, Actor.user('u1', role, 's1')),
                Context.add(AccessPolicy, policy as never)
            )
        ),
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'u1', role },
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
    }
}

const call = <T>(
    implementation: unknown,
    input: unknown,
    role: string,
    service: Record<string, unknown>
) => callProcedure<T>(implementation, input, context(role, service))

const SET_BODY = { environment: 'production', mode: 'reconcile' } as const

describe('DriftReconciliationController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(controller, 'driftReconciliation')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
            expect.arrayContaining([
                'driftReconciliation.getPolicy',
                'driftReconciliation.listPolicies',
                'driftReconciliation.setPolicy',
                'driftReconciliation.pausePolicy',
                'driftReconciliation.resumePolicy',
                'driftReconciliation.scan',
                'driftReconciliation.listReports',
                'driftReconciliation.getReport',
                'driftReconciliation.listActions',
            ])
        )
        expect(audit.declared).toHaveLength(9)
    })

    it('refuses a viewer mutation, allows an operator mutation and reads', async () => {
        const service = makeService()
        await expect(
            call(controller.setPolicy(), SET_BODY, 'viewer', service)
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining(
                'superAdmin, admin, operator'
            ) as string,
        })
        expect(service.setPolicy).not.toHaveBeenCalled()

        await expect(
            call(
                controller.scan(),
                { environment: 'production' },
                'viewer',
                service
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.scan).not.toHaveBeenCalled()

        const policyView = await call(
            controller.setPolicy(),
            SET_BODY,
            'operator',
            service
        )
        expect(policyView).toEqual(POLICY_VIEW)
        expect(service.setPolicy).toHaveBeenCalledWith(SET_BODY)

        const reports = await call(
            controller.listReports(),
            { query: { limit: 10 } },
            'viewer',
            service
        )
        expect(reports).toEqual([REPORT_VIEW])
        expect(service.listReports).toHaveBeenCalledWith({ limit: 10 })

        const gotPolicy = await call(
            controller.getPolicy(),
            { query: { environment: 'production' } },
            'viewer',
            service
        )
        expect(gotPolicy).toEqual(POLICY_VIEW)
        expect(service.getPolicy).toHaveBeenCalledWith('production')
    })

    it('maps the typed refusal to DRIFT_REFUSED with dependency, manual path, report and action ids', async () => {
        const refusal = new DriftReconciliationRefusedError({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
            reason: 'platform secret is missing',
            manualPath: 'docs/feature-wave/I05-integration.md',
            reportId: '55555555-5555-4555-8555-555555555555',
            actionId: '66666666-6666-4666-8666-666666666666',
        })
        const service = makeService({
            scan: vi.fn(() => Effect.fail(refusal)),
        })
        await expect(
            call(
                controller.scan(),
                { environment: 'production' },
                'operator',
                service
            )
        ).rejects.toMatchObject({
            code: 'DRIFT_REFUSED',
            data: {
                code: 'runtime_trigger_unavailable',
                dependency: 'runtime-deployment-trigger',
                reason: 'platform secret is missing',
                manualPath: 'docs/feature-wave/I05-integration.md',
                reportId: '55555555-5555-4555-8555-555555555555',
                actionId: '66666666-6666-4666-8666-666666666666',
            },
        })
    })

    it('maps a policy conflict to DRIFT_CONFLICT with the policy id', async () => {
        const conflict = new DriftReconciliationConflictError({
            code: 'pause_lease_held',
            reason: 'The pause lease is held by another operator.',
            policyId: POLICY_VIEW.id,
        })
        const service = makeService({
            pausePolicy: vi.fn(() => Effect.fail(conflict)),
        })
        await expect(
            call(
                controller.pausePolicy(),
                { environment: 'production', durationSeconds: 60 },
                'operator',
                service
            )
        ).rejects.toMatchObject({
            code: 'DRIFT_CONFLICT',
            data: {
                code: 'pause_lease_held',
                reason: 'The pause lease is held by another operator.',
                policyId: POLICY_VIEW.id,
            },
        })
    })

    it('keeps requireAuth on procedures', () => {
        controller.getPolicy()
        controller.listReports()
        controller.setPolicy()
        expect(auth.requireAuth).toHaveBeenCalledTimes(3)
    })
})
