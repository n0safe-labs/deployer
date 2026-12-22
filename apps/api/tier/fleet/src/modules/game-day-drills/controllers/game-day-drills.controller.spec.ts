import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    SafeFaultDrillConflictError,
    SafeFaultDrillRefusedError,
} from '../game-day-drills.errors'
import { SafeFaultDrillsService } from '../game-day-drills.service'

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

const drillId = '33333333-3333-4333-8333-333333333333'

const drill = {
    id: drillId,
    scenario: 'Kill one replica',
    status: 'planned',
    blastCap: 2,
    observationMs: 30_000,
    maxBackupAgeMs: 86_400_000,
    faultPlan: [{ kind: 'stop_replica', target: { replica: 'api.1' } }],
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

const report = {
    drillId,
    scenario: 'Kill one replica',
    outcome: 'completed',
    generatedAt: '2026-12-16T09:10:00.000Z',
    faults: [],
    timelineEvents: [],
    injectionMs: 10,
    observationMs: 30_000,
    recoveryMs: 20,
    rtoMs: 30_030,
    recoveryChecks: [],
}

function makeService(over: Record<string, unknown> = {}) {
    return {
        catalogue: vi.fn(() => Effect.succeed([])),
        create: vi.fn(() => Effect.succeed(drill)),
        start: vi.fn(() => Effect.succeed(drill)),
        abort: vi.fn(() => Effect.succeed(drill)),
        get: vi.fn(() => Effect.succeed(drill)),
        list: vi.fn(() => Effect.succeed([])),
        report: vi.fn(() => Effect.succeed(report)),
        ...over,
    }
}

function context(role: string, service: Record<string, unknown>) {
    return {
        ...effectContext(
            Context.make(SafeFaultDrillsService, service as never).pipe(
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
    scenario: 'Kill one replica',
    blastCap: 2,
    observationMs: 30_000,
    maxBackupAgeMs: 86_400_000,
    faults: [{ kind: 'stop_replica', target: { replica: 'api.1' } }],
}

describe('GameDayDrillsController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(controller, 'safeFaultDrills')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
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
        expect(created).toEqual(drill)
        expect(service.create).toHaveBeenCalledWith(CREATE_BODY)

        const aborted = await call(
            controller.abort(),
            { drillId },
            'operator',
            service
        )
        expect(aborted).toEqual(drill)
        expect(service.abort).toHaveBeenCalledWith({ drillId })

        const listed = await call(
            controller.list(),
            { query: { limit: 10 } },
            'viewer',
            service
        )
        expect(listed).toEqual([])
        expect(service.list).toHaveBeenCalledWith({ limit: 10 })

        const fetched = await call(
            controller.get(),
            { query: { drillId } },
            'viewer',
            service
        )
        expect(fetched).toEqual(drill)
        expect(service.get).toHaveBeenCalledWith(drillId)
    })

    it('maps the typed refusal and conflict to declared ORPC errors', async () => {
        const refusal = new SafeFaultDrillRefusedError({
            code: 'multi_node_required',
            dependency: 'cluster-membership',
            reason: 'At least 2 active nodes are required.',
            manualPath:
                'docs/feature-wave/I06-integration.md#safe-fault-game-day-drills',
            drillId,
        })
        const refusedService = makeService({
            start: vi.fn(() => Effect.fail(refusal)),
        })
        await expect(
            call(controller.start(), { drillId }, 'operator', refusedService)
        ).rejects.toMatchObject({
            code: 'SAFE_FAULT_REFUSED',
            data: {
                code: 'multi_node_required',
                dependency: 'cluster-membership',
                reason: 'At least 2 active nodes are required.',
                manualPath:
                    'docs/feature-wave/I06-integration.md#safe-fault-game-day-drills',
                drillId,
            },
        })

        const conflict = new SafeFaultDrillConflictError({
            code: 'drill_not_startable',
            reason: 'Drill is completed.',
            existingStatus: 'completed',
        })
        const conflictService = makeService({
            start: vi.fn(() => Effect.fail(conflict)),
        })
        await expect(
            call(controller.start(), { drillId }, 'operator', conflictService)
        ).rejects.toMatchObject({
            code: 'SAFE_FAULT_CONFLICT',
            data: {
                code: 'drill_not_startable',
                reason: 'Drill is completed.',
                existingStatus: 'completed',
            },
        })
    })

    it('keeps requireAuth on procedures', () => {
        controller.create()
        controller.list()
        expect(auth.requireAuth).toHaveBeenCalledTimes(2)
    })
})
