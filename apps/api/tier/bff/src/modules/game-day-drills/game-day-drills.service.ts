import { Context, Effect } from 'effect'

import {
    safeFaultDrillsContract,
    type SafeFaultDrill,
    type SafeFaultDrillActionInput,
    type SafeFaultDrillCatalogueEntry,
    type SafeFaultDrillCreateInput,
    type SafeFaultDrillListQuery,
    type SafeFaultDrillReport,
} from '@deployer/fleet-contracts/modules/game-day-drills/contract'

import { GameDayDrillsClientsPort } from './game-day-drills.clients.port'

export type GameDayDrillsServiceShape = {
    readonly catalogue: () => Effect.Effect<
        SafeFaultDrillCatalogueEntry[],
        unknown,
        GameDayDrillsClientsPort
    >
    readonly create: (
        input: SafeFaultDrillCreateInput
    ) => Effect.Effect<SafeFaultDrill, unknown, GameDayDrillsClientsPort>
    readonly start: (
        input: SafeFaultDrillActionInput
    ) => Effect.Effect<SafeFaultDrill, unknown, GameDayDrillsClientsPort>
    readonly abort: (
        input: SafeFaultDrillActionInput
    ) => Effect.Effect<SafeFaultDrill, unknown, GameDayDrillsClientsPort>
    readonly get: (
        drillId: string
    ) => Effect.Effect<SafeFaultDrill, unknown, GameDayDrillsClientsPort>
    readonly list: (
        query: SafeFaultDrillListQuery
    ) => Effect.Effect<SafeFaultDrill[], unknown, GameDayDrillsClientsPort>
    readonly report: (
        drillId: string
    ) => Effect.Effect<SafeFaultDrillReport, unknown, GameDayDrillsClientsPort>
}

function fleetClient() {
    return Effect.gen(function* () {
        const clients = yield* GameDayDrillsClientsPort
        return clients.effectFor('fleet', safeFaultDrillsContract)
    })
}

class GameDayDrillsServiceImpl implements GameDayDrillsServiceShape {
    catalogue(): ReturnType<GameDayDrillsServiceShape['catalogue']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.catalogue({})
        })
    }

    create(
        input: SafeFaultDrillCreateInput
    ): ReturnType<GameDayDrillsServiceShape['create']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.create(input)
        })
    }

    start(
        input: SafeFaultDrillActionInput
    ): ReturnType<GameDayDrillsServiceShape['start']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.start(input)
        })
    }

    abort(
        input: SafeFaultDrillActionInput
    ): ReturnType<GameDayDrillsServiceShape['abort']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.abort(input)
        })
    }

    get(drillId: string): ReturnType<GameDayDrillsServiceShape['get']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.get({ query: { drillId } })
        })
    }

    list(
        query: SafeFaultDrillListQuery
    ): ReturnType<GameDayDrillsServiceShape['list']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.list({ query })
        })
    }

    report(drillId: string): ReturnType<GameDayDrillsServiceShape['report']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.report({ query: { drillId } })
        })
    }
}

export class GameDayDrillsService extends Context.Service<
    GameDayDrillsService,
    GameDayDrillsServiceShape
>()('bff/GameDayDrillsService') {
    static readonly live = GameDayDrillsServiceImpl
}
