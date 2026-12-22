import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    schemaCompatibilityContract,
    type SchemaCompatibilityConsensusInput,
    type SchemaCompatibilityJoinInput,
    type SchemaCompatibilityMatrixQuery,
    type SchemaCompatibilityReadinessInput,
    type SchemaCompatibilityReportInput,
    type SchemaCompatibilityUpgradeInput,
} from '@deployer/fleet-contracts/modules/schema-compatibility/contract'

import { SchemaCompatibilityClientsPort } from './schema-compatibility.clients.port'
import { SchemaCompatibilityService } from './schema-compatibility.service'

const NODE_VERSION = {
    nodeId: 'node-1',
    schemaVersion: '2026-12-16',
    appliedMigrations: ['20261216023400_0393_cluster_setup'],
    appVersion: '1.0.0',
    lastVerification: '2026-12-16T09:00:00.000Z',
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
}

const CONSENSUS = {
    clusterSchemaVersion: '2026-12-16',
    requiredAppVersion: '1.0.0',
    consensusNodeIds: ['node-1'],
    recordVersion: 1,
    lastConsensusAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
}

const VERDICT = { compatible: true }

const READINESS = {
    ready: true,
    schemaVersion: '2026-12-16',
    clusterSchemaVersion: '2026-12-16',
}

const MATRIX = {
    available: true,
    clusterSchemaVersion: '2026-12-16',
    requiredAppVersion: '1.0.0',
    nMinusOne: { allowed: false, previousSchemaVersion: null },
    rows: [],
}

const STATUS = {
    ...MATRIX,
    consensusNodeIds: ['node-1'],
    recordVersion: 1,
    lastConsensusAt: '2026-12-16T09:00:00.000Z',
}

function makeService() {
    const fleet = {
        schemaCompatibilityReport: vi.fn(() => Effect.succeed(NODE_VERSION)),
        schemaCompatibilityRecomputeConsensus: vi.fn(() =>
            Effect.succeed(CONSENSUS)
        ),
        schemaCompatibilityCheckJoin: vi.fn(() => Effect.succeed(VERDICT)),
        schemaCompatibilityCheckReadiness: vi.fn(() =>
            Effect.succeed(READINESS)
        ),
        schemaCompatibilityCheckUpgrade: vi.fn(() => Effect.succeed(VERDICT)),
        schemaCompatibilityMatrix: vi.fn(() => Effect.succeed(MATRIX)),
        schemaCompatibilityStatus: vi.fn(() => Effect.succeed(STATUS)),
    }
    const effectFor = vi.fn(() => fleet)
    const service = new SchemaCompatibilityService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, SchemaCompatibilityClientsPort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(SchemaCompatibilityClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, effectFor, fleet, run }
}

describe('BFF SchemaCompatibilityService forwarding', () => {
    it('forwards report, consensus, gates, matrix and status to the fleet contract unchanged', async () => {
        const { service, effectFor, fleet, run } = makeService()

        const reportInput: SchemaCompatibilityReportInput = {
            nodeId: 'node-1',
            schemaVersion: '2026-12-16',
            appliedMigrations: ['20261216023400_0393_cluster_setup'],
            appVersion: '1.0.0',
        }
        expect(
            await run(service.schemaCompatibilityReport(reportInput))
        ).toEqual(NODE_VERSION)
        expect(fleet.schemaCompatibilityReport).toHaveBeenCalledWith(
            reportInput
        )

        const consensusInput: SchemaCompatibilityConsensusInput = {
            activeNodeIds: ['node-1'],
            requiredAppVersion: '1.0.0',
        }
        expect(
            await run(
                service.schemaCompatibilityRecomputeConsensus(consensusInput)
            )
        ).toEqual(CONSENSUS)
        expect(
            fleet.schemaCompatibilityRecomputeConsensus
        ).toHaveBeenCalledWith(consensusInput)

        const joinInput: SchemaCompatibilityJoinInput = {
            nodeId: 'node-1',
            localSchemaVersion: '2026-12-16',
            appVersion: '1.0.0',
            allowNMinusOne: true,
            previousSchemaVersion: '2026-12-15',
        }
        expect(
            await run(service.schemaCompatibilityCheckJoin(joinInput))
        ).toEqual(VERDICT)
        expect(fleet.schemaCompatibilityCheckJoin).toHaveBeenCalledWith(
            joinInput
        )

        const readinessInput: SchemaCompatibilityReadinessInput = {
            nodeId: 'node-1',
            allowNMinusOne: false,
            previousSchemaVersion: null,
        }
        expect(
            await run(service.schemaCompatibilityCheckReadiness(readinessInput))
        ).toEqual(READINESS)
        expect(fleet.schemaCompatibilityCheckReadiness).toHaveBeenCalledWith(
            readinessInput
        )

        const upgradeInput: SchemaCompatibilityUpgradeInput = {
            currentVersion: '1.0.0',
            targetVersion: '1.1.0',
            currentSchemaVersion: '2026-12-16',
            targetSchemaVersion: '2026-12-17',
            appVersion: '1.0.0',
            requiredAppVersion: '1.0.0',
        }
        expect(
            await run(service.schemaCompatibilityCheckUpgrade(upgradeInput))
        ).toEqual(VERDICT)
        expect(fleet.schemaCompatibilityCheckUpgrade).toHaveBeenCalledWith(
            upgradeInput
        )

        const matrixQuery: SchemaCompatibilityMatrixQuery = {
            allowNMinusOne: true,
            previousSchemaVersion: '2026-12-15',
        }
        expect(
            await run(service.schemaCompatibilityMatrix(matrixQuery))
        ).toEqual(MATRIX)
        expect(fleet.schemaCompatibilityMatrix).toHaveBeenCalledWith({
            query: matrixQuery,
        })

        expect(await run(service.schemaCompatibilityStatus())).toEqual(STATUS)
        expect(fleet.schemaCompatibilityStatus).toHaveBeenCalledWith({})

        expect(effectFor).toHaveBeenCalledWith(
            'fleet',
            schemaCompatibilityContract
        )
    })
})
