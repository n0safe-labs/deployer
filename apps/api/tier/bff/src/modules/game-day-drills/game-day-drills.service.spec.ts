import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    safeFaultDrillsContract,
    type SafeFaultDrillActionInput,
    type SafeFaultDrillCreateInput,
    type SafeFaultDrillListQuery,
} from '@deployer/fleet-contracts/modules/game-day-drills/contract'

import { GameDayDrillsClientsPort } from './game-day-drills.clients.port'
import { GameDayDrillsService } from './game-day-drills.service'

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

function makeService() {
    const fleet = {
        catalogue: vi.fn(() => Effect.succeed(CATALOGUE)),
        create: vi.fn(() => Effect.succeed(DRILL)),
        start: vi.fn(() => Effect.succeed(DRILL)),
        abort: vi.fn(() => Effect.succeed(DRILL)),
        get: vi.fn(() => Effect.succeed(DRILL)),
        list: vi.fn(() => Effect.succeed([DRILL])),
        report: vi.fn(() => Effect.succeed(REPORT)),
    }
    const effectFor = vi.fn(() => fleet)
    const service = new GameDayDrillsService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, GameDayDrillsClientsPort>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(GameDayDrillsClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, effectFor, fleet, run }
}

describe('BFF GameDayDrillsService forwarding', () => {
    it('forwards catalogue, drill actions, reads and report to the fleet contract unchanged', async () => {
        const { service, effectFor, fleet, run } = makeService()

        expect(await run(service.catalogue())).toEqual(CATALOGUE)
        expect(fleet.catalogue).toHaveBeenCalledWith({})

        const createInput: SafeFaultDrillCreateInput = {
            scenario: 'Game day',
            blastCap: 1,
            observationMs: 30_000,
            maxBackupAgeMs: 86_400_000,
            faults: [{ kind: 'stop_replica', target: { serviceId: 'svc-1' } }],
        }
        expect(await run(service.create(createInput))).toEqual(DRILL)
        expect(fleet.create).toHaveBeenCalledWith(createInput)

        const actionInput: SafeFaultDrillActionInput = { drillId: DRILL_ID }
        expect(await run(service.start(actionInput))).toEqual(DRILL)
        expect(fleet.start).toHaveBeenCalledWith(actionInput)
        expect(await run(service.abort(actionInput))).toEqual(DRILL)
        expect(fleet.abort).toHaveBeenCalledWith(actionInput)

        expect(await run(service.get(DRILL_ID))).toEqual(DRILL)
        expect(fleet.get).toHaveBeenCalledWith({ query: { drillId: DRILL_ID } })

        const listQuery: SafeFaultDrillListQuery = { limit: 10 }
        expect(await run(service.list(listQuery))).toEqual([DRILL])
        expect(fleet.list).toHaveBeenCalledWith({ query: listQuery })

        expect(await run(service.report(DRILL_ID))).toEqual(REPORT)
        expect(fleet.report).toHaveBeenCalledWith({
            query: { drillId: DRILL_ID },
        })

        expect(effectFor).toHaveBeenCalledWith('fleet', safeFaultDrillsContract)
    })
})
