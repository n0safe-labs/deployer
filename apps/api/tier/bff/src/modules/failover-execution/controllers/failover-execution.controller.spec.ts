import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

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

const EXECUTION = {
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

const DRILL = {
    id: '44444444-4444-4444-8444-444444444444',
    organizationId: 'org-a',
    environmentId: null,
    projectId: null,
    scenario: 'Game day',
    simulation: true,
    fromRegion: 'eu-1',
    toRegion: 'us-1',
    status: 'planned',
    checklist: [],
    notes: '',
    results: {},
    executionId: null,
    createdBy: 'actor-a',
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        create: vi.fn(() => Effect.succeed(EXECUTION)),
        start: vi.fn(() => Effect.succeed(EXECUTION)),
        resume: vi.fn(() => Effect.succeed(EXECUTION)),
        rollback: vi.fn(() => Effect.succeed(EXECUTION)),
        list: vi.fn(() => Effect.succeed([])),
        get: vi.fn(() => Effect.succeed(EXECUTION)),
        createDrill: vi.fn(() => Effect.succeed(DRILL)),
        runDrill: vi.fn(() => Effect.succeed(DRILL)),
        listDrills: vi.fn(() => Effect.succeed([])),
        getDrill: vi.fn(() => Effect.succeed(DRILL)),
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

describe('BFF FailoverExecutionController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware per handler', () => {
        const audit = auditController(controller, 'failoverExecution')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toHaveLength(10)
        expect(audit.delegated.map((entry) => entry.path)).toEqual(
            expect.arrayContaining(['failoverExecution.create'])
        )
    })

    it('refuses viewer mutations, allows operator forwarding and viewer reads', async () => {
        const service = makeService()
        await expect(
            call(controller.create(), CREATE_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.create).not.toHaveBeenCalled()

        const created = await call(
            controller.create(),
            CREATE_BODY,
            'operator',
            service
        )
        expect(created).toEqual(EXECUTION)
        expect(service.create).toHaveBeenCalledWith(CREATE_BODY)

        const list = await call(
            controller.list(),
            { query: { mode: 'live' } },
            'viewer',
            service
        )
        expect(list).toEqual([])
        expect(service.list).toHaveBeenCalledWith({ mode: 'live' })
    })

    it('keeps requireAuth on procedures', () => {
        controller.create()
        controller.listDrills()
        expect(auth.requireAuth).toHaveBeenCalledTimes(2)
    })
})
