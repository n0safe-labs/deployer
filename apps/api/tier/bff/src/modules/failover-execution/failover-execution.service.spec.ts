import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { failoverExecutionContract } from '@deployer/fleet-contracts/modules/failover-execution/contract'

import { FailoverExecutionClientsPort } from './failover-execution.clients.port'
import { FailoverExecutionService } from './failover-execution.service'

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
    const fleet = {
        create: vi.fn(() => Effect.succeed(EXECUTION)),
        start: vi.fn(() => Effect.succeed(EXECUTION)),
        resume: vi.fn(() => Effect.succeed(EXECUTION)),
        rollback: vi.fn(() => Effect.succeed(EXECUTION)),
        list: vi.fn(() => Effect.succeed([EXECUTION])),
        get: vi.fn(() => Effect.succeed(EXECUTION)),
        createDrill: vi.fn(() => Effect.succeed(DRILL)),
        runDrill: vi.fn(() => Effect.succeed(DRILL)),
        listDrills: vi.fn(() => Effect.succeed([DRILL])),
        getDrill: vi.fn(() => Effect.succeed(DRILL)),
        ...over,
    }
    const effectFor = vi.fn(() => fleet)
    const service = new FailoverExecutionService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, FailoverExecutionClientsPort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(FailoverExecutionClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, effectFor, fleet, run }
}

describe('BFF FailoverExecutionService forwarding', () => {
    it('forwards create/start/resume/rollback and list/get to the fleet contract unchanged', async () => {
        const { service, effectFor, fleet, run } = makeService()
        const createInput = {
            environmentId: null,
            projectId: null,
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            idempotencyKey: 'create-1',
        }
        await run(service.create(createInput))
        expect(effectFor).toHaveBeenCalledWith(
            'fleet',
            failoverExecutionContract
        )
        expect(fleet.create).toHaveBeenCalledWith(createInput)

        const startInput = {
            executionId: EXECUTION.id,
            idempotencyKey: 'start-1',
        }
        await run(service.start(startInput))
        expect(fleet.start).toHaveBeenCalledWith(startInput)
        await run(service.resume(startInput))
        expect(fleet.resume).toHaveBeenCalledWith(startInput)
        await run(service.rollback(startInput))
        expect(fleet.rollback).toHaveBeenCalledWith(startInput)

        await run(service.list({ limit: 10 }))
        expect(fleet.list).toHaveBeenCalledWith({ query: { limit: 10 } })
        await run(service.get(EXECUTION.id))
        expect(fleet.get).toHaveBeenCalledWith({
            query: { executionId: EXECUTION.id },
        })
    })

    it('forwards drill create/run/list/get to the fleet contract unchanged', async () => {
        const { service, effectFor, fleet, run } = makeService()
        const drillInput = {
            environmentId: null,
            projectId: null,
            scenario: 'Game day',
            fromRegion: 'eu-1',
            toRegion: 'us-1',
            idempotencyKey: 'drill-1',
        }
        await run(service.createDrill(drillInput))
        expect(effectFor).toHaveBeenCalledWith(
            'fleet',
            failoverExecutionContract
        )
        expect(fleet.createDrill).toHaveBeenCalledWith(drillInput)
        const runInput = {
            drillId: DRILL.id,
            idempotencyKey: 'drill-run-1',
        }
        await run(service.runDrill(runInput))
        expect(fleet.runDrill).toHaveBeenCalledWith(runInput)
        await run(service.listDrills({ status: 'planned' }))
        expect(fleet.listDrills).toHaveBeenCalledWith({
            query: { status: 'planned' },
        })
        await run(service.getDrill(DRILL.id))
        expect(fleet.getDrill).toHaveBeenCalledWith({
            query: { drillId: DRILL.id },
        })
    })
})
