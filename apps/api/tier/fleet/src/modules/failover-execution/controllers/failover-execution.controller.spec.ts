import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { FailoverPreflightRefusedError } from '../failover-execution.errors'
import { FailoverExecutionService } from '../failover-execution.service'

import { FailoverExecutionController } from './failover-execution.controller'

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

const controller = new FailoverExecutionController()

const execution = {
    id: '33333333-3333-4333-8333-333333333333',
    organizationId: 'org-a',
    environmentId: null,
    projectId: null,
    fromRegion: 'eu-1',
    toRegion: 'us-1',
    mode: 'live',
    status: 'pending',
    simulation: false,
    idempotencyKey: 'create-1',
    plan: {},
    preflight: null,
    preflightStatus: 'passed',
    refusal: null,
    checkpoint: {},
    rowVersion: 1,
    createdBy: 'actor-a',
    startedAt: null,
    finishedAt: null,
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
    steps: [],
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        create: vi.fn(() => Effect.succeed(execution)),
        start: vi.fn(() => Effect.succeed(execution)),
        resume: vi.fn(() => Effect.succeed(execution)),
        rollback: vi.fn(() => Effect.succeed(execution)),
        list: vi.fn(() => Effect.succeed([])),
        get: vi.fn(() => Effect.succeed(execution)),
        createDrill: vi.fn(() => Effect.succeed({ id: 'drill' })),
        runDrill: vi.fn(() => Effect.succeed({ id: 'drill' })),
        listDrills: vi.fn(() => Effect.succeed([])),
        getDrill: vi.fn(() => Effect.succeed({ id: 'drill' })),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(FailoverExecutionService, service as never).pipe(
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

const CREATE_BODY = {
    environmentId: null,
    projectId: null,
    fromRegion: 'eu-1',
    toRegion: 'us-1',
    idempotencyKey: 'create-1',
}

describe('FailoverExecutionController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(controller, 'failoverExecution')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
            expect.arrayContaining([
                'failoverExecution.create',
                'failoverExecution.start',
                'failoverExecution.resume',
                'failoverExecution.rollback',
                'failoverExecution.list',
                'failoverExecution.get',
                'failoverExecution.createDrill',
                'failoverExecution.runDrill',
                'failoverExecution.listDrills',
                'failoverExecution.getDrill',
            ])
        )
    })

    it('refuses a viewer mutation, allows an operator mutation and reads', async () => {
        const service = makeService()
        await expect(
            call(controller.create(), CREATE_BODY, 'viewer', service)
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining(
                'superAdmin, admin, operator'
            ) as string,
        })
        expect(service.create).not.toHaveBeenCalled()

        const created = await call(
            controller.create(),
            CREATE_BODY,
            'operator',
            service
        )
        expect(created).toEqual(execution)
        expect(service.create).toHaveBeenCalledWith(CREATE_BODY)

        const list = await call(
            controller.list(),
            { query: { limit: 10 } },
            'viewer',
            service
        )
        expect(list).toEqual([])
        expect(service.list).toHaveBeenCalledWith({ limit: 10 })
    })

    it('maps the typed preflight refusal to the declared ORPC refusal code with code/dependency/manual path', async () => {
        const refusal = new FailoverPreflightRefusedError({
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            reason: 'No real global DNS switch is configured.',
            manualPath:
                'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
            executionId: '44444444-4444-4444-8444-444444444444',
        })
        const service = makeService({
            create: vi.fn(() => Effect.fail(refusal)),
        })
        await expect(
            call(controller.create(), CREATE_BODY, 'operator', service)
        ).rejects.toMatchObject({
            code: 'FAILOVER_REFUSED',
            data: {
                code: 'dns_switch_unavailable',
                dependency: 'global-dns-switch',
                reason: 'No real global DNS switch is configured.',
                manualPath:
                    'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
                executionId: '44444444-4444-4444-8444-444444444444',
            },
        })
    })

    it('keeps requireAuth on procedures', () => {
        controller.create()
        controller.list()
        expect(auth.requireAuth).toHaveBeenCalledTimes(2)
    })
})
