import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { GameDayDrillsService } from '../game-day-drills.service'

import { GameDayDrillsController } from './game-day-drills.controller'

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

const controller = new GameDayDrillsController()

const DRILL_ID = '44444444-4444-4444-8444-444444444444'

const CATALOGUE = [
    {
        kind: 'stop_replica',
        label: 'Stop replica',
        description: 'Pause one replica and restore it',
        reversible: true,
        targetKind: 'service',
        requires: ['swarm-service-control'],
    },
]

const DRILL = {
    id: DRILL_ID,
    scenario: 'Game day',
    status: 'planned',
    blastCap: 1,
    observationMs: 30_000,
    maxBackupAgeMs: 86_400_000,
    faultPlan: [{ kind: 'stop_replica', target: { serviceId: 'svc-1' } }],
    preconditions: {},
    abortRequestedAt: null,
    startedAt: null,
    finishedAt: null,
    metrics: null,
    rtoReport: null,
    refusal: null,
    failure: null,
    rowVersion: 1,
    createdBy: 'actor-a',
    updatedBy: 'actor-a',
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
    faults: [],
    timeline: [],
}

const REPORT = {
    drillId: DRILL_ID,
    scenario: 'Game day',
    outcome: 'completed',
    generatedAt: '2026-12-16T09:01:00.000Z',
    faults: [],
    timelineEvents: [],
    injectionMs: 1000,
    observationMs: 30_000,
    recoveryMs: 1000,
    rtoMs: 32_000,
    recoveryChecks: [],
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        catalogue: vi.fn(() => Effect.succeed(CATALOGUE)),
        create: vi.fn(() => Effect.succeed(DRILL)),
        start: vi.fn(() => Effect.succeed(DRILL)),
        abort: vi.fn(() => Effect.succeed(DRILL)),
        get: vi.fn(() => Effect.succeed(DRILL)),
        list: vi.fn(() => Effect.succeed([DRILL])),
        report: vi.fn(() => Effect.succeed(REPORT)),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(GameDayDrillsService, service as never).pipe(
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
    scenario: 'Game day',
    blastCap: 1,
    observationMs: 30_000,
    maxBackupAgeMs: 86_400_000,
    faults: [{ kind: 'stop_replica', target: { serviceId: 'svc-1' } }],
}

const ACTION_BODY = { drillId: DRILL_ID }

describe('BFF GameDayDrillsController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware per handler', () => {
        const audit = auditController(controller, 'safeFaultDrills')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toHaveLength(7)
        expect(audit.delegated).toHaveLength(7)
        expect(
            audit.delegated.every((entry) => entry.reason.trim().length > 0)
        ).toBe(true)
        expect(audit.delegated.map((entry) => entry.path)).toEqual(
            expect.arrayContaining([
                'safeFaultDrills.catalogue',
                'safeFaultDrills.create',
                'safeFaultDrills.start',
                'safeFaultDrills.abort',
                'safeFaultDrills.get',
                'safeFaultDrills.list',
                'safeFaultDrills.report',
            ])
        )
    })

    it('refuses viewer mutations, allows operator forwarding and viewer reads', async () => {
        const service = makeService()

        await expect(
            call(controller.create(), CREATE_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.create).not.toHaveBeenCalled()
        await expect(
            call(controller.start(), ACTION_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.start).not.toHaveBeenCalled()
        await expect(
            call(controller.abort(), ACTION_BODY, 'viewer', service)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(service.abort).not.toHaveBeenCalled()

        expect(
            await call(controller.create(), CREATE_BODY, 'operator', service)
        ).toEqual(DRILL)
        expect(service.create).toHaveBeenCalledWith(CREATE_BODY)

        expect(
            await call(controller.catalogue(), {}, 'viewer', service)
        ).toEqual(CATALOGUE)
        expect(service.catalogue).toHaveBeenCalledWith()

        expect(
            await call(
                controller.get(),
                { query: { drillId: DRILL_ID } },
                'viewer',
                service
            )
        ).toEqual(DRILL)
        expect(service.get).toHaveBeenCalledWith(DRILL_ID)

        expect(
            await call(
                controller.list(),
                { query: { limit: 10 } },
                'viewer',
                service
            )
        ).toEqual([DRILL])
        expect(service.list).toHaveBeenCalledWith({ limit: 10 })

        expect(
            await call(
                controller.report(),
                { query: { drillId: DRILL_ID } },
                'viewer',
                service
            )
        ).toEqual(REPORT)
        expect(service.report).toHaveBeenCalledWith(DRILL_ID)
    })

    it('keeps requireAuth on procedures', () => {
        controller.catalogue()
        controller.create()
        controller.start()
        controller.abort()
        controller.get()
        controller.list()
        controller.report()
        expect(auth.requireAuth).toHaveBeenCalledTimes(7)
    })
})
