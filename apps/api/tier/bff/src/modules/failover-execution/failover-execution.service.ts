import { Context, Effect } from 'effect'

import {
    failoverExecutionContract,
    type CreateFailoverDrillInput,
    type CreateFailoverExecutionInput,
    type FailoverDrill,
    type FailoverDrillListQuery,
    type FailoverExecution,
    type FailoverExecutionActionInput,
    type FailoverExecutionListQuery,
    type RunFailoverDrillInput,
} from '@deployer/fleet-contracts/modules/failover-execution/contract'

import { FailoverExecutionClientsPort } from './failover-execution.clients.port'

export type FailoverExecutionServiceShape = {
    readonly create: (
        input: CreateFailoverExecutionInput
    ) => Effect.Effect<FailoverExecution, unknown, FailoverExecutionClientsPort>
    readonly start: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<FailoverExecution, unknown, FailoverExecutionClientsPort>
    readonly resume: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<FailoverExecution, unknown, FailoverExecutionClientsPort>
    readonly rollback: (
        input: FailoverExecutionActionInput
    ) => Effect.Effect<FailoverExecution, unknown, FailoverExecutionClientsPort>
    readonly list: (
        query: FailoverExecutionListQuery
    ) => Effect.Effect<
        FailoverExecution[],
        unknown,
        FailoverExecutionClientsPort
    >
    readonly get: (
        executionId: string
    ) => Effect.Effect<FailoverExecution, unknown, FailoverExecutionClientsPort>
    readonly createDrill: (
        input: CreateFailoverDrillInput
    ) => Effect.Effect<FailoverDrill, unknown, FailoverExecutionClientsPort>
    readonly runDrill: (
        input: RunFailoverDrillInput
    ) => Effect.Effect<FailoverDrill, unknown, FailoverExecutionClientsPort>
    readonly listDrills: (
        query: FailoverDrillListQuery
    ) => Effect.Effect<FailoverDrill[], unknown, FailoverExecutionClientsPort>
    readonly getDrill: (
        drillId: string
    ) => Effect.Effect<FailoverDrill, unknown, FailoverExecutionClientsPort>
}

function fleetClient() {
    return Effect.gen(function* () {
        const clients = yield* FailoverExecutionClientsPort
        return clients.effectFor('fleet', failoverExecutionContract)
    })
}

class FailoverExecutionServiceImpl implements FailoverExecutionServiceShape {
    create(
        input: CreateFailoverExecutionInput
    ): ReturnType<FailoverExecutionServiceShape['create']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.create(input)
        })
    }

    start(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['start']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.start(input)
        })
    }

    resume(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['resume']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.resume(input)
        })
    }

    rollback(
        input: FailoverExecutionActionInput
    ): ReturnType<FailoverExecutionServiceShape['rollback']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.rollback(input)
        })
    }

    list(
        query: FailoverExecutionListQuery
    ): ReturnType<FailoverExecutionServiceShape['list']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.list({ query })
        })
    }

    get(executionId: string): ReturnType<FailoverExecutionServiceShape['get']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.get({ query: { executionId } })
        })
    }

    createDrill(
        input: CreateFailoverDrillInput
    ): ReturnType<FailoverExecutionServiceShape['createDrill']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.createDrill(input)
        })
    }

    runDrill(
        input: RunFailoverDrillInput
    ): ReturnType<FailoverExecutionServiceShape['runDrill']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.runDrill(input)
        })
    }

    listDrills(
        query: FailoverDrillListQuery
    ): ReturnType<FailoverExecutionServiceShape['listDrills']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.listDrills({ query })
        })
    }

    getDrill(
        drillId: string
    ): ReturnType<FailoverExecutionServiceShape['getDrill']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.getDrill({ query: { drillId } })
        })
    }
}

export class FailoverExecutionService extends Context.Service<
    FailoverExecutionService,
    FailoverExecutionServiceShape
>()('bff/FailoverExecutionService') {
    static readonly live = FailoverExecutionServiceImpl
}
