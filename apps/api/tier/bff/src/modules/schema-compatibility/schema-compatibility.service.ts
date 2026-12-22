import { Context, Effect } from 'effect'

import {
    schemaCompatibilityContract,
    type SchemaCompatibilityConsensusInput,
    type SchemaCompatibilityConsensusState,
    type SchemaCompatibilityJoinInput,
    type SchemaCompatibilityMatrixQuery,
    type SchemaCompatibilityMatrixResult,
    type SchemaCompatibilityNodeVersion,
    type SchemaCompatibilityReadinessInput,
    type SchemaCompatibilityReadinessResult,
    type SchemaCompatibilityReportInput,
    type SchemaCompatibilityStatusResult,
    type SchemaCompatibilityUpgradeInput,
    type SchemaCompatibilityVerdict,
} from '@deployer/fleet-contracts/modules/schema-compatibility/contract'

import { SchemaCompatibilityClientsPort } from './schema-compatibility.clients.port'

export type SchemaCompatibilityServiceShape = {
    readonly schemaCompatibilityReport: (
        input: SchemaCompatibilityReportInput
    ) => Effect.Effect<
        SchemaCompatibilityNodeVersion,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityRecomputeConsensus: (
        input: SchemaCompatibilityConsensusInput
    ) => Effect.Effect<
        SchemaCompatibilityConsensusState,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityCheckJoin: (
        input: SchemaCompatibilityJoinInput
    ) => Effect.Effect<
        SchemaCompatibilityVerdict,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityCheckReadiness: (
        input: SchemaCompatibilityReadinessInput
    ) => Effect.Effect<
        SchemaCompatibilityReadinessResult,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityCheckUpgrade: (
        input: SchemaCompatibilityUpgradeInput
    ) => Effect.Effect<
        SchemaCompatibilityVerdict,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityMatrix: (
        query: SchemaCompatibilityMatrixQuery
    ) => Effect.Effect<
        SchemaCompatibilityMatrixResult,
        unknown,
        SchemaCompatibilityClientsPort
    >
    readonly schemaCompatibilityStatus: () => Effect.Effect<
        SchemaCompatibilityStatusResult,
        unknown,
        SchemaCompatibilityClientsPort
    >
}

function fleetClient() {
    return Effect.gen(function* () {
        const clients = yield* SchemaCompatibilityClientsPort
        return clients.effectFor('fleet', schemaCompatibilityContract)
    })
}

class SchemaCompatibilityServiceImpl implements SchemaCompatibilityServiceShape {
    schemaCompatibilityReport(
        input: SchemaCompatibilityReportInput
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityReport']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityReport(input)
        })
    }

    schemaCompatibilityRecomputeConsensus(
        input: SchemaCompatibilityConsensusInput
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityRecomputeConsensus']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityRecomputeConsensus(input)
        })
    }

    schemaCompatibilityCheckJoin(
        input: SchemaCompatibilityJoinInput
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityCheckJoin']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityCheckJoin(input)
        })
    }

    schemaCompatibilityCheckReadiness(
        input: SchemaCompatibilityReadinessInput
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityCheckReadiness']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityCheckReadiness(input)
        })
    }

    schemaCompatibilityCheckUpgrade(
        input: SchemaCompatibilityUpgradeInput
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityCheckUpgrade']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityCheckUpgrade(input)
        })
    }

    schemaCompatibilityMatrix(
        query: SchemaCompatibilityMatrixQuery
    ): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityMatrix']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityMatrix({ query })
        })
    }

    schemaCompatibilityStatus(): ReturnType<
        SchemaCompatibilityServiceShape['schemaCompatibilityStatus']
    > {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.schemaCompatibilityStatus({})
        })
    }
}

export class SchemaCompatibilityService extends Context.Service<
    SchemaCompatibilityService,
    SchemaCompatibilityServiceShape
>()('bff/SchemaCompatibilityService') {
    static readonly live = SchemaCompatibilityServiceImpl
}
